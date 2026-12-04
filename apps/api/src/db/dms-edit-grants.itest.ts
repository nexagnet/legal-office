import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// DMS (0146): quyền sửa tạm thời hồ sơ đã ghi sổ (4 nghiệp vụ). PostgreSQL thật, dữ liệu giả lập.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const MIGRATION = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const DB = `lo_dmsv_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};

describe.skipIf(!ADMIN_URL)('DMS quyền sửa tạm thời hồ sơ đã ghi sổ (PostgreSQL)', () => {
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  let owner: pg.Pool;
  let app: pg.Pool;
  const id = () => randomUUID();
  const T = id();
  const OFF = id();
  const U = { a: id(), b: id(), admin: id(), none: id() };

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
    const rows = await call(
      `SELECT (r).ok, (r).code, (r).label FROM (SELECT ${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) AS r) q`,
      args,
    );
    return rows[0] as { ok: boolean; code: string; label: string | null };
  };
  const mkRecorded = async (domain: string, attrs: Record<string, string> = {}) => {
    const c = (
      await op('dms_case_create_draft', [
        T,
        U.a,
        OFF,
        domain,
        `Hồ sơ ${domain}`,
        JSON.stringify(attrs),
      ])
    ).label!;
    expect(await op('dms_case_record', [T, U.a, c])).toMatchObject({ ok: true });
    return c;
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
    for (const uid of [U.a, U.b, U.admin, U.none])
      await owner.query(`INSERT INTO users (id, tenant_id, external_ref) VALUES ($1,$2,$3)`, [
        uid,
        T,
        uid,
      ]);
    const domains = ['vibang', 'tongdat', 'xacminh', 'tochuc'];
    const group = async (name: string, perms: string[], user: string) => {
      const g = await owner.query(
        `INSERT INTO dms_permission_groups (tenant_id, office_id, name) VALUES ($1,$2,$3) RETURNING id`,
        [T, OFF, name],
      );
      for (const p of perms)
        await owner.query(
          `INSERT INTO dms_group_permissions (tenant_id, group_id, permission) VALUES ($1,$2,$3)`,
          [T, g.rows[0].id, p],
        );
      await owner.query(
        `INSERT INTO dms_group_members (tenant_id, group_id, user_id) VALUES ($1,$2,$3)`,
        [T, g.rows[0].id, user],
      );
    };
    const all = domains.flatMap((d) =>
      ['read', 'draft', 'confirm', 'add_document', 'download'].map((a) => `${d}.${a}.all`),
    );
    await group('THV', all, U.a);
    await group('THV hai', all, U.b);
    await group('Quản trị thử', [...all, 'dms.permission.approve'], U.admin);
    await owner.query(
      `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,'ADMIN'),($1,$4,$3,'THV'),($1,$5,$3,'THV')`,
      [T, U.admin, OFF, U.a, U.b],
    );
  });

  afterAll(async () => {
    await app?.end();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });

  const edit = (u: string, c: string, attrs: Record<string, string>, reason = 'Sửa nhầm') =>
    op('dms_case_admin_edit', [T, u, c, null, JSON.stringify(attrs), reason]);
  const open = async (u: string, c: string) =>
    (await call('SELECT * FROM dms_edit_grants_for($1,$2,$3)', [T, u, [c]]))[0];
  const request = (u: string, c: string, reason = 'Cần sửa tên khách') =>
    op('dms_edit_grant_request', [T, u, c, reason]);

  it.each(['vibang', 'tongdat', 'xacminh', 'tochuc'])(
    '%s: xin, Admin duyệt, người xin sửa được bằng phiên bản mới; hết quyền thì khóa lại',
    async (domain) => {
      const c = await mkRecorded(domain, { so_dien_thoai: '0900000001' });
      expect(await edit(U.a, c, { so_dien_thoai: '0911111111' })).toMatchObject({
        ok: false,
        code: 'ADMIN_ONLY',
      });
      const req = await request(U.a, c);
      expect(req).toMatchObject({ ok: true, code: 'EDIT_GRANT_REQUESTED' });
      const g = req.label!;
      expect(await open(U.a, c)).toMatchObject({
        grant_id: g,
        status: 'PENDING',
        requested_by: U.a,
      });
      // Chưa duyệt thì vẫn chưa sửa được; người khác cũng thấy dấu hiệu (cùng luật hiển thị).
      expect(await edit(U.a, c, { so_dien_thoai: '0911111111' })).toMatchObject({
        ok: false,
        code: 'ADMIN_ONLY',
      });
      expect(await open(U.b, c)).toMatchObject({ grant_id: g });
      expect(await op('dms_edit_grant_decide', [T, U.admin, g, true, 2, null])).toMatchObject({
        ok: true,
        code: 'EDIT_GRANT_APPROVED',
      });
      expect(await open(U.a, c)).toMatchObject({ status: 'APPROVED' });
      // Người khác (kể cả cùng nhóm quyền) vẫn không sửa được.
      expect(await edit(U.b, c, { so_dien_thoai: '0922222222' })).toMatchObject({
        ok: false,
        code: 'ADMIN_ONLY',
      });
      expect(await edit(U.a, c, { so_dien_thoai: '0911111111' }, ' ')).toMatchObject({
        ok: false,
        code: 'REASON_REQUIRED',
      });
      expect(await edit(U.a, c, { so_dien_thoai: '0911111111' })).toMatchObject({
        ok: true,
        code: 'CASE_EDITED',
      });
      const eff = (await call('SELECT * FROM dms_case_effective($1,$2)', [T, c]))[0];
      expect(eff.attributes.so_dien_thoai).toBe('0911111111');
      // Bản gốc còn nguyên; bản sửa ghi người sửa và lý do.
      const revs = await call(
        'SELECT created_by, reason FROM dms_case_revisions WHERE case_id = $1',
        [c],
      );
      expect(revs).toEqual([{ created_by: U.a, reason: 'Sửa nhầm' }]);
      const row = (await call('SELECT attributes FROM dms_case_files WHERE id = $1', [c]))[0];
      expect(row.attributes.so_dien_thoai).toBe('0900000001');
      const log = await call(
        `SELECT detail FROM dms_audit_records WHERE target_id = $1 AND action = 'dms.case.admin_edit'`,
        [c],
      );
      expect(log[0].detail).toMatchObject({ via_edit_grant: true });
      // Kết thúc thì khóa lại.
      expect(await op('dms_edit_grant_end', [T, U.a, g])).toMatchObject({ ok: true });
      expect(await open(U.a, c)).toBeUndefined();
      expect(await edit(U.a, c, { so_dien_thoai: '0933333333' })).toMatchObject({
        ok: false,
        code: 'ADMIN_ONLY',
      });
    },
  );

  it('sửa được cả tài liệu của hồ sơ khi đang có quyền tạm thời', async () => {
    const c = await mkRecorded('vibang');
    const doc = (await op('dms_document_add', [T, U.a, c, 'Khác', 'Tệp', false])).label!;
    const g = (await request(U.a, c)).label!;
    expect(
      await op('dms_document_admin_edit', [T, U.a, doc, JSON.stringify({ ghi_chu: 'x' }), 'r']),
    ).toMatchObject({ ok: false, code: 'ADMIN_ONLY' });
    await op('dms_edit_grant_decide', [T, U.admin, g, true, 1, null]);
    expect(
      await op('dms_document_admin_edit', [T, U.a, doc, JSON.stringify({ ghi_chu: 'x' }), 'r']),
    ).toMatchObject({ ok: true, code: 'DOCUMENT_EDITED' });
  });

  it('hết hạn thì tự khóa và được xin lại', async () => {
    const c = await mkRecorded('vibang', { so_dien_thoai: '0900000001' });
    const g = (await request(U.a, c)).label!;
    await op('dms_edit_grant_decide', [T, U.admin, g, true, 1, null]);
    await owner.query(`ALTER TABLE dms_edit_grants DISABLE TRIGGER dms_edit_grants_guard_trg`);
    await owner.query(
      `UPDATE dms_edit_grants SET expires_at = now() - interval '1 minute' WHERE id = $1`,
      [g],
    );
    await owner.query(`ALTER TABLE dms_edit_grants ENABLE TRIGGER dms_edit_grants_guard_trg`);
    expect(await open(U.a, c)).toBeUndefined();
    expect(await edit(U.a, c, { so_dien_thoai: '0911111111' })).toMatchObject({
      ok: false,
      code: 'ADMIN_ONLY',
    });
    expect(await request(U.a, c, 'Xin lại')).toMatchObject({ ok: true });
  });

  it('từ chối, rút yêu cầu, thu hồi; chỉ một yêu cầu mở mỗi hồ sơ', async () => {
    const c = await mkRecorded('tongdat');
    const g = (await request(U.a, c)).label!;
    expect(await request(U.b, c)).toMatchObject({ ok: false, code: 'EDIT_GRANT_EXISTS' });
    // Người khác không rút/duyệt hộ được.
    expect(await op('dms_edit_grant_end', [T, U.b, g])).toMatchObject({
      ok: false,
      code: 'PERMISSION_DENIED',
    });
    expect(await op('dms_edit_grant_decide', [T, U.a, g, true, 2, null])).toMatchObject({
      ok: false,
      code: 'ADMIN_ONLY',
    });
    expect(await op('dms_edit_grant_decide', [T, U.admin, g, true, 100, null])).toMatchObject({
      ok: false,
      code: 'INVALID_INPUT',
    });
    expect(
      await op('dms_edit_grant_decide', [T, U.admin, g, false, null, 'Không cần']),
    ).toMatchObject({
      ok: true,
      code: 'EDIT_GRANT_REJECTED',
    });
    expect(await op('dms_edit_grant_decide', [T, U.admin, g, true, 2, null])).toMatchObject({
      ok: false,
      code: 'EDIT_GRANT_NOT_PENDING',
    });
    expect(await open(U.a, c)).toBeUndefined();
    // Xin lại, rồi rút.
    const g2 = (await request(U.a, c)).label!;
    expect(await op('dms_edit_grant_end', [T, U.a, g2])).toMatchObject({ ok: true });
    // Xin lại, duyệt, Admin thu hồi.
    const g3 = (await request(U.b, c)).label!;
    await op('dms_edit_grant_decide', [T, U.admin, g3, true, 3, null]);
    expect(await op('dms_edit_grant_end', [T, U.admin, g3])).toMatchObject({ ok: true });
    expect(await edit(U.b, c, { ghi_chu: 'x' })).toMatchObject({ ok: false, code: 'ADMIN_ONLY' });
    const states = await call(
      'SELECT status FROM dms_edit_grants WHERE case_id = $1 ORDER BY requested_at, id',
      [c],
    );
    expect(states.map((r) => r.status).sort()).toEqual(['CANCELLED', 'ENDED', 'REJECTED']);
  });

  it('điều kiện xin: hồ sơ đã ghi sổ, chưa hủy, có quyền thêm tài liệu, có lý do; Admin không cần xin', async () => {
    const d = (await op('dms_case_create_draft', [T, U.a, OFF, 'vibang', 'Nháp', '{}'])).label!;
    expect(await request(U.a, d)).toMatchObject({ ok: false, code: 'CASE_NOT_RECORDED' });
    const c = await mkRecorded('vibang');
    expect(await request(U.a, c, '  ')).toMatchObject({ ok: false, code: 'REASON_REQUIRED' });
    expect(await request(U.none, c)).toMatchObject({ ok: false, code: 'CASE_NOT_FOUND' });
    expect(await request(U.admin, c)).toMatchObject({ ok: false, code: 'ADMIN_NO_NEED' });
    const g = (await request(U.a, c)).label!;
    expect(await op('dms_case_void', [T, U.admin, c, 'Nhập nhầm'])).toMatchObject({ ok: true });
    // Hồ sơ đã hủy: dấu hiệu biến mất, không duyệt và không sửa được nữa.
    expect(await open(U.a, c)).toBeUndefined();
    expect(await op('dms_edit_grant_decide', [T, U.admin, g, true, 2, null])).toMatchObject({
      ok: false,
      code: 'CASE_VOIDED',
    });
    expect(await request(U.b, c)).toMatchObject({ ok: false, code: 'CASE_VOIDED' });
  });

  it('dòng cấp quyền chỉ đổi trạng thái: không xóa, không sửa thông tin xin, không mở lại', async () => {
    const c = await mkRecorded('vibang');
    const g = (await request(U.a, c)).label!;
    await expect(owner.query('DELETE FROM dms_edit_grants WHERE id = $1', [g])).rejects.toThrow();
    await expect(
      owner.query(`UPDATE dms_edit_grants SET reason = 'khác' WHERE id = $1`, [g]),
    ).rejects.toThrow();
    await op('dms_edit_grant_end', [T, U.a, g]);
    await expect(
      owner.query(`UPDATE dms_edit_grants SET status = 'PENDING' WHERE id = $1`, [g]),
    ).rejects.toThrow();
  });
});
