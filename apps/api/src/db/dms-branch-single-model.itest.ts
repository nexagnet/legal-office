import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// 0171: gộp cấp chi nhánh về dms_branch_access. Dựng CSDL đến 0170 (còn branch_grants là nguồn của các hàm theo vai),
// cấp bằng cách cũ, rồi chạy 0171 và kiểm: dữ liệu được chép, mọi hàm đọc dms_branch_access, không ai mất quyền.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const FILES = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort();
const BEFORE = FILES.filter((f) => f < '0171_')
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const MIGRATION_0171 = readFileSync(
  resolve(
    DIR,
    FILES.find((f) => f.startsWith('0171_branch_access_single_model'))!,
  ),
  'utf8',
);
const DB = `lo_bsm_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};

describe.skipIf(!ADMIN_URL)('Gộp cấp chi nhánh về một cách (PostgreSQL)', () => {
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  let owner: pg.Pool;
  let app: pg.Pool;
  const id = () => randomUUID();
  const T = id();
  const OFF = id();
  const B1 = id();
  const B2 = id();
  const U = { adm: id(), clerk: id(), both: id(), plain: id(), later: id() };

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
  const canRead = async (u: string, b: string) =>
    (await call('SELECT of_can_read($1,$2,$3,$4,NULL) AS ok', [T, u, OFF, b]))[0].ok as boolean;
  const ids = async (u: string) =>
    ((await call('SELECT dms_branch_ids($1,$2,$3) AS b', [T, u, OFF])) as { b: string }[])
      .map((r) => r.b)
      .sort();
  const active = async () =>
    (
      await owner.query(
        `SELECT user_id, branch_id, granted_by, grant_reason FROM dms_branch_access
          WHERE tenant_id = $1 AND revoked_at IS NULL ORDER BY user_id, branch_id`,
        [T],
      )
    ).rows as { user_id: string; branch_id: string; granted_by: string; grant_reason: string }[];

  beforeAll(async () => {
    await admin.query(`CREATE DATABASE ${DB}`);
    await admin.query(
      `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'legal_app') THEN CREATE ROLE legal_app LOGIN; END IF; END $$`,
    );
    owner = new pg.Pool({ connectionString: withDb(ADMIN_URL!, DB), max: 2 });
    await owner.query(BEFORE);
    await owner.query('GRANT ALL ON ALL TABLES IN SCHEMA public TO legal_app');
    await owner.query('GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO legal_app');
    const appUrl = new URL(withDb(ADMIN_URL!, DB));
    appUrl.username = 'legal_app';
    appUrl.password = '';
    app = new pg.Pool({ connectionString: appUrl.toString(), max: 4 });

    await owner.query(`INSERT INTO tenants (id, name) VALUES ($1,'A')`, [T]);
    await owner.query(`INSERT INTO offices (id, tenant_id, name) VALUES ($1,$2,'VP A')`, [OFF, T]);
    await owner.query(
      `INSERT INTO branches (id, tenant_id, office_id, name) VALUES ($1,$3,$4,'Chi nhánh 1'),($2,$3,$4,'Chi nhánh 2')`,
      [B1, B2, T, OFF],
    );
    for (const u of Object.values(U))
      await owner.query(`INSERT INTO users (id, tenant_id, external_ref) VALUES ($1,$2,$3)`, [
        u,
        T,
        u,
      ]);
    const mem = async (u: string, role: string) =>
      (
        await owner.query(
          `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,$4) RETURNING id`,
          [T, u, OFF, role],
        )
      ).rows[0].id as string;
    await mem(U.adm, 'ADMIN');
    await mem(U.plain, 'THANH_VIEN');
    await mem(U.later, 'VAN_THU');
    const clerk = await mem(U.clerk, 'VAN_THU');
    const bothA = await mem(U.both, 'VAN_THU');
    const bothB = await mem(U.both, 'KE_TOAN');
    const grant = (m: string, b: string) =>
      owner.query(
        `INSERT INTO branch_grants (tenant_id, membership_id, branch_id) VALUES ($1,$2,$3)`,
        [T, m, b],
      );
    await grant(clerk, B1);
    await grant(bothA, B1);
    await grant(bothA, B2);
    await grant(bothB, B1); // trùng với bothA B1 -> chỉ một dòng mới
  });

  afterAll(async () => {
    await app?.end();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });

  it('trước 0171: cấp cũ là nguồn của hàm theo vai; dms_branch_access trống', async () => {
    expect(await active()).toEqual([]);
    expect(await canRead(U.clerk, B1)).toBe(true);
    expect(await canRead(U.clerk, B2)).toBe(false);
  });

  it('chạy 0171: chép sang cách mới, không ai mất quyền, không trùng, có nhật ký', async () => {
    await owner.query(MIGRATION_0171);
    const rows = await active();
    expect(rows.map((r) => `${r.user_id}:${r.branch_id}`).sort()).toEqual(
      [`${U.clerk}:${B1}`, `${U.both}:${B1}`, `${U.both}:${B2}`].sort(),
    );
    for (const r of rows) {
      expect(r.granted_by).toBe(U.adm);
      expect(r.grant_reason).toBe('Chuyển từ cách cũ (cấp theo vai)');
    }
    const audit = await owner.query(
      `SELECT count(*)::int AS n FROM dms_audit_records
        WHERE tenant_id = $1 AND action = 'ad.branch_access.grant' AND detail->>'by' = 'LEGACY_MIGRATION'`,
      [T],
    );
    expect(audit.rows[0].n).toBe(3);
    // Chạy lại không tạo thêm dòng.
    await owner.query(MIGRATION_0171);
    expect(await active()).toHaveLength(3);
    // Bảng cũ còn nguyên (không xóa dữ liệu đã lưu).
    expect((await owner.query(`SELECT count(*)::int AS n FROM branch_grants`)).rows[0].n).toBe(4);
  });

  it('các hàm theo vai và hàm DMS cùng đọc dms_branch_access', async () => {
    expect(await canRead(U.clerk, B1)).toBe(true);
    expect(await canRead(U.clerk, B2)).toBe(false);
    expect(await canRead(U.both, B2)).toBe(true);
    expect(await canRead(U.later, B1)).toBe(false);
    expect(await ids(U.clerk)).toEqual([B1]);
    expect(await ids(U.both)).toEqual([B1, B2].sort());
    expect(await ids(U.adm)).toEqual([B1, B2].sort()); // Admin thấy mọi chi nhánh
    const check = async (u: string, b: string) =>
      (await call(`SELECT vibang_actor_check($1,$2,$3,$4,'VAN_THU',true) AS r`, [T, u, OFF, b]))[0]
        .r as string | null;
    expect(await check(U.clerk, B1)).toBeNull();
    expect(await check(U.clerk, B2)).toBe('BRANCH_NOT_GRANTED');
    const list = await call('SELECT * FROM dms_branch_access_list($1,$2,$3)', [T, U.adm, OFF]);
    expect(list).toHaveLength(3);
    expect(list.every((r) => r.source === 'DMS')).toBe(true);
    const names = await call('SELECT dms_user_branch_names($1,$2,$3) AS n', [T, U.both, OFF]);
    expect(names[0].n).toBe('Chi nhánh 1, Chi nhánh 2');
    const members = await call('SELECT * FROM of_search_members($1,$2,$3)', [T, U.adm, OFF]);
    expect(members.find((m) => m.user_id === U.clerk)?.branches).toEqual(['Chi nhánh 1']);
  });

  it('thu hồi bên cách mới là mất quyền ngay (không còn nguồn cũ giữ lại)', async () => {
    await owner.query(
      `UPDATE dms_branch_access SET revoked_by = $3, revoked_at = now(), revoke_reason = 'Thử'
        WHERE tenant_id = $1 AND user_id = $2 AND revoked_at IS NULL`,
      [T, U.clerk, U.adm],
    );
    expect(await canRead(U.clerk, B1)).toBe(false);
    expect(await ids(U.clerk)).toEqual([]);
    // Dòng cũ trong branch_grants vẫn còn, nhưng không còn được đọc.
    expect(
      (
        await owner.query(
          `SELECT count(*)::int AS n FROM branch_grants g JOIN memberships m ON m.id = g.membership_id WHERE m.user_id = $1`,
          [U.clerk],
        )
      ).rows[0].n,
    ).toBe(1);
  });

  it('ghi vào branch_grants (mã cũ) thì tự cấp sang cách mới', async () => {
    const m = (await owner.query(`SELECT id FROM memberships WHERE user_id = $1`, [U.later]))
      .rows[0].id as string;
    await owner.query(
      `INSERT INTO branch_grants (tenant_id, membership_id, branch_id) VALUES ($1,$2,$3)`,
      [T, m, B2],
    );
    expect(await canRead(U.later, B2)).toBe(true);
    expect(await ids(U.later)).toEqual([B2]);
  });
});
