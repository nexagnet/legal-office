import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// 0176: ngưng / mở lại địa điểm. Ngưng thì không dùng cho việc mới (tạo hồ sơ, cấp thêm, gán hồ sơ, thêm thành viên),
// dữ liệu cũ giữ nguyên và vẫn xem được; thu hồi vẫn làm được; chỉ Admin; có lý do; không ngưng chi nhánh hoạt động cuối.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const MIGRATION = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const DB = `lo_bdeact_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};

describe.skipIf(!ADMIN_URL)('Ngưng / mở lại địa điểm (PostgreSQL)', () => {
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  let owner: pg.Pool;
  let app: pg.Pool;
  const id = () => randomUUID();
  const T = id();
  const OFF = id();
  const B1 = id();
  const B2 = id();
  const U = { admin: id(), a: id(), b: id() };
  let oldCase = '';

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
  const op = async (fn: string, args: unknown[]) =>
    (
      await call(
        `SELECT (r).ok, (r).code, (r).label FROM (SELECT ${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) AS r) q`,
        args,
      )
    )[0] as { ok: boolean; code: string; label: string | null };
  const setActive = (actor: string, branch: string, active: boolean, reason = 'Đóng cửa') =>
    op('ad_branch_set_active', [T, actor, OFF, branch, active, reason]);
  const create = (u: string, branch: string | null = null) =>
    op('dms_case_create_draft', [
      T,
      u,
      OFF,
      'vtden',
      'Hồ sơ thử',
      '{}',
      ...(branch ? [branch] : []),
    ]);
  const mine = async (u: string) =>
    (await call('SELECT branch_id FROM dms_my_branches($1,$2,$3)', [T, u, OFF]))
      .map((r) => r.branch_id as string)
      .sort();
  const branchOf = async (label: string) =>
    (
      await owner.query(
        `SELECT branch_id FROM dms_case_files WHERE tenant_id = $1 AND (case_number = $2 OR id::text = $2)`,
        [T, label],
      )
    ).rows[0]?.branch_id as string | undefined;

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
    await owner.query(
      `INSERT INTO branches (id, tenant_id, office_id, name) VALUES ($1,$3,$4,'Chi nhánh 1'),($2,$3,$4,'Chi nhánh 2')`,
      [B1, B2, T, OFF],
    );
    for (const u of Object.values(U)) {
      await owner.query(`INSERT INTO users (id, tenant_id, external_ref) VALUES ($1,$2,$3)`, [
        u,
        T,
        u,
      ]);
      await owner.query(
        `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,$4)`,
        [T, u, OFF, u === U.admin ? 'ADMIN' : 'THANH_VIEN'],
      );
    }
    const g = await owner.query(
      `INSERT INTO dms_permission_groups (tenant_id, office_id, name) VALUES ($1,$2,'Văn thư') RETURNING id`,
      [T, OFF],
    );
    for (const p of ['read', 'draft', 'confirm'].map((a) => `vtden.${a}.all`))
      await owner.query(
        `INSERT INTO dms_group_permissions (tenant_id, group_id, permission) VALUES ($1,$2,$3)`,
        [T, g.rows[0].id, p],
      );
    for (const u of [U.a, U.b])
      await owner.query(
        `INSERT INTO dms_group_members (tenant_id, group_id, user_id) VALUES ($1,$2,$3)`,
        [T, g.rows[0].id, u],
      );
    // a được cấp cả hai chi nhánh; b chưa được cấp.
    for (const b of [B1, B2])
      await owner.query(
        `INSERT INTO dms_branch_access (tenant_id, office_id, user_id, branch_id, granted_by, grant_reason) VALUES ($1,$2,$3,$4,$5,'Phân công')`,
        [T, OFF, U.a, b, U.admin],
      );
    const old = await create(U.a, B2);
    expect(old.code).toBe('CASE_DRAFT_CREATED');
    oldCase = old.label!;
  });

  afterAll(async () => {
    await app?.end();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });

  it('chỉ Admin, bắt buộc lý do, không có chi nhánh thì báo không thấy', async () => {
    expect((await setActive(U.a, B2, false)).code).toBe('ADMIN_ONLY');
    expect((await setActive(U.admin, B2, false, '  ')).code).toBe('REASON_REQUIRED');
    expect((await setActive(U.admin, id(), false)).code).toBe('BRANCH_NOT_FOUND');
    expect(await mine(U.a)).toEqual([B1, B2].sort());
  });

  it('ngưng chi nhánh 2: không còn để chọn, tạo hồ sơ mới tự vào chi nhánh còn lại, hồ sơ cũ vẫn xem được', async () => {
    expect(await setActive(U.admin, B2, false, 'Đóng cửa tháng 12')).toMatchObject({
      ok: true,
      code: 'BRANCH_DEACTIVATED',
    });
    expect((await setActive(U.admin, B2, false)).code).toBe('NO_CHANGE');
    expect(await mine(U.a)).toEqual([B1]);
    expect((await create(U.a, B2)).code).toBe('BRANCH_INACTIVE');
    const auto = await create(U.a); // trước đó có 2 chi nhánh nên phải chọn; nay chỉ còn 1 -> tự vào
    expect(auto.code).toBe('CASE_DRAFT_CREATED');
    expect(await branchOf(auto.label!)).toBe(B1);
    // Hồ sơ cũ ở chi nhánh đã ngưng vẫn xem được, dữ liệu không đổi.
    const ids = (
      await call('SELECT id FROM dms_list_cases($1,$2,$3,$4,NULL,100,0)', [T, U.a, OFF, 'vtden'])
    ).map((r) => r.id as string);
    expect(ids).toContain(
      (
        await owner.query(`SELECT id FROM dms_case_files WHERE id::text = $1 OR case_number = $1`, [
          oldCase,
        ])
      ).rows[0].id,
    );
    expect(await branchOf(oldCase)).toBe(B2);
    const row = (
      await owner.query(`SELECT inactive_by, inactive_reason FROM branches WHERE id = $1`, [B2])
    ).rows[0];
    expect(row).toMatchObject({ inactive_by: U.admin, inactive_reason: 'Đóng cửa tháng 12' });
  });

  it('không cấp thêm, không gán hồ sơ, không thêm thành viên vào chi nhánh đã ngưng; thu hồi vẫn được', async () => {
    expect((await op('dms_branch_access_set', [T, U.admin, OFF, U.b, B2, true, 'thử'])).code).toBe(
      'BRANCH_INACTIVE',
    );
    expect((await op('dms_cases_assign_branch', [T, U.admin, OFF, [id()], B2])).code).toBe(
      'BRANCH_INACTIVE',
    );
    expect(
      (
        await op('ad_member_add', [
          T,
          U.admin,
          OFF,
          'x@example.test',
          'Người mới',
          'VAN_THU',
          false,
          B2,
          'hash',
          'thêm',
        ])
      ).code,
    ).toBe('BRANCH_INACTIVE');
    expect(
      (
        await call(`SELECT ad_access_check($1,$2,$3,'GRANT_BRANCH',NULL,NULL,$4) AS r`, [
          T,
          OFF,
          U.b,
          B2,
        ])
      )[0].r,
    ).toBe('BRANCH_INACTIVE');
    expect(
      (await op('dms_branch_access_set', [T, U.admin, OFF, U.a, B2, false, 'Đóng cửa'])).code,
    ).toBe('BRANCH_ACCESS_REVOKED');
  });

  it('không ngưng được chi nhánh hoạt động cuối cùng', async () => {
    expect((await setActive(U.admin, B1, false)).code).toBe('BRANCH_LAST_ACTIVE');
  });

  it('hai Admin ngưng cùng lúc hai chi nhánh cuối: chỉ một thành công, văn phòng vẫn còn chi nhánh hoạt động', async () => {
    const first = await app.connect();
    const second = await app.connect();
    const sql = `SELECT (r).code AS code FROM (SELECT ad_branch_set_active($1,$2,$3,$4,false,'song song') AS r) q`;
    const B3 = id();
    const OFF2 = id();
    const B4 = id();
    try {
      await owner.query(`INSERT INTO offices (id, tenant_id, name) VALUES ($1,$2,'VP B')`, [
        OFF2,
        T,
      ]);
      await owner.query(
        `INSERT INTO branches (id, tenant_id, office_id, name) VALUES ($1,$3,$4,'X'),($2,$3,$4,'Y')`,
        [B3, B4, T, OFF2],
      );
      await owner.query(
        `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,'ADMIN')`,
        [T, U.admin, OFF2],
      );
      for (const c of [first, second]) {
        await c.query('BEGIN');
        await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [T]);
      }
      expect((await first.query(sql, [T, U.admin, OFF2, B3])).rows[0].code).toBe(
        'BRANCH_DEACTIVATED',
      );
      const waiting = second.query(sql, [T, U.admin, OFF2, B4]);
      await new Promise((r) => setTimeout(r, 200));
      await first.query('COMMIT');
      expect((await waiting).rows[0].code).toBe('BRANCH_LAST_ACTIVE');
      await second.query('COMMIT');
      const left = await owner.query(
        `SELECT count(*)::int AS n FROM branches WHERE office_id = $1 AND inactive_at IS NULL`,
        [OFF2],
      );
      expect(left.rows[0].n).toBe(1);
    } finally {
      await first.query('ROLLBACK').catch(() => undefined);
      await second.query('ROLLBACK').catch(() => undefined);
      first.release();
      second.release();
    }
  });

  it('mở lại: dùng lại được, có nhật ký ngưng và mở lại kèm lý do', async () => {
    expect((await setActive(U.admin, B2, true, '  ')).code).toBe('REASON_REQUIRED');
    expect(await setActive(U.admin, B2, true, 'Mở lại')).toMatchObject({
      ok: true,
      code: 'BRANCH_REOPENED',
    });
    expect((await setActive(U.admin, B2, true)).code).toBe('NO_CHANGE');
    expect(
      (await op('dms_branch_access_set', [T, U.admin, OFF, U.a, B2, true, 'cấp lại'])).code,
    ).toBe('BRANCH_ACCESS_GRANTED');
    expect(await mine(U.a)).toEqual([B1, B2].sort());
    expect((await create(U.a, B2)).code).toBe('CASE_DRAFT_CREATED');
    const audit = await owner.query(
      `SELECT action, detail->>'reason' AS reason FROM dms_audit_records
        WHERE tenant_id = $1 AND office_id = $2 AND action IN ('ad.branch.deactivate','ad.branch.reopen') ORDER BY id`,
      [T, OFF],
    );
    expect(audit.rows).toEqual([
      { action: 'ad.branch.deactivate', reason: 'Đóng cửa tháng 12' },
      { action: 'ad.branch.reopen', reason: 'Mở lại' },
    ]);
    const row = (await owner.query(`SELECT inactive_at FROM branches WHERE id = $1`, [B2])).rows[0];
    expect(row.inactive_at).toBeNull();
  });

  it('cài đặt văn phòng cho biết chi nhánh nào đã ngưng', async () => {
    await setActive(U.admin, B2, false, 'Tạm đóng');
    const r = await call('SELECT branches FROM of_search_office_settings($1,$2,$3)', [
      T,
      U.admin,
      OFF,
    ]);
    const list = r[0].branches as { id: string; inactive: boolean }[];
    expect(list.find((b) => b.id === B2)?.inactive).toBe(true);
    expect(list.find((b) => b.id === B1)?.inactive).toBe(false);
  });
});
