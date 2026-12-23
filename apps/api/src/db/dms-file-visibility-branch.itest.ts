import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// 0174: ai xem được hồ sơ thì thấy SỐ LƯỢNG tệp; tên, nội dung, trạng thái OCR và tìm trong scan cần "Tải tệp, in"
// (đúng chi nhánh của hồ sơ). PostgreSQL thật, dữ liệu giả lập.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const MIGRATION = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const DB = `lo_filevis_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};

describe.skipIf(!ADMIN_URL)('Quyền xem tệp của hồ sơ (PostgreSQL)', () => {
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  let owner: pg.Pool;
  let app: pg.Pool;
  const id = () => randomUUID();
  const T = id();
  const OFF = id();
  const BR_A = id();
  const BR_B = id();
  const U = { adm: id(), creator: id(), clerk: id(), otherBranch: id() };
  let caseId = '';
  let docId = '';
  let fileId = '';

  const call = async (sql: string, args: unknown[]) => {
    const client = await app.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [T]);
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
  const op = async (fn: string, args: unknown[]) => {
    const row = (
      await call(
        `SELECT (r).ok, (r).code, (r).label FROM (SELECT ${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) AS r) q`,
        args,
      )
    )[0] as { ok: boolean; code: string; label: string };
    expect(row, `${fn}: ${row.code}`).toMatchObject({ ok: true });
    return row.label;
  };
  const count = async (sql: string, args: unknown[]) => (await call(sql, args)).length;
  const seen = async (u: string) => ({
    // Số tệp mà người xem được biết (0 nếu không thấy hồ sơ).
    total: (
      await call('SELECT file_count FROM dms_list_documents($1,$2,$3)', [T, u, caseId])
    ).reduce((n, r) => n + Number(r.file_count), 0),
    files: await count('SELECT * FROM dms_list_files($1,$2,$3)', [T, u, docId]),
    ocrStatus: await count('SELECT * FROM dms_ocr_status($1,$2,$3)', [T, u, [fileId]]),
    ocrBoxes: await count(`SELECT * FROM dms_ocr_boxes_get($1,$2,'case',$3)`, [T, u, fileId]),
    download: await count('SELECT * FROM dms_file_download($1,$2,$3)', [T, u, fileId]),
    search: await count(
      `SELECT * FROM dms_search_content($1,$2,$3,NULL,'bimat',NULL,NULL,NULL,NULL,20,0)`,
      [T, u, OFF],
    ),
  });
  const grant = (u: string, permission: string) =>
    owner.query(
      `INSERT INTO dms_user_permission_overrides (tenant_id, office_id, user_id, permission, effect, set_by, reason)
       VALUES ($1,$2,$3,$4,'GRANT',$5,'thử')`,
      [T, OFF, u, permission, U.adm],
    );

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

    await owner.query(`INSERT INTO tenants (id, name) VALUES ($1,'A')`, [T]);
    await owner.query(`INSERT INTO offices (id, tenant_id, name) VALUES ($1,$2,'VP A')`, [OFF, T]);
    for (const [br, name] of [
      [BR_A, 'Chi nhánh A'],
      [BR_B, 'Chi nhánh B'],
    ])
      await owner.query(
        `INSERT INTO branches (id, tenant_id, office_id, name) VALUES ($1,$2,$3,$4)`,
        [br, T, OFF, name],
      );
    for (const u of Object.values(U)) {
      await owner.query(`INSERT INTO users (id, tenant_id, external_ref) VALUES ($1,$2,$3)`, [
        u,
        T,
        u,
      ]);
      await owner.query(
        `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,$4)`,
        [T, u, OFF, u === U.adm ? 'ADMIN' : 'THANH_VIEN'],
      );
    }
    for (const [u, br] of [
      [U.creator, BR_A],
      [U.clerk, BR_A],
      [U.otherBranch, BR_B],
    ])
      await owner.query(
        `INSERT INTO dms_branch_access (tenant_id, office_id, user_id, branch_id, granted_by, grant_reason)
         VALUES ($1,$2,$3,$4,$5,'thử')`,
        [T, OFF, u, br, U.adm],
      );
    for (const a of ['read', 'draft', 'confirm', 'add_document', 'download'])
      await grant(U.creator, `vibang.${a}.own`);
    await grant(U.clerk, 'vibang.read.all');
    await grant(U.otherBranch, 'vibang.read.all');
    await grant(U.otherBranch, 'vibang.download.all');

    // Hồ sơ của chi nhánh A, một bản scan đã OCR, đã ghi sổ.
    caseId = (
      await owner.query(
        `INSERT INTO dms_case_files (tenant_id, office_id, domain, title, attributes, created_by, branch_id)
         VALUES ($1,$2,'vibang','Hồ sơ thử','{}',$3,$4) RETURNING id`,
        [T, OFF, U.creator, BR_A],
      )
    ).rows[0].id;
    docId = await op('dms_document_add', [T, U.creator, caseId, 'N-04', 'Vi bằng', true]);
    fileId = await op('dms_file_attach', [
      T,
      U.creator,
      docId,
      'bản scan',
      true,
      'obj/filevis/1',
      'a'.repeat(64),
      'application/pdf',
      1234,
    ]);
    const ocr = await owner.query(
      `INSERT INTO dms_ocr_results (tenant_id, version_id, status, ocr_text, search_text)
       SELECT tenant_id, id, 'DONE', 'bimat', 'bimat' FROM dms_document_versions WHERE tenant_id = $1 AND file_id = $2
       ON CONFLICT (tenant_id, version_id) DO UPDATE SET status = 'DONE', ocr_text = 'bimat', search_text = 'bimat'
       RETURNING id`,
      [T, fileId],
    );
    await owner.query(
      `INSERT INTO dms_ocr_boxes (tenant_id, kind, ocr_id, page, words) VALUES ($1,'case',$2,1,'[]')`,
      [T, ocr.rows[0].id],
    );
    await owner.query(`UPDATE dms_documents SET status = 'RECORDED' WHERE case_id = $1`, [caseId]);
    await owner.query(
      `UPDATE dms_case_files SET status = 'RECORDED', recorded_by = created_by, recorded_at = now() WHERE id = $1`,
      [caseId],
    );
  });

  afterAll(async () => {
    await app?.end();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });

  const none = { total: 0, files: 0, ocrStatus: 0, ocrBoxes: 0, download: 0, search: 0 };
  const all = { total: 1, files: 1, ocrStatus: 1, ocrBoxes: 1, download: 1, search: 1 };

  it('chỉ có "Xem hồ sơ": chỉ biết số lượng tệp', async () => {
    expect(await seen(U.clerk)).toEqual({ ...none, total: 1 });
  });

  it('được tải tệp lên: thấy số lượng tăng và đúng tệp mình tải, không thấy tệp cũ', async () => {
    await grant(U.clerk, 'vibang.add_document.all');
    expect(await seen(U.clerk)).toEqual({ ...none, total: 1 });
    const own = await op('dms_file_attach', [
      T,
      U.clerk,
      docId,
      'bản bổ sung',
      false,
      'obj/filevis/2',
      'b'.repeat(64),
      'application/pdf',
      99,
    ]);
    const listed = await call('SELECT id FROM dms_list_files($1,$2,$3)', [T, U.clerk, docId]);
    expect(listed.map((r) => r.id)).toEqual([own]);
    expect(await seen(U.clerk)).toEqual({ ...none, total: 2, files: 1 });
    expect(await count('SELECT * FROM dms_file_download($1,$2,$3)', [T, U.clerk, own])).toBe(1);
    expect(await count('SELECT * FROM dms_ocr_status($1,$2,$3)', [T, U.clerk, [own, fileId]])).toBe(
      1,
    );
  });

  it('thêm "Tải tệp, in" thì thấy mọi tệp, mở được và tìm được trong scan', async () => {
    await grant(U.clerk, 'vibang.download.all');
    expect(await seen(U.clerk)).toEqual({ ...all, total: 2, files: 2 });
    expect(await seen(U.creator)).toEqual({ ...all, total: 2, files: 2 });
    expect(await seen(U.adm)).toEqual({ ...all, total: 2, files: 2 });
  });

  it('người chi nhánh khác không thấy gì, dù có quyền xem và tải toàn văn phòng', async () => {
    expect(await seen(U.otherBranch)).toEqual(none);
  });

  it('không còn hàm nào kiểm quyền xem hồ sơ mà bỏ chi nhánh', async () => {
    const bad = await owner.query(
      `SELECT p.proname FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
        WHERE ns.nspname = 'public' AND p.prokind = 'f' AND p.proname <> 'dms_case_visible'
          AND pg_get_functiondef(p.oid) ~ 'dms_case_visible\\([^()]*(created_by\\)|NULL)'`,
    );
    expect(bad.rows).toEqual([]);
  });
});
