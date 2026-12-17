import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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

describe.skipIf(!ADMIN_URL)('DMS danh sách: ẩn hồ sơ hủy và sắp xếp theo STT (0166)', () => {
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  let owner: pg.Pool;
  let app: pg.Pool;
  const id = () => randomUUID();
  const T = id();
  const OFF = id();
  const U = id();
  const cases: Record<string, string> = {};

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
  const search = (
    extra: object | null,
    opts: { sort?: string; limit?: number; offset?: number } = {},
  ) =>
    call(
      `SELECT * FROM dms_search_cases($1,$2,$3,'vibang','RECORDED',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,$4,NULL,$5,$6,true,$7::jsonb)`,
      [
        T,
        U,
        OFF,
        opts.sort ?? 'newest',
        opts.limit ?? 200,
        opts.offset ?? 0,
        extra ? JSON.stringify(extra) : null,
      ],
    ) as Promise<{ id: string; total_capped: string }[]>;
  const keys = (rows: { id: string }[]) =>
    rows.map((r) => Object.entries(cases).find(([, v]) => v === r.id)![0]);

  const addCase = async (key: string, number: string | null, at: string, voided = false) => {
    const cid = id();
    cases[key] = cid;
    await owner.query(
      `INSERT INTO dms_case_files (id, tenant_id, office_id, domain, title, attributes, status, created_by, created_at,
                                   recorded_by, recorded_at, case_number)
       VALUES ($1,$2,$3,'vibang',$4,'{}','RECORDED',$5,$6,$5,$6,$7)`,
      [cid, T, OFF, `Hồ sơ ${key}`, U, at, number],
    );
    if (voided)
      await owner.query(
        `INSERT INTO dms_case_voids (tenant_id, case_id, voided_by, reason) VALUES ($1,$2,$3,'thử')`,
        [T, cid, U],
      );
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
    await owner.query(`INSERT INTO tenants (id, name) VALUES ($1,'A')`, [T]);
    await owner.query(`INSERT INTO offices (id, tenant_id, name) VALUES ($1,$2,'VP')`, [OFF, T]);
    await owner.query(
      `INSERT INTO users (id, tenant_id, external_ref, full_name) VALUES ($1,$2,'a@x.invalid','Admin')`,
      [U, T],
    );
    await owner.query(
      `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,'ADMIN')`,
      [T, U, OFF],
    );
    // Ghi sổ không theo thứ tự STT: 010 ghi trước, 002 hủy rồi 002 mới dùng lại số, 009, 100 (để thử sắp theo số chứ không theo chữ).
    await addCase('n010', '010/2026/VB-THV', '2026-03-01T05:00:00Z');
    await addCase('n002_huy', '002/2026/VB-THV', '2026-03-02T05:00:00Z', true);
    await addCase('n009', '009/2026/VB-THV', '2026-03-03T05:00:00Z');
    await addCase('n002', '002/2026/VB-THV', '2026-03-04T05:00:00Z');
    await addCase('n100', '100/2026/VB-THV', '2026-03-05T05:00:00Z');
    await addCase('khong_so', null, '2026-03-06T05:00:00Z');
  }, 120_000);

  afterAll(async () => {
    await app?.end();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });

  it('không có tham số mới thì như cũ: mới ghi sổ trước, có cả hồ sơ hủy', async () => {
    expect(keys(await search(null))).toEqual([
      'khong_so',
      'n100',
      'n002',
      'n009',
      'n002_huy',
      'n010',
    ]);
  });

  it('hide_void bỏ hồ sơ hủy, tổng đếm cũng bỏ', async () => {
    const rows = await search({ hide_void: true });
    expect(keys(rows)).toEqual(['khong_so', 'n100', 'n002', 'n009', 'n010']);
    expect(Number(rows[0]!.total_capped)).toBe(5);
    expect(keys(await search({ hide_void: false }))).toHaveLength(6);
  });

  it('sắp theo STT tăng dần: theo số (không theo chữ), chưa có số xếp cuối', async () => {
    expect(keys(await search({ hide_void: true, order: { k: 'stt', d: 'asc' } }))).toEqual([
      'n002',
      'n009',
      'n010',
      'n100',
      'khong_so',
    ]);
  });

  it('giảm dần (chưa có số vẫn xếp cuối) và phân trang bằng offset giữ đúng thứ tự', async () => {
    const extra = { hide_void: true, order: { k: 'stt', d: 'desc' } };
    expect(keys(await search(extra))).toEqual(['n100', 'n010', 'n009', 'n002', 'khong_so']);
    expect(keys(await search(extra, { limit: 2, offset: 0 }))).toEqual(['n100', 'n010']);
    expect(keys(await search(extra, { limit: 2, offset: 2 }))).toEqual(['n009', 'n002']);
  });

  it('khóa sắp xếp lạ hoặc dạng độc hại bị bỏ qua (thứ tự mặc định)', async () => {
    expect(keys(await search({ order: { k: "stt'; DROP TABLE tenants;--", d: 'asc' } }))).toEqual([
      'khong_so',
      'n100',
      'n002',
      'n009',
      'n002_huy',
      'n010',
    ]);
  });

  it('hồ sơ hủy hiện lại khi sắp theo STT mà không ẩn (hai dòng cùng số)', async () => {
    const r = keys(await search({ order: { k: 'stt', d: 'asc' } }));
    expect(r.slice(0, 2).sort()).toEqual(['n002', 'n002_huy']);
  });
});
