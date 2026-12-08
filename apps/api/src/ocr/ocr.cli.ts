import pg from 'pg';
import { fileStoreFromEnv } from '../storage/file-store';
import { TesseractEngine } from './engine';
import { memoryGate } from './mem-gate';
import { backfillBoxes, type BackfillStats } from './backfill-boxes';
import { processTenant, runOnce, tenantIdsFromEnv } from './worker';

/**
 * lo-ocr. Hai chế độ:
 * - `OCR_ONCE=1` (Job theo lịch): làm hết việc đang chờ rồi thoát; mã 0 khi xong, mã 1 nếu có tenant lỗi hệ thống.
 * - `OCR_BACKFILL_BOXES=1` (chạy tay MỘT LẦN sau khi lên bản có khung chữ): OCR lại các kết quả cũ chưa có khung để tô sáng khi
 *   tìm trong scan. Không đổi chữ OCR đã lưu, không đụng tệp gốc. `OCR_BACKFILL_DRY_RUN=1` chỉ đếm; `OCR_BACKFILL_LIMIT=n` chạy thử n tệp.
 * - mặc định: vòng lặp nền, không mở cổng. Cần DATABASE_URL (vai legal_app), FILE_STORE* như lo-api và OCR_TENANT_IDS.
 * Không gọi dịch vụ ngoài: toàn bộ OCR chạy trong container này.
 */
async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const tenants = tenantIdsFromEnv(process.env);
  if (tenants.length === 0) throw new Error('OCR_TENANT_IDS is required');
  const store = fileStoreFromEnv();
  if (!store) throw new Error('FILE_STORE is required');
  const pool = new pg.Pool({ connectionString: url, max: 2 });
  const engine = new TesseractEngine(process.env.OCR_LANG || 'vie', {
    pageTimeoutMs: Number(process.env.OCR_PAGE_TIMEOUT_SECONDS) * 1000,
    dpi: Number(process.env.OCR_PDF_DPI),
  });
  const idleMs = Number(process.env.OCR_POLL_SECONDS ?? 30) * 1000;
  if (process.env.OCR_BACKFILL_BOXES === '1') {
    const total: BackfillStats = { scanned: 0, written: 0, noBoxes: 0, missing: 0, failed: 0 };
    const gate = memoryGate();
    const limit = Number(process.env.OCR_BACKFILL_LIMIT);
    for (const t of tenants) {
      const r = await backfillBoxes(pool, t, store, engine, console, {
        dryRun: process.env.OCR_BACKFILL_DRY_RUN === '1',
        limit: limit > 0 ? limit : undefined,
        pauseMs: Number(process.env.OCR_BACKFILL_PAUSE_SECONDS ?? 2) * 1000,
        gate,
      });
      for (const k of Object.keys(total) as (keyof BackfillStats)[]) total[k] += r[k];
    }
    console.log(
      `ocr-boxes: xong. Đã xét ${total.scanned}, ghi khung ${total.written}, không có chữ ${total.noBoxes}, thiếu tệp ${total.missing}, lỗi ${total.failed}`,
    );
    await pool.end();
    process.exit(total.failed > 0 || total.missing > 0 ? 1 : 0);
  }
  if (process.env.OCR_ONCE === '1') {
    const r = await runOnce(pool, tenants, store, engine, console);
    console.log(`ocr: chạy một lần xong, ${r.processed} tệp, ${r.tenantErrors} tenant lỗi`);
    await pool.end();
    process.exit(r.tenantErrors > 0 ? 1 : 0);
  }
  const gate = memoryGate();
  let stop = false;
  for (const s of ['SIGTERM', 'SIGINT'] as const)
    process.once(s, () => {
      stop = true;
    });
  console.log(`ocr: bắt đầu, ${tenants.length} tenant, chu kỳ ${idleMs / 1000}s`);
  while (!stop) {
    let worked = 0;
    for (const t of tenants) {
      try {
        worked += await processTenant(pool, t, store, engine, console, 20, undefined, gate);
      } catch (e) {
        console.error(`ocr: tenant ${t}: ${e instanceof Error ? e.message : e}`);
      }
    }
    if (worked === 0) await new Promise((r) => setTimeout(r, idleMs));
  }
  await pool.end();
}

void main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
