import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// DMS (0154): lịch sử hồ sơ có cả bản trình và scan của bản trình, có phân trang. PostgreSQL thật, dữ liệu giả lập.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const MIGRATION = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const DB = `lo_dmsh_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};

describe.skipIf(!ADMIN_URL)('DMS lịch sử hồ sơ đủ và phân trang (PostgreSQL)', () => {
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  let owner: pg.Pool;
  let app: pg.Pool;
  const id = () => randomUUID();
  const T = id();
  const OFF = id();
  const U = { boss: id(), stranger: id() };
  let caseA = '';
  let caseB = '';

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
  const mkCase = async (title: string) =>
    (
      await call(
        `SELECT (r).label FROM (SELECT dms_case_create_draft($1,$2,$3,'vibang',$4,'{}') AS r) q`,
        [T, U.boss, OFF, title],
      )
    )[0].label as string;
  const history = (user: string, c: string, limit?: number, offset?: number) =>
    call(
      limit === undefined
        ? 'SELECT action, target_type, total FROM dms_case_history($1,$2,$3)'
        : 'SELECT action, target_type, total FROM dms_case_history($1,$2,$3,$4,$5)',
      limit === undefined ? [T, user, c] : [T, user, c, limit, offset ?? 0],
    ) as Promise<{ action: string; target_type: string; total: string }[]>;
  const rec = (action: string, type: string, target: string) =>
    owner.query(`SELECT dms_audit_rec($1,$2,$3,$4,$5,$6,'{}')`, [
      T,
      OFF,
      U.boss,
      action,
      type,
      target,
    ]);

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
    for (const [name, uid] of Object.entries(U)) {
      await owner.query(`INSERT INTO users (id, tenant_id, external_ref) VALUES ($1,$2,$3)`, [
        uid,
        T,
        uid,
      ]);
      await owner.query(
        `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,$4)`,
        [T, uid, OFF, name === 'boss' ? 'ADMIN' : 'THANH_VIEN'],
      );
    }
    caseA = await mkCase('Hồ sơ A');
    caseB = await mkCase('Hồ sơ B');
    // Bản trình gắn với hồ sơ A (kèm 1 scan) và bản trình gắn với hồ sơ B.
    const sub = async (c: string, title: string) =>
      (
        await owner.query(
          `INSERT INTO dms_submissions (tenant_id, office_id, title, case_id, submitted_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [T, OFF, title, c, U.boss],
        )
      ).rows[0].id as string;
    const subA = await sub(caseA, 'Trình A');
    const subB = await sub(caseB, 'Trình B');
    const fileA = (
      await owner.query(
        `INSERT INTO dms_submission_files (tenant_id, submission_id, label, object_key, sha256, mime, size_bytes, created_by)
         VALUES ($1,$2,'scan','k-a',$3,'application/pdf',5,$4) RETURNING id`,
        [T, subA, 'b'.repeat(64), U.boss],
      )
    ).rows[0].id as string;
    const fileB = (
      await owner.query(
        `INSERT INTO dms_submission_files (tenant_id, submission_id, label, object_key, sha256, mime, size_bytes, created_by)
         VALUES ($1,$2,'scan','k-b',$3,'application/pdf',5,$4) RETURNING id`,
        [T, subB, 'c'.repeat(64), U.boss],
      )
    ).rows[0].id as string;
    await rec('dms.submission.create', 'submission', subA);
    await rec('dms.submission.add_files', 'submission', subA);
    await rec('dms.submission.download', 'submission_file', fileA);
    await rec('dms.submission.decide', 'submission', subA);
    await rec('dms.submission.create', 'submission', subB);
    await rec('dms.submission.download', 'submission_file', fileB);
  });

  afterAll(async () => {
    await app?.end();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });

  it('có cả việc trên bản trình và scan của bản trình thuộc hồ sơ, không lẫn hồ sơ khác', async () => {
    const a = await history(U.boss, caseA);
    const actions = a.map((r) => `${r.target_type}:${r.action}`);
    expect(actions).toEqual(
      expect.arrayContaining([
        'case:dms.case.create_draft',
        'submission:dms.submission.create',
        'submission:dms.submission.add_files',
        'submission_file:dms.submission.download',
        'submission:dms.submission.decide',
      ]),
    );
    expect(a.filter((r) => r.action === 'dms.submission.create')).toHaveLength(1);
    expect(a.filter((r) => r.action === 'dms.submission.download')).toHaveLength(1);
    const b = await history(U.boss, caseB);
    expect(b.filter((r) => r.action === 'dms.submission.create')).toHaveLength(1);
    expect(b.map((r) => r.action)).not.toContain('dms.submission.decide');
  });

  it('phân trang: limit/offset và total là tổng số dòng', async () => {
    const all = await history(U.boss, caseA);
    expect(all.length).toBeGreaterThanOrEqual(5);
    expect(Number(all[0]!.total)).toBe(all.length);
    const first = await history(U.boss, caseA, 2, 0);
    const second = await history(U.boss, caseA, 2, 2);
    expect(first).toHaveLength(2);
    expect(Number(first[0]!.total)).toBe(all.length);
    expect(first.map((r) => r.action)).toEqual(all.slice(0, 2).map((r) => r.action));
    expect(second.map((r) => r.action)).toEqual(all.slice(2, 4).map((r) => r.action));
    expect(await history(U.boss, caseA, 5, 1000)).toEqual([]);
  });

  it('không có hơn 500 dòng bị cắt: hồ sơ nhiều việc đọc được hết bằng nhiều trang', async () => {
    const c = await mkCase('Hồ sơ nhiều việc');
    await owner.query(
      `INSERT INTO dms_audit_records (tenant_id, office_id, actor_id, action, target_type, target_id, detail)
       SELECT $1,$2,$3,'dms.file.download','case',$4,'{}' FROM generate_series(1, 650)`,
      [T, OFF, U.boss, c],
    );
    const p1 = await history(U.boss, c, 200, 0);
    const p4 = await history(U.boss, c, 200, 600);
    expect(Number(p1[0]!.total)).toBe(651);
    expect(p1).toHaveLength(200);
    expect(p4).toHaveLength(51);
  });

  it('người không xem được hồ sơ nhận rỗng', async () => {
    expect(await history(U.stranger, caseA)).toEqual([]);
    expect(await history(U.stranger, caseA, 10, 0)).toEqual([]);
    expect(await history(U.boss, id())).toEqual([]);
  });
});
