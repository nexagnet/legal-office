import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OcrEngine } from '../ocr/engine';
import { toTsQuery } from '../ocr/text';
import { backfillBoxes } from '../ocr/backfill-boxes';
import { highlightsFor } from '../ocr/boxes';
import { processTenant, runOnce } from '../ocr/worker';
import type { FileStore } from '../storage/file-store';

// OCR để tìm kiếm (0084): hàng đợi, RLS, quyền xem, phiên bản mới nhất. PostgreSQL thật, dữ liệu giả lập, engine giả.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const MIGRATION = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const DB = `lo_dmso_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};

describe.skipIf(!ADMIN_URL)('OCR tìm kiếm toàn văn (PostgreSQL)', () => {
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  let owner: pg.Pool;
  let app: pg.Pool;
  const id = () => randomUUID();
  const T = id();
  const T2 = id();
  const OFF = id();
  const OFF2 = id();
  const U = { a: id(), b: id(), foreign: id() };
  const logs: string[] = [];
  const log = { info: (m: string) => logs.push(m), error: (m: string) => logs.push(m) };
  const files = new Map<string, Buffer>();
  const store: FileStore = {
    put: async (k, b) => void files.set(k, b),
    get: async (k) => files.get(k) ?? null,
    delete: async () => undefined,
  };
  const engine: OcrEngine = {
    recognize: async (bytes) => {
      const text = bytes.toString('utf8');
      if (text === 'BOOM') throw new Error('ENGINE_CRASH');
      return { engine: 'fake', lang: 'vie', pages: 1, confidence: 90, text };
    },
  };

  const call = async (tenant: string, sql: string, args: unknown[]) => {
    const client = await app.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenant]);
      const res = await client.query(sql, args);
      await client.query('COMMIT');
      return res.rows;
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  };
  const op = async (tenant: string, fn: string, args: unknown[]) => {
    const rows = await call(
      tenant,
      `SELECT (r).ok, (r).code, (r).label FROM (SELECT ${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) AS r) q`,
      args,
    );
    return rows[0] as { ok: boolean; code: string; label: string | null };
  };
  const search = (u: string, q: string, office = OFF, tenant = T) =>
    call(tenant, 'SELECT * FROM dms_ocr_search($1,$2,$3,NULL,$4,20)', [
      tenant,
      u,
      office,
      toTsQuery(q),
    ]);

  /** Tạo hồ sơ đã ghi sổ có một tài liệu và một tệp với nội dung cho trước. */
  const record = async (u: string, content: string, mime = 'image/png') => {
    const c = (await op(T, 'dms_case_create_draft', [T, u, OFF, 'vtden', 'Công văn đến', '{}']))
      .label!;
    const d = (await op(T, 'dms_document_add', [T, u, c, 'Công văn', 'Giấy tờ', false, null]))
      .label!;
    const key = `t/${id()}`;
    files.set(key, Buffer.from(content));
    const f = (
      await op(T, 'dms_file_attach', [
        T,
        u,
        d,
        'scan',
        true,
        key,
        'a'.repeat(64),
        mime,
        content.length,
      ])
    ).label!;
    expect((await op(T, 'dms_case_record', [T, u, c])).ok).toBe(true);
    return { c, d, f, key };
  };

  beforeAll(async () => {
    await admin.query(`CREATE DATABASE ${DB}`);
    await admin.query(
      `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'legal_app') THEN CREATE ROLE legal_app LOGIN; END IF; END $$`,
    );
    owner = new pg.Pool({ connectionString: withDb(ADMIN_URL!, DB), max: 2 });
    await owner.query(MIGRATION);
    await owner.query('GRANT ALL ON ALL TABLES IN SCHEMA public TO legal_app');
    await owner.query('GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO legal_app');
    const appUrl = new URL(withDb(ADMIN_URL!, DB));
    appUrl.username = 'legal_app';
    appUrl.password = '';
    app = new pg.Pool({ connectionString: appUrl.toString(), max: 4 });

    await owner.query(`INSERT INTO tenants (id, name) VALUES ($1,'A'),($2,'B')`, [T, T2]);
    await owner.query(
      `INSERT INTO offices (id, tenant_id, name) VALUES ($1,$2,'VP A'),($3,$4,'VP B')`,
      [OFF, T, OFF2, T2],
    );
    for (const [uid, tenant] of [
      [U.a, T],
      [U.b, T],
      [U.foreign, T2],
    ])
      await owner.query(`INSERT INTO users (id, tenant_id, external_ref) VALUES ($1,$2,$3)`, [
        uid,
        tenant,
        uid,
      ]);
    const group = async (
      tenant: string,
      office: string,
      name: string,
      perms: string[],
      users: string[],
    ) => {
      const g = await owner.query(
        `INSERT INTO dms_permission_groups (tenant_id, office_id, name) VALUES ($1,$2,$3) RETURNING id`,
        [tenant, office, name],
      );
      for (const p of perms)
        await owner.query(
          `INSERT INTO dms_group_permissions (tenant_id, group_id, permission) VALUES ($1,$2,$3)`,
          [tenant, g.rows[0].id, p],
        );
      for (const u of users)
        await owner.query(
          `INSERT INTO dms_group_members (tenant_id, group_id, user_id) VALUES ($1,$2,$3)`,
          [tenant, g.rows[0].id, u],
        );
    };
    const own = ['read', 'draft', 'confirm', 'add_document', 'download'].map(
      (a) => `vtden.${a}.own`,
    );
    await group(T, OFF, 'Văn thư', own, [U.a]);
    await group(T2, OFF2, 'Văn thư B', own, [U.foreign]);
  });

  afterAll(async () => {
    await app?.end();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });

  it('worker OCR tệp mới, tìm được không dấu; người không có quyền xem không thấy gì', async () => {
    const r = await record(U.a, 'Biên bản TỐNG ĐẠT cho ông Nguyễn Văn An tại phố Huế');
    expect(await processTenant(app, T, store, engine, log)).toBe(1);
    const hit = await search(U.a, 'tong dat nguyen');
    expect(hit).toHaveLength(1);
    expect(hit[0]).toMatchObject({ case_id: r.c, file_id: r.f, version: 1 });
    expect(await search(U.a, 'Nguyễn Văn')).toHaveLength(1);
    expect(await search(U.a, 'khong co tu nay')).toHaveLength(0);
    expect(await search(U.b, 'tong dat')).toHaveLength(0);
  });

  it('tiến độ OCR theo trang: đang chạy thấy x/y, xong thì 100%, người không xem được hồ sơ không thấy', async () => {
    const r = await record(U.a, 'tai lieu ba trang', 'application/pdf');
    const status = (u: string, tenant = T) =>
      call(tenant, 'SELECT * FROM dms_ocr_status($1,$2,$3)', [tenant, u, [r.f]]);
    const seen: unknown[] = [];
    const paged: OcrEngine = {
      recognize: async (_b, _m, onProgress) => {
        for (let done = 0; done <= 3; done += 1) {
          await onProgress?.(done, 3);
          seen.push((await status(U.a))[0]);
        }
        return { engine: 'fake', lang: 'vie', pages: 3, confidence: 90, text: 'tai lieu ba trang' };
      },
    };
    expect((await status(U.a))[0].ocr_status ?? null).toBeNull(); // chưa vào hàng đợi
    expect(await processTenant(app, T, store, paged, log)).toBeGreaterThanOrEqual(1);
    expect(seen).toEqual([
      { file_id: r.f, ocr_status: 'RUNNING', ocr_pages_done: 0, ocr_pages_total: 3 },
      { file_id: r.f, ocr_status: 'RUNNING', ocr_pages_done: 1, ocr_pages_total: 3 },
      { file_id: r.f, ocr_status: 'RUNNING', ocr_pages_done: 2, ocr_pages_total: 3 },
      { file_id: r.f, ocr_status: 'RUNNING', ocr_pages_done: 3, ocr_pages_total: 3 },
    ]);
    expect((await status(U.a))[0]).toEqual({
      file_id: r.f,
      ocr_status: 'DONE',
      ocr_pages_done: 3,
      ocr_pages_total: 3,
    });
    expect(await status(U.b)).toEqual([]); // không xem được hồ sơ
    expect(await status(U.foreign, T2)).toEqual([]);
    // Danh sách tệp cũng mang trạng thái OCR.
    const list = await call(T, 'SELECT * FROM dms_list_files($1,$2,$3)', [T, U.a, r.d]);
    expect(list[0]).toMatchObject({ id: r.f, ocr_status: 'DONE', ocr_pages_total: 3 });
    // Báo tiến độ sau khi xong không đổi gì; số trang bị kẹp.
    const row = (
      await call(T, `SELECT id FROM dms_ocr_results WHERE status = 'DONE' LIMIT 1`, [])
    )[0];
    expect((await call(T, 'SELECT dms_ocr_progress($1,$2,1,9) AS ok', [T, row.id]))[0].ok).toBe(
      false,
    );
  });

  it('cách ly tenant: tenant khác không thấy văn bản và worker không đụng việc của tenant khác', async () => {
    expect(await search(U.foreign, 'tong dat', OFF2, T2)).toHaveLength(0);
    expect(await call(T2, 'SELECT * FROM dms_ocr_results', [])).toHaveLength(0);
    expect(
      await call('00000000-0000-0000-0000-000000000000', 'SELECT * FROM dms_ocr_results', []),
    ).toHaveLength(0);
  });

  it('lỗi engine: thử lại tối đa 3 lần rồi FAILED, mã lỗi ngắn không chứa nội dung', async () => {
    await record(U.a, 'BOOM');
    for (let i = 0; i < 4; i += 1) await processTenant(app, T, store, engine, log);
    const rows = await call(
      T,
      `SELECT status, attempts, error FROM dms_ocr_results WHERE status = 'FAILED'`,
      [],
    );
    expect(rows).toEqual([{ status: 'FAILED', attempts: 3, error: 'ENGINE_CRASH' }]);
    expect(logs.join('\n')).not.toContain('BOOM');
  });

  it('thử lại OCR: chỉ tệp FAILED, cần quyền thêm tài liệu, đặt lại hàng đợi rồi xử lý được', async () => {
    const r = await record(U.a, 'BOOM');
    const retry = (u: string, f = r.f, tenant = T) => op(tenant, 'dms_ocr_retry', [tenant, u, f]);
    // Chưa lỗi (chưa vào hàng đợi / đang chờ) thì từ chối, không đặt lại việc đang chạy.
    expect(await retry(U.a)).toMatchObject({ ok: false, code: 'OCR_NOT_FAILED' });
    for (let i = 0; i < 4; i += 1) await processTenant(app, T, store, engine, log);
    const state = () =>
      call(
        T,
        `SELECT r.status, r.attempts, r.error FROM dms_ocr_results r
         JOIN dms_document_versions v ON v.id = r.version_id WHERE v.object_key = $1`,
        [r.key],
      );
    expect(await state()).toEqual([{ status: 'FAILED', attempts: 3, error: 'ENGINE_CRASH' }]);

    expect(await retry(U.b)).toMatchObject({ ok: false, code: 'FILE_NOT_FOUND' }); // người không xem được hồ sơ
    expect(await retry(U.foreign, r.f, T2)).toMatchObject({ ok: false, code: 'FILE_NOT_FOUND' }); // tenant khác
    expect(await retry(U.a, id())).toMatchObject({ ok: false, code: 'FILE_NOT_FOUND' });

    expect(await retry(U.a)).toMatchObject({ ok: true, code: 'OCR_RETRY_QUEUED' });
    expect(await state()).toEqual([{ status: 'PENDING', attempts: 0, error: null }]);
    expect(await retry(U.a)).toMatchObject({ ok: false, code: 'OCR_NOT_FAILED' }); // đã chờ thì không đặt lại lần nữa

    files.set(r.key, Buffer.from('noi dung da sua loi thu lai ocr'));
    await processTenant(app, T, store, engine, log);
    expect((await state())[0]).toMatchObject({ status: 'DONE', error: null });
    expect(await search(U.a, 'thu lai ocr')).toHaveLength(1);
    const audit = await call(
      T,
      `SELECT 1 FROM dms_audit_records WHERE action = 'dms.ocr.retry'`,
      [],
    );
    expect(audit).toHaveLength(1);
  });

  it('định dạng không hỗ trợ bị SKIPPED, không bao giờ vào kết quả tìm', async () => {
    await record(U.a, 'bang tinh doc rieng', 'application/vnd.ms-excel');
    await processTenant(app, T, store, engine, log);
    expect(
      await call(T, `SELECT 1 FROM dms_ocr_results WHERE status = 'SKIPPED'`, []),
    ).toHaveLength(1);
    expect(await search(U.a, 'bang tinh')).toHaveLength(0);
  });

  it('chỉ tìm trên phiên bản mới nhất của tệp', async () => {
    const r = await record(U.a, 'noi dung cu abc');
    await processTenant(app, T, store, engine, log);
    expect(await search(U.a, 'abc')).toHaveLength(1);
    // Mô phỏng phiên bản 2 (thật ra tạo qua yêu cầu sửa đổi đã duyệt): bỏ qua FK amendment bằng vai replica của tài khoản chủ.
    const c = await owner.connect();
    try {
      await c.query('SET session_replication_role = replica');
      await c.query(
        `INSERT INTO dms_document_versions (tenant_id, file_id, version, object_key, sha256, mime, size_bytes, created_by, amendment_id)
         SELECT tenant_id, file_id, 2, 'v2/' || file_id, sha256, mime, size_bytes, created_by, gen_random_uuid()
         FROM dms_document_versions WHERE file_id = $1 AND version = 1`,
        [r.f],
      );
    } finally {
      c.release();
    }
    files.set(`v2/${r.f}`, Buffer.from('noi dung moi xyz'));
    expect(await search(U.a, 'abc')).toHaveLength(0); // bản 2 chưa OCR: bản cũ không còn là bản mới nhất
    await processTenant(app, T, store, engine, log);
    expect(await search(U.a, 'abc')).toHaveLength(0);
    expect(await search(U.a, 'xyz')).toHaveLength(1);
  });

  it('chạy một lần: làm hết việc chờ rồi dừng, tenant lỗi hệ thống được đếm', async () => {
    await record(U.a, 'van ban chay mot lan qrs');
    await record(U.a, 'van ban thu hai qrs');
    const r = await runOnce(app, [T], store, engine, log);
    expect(r).toEqual({ processed: 2, tenantErrors: 0 });
    expect(await search(U.a, 'qrs')).toHaveLength(2);
    expect(await runOnce(app, [T], store, engine, log)).toEqual({ processed: 0, tenantErrors: 0 });
    const bad = new pg.Pool({ connectionString: 'postgres://nobody@127.0.0.1:1/none', max: 1 });
    expect((await runOnce(bad, [T], store, engine, log)).tenantErrors).toBe(1);
    await bad.end();
  });

  it('ocr_text không thể bị ghi lại sau khi DONE', async () => {
    const rows = await call(T, `SELECT id FROM dms_ocr_results WHERE status = 'DONE' LIMIT 1`, []);
    const res = await call(T, `SELECT dms_ocr_complete($1,$2,'x','vie',1,1,'đè','de') AS ok`, [
      T,
      rows[0].id,
    ]);
    expect(res[0].ok).toBe(false);
  });
  it('khung chữ: worker lưu, người xem được hồ sơ đọc được, người khác và tenant khác không thấy', async () => {
    const boxed: OcrEngine = {
      recognize: async (bytes) => ({
        engine: 'fake',
        lang: 'vie',
        pages: 2,
        confidence: 90,
        text: bytes.toString('utf8'),
        boxes: [
          { page: 1, words: [{ t: 'Khác', x: 0.1, y: 0.1, w: 0.1, h: 0.02 }] },
          { page: 2, words: [{ t: 'Nguyễn,', x: 0.2, y: 0.3, w: 0.15, h: 0.02 }] },
        ],
      }),
    };
    const r = await record(U.a, 'Quyết định giao hộp bưu kiện cho ông Nguyễn');
    expect(await processTenant(app, T, store, boxed, log)).toBe(1);
    const get = (tenant: string, actor: string, kind: string, file: string) =>
      call(tenant, 'SELECT * FROM dms_ocr_boxes_get($1,$2,$3,$4)', [T, actor, kind, file]);
    const rows = await get(T, U.a, 'case', r.f);
    expect(rows.map((x) => x.page)).toEqual([1, 2]);
    const hl = highlightsFor(rows, 'nguyen');
    expect(hl.indexed).toBe(true);
    expect(hl.pages.map((p) => p.page)).toEqual([2]);
    expect(hl.pages[0]?.boxes[0]).toMatchObject({ x: 0.2, y: 0.3 });
    expect(await get(T, U.b, 'case', r.f)).toHaveLength(0);
    expect(await get(T2, U.foreign, 'case', r.f)).toHaveLength(0);
    expect(await get(T, U.a, 'legacy', r.f)).toHaveLength(0);
    expect(await get(T, U.a, 'bậy', r.f)).toHaveLength(0);
    // Kết quả cũ không có khung: hàm trả rỗng, giao diện hiểu là "chưa tô sáng được".
    const old = await record(U.a, 'Thông báo cũ chưa có khung chữ');
    await processTenant(app, T, store, engine, log);
    expect(await get(T, U.a, 'case', old.f)).toHaveLength(0);
    // Ghi khung cho kết quả chưa DONE hoặc khác tenant bị từ chối.
    const ocrId = (await call(T, 'SELECT id FROM dms_ocr_results LIMIT 1', []))[0].id as string;
    expect(
      (
        await call(T2, 'SELECT dms_ocr_boxes_put($1,$2,$3,$4::jsonb) AS n', [
          T,
          'case',
          ocrId,
          '[{"page":1,"words":"1 1 1 1 x"}]',
        ])
      )[0].n,
    ).toBe(0);
  });
  it('bổ sung khung chữ một lần: chỉ kết quả cũ chưa có khung, không đổi chữ OCR, chạy lại không làm gì thêm', async () => {
    const boxed: OcrEngine = {
      recognize: async (bytes) => ({
        engine: 'fake-2',
        lang: 'vie',
        pages: 1,
        confidence: 80,
        text: 'CHỮ KHÁC HẲN',
        boxes: [
          {
            page: 1,
            words: [{ t: bytes.toString('utf8').slice(0, 3), x: 0.1, y: 0.2, w: 0.3, h: 0.04 }],
          },
        ],
      }),
    };
    const old = await record(U.a, 'Biên bản cũ chưa có khung');
    await processTenant(app, T, store, engine, log);
    const get = () =>
      call(T, 'SELECT * FROM dms_ocr_boxes_get($1,$2,$3,$4)', [T, U.a, 'case', old.f]);
    expect(await get()).toHaveLength(0);
    const before = await call(
      T,
      `SELECT ocr_text, engine, finished_at FROM dms_ocr_results WHERE status='DONE' ORDER BY id`,
      [],
    );
    const dry = await backfillBoxes(app, T, store, boxed, log, { dryRun: true });
    expect(dry.scanned).toBeGreaterThanOrEqual(1);
    expect(dry.written).toBe(0);
    expect(await get()).toHaveLength(0);
    const r1 = await backfillBoxes(app, T, store, boxed, log, { kinds: ['case'] });
    expect(r1.written).toBe(r1.scanned);
    expect(r1.failed + r1.missing + r1.noBoxes).toBe(0);
    expect(await get()).toHaveLength(1);
    // Chữ OCR và trạng thái đã lưu không đổi.
    const after = await call(
      T,
      `SELECT ocr_text, engine, finished_at FROM dms_ocr_results WHERE status='DONE' ORDER BY id`,
      [],
    );
    expect(after).toEqual(before);
    // Chạy lại: không còn gì để làm. Tenant khác không có gì.
    expect((await backfillBoxes(app, T, store, boxed, log)).scanned).toBe(0);
    expect((await backfillBoxes(app, T2, store, boxed, log)).scanned).toBe(0);
    // Tệp lỗi không dừng cả lượt: kết quả khác vẫn được xử lý và đếm vào failed.
    const a = await record(U.a, 'Thư thứ nhất');
    const b = await record(U.a, 'Thư thứ hai');
    await processTenant(app, T, store, engine, log);
    let n = 0;
    const flaky: OcrEngine = {
      recognize: async (bytes, mime, cb) => {
        n += 1;
        if (n === 1) throw new Error('ENGINE_BOOM');
        return boxed.recognize(bytes, mime, cb);
      },
    };
    const r2 = await backfillBoxes(app, T, store, flaky, log, { kinds: ['case'] });
    expect(r2).toMatchObject({ scanned: 2, written: 1, failed: 1 });
    const r3 = await backfillBoxes(app, T, store, boxed, log, { kinds: ['case'] });
    expect(r3).toMatchObject({ scanned: 1, written: 1, failed: 0 });
    for (const x of [a, b])
      expect(
        await call(T, 'SELECT * FROM dms_ocr_boxes_get($1,$2,$3,$4)', [T, U.a, 'case', x.f]),
      ).toHaveLength(1);
  });
});
