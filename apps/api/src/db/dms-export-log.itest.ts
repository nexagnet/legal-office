import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Ghi việc xuất dữ liệu vào Lịch sử hoạt động (0151). PostgreSQL thật, dữ liệu giả lập.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const MIGRATION = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const DB = `lo_dmsx_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};

describe.skipIf(!ADMIN_URL)('Ghi việc xuất dữ liệu (PostgreSQL)', () => {
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  let owner: pg.Pool;
  let app: pg.Pool;
  const id = () => randomUUID();
  const T = id();
  const OFF = id();
  const U = { boss: id(), staff: id(), outsider: id() };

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
  const log = async (
    actor: string,
    kind: string,
    book: string,
    year: number | null,
    format: string,
    rows: number,
    filters: unknown,
  ) =>
    (
      await call(
        `SELECT (r).ok, (r).code FROM (SELECT dms_export_log($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) AS r) q`,
        [T, actor, OFF, kind, book, year, format, rows, JSON.stringify(filters)],
      )
    )[0] as { ok: boolean; code: string };
  const recs = (action: string) =>
    call(
      `SELECT actor_id, target_type, detail FROM dms_audit_records WHERE tenant_id = $1 AND action = $2 ORDER BY id`,
      [T, action],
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
    for (const [k, uid] of Object.entries(U)) {
      await owner.query(`INSERT INTO users (id, tenant_id, external_ref) VALUES ($1,$2,$3)`, [
        uid,
        T,
        uid,
      ]);
      if (k !== 'outsider')
        await owner.query(
          `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,$4)`,
          [T, uid, OFF, k === 'boss' ? 'ADMIN' : 'THANH_VIEN'],
        );
    }
  });

  afterAll(async () => {
    await app?.end();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });

  it('xuất Excel danh sách ghi người xuất, sổ, số dòng và bộ lọc đã dùng', async () => {
    const r = await log(U.staff, 'case_list', 'S-02', null, 'xlsx', 42, {
      year: 2026,
      from: '2026-01-01',
      open: true,
      keyword: true,
      cols: 2,
    });
    expect(r).toMatchObject({ ok: true, code: 'ALLOWED' });
    const rows = await recs('dms.case.export');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor_id: U.staff, target_type: 'export' });
    expect(rows[0].detail).toMatchObject({
      book: 'S-02',
      format: 'xlsx',
      rows: 42,
      filters: { year: 2026, from: '2026-01-01', open: true, keyword: true, cols: 2 },
    });
    // Cũng có ở nhật ký kỹ thuật, tách khỏi "tìm kiếm".
    const tech = await call(
      `SELECT outcome FROM audit_log WHERE tenant_id = $1 AND action = 'dms.case.export'`,
      [T],
    );
    expect(tech).toEqual([{ outcome: 'allow' }]);
  });

  it('xuất sổ CSV/PDF/Word ghi dms.book.export kèm năm và định dạng', async () => {
    expect((await log(U.boss, 'book', 'S-01', 2026, 'pdf', 300, {})).ok).toBe(true);
    expect((await log(U.boss, 'book', 'S-02', 2026, 'docx', 7, {})).ok).toBe(true);
    expect((await log(U.boss, 'book', 'VT-DEN', 2026, 'csv', 5, {})).ok).toBe(true);
    const rows = await recs('dms.book.export');
    expect(rows.map((r) => [r.detail.book, r.detail.year, r.detail.format, r.detail.rows])).toEqual(
      [
        ['S-01', 2026, 'pdf', 300],
        ['S-02', 2026, 'docx', 7],
        ['VT-DEN', 2026, 'csv', 5],
      ],
    );
  });

  it('không lưu từ khóa, tên khách hay khóa lạ trong bộ lọc', async () => {
    await log(U.staff, 'case_list', 'S-04', null, 'xlsx', 1, {
      keyword: 'Nguyễn Văn A 012345678901',
      q: 'Nguyễn Văn A',
      cccd: '012345678901',
      nested: { a: 1 },
      year: 2026,
    });
    const last = (await recs('dms.case.export')).at(-1)!;
    expect(last.detail.filters).toEqual({ year: 2026 });
    expect(JSON.stringify(last.detail)).not.toContain('012345678901');
    expect(JSON.stringify(last.detail)).not.toContain('Nguyễn');
  });

  it('từ chối người ngoài văn phòng, người bị khóa và dữ liệu sai; không ghi gì', async () => {
    const before = (await recs('dms.case.export')).length + (await recs('dms.book.export')).length;
    expect((await log(U.outsider, 'case_list', 'S-02', null, 'xlsx', 1, {})).code).toBe(
      'PERMISSION_DENIED',
    );
    expect((await log(U.staff, 'case_list', 'S-99', null, 'xlsx', 1, {})).code).toBe(
      'INVALID_INPUT',
    );
    expect((await log(U.staff, 'case_list', 'S-02', null, 'exe', 1, {})).code).toBe(
      'INVALID_INPUT',
    );
    expect((await log(U.staff, 'weird', 'S-02', null, 'xlsx', 1, {})).code).toBe('INVALID_INPUT');
    expect((await log(U.staff, 'case_list', 'S-02', null, 'xlsx', -1, {})).code).toBe(
      'INVALID_INPUT',
    );
    await owner.query(
      `UPDATE users SET suspended_at = now(), suspend_reason = 'thử' WHERE id = $1`,
      [U.staff],
    );
    expect((await log(U.staff, 'case_list', 'S-02', null, 'xlsx', 1, {})).code).toBe(
      'PERMISSION_DENIED',
    );
    const after = (await recs('dms.case.export')).length + (await recs('dms.book.export')).length;
    expect(after).toBe(before);
  });

  it('hiện ở Lịch sử hoạt động cho Admin', async () => {
    const rows = await call(
      `SELECT action, target_type FROM dms_activity_list($1,$2,$3,NULL,NULL,50,0)`,
      [T, U.boss, OFF],
    );
    expect(rows.some((r) => r.action === 'dms.case.export' && r.target_type === 'export')).toBe(
      true,
    );
    expect(rows.some((r) => r.action === 'dms.book.export')).toBe(true);
  });
});
