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
const DB = `lo_dmsk_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};

describe.skipIf(!ADMIN_URL)('DMS lọc cột theo điều kiện và sắp xếp theo cột (0168)', () => {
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
  const search = (extra: object) =>
    call(
      `SELECT * FROM dms_search_cases($1,$2,$3,'vibang','RECORDED',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'newest',NULL,200,0,true,$4::jsonb)`,
      [T, U, OFF, JSON.stringify(extra)],
    ) as Promise<{ id: string }[]>;
  const keys = (rows: { id: string }[]) =>
    rows.map((r) => Object.entries(cases).find(([, v]) => v === r.id)![0]);
  const sorted = (rows: { id: string }[]) => keys(rows).sort();
  const cols = (c: object) => search({ cols: c });
  const order = (k: string, d: 'asc' | 'desc') => search({ order: { k, d } });

  /** dd/mm/yyyy theo giờ Việt Nam, lệch `days` ngày so với hôm nay. */
  const vnDay = (days: number): string => {
    const now = new Date(Date.now() + 7 * 3600_000 + days * 86_400_000);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${p(now.getUTCDate())}/${p(now.getUTCMonth() + 1)}/${now.getUTCFullYear()}`;
  };

  const addCase = async (key: string, attrs: object, at: string) => {
    const cid = id();
    cases[key] = cid;
    await owner.query(
      `INSERT INTO dms_case_files (id, tenant_id, office_id, domain, title, attributes, status, created_by, created_at,
                                   recorded_by, recorded_at)
       VALUES ($1,$2,$3,'vibang',$4,$5,'RECORDED',$6,$7,$6,$7)`,
      [cid, T, OFF, `Hồ sơ ${key}`, JSON.stringify(attrs), U, at],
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
    const at = (n: number) => `2026-03-0${n}T05:00:00Z`;
    await addCase('anh', { nguoi: 'Nguyễn Văn Ánh', ngay: 'số 1 ngày 05/03/2026', sl: '5' }, at(1));
    await addCase(
      'binh',
      { nguoi: 'Trần Thị Bình', ngay: 'số 2 ngày 20/04/2026', sl: '12,5' },
      at(2),
    );
    await addCase(
      'dao',
      { nguoi: 'Đào Thị Thanh - Xóm 3', ngay: 'số 3 ngày 01/01/2025', sl: 'abc' },
      at(3),
    );
    await addCase('anh2', { nguoi: 'Nguyễn Văn Anh', sl: '-3' }, at(4));
    await addCase('trong', {}, at(5));
    // Ngày tương đối: hôm nay, và cách đây 400 ngày.
    await addCase('homnay', { nguoi: 'Zed', ngay: `ngày ${vnDay(0)}` }, at(6));
    await addCase('cu', { nguoi: 'Yên', ngay: `ngày ${vnDay(-400)}` }, at(7));
  }, 120_000);

  afterAll(async () => {
    await app?.end();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });

  it('không chứa: phủ định của chứa, ô trống tính là không chứa', async () => {
    expect(sorted(await cols({ nguoi: { nc: 'van anh' } }))).toEqual([
      'binh',
      'cu',
      'dao',
      'homnay',
      'trong',
    ]);
    expect(sorted(await cols({ nguoi: { nc: 'thi' } }))).toEqual([
      'anh',
      'anh2',
      'cu',
      'homnay',
      'trong',
    ]);
    // Chỉ ký hiệu: không tách được từ nào thì không lọc.
    expect(await cols({ nguoi: { nc: '%%' } })).toHaveLength(7);
  });

  it('bằng, bắt đầu bằng, kết thúc bằng: không phân biệt hoa thường và dấu, không lẫn ký tự LIKE', async () => {
    expect(sorted(await cols({ nguoi: { eq: 'nguyen van anh' } }))).toEqual(['anh', 'anh2']);
    expect(sorted(await cols({ nguoi: { eq: 'Nguyễn Văn Anh' } }))).toEqual(['anh', 'anh2']);
    expect(sorted(await cols({ nguoi: { sw: 'tran' } }))).toEqual(['binh']);
    expect(sorted(await cols({ nguoi: { ew: 'xóm 3' } }))).toEqual(['dao']);
    expect(sorted(await cols({ nguoi: { ew: 'anh' } }))).toEqual(['anh', 'anh2']);
    expect(await cols({ nguoi: { sw: '%' } })).toEqual([]);
    expect(await cols({ nguoi: { eq: '_' } })).toEqual([]);
    expect(await cols({ nguoi: { sw: "x'; DROP TABLE tenants;--" } })).toEqual([]);
  });

  it('so sánh số: lớn hơn, nhỏ hơn, trong khoảng; ô không phải số không khớp', async () => {
    expect(sorted(await cols({ sl: { n: { gt: 5 } } }))).toEqual(['binh']);
    expect(sorted(await cols({ sl: { n: { lt: 5 } } }))).toEqual(['anh2']);
    expect(sorted(await cols({ sl: { n: { ge: 5, le: 12.5 } } }))).toEqual(['anh', 'binh']);
    expect(await cols({ sl: { n: { gt: 1000 } } })).toEqual([]);
    expect(sorted(await cols({ sl: { n: { ge: 5, le: 5 } } }))).toEqual(['anh']);
  });

  it('ngày tương đối theo giờ Việt Nam: hôm nay, tuần này, tháng này, năm nay', async () => {
    expect(sorted(await cols({ ngay: { dp: 'today' } }))).toEqual(['homnay']);
    expect(sorted(await cols({ ngay: { dp: 'week' } }))).toEqual(['homnay']);
    expect(sorted(await cols({ ngay: { dp: 'month' } }))).toEqual(['homnay']);
    expect(await cols({ ngay: { dp: 'khong_co' } })).toHaveLength(7);
    // Cách đây 400 ngày không thuộc năm nay (hoặc, nếu rơi cùng năm, vẫn không thuộc hôm nay).
    expect(sorted(await cols({ ngay: { dp: 'today' } }))).not.toContain('cu');
  });

  it('kết hợp điều kiện mới với chọn giá trị và cột khác là AND', async () => {
    expect(sorted(await cols({ nguoi: { sw: 'nguyen' }, sl: { n: { gt: 0 } } }))).toEqual(['anh']);
    expect(
      sorted(await cols({ nguoi: { in: ['Trần Thị Bình'], nul: true }, sl: { n: { gt: 0 } } })),
    ).toEqual(['binh']);
  });

  it('sắp xếp theo cột: chữ (A-Z không phân biệt dấu), ngày, số; ô trống luôn cuối', async () => {
    const text = await order('nguoi', 'asc');
    // Đào xếp theo "dao" (D), Nguyễn Văn Anh trước Nguyễn Văn Ánh chỉ khi bằng nhau sau bỏ dấu (khi đó theo chữ gốc).
    expect(keys(text).slice(0, 4)).toEqual(['dao', 'anh2', 'anh', 'binh']);
    expect(keys(text).slice(-1)).toEqual(['trong']);
    const desc = await order('nguoi', 'desc');
    expect(keys(desc).slice(0, 2)).toEqual(['homnay', 'cu']);
    expect(keys(desc).slice(-1)).toEqual(['trong']);
    const byDay = await order('ngay.d', 'asc');
    expect(keys(byDay).slice(0, 3)).toEqual(['dao', 'cu', 'anh']);
    expect(keys(await order('ngay.d', 'desc')).slice(0, 2)).toEqual(['homnay', 'binh']);
    const byNum = await order('sl.n', 'asc');
    expect(keys(byNum).slice(0, 3)).toEqual(['anh2', 'anh', 'binh']);
    expect(keys(await order('sl.n', 'desc')).slice(0, 3)).toEqual(['binh', 'anh', 'anh2']);
  });

  it('khóa sắp xếp sai hoặc độc hại về thứ tự mặc định, không lỗi', async () => {
    for (const k of ["a'; DROP TABLE tenants;--", 'a b', 'nguoi.x', '', 'a'.repeat(50)])
      expect(await order(k, 'asc')).toHaveLength(7);
  });
});
