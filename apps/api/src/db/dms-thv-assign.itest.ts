import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// 0161: THV phụ trách hồ sơ (văn thư tạo hộ). PostgreSQL thật, dữ liệu giả lập.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const MIGRATION = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const DB = `lo_thva_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};

describe.skipIf(!ADMIN_URL)('Gắn THV phụ trách hồ sơ (PostgreSQL)', () => {
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  let owner: pg.Pool;
  let app: pg.Pool;
  const id = () => randomUUID();
  const T = id();
  const OFF = id();
  const U = {
    adm: id(),
    clerk: id(),
    other: id(),
    thv1: id(),
    thv2: id(),
    thvExpired: id(),
    noCard: id(),
  };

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
  const mkCase = async (domain = 'vibang') =>
    (
      await op('dms_case_create_draft', [
        T,
        U.clerk,
        OFF,
        domain,
        'Hồ sơ thử',
        JSON.stringify({ nguoi_yeu_cau: 'A' }),
      ])
    ).label!;
  const assign = (actor: string, c: string, thv: string | null, ack = true, reason?: string) =>
    op('dms_thv_assign', [T, actor, c, thv, ack, reason ?? null]);
  const setMode = (mode: 'AUTO' | 'MANUAL') =>
    op('dms_thv_assign_mode_set', [T, U.adm, OFF, mode, 'đổi chế độ thử']);
  const canGet = async (u: string, c: string) =>
    (await call('SELECT * FROM dms_get_case($1,$2,$3)', [T, u, c])).length > 0;
  const openRow = async (c: string) =>
    (
      await owner.query(
        `SELECT thv_user_id, status FROM dms_case_thv WHERE tenant_id = $1 AND case_id = $2 AND status IN ('PENDING','ACTIVE')`,
        [T, c],
      )
    ).rows as { thv_user_id: string; status: string }[];
  const inbox = async (u: string) =>
    (
      await owner.query(
        `SELECT kind, title FROM app_notifications WHERE tenant_id = $1 AND user_id = $2 ORDER BY created_at, id`,
        [T, u],
      )
    ).rows as { kind: string; title: string }[];
  let keySeq = 0;
  const addScan = async (u: string, c: string) => {
    const doc = await op('dms_document_add', [T, u, c, 'N-04', 'Bản scan THV', true]);
    if (!doc.ok) return doc;
    return op('dms_file_attach', [
      T,
      u,
      doc.label,
      'bản scan',
      true,
      `obj/thva/${++keySeq}`,
      'a'.repeat(64),
      'application/pdf',
      1234,
    ]);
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
    // Văn thư: tạo nháp, ghi sổ và thêm tài liệu của hồ sơ mình tạo, có quyền gắn THV. "other" chỉ nhập liệu, KHÔNG có quyền gắn THV.
    const mkGroup = async (name: string, perms: string[], members: string[]) => {
      const g = await owner.query(
        `INSERT INTO dms_permission_groups (tenant_id, office_id, name) VALUES ($1,$2,$3) RETURNING id`,
        [T, OFF, name],
      );
      for (const p of perms)
        await owner.query(
          `INSERT INTO dms_group_permissions (tenant_id, group_id, permission) VALUES ($1,$2,$3)`,
          [T, g.rows[0].id, p],
        );
      for (const m of members)
        await owner.query(
          `INSERT INTO dms_group_members (tenant_id, group_id, user_id) VALUES ($1,$2,$3)`,
          [T, g.rows[0].id, m],
        );
    };
    const base = ['read', 'draft', 'confirm', 'add_document'].map((a) => `vibang.${a}.own`);
    await mkGroup('Văn thư', [...base, 'dms.thv.assign'], [U.clerk]);
    await mkGroup('Nhập liệu', base, [U.other]);
    const card = (u: string, no: string, name: string, to: string | null = null) =>
      owner.query(
        `INSERT INTO of_thv_cards (tenant_id, office_id, user_id, full_name, card_no, updated_by, effective_to)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [T, OFF, u, name, no, U.adm, to],
      );
    await card(U.thv1, '01.THV', 'Nguyễn Văn Một');
    await card(U.thv2, '02.THV', 'Trần Thị Hai');
    await card(U.thvExpired, '03.THV', 'Lê Hết Hạn', '2020-01-01');
  });

  afterAll(async () => {
    await app?.end();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });

  it('danh sách chọn chỉ có THV có thẻ còn hiệu lực', async () => {
    const rows = await call('SELECT * FROM dms_list_thv_options($1,$2)', [T, U.clerk]);
    const ids = rows.map((r) => r.user_id);
    expect(ids).toContain(U.thv1);
    expect(ids).toContain(U.thv2);
    expect(ids).not.toContain(U.thvExpired);
    expect(ids).not.toContain(U.noCard);
    expect(rows.find((r) => r.user_id === U.thv1).ledger_text).toBe(
      'Nguyễn Văn Một (số thẻ: 01.THV)',
    );
  });

  it('mặc định Cấp tay: gắn THV thì chờ Admin, THV chưa xem được; Admin được báo', async () => {
    expect(
      (await call('SELECT * FROM dms_thv_assign_mode_get($1,$2,$3)', [T, U.clerk, OFF]))[0].mode,
    ).toBe('MANUAL');
    const c = await mkCase();
    expect(await assign(U.clerk, c, U.thv1, false)).toMatchObject({
      ok: false,
      code: 'ACK_REQUIRED',
    });
    expect(await assign(U.clerk, c, U.thv1)).toMatchObject({ ok: true, code: 'CASE_THV_PENDING' });
    expect(await openRow(c)).toEqual([{ thv_user_id: U.thv1, status: 'PENDING' }]);
    expect(await canGet(U.thv1, c)).toBe(false);
    expect((await inbox(U.adm)).some((n) => n.kind === 'case.thv_pending')).toBe(true);
    const mails = await owner.query(
      `SELECT 1 FROM mail_outbox WHERE tenant_id = $1 AND user_id = $2 AND kind = 'case.thv_pending'`,
      [T, U.adm],
    );
    expect(mails.rowCount).toBeGreaterThan(0);
  });

  it('Admin duyệt thì THV xem, tải, thêm bản scan, sửa nháp; không ghi sổ/hủy được', async () => {
    const c = await mkCase();
    await assign(U.clerk, c, U.thv1);
    const q = await call('SELECT * FROM dms_thv_assign_queue($1,$2,$3,$4)', [
      T,
      U.adm,
      OFF,
      'PENDING',
    ]);
    const row = q.find((r) => r.case_id === c);
    expect(row).toBeTruthy();
    // Người không phải Admin không duyệt được.
    expect(await op('dms_thv_assign_decide', [T, U.clerk, [row.id], true, null])).toMatchObject({
      ok: false,
      code: 'ADMIN_ONLY',
    });
    expect(await op('dms_thv_assign_decide', [T, U.adm, [row.id], true, null])).toMatchObject({
      ok: true,
      code: 'THV_ASSIGN_APPROVED',
      label: '1:0',
    });
    expect(await canGet(U.thv1, c)).toBe(true);
    expect((await call('SELECT * FROM dms_list_documents($1,$2,$3)', [T, U.thv1, c])).length).toBe(
      0,
    );
    expect((await addScan(U.thv1, c)).ok).toBe(true);
    expect(
      (await op('dms_case_update_draft', [T, U.thv1, c, 'Sửa tiêu đề', JSON.stringify({ a: 1 })]))
        .ok,
    ).toBe(true);
    // Những việc khác không thuộc quyền THV phụ trách.
    expect((await op('dms_case_record', [T, U.thv1, c])).ok).toBe(false);
    expect((await op('dms_case_cancel_draft', [T, U.thv1, c, 'x'])).ok).toBe(false);
    // THV khác không thấy.
    expect(await canGet(U.thv2, c)).toBe(false);
    // Người tạo và THV đều được báo.
    expect((await inbox(U.thv1)).some((n) => n.kind === 'case.thv_assigned')).toBe(true);
    expect((await inbox(U.clerk)).some((n) => n.kind === 'case.thv_approved')).toBe(true);
  });

  it('từ chối phải có lý do; người tạo được báo; THV không xem được', async () => {
    const c = await mkCase();
    await assign(U.clerk, c, U.thv2);
    const row = (
      await call('SELECT * FROM dms_thv_assign_queue($1,$2,$3,$4)', [T, U.adm, OFF, 'PENDING'])
    ).find((r) => r.case_id === c);
    expect(await op('dms_thv_assign_decide', [T, U.adm, [row.id], false, '  '])).toMatchObject({
      ok: false,
      code: 'REASON_REQUIRED',
    });
    expect(
      await op('dms_thv_assign_decide', [T, U.adm, [row.id], false, 'Không phải THV của vụ này']),
    ).toMatchObject({ ok: true, code: 'THV_ASSIGN_REJECTED' });
    expect(await canGet(U.thv2, c)).toBe(false);
    expect(await openRow(c)).toEqual([]);
    expect(
      (await inbox(U.clerk)).some(
        (n) => n.kind === 'case.thv_rejected' && n.title.includes('không được duyệt'),
      ),
    ).toBe(true);
  });

  it('công tắc Tự động: có quyền ngay, không qua duyệt; đổi công tắc phải có lý do và ghi lịch sử', async () => {
    expect(await op('dms_thv_assign_mode_set', [T, U.clerk, OFF, 'AUTO', 'thử'])).toMatchObject({
      ok: false,
    });
    expect(await op('dms_thv_assign_mode_set', [T, U.adm, OFF, 'AUTO', ' '])).toMatchObject({
      ok: false,
    });
    expect(await setMode('AUTO')).toMatchObject({ ok: true, code: 'THV_ASSIGN_AUTO' });
    const c = await mkCase();
    expect(await assign(U.clerk, c, U.thv1)).toMatchObject({ ok: true, code: 'CASE_THV_ASSIGNED' });
    expect(await canGet(U.thv1, c)).toBe(true);
    const modes = await owner.query(
      `SELECT mode FROM dms_thv_assign_mode WHERE tenant_id = $1 ORDER BY id`,
      [T],
    );
    expect(modes.rows.map((r) => r.mode)).toContain('AUTO');
    await setMode('MANUAL');
  });

  it('đổi THV thu quyền THV cũ ngay; gỡ THV thu quyền; một hồ sơ chỉ một THV mở', async () => {
    await setMode('AUTO');
    const c = await mkCase();
    await assign(U.clerk, c, U.thv1);
    expect(await canGet(U.thv1, c)).toBe(true);
    expect(await assign(U.clerk, c, U.thv1)).toMatchObject({ ok: false, code: 'NO_CHANGE' });
    expect(await assign(U.clerk, c, U.thv2)).toMatchObject({ ok: true });
    expect(await canGet(U.thv1, c)).toBe(false);
    expect(await canGet(U.thv2, c)).toBe(true);
    expect(await openRow(c)).toEqual([{ thv_user_id: U.thv2, status: 'ACTIVE' }]);
    expect((await inbox(U.thv1)).some((n) => n.kind === 'case.thv_removed')).toBe(true);
    expect(await assign(U.clerk, c, null)).toMatchObject({ ok: true, code: 'CASE_THV_REMOVED' });
    expect(await canGet(U.thv2, c)).toBe(false);
    expect(await assign(U.clerk, c, null)).toMatchObject({ ok: false, code: 'NO_CHANGE' });
    const hist = await owner.query(
      `SELECT status FROM dms_case_thv WHERE tenant_id = $1 AND case_id = $2 ORDER BY assigned_at, id`,
      [T, c],
    );
    expect(hist.rows.map((r) => r.status)).toEqual(['REPLACED', 'REVOKED']);
    await setMode('MANUAL');
  });

  it('từ chối đúng chỗ: không có quyền gắn, người khác tạo, THV hết hạn/chưa có thẻ', async () => {
    const c = await mkCase();
    expect(await assign(U.other, c, U.thv1)).toMatchObject({ ok: false });
    const mine = (await op('dms_case_create_draft', [T, U.other, OFF, 'vibang', 'Của other', '{}']))
      .label!;
    expect(await assign(U.other, mine, U.thv1)).toMatchObject({
      ok: false,
      code: 'PERMISSION_DENIED',
    });
    expect(await assign(U.clerk, mine, U.thv1)).toMatchObject({ ok: false });
    expect(await assign(U.clerk, c, U.thvExpired)).toMatchObject({
      ok: false,
      code: 'THV_NOT_AVAILABLE',
    });
    expect(await assign(U.clerk, c, U.noCard)).toMatchObject({
      ok: false,
      code: 'THV_NOT_AVAILABLE',
    });
  });

  it('Admin gắn được cho nháp của người khác (có quyền ngay) dù không xem được nháp đó', async () => {
    const c = await mkCase();
    expect(await canGet(U.adm, c)).toBe(false);
    expect(await assign(U.adm, c, U.thv2)).toMatchObject({ ok: true, code: 'CASE_THV_ASSIGNED' });
    expect(await canGet(U.thv2, c)).toBe(true);
  });

  it('sau ghi sổ: văn thư không đổi được; Admin đổi phải có lý do; THV vẫn thêm bản scan; ghi sổ vẫn bất biến', async () => {
    await setMode('AUTO');
    const c = await mkCase();
    await assign(U.clerk, c, U.thv1);
    expect((await op('dms_case_record', [T, U.clerk, c])).ok).toBe(true);
    expect(await assign(U.clerk, c, U.thv2)).toMatchObject({ ok: false, code: 'ADMIN_ONLY' });
    expect(await assign(U.adm, c, U.thv2)).toMatchObject({ ok: false, code: 'REASON_REQUIRED' });
    expect(await canGet(U.thv1, c)).toBe(true);
    expect((await addScan(U.thv1, c)).ok).toBe(true);
    expect(await assign(U.adm, c, U.thv2, true, 'THV cũ đi vắng')).toMatchObject({ ok: true });
    expect(await canGet(U.thv1, c)).toBe(false);
    expect(await canGet(U.thv2, c)).toBe(true);
    const d = await owner.query(
      `SELECT detail FROM dms_audit_records WHERE tenant_id = $1 AND action = 'dms.thv.assign' AND target_id = $2 ORDER BY id DESC LIMIT 1`,
      [T, c],
    );
    expect(d.rows[0].detail).toMatchObject({
      thv_user_id: U.thv2,
      replaced_thv: U.thv1,
      reason: 'THV cũ đi vắng',
    });
    await setMode('MANUAL');
  });

  it('THV hết hiệu lực: hồ sơ hiện ở danh sách cần chuyển; Admin chuyển hàng loạt cho nháp, bỏ qua hồ sơ đã ghi sổ', async () => {
    await setMode('AUTO');
    await owner.query(`UPDATE of_thv_cards SET effective_to = NULL WHERE user_id = $1`, [
      U.thvExpired,
    ]);
    const draft = await mkCase();
    const recorded = await mkCase();
    await assign(U.clerk, draft, U.thvExpired);
    await assign(U.clerk, recorded, U.thvExpired);
    expect((await op('dms_case_record', [T, U.clerk, recorded])).ok).toBe(true);
    await owner.query(`UPDATE of_thv_cards SET effective_to = '2020-01-01' WHERE user_id = $1`, [
      U.thvExpired,
    ]);
    const stale = await call('SELECT * FROM dms_thv_assign_stale($1,$2,$3)', [T, U.adm, OFF]);
    expect(stale.map((r) => r.case_id)).toEqual(expect.arrayContaining([draft, recorded]));
    expect(await call('SELECT * FROM dms_thv_assign_stale($1,$2,$3)', [T, U.clerk, OFF])).toEqual(
      [],
    );
    const r = await op('dms_thv_assign_bulk', [
      T,
      U.adm,
      OFF,
      [draft, recorded],
      U.thv1,
      'chuyển hàng loạt',
    ]);
    expect(r).toMatchObject({ ok: true, label: '1:1' });
    expect((await openRow(draft))[0]?.thv_user_id).toBe(U.thv1);
    expect((await openRow(recorded))[0]?.thv_user_id).toBe(U.thvExpired);
    expect(await op('dms_thv_assign_bulk', [T, U.clerk, OFF, [draft], U.thv1, null])).toMatchObject(
      { ok: false, code: 'ADMIN_ONLY' },
    );
    await setMode('MANUAL');
  });

  it('hồ sơ nháp chưa có THV: gợi ý ghép theo số thẻ trong chữ cột THV', async () => {
    const c = (
      await op('dms_case_create_draft', [
        T,
        U.clerk,
        OFF,
        'vibang',
        'Hồ sơ cũ',
        JSON.stringify({ thua_hanh_vien: 'Trần Thị Hai (số thẻ: 02.THV)' }),
      ])
    ).label!;
    const rows = await call('SELECT * FROM dms_thv_assign_unassigned($1,$2,$3)', [T, U.adm, OFF]);
    const row = rows.find((r) => r.case_id === c);
    expect(row).toMatchObject({ suggested_thv: U.thv2 });
    expect(
      await call('SELECT * FROM dms_thv_assign_unassigned($1,$2,$3)', [T, U.clerk, OFF]),
    ).toEqual([]);
    await setMode('MANUAL');
    expect(await op('dms_thv_assign_bulk', [T, U.adm, OFF, [c], U.thv2, null])).toMatchObject({
      ok: true,
      label: '1:0',
    });
    const after = await call('SELECT * FROM dms_thv_assign_unassigned($1,$2,$3)', [T, U.adm, OFF]);
    expect(after.find((r) => r.case_id === c)).toBeUndefined();
  });

  it('THV bị tạm khóa hoặc nghỉ việc: mất quyền xem ngay, hồ sơ vào danh sách cần chuyển, không chọn được nữa; mở lại thì có lại', async () => {
    await setMode('AUTO');
    const c = await mkCase();
    expect(await assign(U.clerk, c, U.thv1)).toMatchObject({ ok: true });
    expect(await canGet(U.thv1, c)).toBe(true);
    const staleOf = async () =>
      (await call('SELECT * FROM dms_thv_assign_stale($1,$2,$3)', [T, U.adm, OFF])).map(
        (r) => r.case_id,
      );
    const pickable = async () =>
      (await call('SELECT * FROM dms_list_thv_options($1,$2)', [T, U.clerk])).map((r) => r.user_id);
    expect(await staleOf()).not.toContain(c);
    for (const [fn, on, off] of [
      ['ad_member_suspend', 'true', 'false'],
      ['ad_member_offboard', 'true', 'false'],
    ] as const) {
      expect(
        await op(fn, [T, U.adm, OFF, U.thv1, on === 'true', 'THV nghỉ, thử cần chuyển']),
      ).toMatchObject({ ok: true });
      expect(await canGet(U.thv1, c)).toBe(false);
      expect(await staleOf()).toContain(c);
      expect(await pickable()).not.toContain(U.thv1);
      expect(await assign(U.clerk, await mkCase(), U.thv1)).toMatchObject({
        ok: false,
        code: 'THV_NOT_AVAILABLE',
      });
      expect(
        await op(fn, [T, U.adm, OFF, U.thv1, off === 'true', 'mở lại, thử cần chuyển']),
      ).toMatchObject({ ok: true });
      expect(await canGet(U.thv1, c)).toBe(true);
      expect(await staleOf()).not.toContain(c);
    }
    await setMode('MANUAL');
  });

  it('hồ sơ hủy/đã xóa sổ không gắn được; thay đổi ghi nhật ký', async () => {
    const c = await mkCase();
    expect((await op('dms_case_cancel_draft', [T, U.clerk, c, 'nhập nhầm'])).ok).toBe(true);
    expect(await assign(U.clerk, c, U.thv1)).toMatchObject({ ok: false, code: 'CASE_CANCELLED' });
    const n = await owner.query(
      `SELECT count(*)::int AS n FROM dms_audit_records WHERE tenant_id = $1 AND action IN ('dms.thv.assign','dms.thv.assign_decide','dms.thv.assign_bulk')`,
      [T],
    );
    expect(n.rows[0].n).toBeGreaterThan(5);
  });

  // Đặt cuối cùng: có chi nhánh rồi thì việc tạo nháp phải chọn chi nhánh.
  it('danh sách chọn kèm tên chi nhánh của THV và số chi nhánh của văn phòng', async () => {
    const before = await call('SELECT * FROM dms_list_thv_options($1,$2)', [T, U.clerk]);
    expect(before[0]).toMatchObject({ branch_names: '', office_branch_count: 0 });
    const b1 = id();
    const b2 = id();
    for (const [b, name] of [
      [b1, 'Chi nhánh Bắc'],
      [b2, 'Chi nhánh Nam'],
    ])
      await owner.query(
        `INSERT INTO branches (id, tenant_id, office_id, name) VALUES ($1,$2,$3,$4)`,
        [b, T, OFF, name],
      );
    for (const b of [b1, b2])
      await owner.query(
        `INSERT INTO dms_branch_access (tenant_id, office_id, user_id, branch_id, granted_by, grant_reason) VALUES ($1,$2,$3,$4,$5,'thử')`,
        [T, OFF, U.thv1, b, U.adm],
      );
    const rows = await call('SELECT * FROM dms_list_thv_options($1,$2)', [T, U.clerk]);
    expect(rows.find((r) => r.user_id === U.thv1)).toMatchObject({
      branch_names: 'Chi nhánh Bắc, Chi nhánh Nam',
      office_branch_count: 2,
    });
    expect(rows.find((r) => r.user_id === U.thv2).branch_names).toBe('');

    // Hồ sơ thuộc chi nhánh: vẫn gắn được THV ở chi nhánh khác (cùng văn phòng); THV chỉ thấy đúng hồ sơ được gắn.
    await owner.query(
      `INSERT INTO dms_branch_access (tenant_id, office_id, user_id, branch_id, granted_by, grant_reason) VALUES ($1,$2,$3,$4,$5,'thử')`,
      [T, OFF, U.clerk, b1, U.adm],
    );
    const c = (
      await op('dms_case_create_draft', [T, U.clerk, OFF, 'vibang', 'Theo chi nhánh', '{}', b1])
    ).label!;
    const other = (
      await op('dms_case_create_draft', [T, U.clerk, OFF, 'vibang', 'Hồ sơ khác', '{}', b1])
    ).label!;
    await setMode('AUTO');
    expect(await assign(U.clerk, c, U.thv2)).toMatchObject({ ok: true });
    expect(await canGet(U.thv2, c)).toBe(true);
    expect(await canGet(U.thv2, other)).toBe(false);
    expect((await addScan(U.thv2, c)).ok).toBe(true);
    await setMode('MANUAL');
  });
});
