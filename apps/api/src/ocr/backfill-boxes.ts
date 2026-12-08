import type pg from 'pg';
import type { FileStore } from '../storage/file-store';
import type { OcrEngine } from './engine';
import { encodeWords } from './boxes';
import type { WorkerLog } from './worker';

/** Id nhỏ nhất, để duyệt từ đầu theo khoá id tăng dần. */
const START = '00000000-0000-0000-0000-000000000000';

export type BoxKind = 'case' | 'legacy';

export interface BackfillStats {
  /** Số kết quả OCR đã xét (chưa có khung lúc bắt đầu). */
  scanned: number;
  /** Đã ghi khung. */
  written: number;
  /** OCR lại xong nhưng không có chữ nào để lưu khung (trang trắng, engine không báo được). */
  noBoxes: number;
  /** Không đọc được tệp gốc trong kho. */
  missing: number;
  /** Lỗi khác (engine, hết giờ, DB): bỏ qua, chạy lại sau sẽ thử lại. */
  failed: number;
}

export interface BackfillOptions {
  readonly kinds?: readonly BoxKind[];
  /** Chỉ đếm, không OCR và không ghi. */
  readonly dryRun?: boolean;
  /** Dừng sau chừng này kết quả (để thử một ít trước). */
  readonly limit?: number;
  /** Nghỉ giữa hai tệp, mili giây: chạy chung máy với api/web nên không chiếm CPU liên tục. */
  readonly pauseMs?: number;
  /** Cổng RAM (memoryGate). Thiếu RAM thì chờ, không bỏ qua tệp. */
  readonly gate?: () => Promise<boolean>;
  /** Hết chờ RAM sau chừng này lần thử (mỗi lần `waitMs`) thì dừng lượt chạy. */
  readonly maxGateWaits?: number;
  readonly waitMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
}

interface Pending {
  readonly ocr_id: string;
  readonly object_key: string;
  readonly mime: string;
}

async function inTenant<T>(
  pool: pg.Pool,
  tenant: string,
  fn: (c: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenant]);
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Chạy MỘT LẦN: với mỗi kết quả OCR đã xong mà chưa có khung chữ (OCR trước migration 0155), OCR lại tệp gốc để lấy khung
 * rồi ghi bằng dms_ocr_boxes_put. KHÔNG đụng chữ OCR đã lưu, không ghi vào bảng bất biến, không sửa tệp gốc.
 * Chạy lại an toàn: kết quả đã có khung không bị chọn nữa. Tệp lỗi chỉ bị bỏ qua và tính vào `failed`.
 */
export async function backfillBoxes(
  pool: pg.Pool,
  tenant: string,
  store: FileStore,
  engine: OcrEngine,
  log: WorkerLog,
  opts: BackfillOptions = {},
): Promise<BackfillStats> {
  const sleep = opts.sleep ?? defaultSleep;
  const stats: BackfillStats = { scanned: 0, written: 0, noBoxes: 0, missing: 0, failed: 0 };
  const cap = opts.limit && opts.limit > 0 ? opts.limit : Infinity;
  const maxWaits = opts.maxGateWaits ?? 120;
  for (const kind of opts.kinds ?? (['case', 'legacy'] as const)) {
    let after = START;
    while (stats.scanned < cap) {
      const batch = await inTenant(pool, tenant, async (c) => {
        const res = await c.query<Pending>(`SELECT * FROM dms_ocr_boxes_pending($1,$2,$3,$4)`, [
          tenant,
          kind,
          after,
          opts.dryRun ? 200 : 20,
        ]);
        return res.rows;
      });
      if (batch.length === 0) break;
      for (const item of batch) {
        if (stats.scanned >= cap) break;
        after = item.ocr_id;
        stats.scanned += 1;
        if (opts.dryRun) continue;
        let waits = 0;
        while (opts.gate && !(await opts.gate())) {
          if (waits >= maxWaits) {
            log.error('ocr-boxes: RAM vẫn thấp, dừng lượt chạy (chạy lại sau để làm tiếp)');
            return stats;
          }
          waits += 1;
          await sleep(opts.waitMs ?? 10_000);
        }
        try {
          const bytes = await store.get(item.object_key);
          if (!bytes) {
            stats.missing += 1;
            log.error(`ocr-boxes: ${kind} ${item.ocr_id}: FILE_MISSING`);
            continue;
          }
          const out = await engine.recognize(bytes, item.mime);
          const pages = (out.boxes ?? [])
            .filter((p) => p.words.length > 0)
            .map((p) => ({ page: p.page, words: encodeWords(p.words) }));
          if (pages.length === 0) {
            stats.noBoxes += 1;
          } else {
            const put = await inTenant(pool, tenant, (c) =>
              c.query<{ n: number }>(`SELECT dms_ocr_boxes_put($1,$2,$3,$4::jsonb) AS n`, [
                tenant,
                kind,
                item.ocr_id,
                JSON.stringify(pages),
              ]),
            );
            if ((put.rows[0]?.n ?? 0) > 0) stats.written += 1;
            else stats.noBoxes += 1;
          }
        } catch (e) {
          stats.failed += 1;
          const code = e instanceof Error && /^[A-Z_]{3,40}$/.test(e.message) ? e.message : 'ERROR';
          log.error(`ocr-boxes: ${kind} ${item.ocr_id}: ${code}`);
        }
        if (opts.pauseMs && opts.pauseMs > 0) await sleep(opts.pauseMs);
      }
      log.info(
        `ocr-boxes: ${kind} đã xét ${stats.scanned}, ghi ${stats.written}, không chữ ${stats.noBoxes}, thiếu tệp ${stats.missing}, lỗi ${stats.failed}`,
      );
    }
  }
  return stats;
}
