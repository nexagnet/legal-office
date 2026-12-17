import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// 0170: bỏ bước duyệt gắn THV. Dựng CSDL đến 0169 (còn công tắc và hàng chờ), tạo yêu cầu chờ bằng đường cũ, rồi chạy 0170.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const FILES = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort();
const BEFORE = FILES.filter((f) => f < '0170_')
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const MIGRATION_0170 = readFileSync(
  resolve(
    DIR,
    FILES.find((f) => f.startsWith('0170_dms_thv_assign_no_approval'))!,
  ),
  'utf8',
);
const DB = `lo_thvna_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};

describe.skipIf(!ADMIN_URL)('Bỏ bước duyệt gắn THV: chuyển yêu cầu chờ (PostgreSQL)', () => {
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  let owner: pg.Pool;
  let app: pg.Pool;
  const id = () => randomUUID();
  const T = id();
  const OFF = id();
  const U = { adm: id(), clerk: id(), thv1: id(), thv2: id(), thvExpired: id() };
  let pendingValid = '';
  let pendingValid2 = '';
  let pendingExpired = '';
  let rejected = '';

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
  const mkCase = async () =>
    (
      await op('dms_case_create_draft', [
        T,
        U.clerk,
        OFF,
        'vibang',
        'Hồ sơ thử',
        JSON.stringify({ nguoi_yeu_cau: 'A' }),
      ])
    ).label!;
  const canGet = async (u: string, c: string) =>
    (await call('SELECT * FROM dms_get_case($1,$2,$3)', [T, u, c])).length > 0;
  const rowsOf = async (c: string) =>
    (
      await owner.query(
        `SELECT status, decided_by, decision_note FROM dms_case_thv WHERE tenant_id = $1 AND case_id = $2 ORDER BY assigned_at, id`,
        [T, c],
      )
    ).rows as { status: string; decided_by: string | null; decision_note: string | null }[];
  const inbox = async (u: string) =>
    (
      await owner.query(
        `SELECT kind FROM app_notifications WHERE tenant_id = $1 AND user_id = $2 ORDER BY created_at, id`,
        [T, u],
      )
    ).rows.map((r) => r.kind as string);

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
    const g = await owner.query(
      `INSERT INTO dms_permission_groups (tenant_id, office_id, name) VALUES ($1,$2,'Văn thư') RETURNING id`,
      [T, OFF],
    );
    for (const p of [
      'vibang.read.own',
      'vibang.draft.own',
      'vibang.confirm.own',
      'vibang.add_document.own',
      'dms.thv.assign',
    ])
      await owner.query(
        `INSERT INTO dms_group_permissions (tenant_id, group_id, permission) VALUES ($1,$2,$3)`,
        [T, g.rows[0].id, p],
      );
    await owner.query(
      `INSERT INTO dms_group_members (tenant_id, group_id, user_id) VALUES ($1,$2,$3)`,
      [T, g.rows[0].id, U.clerk],
    );
    const card = (u: string, no: string, name: string, to: string | null = null) =>
      owner.query(
        `INSERT INTO of_thv_cards (tenant_id, office_id, user_id, full_name, card_no, updated_by, effective_to)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [T, OFF, u, name, no, U.adm, to],
      );
    await card(U.thv1, '01.THV', 'Nguyễn Văn Một');
    await card(U.thv2, '02.THV', 'Trần Thị Hai');
    await card(U.thvExpired, '03.THV', 'Lê Hết Hạn');

    // Đường cũ (công tắc mặc định Cấp tay): ba yêu cầu chờ và một yêu cầu đã bị từ chối.
    pendingValid = await mkCase();
    pendingValid2 = await mkCase();
    pendingExpired = await mkCase();
    rejected = await mkCase();
    for (const [c, thv] of [
      [pendingValid, U.thv1],
      [pendingValid2, U.thv2],
      [pendingExpired, U.thvExpired],
      [rejected, U.thv2],
    ] as const)
      expect(await op('dms_thv_assign', [T, U.clerk, c, thv, true, null])).toMatchObject({
        ok: true,
        code: 'CASE_THV_PENDING',
      });
    const row = (
      await call('SELECT * FROM dms_thv_assign_queue($1,$2,$3,$4)', [T, U.adm, OFF, 'PENDING'])
    ).find((r) => r.case_id === rejected);
    expect(
      await op('dms_thv_assign_decide', [T, U.adm, [row.id], false, 'Không phải THV của vụ này']),
    ).toMatchObject({ ok: true, code: 'THV_ASSIGN_REJECTED' });
    await owner.query(`UPDATE of_thv_cards SET effective_to = '2020-01-01' WHERE user_id = $1`, [
      U.thvExpired,
    ]);
  });

  afterAll(async () => {
    await app?.end();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });

  it('trước 0170: yêu cầu chờ thì THV chưa xem được', async () => {
    expect(await canGet(U.thv1, pendingValid)).toBe(false);
    expect((await rowsOf(pendingValid))[0]).toMatchObject({ status: 'PENDING' });
  });

  it('chạy 0170: yêu cầu chờ thành đã cấp, THV có quyền ngay và được báo; lịch sử còn nguyên', async () => {
    await owner.query(MIGRATION_0170);

    expect(await rowsOf(pendingValid)).toEqual([
      {
        status: 'ACTIVE',
        decided_by: U.clerk,
        decision_note: 'Chuyển thành đã cấp khi bỏ bước duyệt gắn THV',
      },
    ]);
    expect(await canGet(U.thv1, pendingValid)).toBe(true);
    expect(await canGet(U.thv2, pendingValid2)).toBe(true);
    expect(await canGet(U.thv2, pendingValid)).toBe(false);

    // THV còn hợp lệ được báo một lần; THV đã hết thẻ không được báo nhưng vào danh sách cần chuyển.
    expect((await inbox(U.thv1)).filter((k) => k === 'case.thv_assigned')).toHaveLength(1);
    expect((await inbox(U.thvExpired)).filter((k) => k === 'case.thv_assigned')).toHaveLength(0);
    const stale = await call('SELECT * FROM dms_thv_assign_stale($1,$2,$3)', [T, U.adm, OFF]);
    expect(stale.map((r) => r.case_id)).toContain(pendingExpired);

    // Yêu cầu đã bị từ chối vẫn là lịch sử, không bị đụng tới.
    expect(await rowsOf(rejected)).toEqual([
      { status: 'REJECTED', decided_by: U.adm, decision_note: 'Không phải THV của vụ này' },
    ]);

    // Nhật ký: có dòng chuyển cho từng yêu cầu chờ, và nhật ký đổi công tắc / duyệt cũ không mất.
    const audit = await owner.query(
      `SELECT target_id FROM dms_audit_records WHERE tenant_id = $1 AND action = 'dms.thv.assign' AND detail->>'by' = 'NO_APPROVAL_MIGRATION'`,
      [T],
    );
    expect(audit.rows.map((r) => r.target_id).sort()).toEqual(
      [pendingValid, pendingValid2, pendingExpired].sort(),
    );
    const old = await owner.query(
      `SELECT count(*)::int AS n FROM dms_audit_records WHERE tenant_id = $1 AND action = 'dms.thv.assign_decide'`,
      [T],
    );
    expect(old.rows[0].n).toBeGreaterThan(0);
    const fns = await owner.query(
      `SELECT proname FROM pg_proc WHERE proname IN ('dms_thv_assign_mode_get','dms_thv_assign_mode_set','dms_thv_assign_mode_of','dms_thv_assign_decide','dms_thv_assign_queue')`,
    );
    expect(fns.rows).toEqual([]);
    // Bảng lịch sử công tắc vẫn còn.
    await owner.query(`SELECT 1 FROM dms_thv_assign_mode LIMIT 1`);
  });

  it('sau 0170: gắn THV là có quyền ngay; đổi THV thu quyền cũ; một hồ sơ chỉ một THV mở', async () => {
    const c = await mkCase();
    expect(await op('dms_thv_assign', [T, U.clerk, c, U.thv1, true, null])).toMatchObject({
      ok: true,
      code: 'CASE_THV_ASSIGNED',
    });
    expect(await canGet(U.thv1, c)).toBe(true);
    expect(await op('dms_thv_assign', [T, U.clerk, c, U.thv2, true, null])).toMatchObject({
      ok: true,
    });
    expect(await canGet(U.thv1, c)).toBe(false);
    expect(await canGet(U.thv2, c)).toBe(true);
    const open = await owner.query(
      `SELECT count(*)::int AS n FROM dms_case_thv WHERE tenant_id = $1 AND case_id = $2 AND status = 'ACTIVE'`,
      [T, c],
    );
    expect(open.rows[0].n).toBe(1);
  });
});
