import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// 0165: chữ của thông báo/thư dễ hiểu (không mã nội bộ), tên quyền khớp giao diện, tên + logo văn phòng công khai. PostgreSQL thật, dữ liệu giả lập.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const MIGRATION = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const DB = `lo_ntx_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};

describe.skipIf(!ADMIN_URL)('Chữ thông báo/thư và nhận diện văn phòng (PostgreSQL)', () => {
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  let owner: pg.Pool;
  let app: pg.Pool;
  const id = () => randomUUID();
  const T = id();
  const OFF = id();
  const U = { adm: id(), adm2: id(), staff: id(), thv: id(), noMail: id() };
  const EMAIL: Record<string, string> = {
    [U.adm]: 'adm@vp.test',
    [U.adm2]: 'adm2@vp.test',
    [U.staff]: 'staff@vp.test',
    [U.thv]: 'thv@vp.test',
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
  const mkCase = async (createdBy: string, number: string | null) => {
    const cid = id();
    await owner.query(
      `INSERT INTO dms_case_files (id, tenant_id, office_id, domain, title, status, created_by, recorded_by, recorded_at, case_number)
       VALUES ($1,$2,$3,'vibang','Hồ sơ thử','RECORDED',$4,$4,now(),$5)`,
      [cid, T, OFF, createdBy, number],
    );
    return cid;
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
      await owner.query(
        `INSERT INTO users (id, tenant_id, external_ref, full_name) VALUES ($1,$2,$3,$4)`,
        [u, T, u, `Người ${u.slice(0, 4)}`],
      );
      await owner.query(
        `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,$4)`,
        [T, u, OFF, u === U.adm || u === U.adm2 ? 'ADMIN' : 'THANH_VIEN'],
      );
    }
    for (const [u, email] of Object.entries(EMAIL))
      await owner.query(
        `INSERT INTO auth_credentials (tenant_id, user_id, email, password_hash) VALUES ($1,$2,$3,'x')`,
        [T, u, email],
      );
  });

  afterAll(async () => {
    await app?.end();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });

  it('office_brand: chọn tên như thanh bên (tên hiển thị > tên pháp lý > tên gốc), ưu tiên văn phòng có logo', async () => {
    const brand = async (office: string | null) =>
      (await call('SELECT * FROM office_brand($1,$2)', [T, office]))[0] as
        | { office_id: string; name: string; logo_key: string | null; logo_version: string | null }
        | undefined;
    expect((await brand(OFF))!.name).toBe('VP A');
    await owner.query(
      `INSERT INTO office_settings (office_id, tenant_id, legal_name) VALUES ($1,$2,'Văn phòng Thừa hành viên A')`,
      [OFF, T],
    );
    expect((await brand(OFF))!.name).toBe('Văn phòng Thừa hành viên A');
    await owner.query(
      `UPDATE office_settings SET display_name = 'VP Hiển Thị' WHERE office_id = $1`,
      [OFF],
    );
    expect((await brand(OFF))!.name).toBe('VP Hiển Thị');
    expect((await brand(OFF))!.logo_key).toBeNull();
    await owner.query(`DELETE FROM office_settings WHERE office_id = $1`, [OFF]);
    // Tenant lạ: không có dòng nào, không lộ gì.
    expect(await call('SELECT * FROM office_brand($1,NULL)', [id()])).toEqual([]);
    // Văn phòng có logo thì được chọn khi không chỉ định văn phòng (tenant riêng để khỏi dính các test sau).
    const T2 = id();
    const [oa, ob] = [id(), id()];
    await owner.query(`INSERT INTO tenants (id, name) VALUES ($1,'B')`, [T2]);
    await owner.query(
      `INSERT INTO offices (id, tenant_id, name) VALUES ($1,$3,'VP A'), ($2,$3,'VP B')`,
      [oa, ob, T2],
    );
    const first = (await owner.query('SELECT * FROM office_brand($1,NULL)', [T2])).rows[0];
    expect(first.office_id).toBe(oa);
    await owner.query(
      `INSERT INTO office_settings (office_id, tenant_id, logo_key, logo_mime, logo_updated_at)
       VALUES ($1,$2,$3,'image/png', now())`,
      [ob, T2, `t/${T2}/logos/${ob}/abc.png`],
    );
    const picked = (await owner.query('SELECT * FROM office_brand($1,NULL)', [T2])).rows[0];
    expect(picked.office_id).toBe(ob);
    expect(picked.logo_key).toContain('/logos/');
    expect(Number(picked.logo_version)).toBeGreaterThan(0);
    expect(
      (await owner.query('SELECT * FROM office_brand($1,$2)', [T2, oa])).rows[0].logo_key,
    ).toBeNull();
  });

  it('tên quyền trong thư khớp từng chữ với giao diện (permission-model.ts), mã lạ thì giữ nguyên', async () => {
    const modulePath = resolve(__dirname, '../../../web/lib/permission-model.ts');
    const web = (await import(/* @vite-ignore */ modulePath)) as {
      allPermissionCodes(): string[];
      permissionLabel(code: string): string;
      overridableCodes(): string[];
    };
    const codes = [...new Set([...web.allPermissionCodes(), ...web.overridableCodes()])];
    expect(codes.length).toBeGreaterThan(40);
    for (const code of codes) {
      const [r] = await call(
        'SELECT dms_permission_label($1) AS l, dms_permission_effect($1) AS e',
        [code],
      );
      expect(r!.l, code).toBe(web.permissionLabel(code));
      // Cụm động từ nói quyền làm được gì: không để mã quyền lọt vào câu chữ.
      expect(r!.e, code).not.toMatch(/dms\.|[a-z]+\.[a-z_]+\.(own|all)/);
      expect(r!.e.length, code).toBeGreaterThan(8);
    }
    expect((await call(`SELECT dms_permission_label('khong.co.that') AS l`, []))[0]!.l).toBe(
      'khong.co.that',
    );
  });

  // Mọi chữ hiện cho khách: không mã quyền, không đường dẫn kiểu mã, không UUID, không chữ "Mã ...".
  const TECH = [
    /(?<![\w@.])[a-z]+\.[a-z_]+\.[a-z_]+(?![\w@])/,
    /Mã quyền|mã quyền/,
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/,
    /\b[a-z]+_[a-z_]+\b/,
    /\b(null|undefined|NULL)\b/,
  ];
  const allTexts = async () =>
    (
      (
        await owner.query(
          `SELECT kind, title, body FROM app_notifications WHERE tenant_id = $1
           UNION ALL SELECT kind, subject, body FROM mail_outbox WHERE tenant_id = $1`,
          [T],
        )
      ).rows as { kind: string; title: string; body: string | null }[]
    ).map((r) => ({ kind: r.kind, text: `${r.title}\n${r.body ?? ''}` }));
  const textOf = async (user: string, kind: string) =>
    (
      await owner.query(
        `SELECT title, body FROM app_notifications WHERE tenant_id = $1 AND user_id = $2 AND kind = $3 ORDER BY created_at DESC, id DESC LIMIT 1`,
        [T, user, kind],
      )
    ).rows[0] as { title: string; body: string };

  it('tài khoản: tạo, khóa, nghỉ việc, đổi email nói rõ ai làm, ảnh hưởng gì, việc cần làm', async () => {
    const created = await op('ad_member_create', [
      T,
      U.adm,
      OFF,
      'moi@vp.test',
      'Người Mới',
      [],
      'HASH-BI-MAT-1234',
      'Tạo mới',
      null,
      null,
    ]);
    expect(created.ok).toBe(true);
    const newUser = created.label!;
    const hello = await textOf(newUser, 'account.created');
    expect(hello.title).toBe('Tài khoản của bạn đã được tạo');
    expect(hello.body).toContain('đã tạo tài khoản cho bạn');
    expect(hello.body).toContain('moi@vp.test');
    expect(hello.body).toContain('đặt mật khẩu mới');
    expect(hello.body).not.toContain('HASH-BI-MAT-1234');
    const adminCopy = await textOf(U.adm2, 'account.created_admin');
    expect(adminCopy.title).toBe('Đã tạo tài khoản mới cho Người Mới');

    await op('ad_member_suspend', [T, U.adm, OFF, U.staff, true, 'Tạm khóa thử']);
    const locked = await textOf(U.staff, 'account.suspended');
    expect(locked.body).toContain('đã tạm khóa tài khoản của bạn');
    expect(locked.body).toContain('liên hệ quản trị viên');
    expect(locked.body).not.toContain('Tạm khóa thử');
    await op('ad_member_suspend', [T, U.adm, OFF, U.staff, false, 'Mở lại']);
    expect((await textOf(U.staff, 'account.reactivated')).body).toContain('đăng nhập lại được');

    const off = await op('ad_member_offboard', [T, U.adm, OFF, U.noMail, true, 'Nghỉ việc']);
    expect(off.ok).toBe(true);
    await op('ad_member_offboard', [T, U.adm, OFF, U.noMail, false, 'Quay lại']);

    const em = await op('ad_member_email_set', [
      T,
      U.adm,
      OFF,
      U.staff,
      'moi.staff@vp.test',
      'Đổi theo yêu cầu',
    ]);
    expect(em.ok).toBe(true);
    const changed = await textOf(U.staff, 'account.email_changed');
    expect(changed.body).toContain('moi.staff@vp.test');
    expect(changed.body).toContain('Quên mật khẩu');
    expect(changed.body).not.toContain('Đổi theo yêu cầu');
    const oldMail = (
      await owner.query(
        `SELECT subject, body FROM mail_outbox WHERE kind = 'account.email_changed_old'`,
      )
    ).rows[0] as { subject: string; body: string };
    expect(oldMail.body).toContain('đã đổi email đăng nhập');
  });

  it('quyền riêng: thư ghi tên quyền như giao diện và nói quyền làm được gì (không có mã quyền)', async () => {
    await owner.query(
      `INSERT INTO dms_user_permission_overrides (tenant_id, office_id, user_id, permission, effect, set_by, reason)
       VALUES ($1,$2,$3,'dms.scan.delete','GRANT',$4,'cần xóa scan nhầm')`,
      [T, OFF, U.staff, U.adm],
    );
    const granted = await textOf(U.staff, 'perm.override_changed');
    expect(granted.title).toBe('Bạn được cấp thêm quyền: Xóa file scan');
    expect(granted.body).toContain('Bạn có thể xóa file scan của hồ sơ');
    expect(granted.body).not.toContain('dms.scan.delete');
    expect(granted.body).not.toContain('cần xóa scan nhầm');
    const forAdmin = await textOf(U.adm2, 'perm.override_changed_admin');
    expect(forAdmin.title).toContain('Xóa file scan');
    expect(forAdmin.body).toContain('vừa thay đổi quyền');
    await owner.query(
      `UPDATE dms_user_permission_overrides SET ended_by = $2, ended_at = now(), end_reason = 'xong việc' WHERE user_id = $1 AND permission = 'dms.scan.delete'`,
      [U.staff, U.adm],
    );
    expect((await textOf(U.staff, 'perm.override_changed')).title).toContain('đã kết thúc');
    await owner.query(
      `INSERT INTO dms_user_permission_overrides (tenant_id, office_id, user_id, permission, effect, set_by, reason)
       VALUES ($1,$2,$3,'vibang.download.all','REVOKE',$4,'tạm thu')`,
      [T, OFF, U.staff, U.adm],
    );
    const revoked = await textOf(U.staff, 'perm.override_changed');
    expect(revoked.title).toBe(
      'Bạn bị thu bớt quyền: Vi bằng · Tải tệp, in (Mọi hồ sơ của văn phòng)',
    );
    expect(revoked.body).toContain(
      'Bạn không còn có thể tải tệp và in tài liệu của hồ sơ Vi bằng của cả văn phòng',
    );
  });

  it('nhóm quyền, quyền sửa hồ sơ, xóa hồ sơ, thẻ THV, thư tóm tắt: câu chữ rõ ràng', async () => {
    const g = id();
    await owner.query(
      `INSERT INTO dms_permission_groups (id, tenant_id, office_id, name) VALUES ($1,$2,$3,'Nhóm Văn thư')`,
      [g, T, OFF],
    );
    await owner.query(
      `INSERT INTO dms_group_members (tenant_id, group_id, user_id) VALUES ($1,$2,$3)`,
      [T, g, U.thv],
    );
    const joined = await textOf(U.thv, 'perm.group_changed');
    expect(joined.title).toBe('Bạn đã được thêm vào nhóm quyền "Nhóm Văn thư"');
    await owner.query(`DELETE FROM dms_group_members WHERE group_id = $1 AND user_id = $2`, [
      g,
      U.thv,
    ]);
    expect((await textOf(U.thv, 'perm.group_changed')).title).toBe(
      'Bạn đã bị gỡ khỏi nhóm quyền "Nhóm Văn thư"',
    );

    const cid = await mkCase(U.staff, '021/2026/VB-THV');
    const gid = id();
    await owner.query(
      `INSERT INTO dms_edit_grants (id, tenant_id, office_id, case_id, requested_by, reason) VALUES ($1,$2,$3,$4,$5,'sửa lỗi chính tả')`,
      [gid, T, OFF, cid, U.staff],
    );
    const asked = await textOf(U.adm, 'edit_grant.requested');
    expect(asked.title).toContain('Có yêu cầu sửa Vi bằng số 021/2026/VB-THV');
    expect(asked.body).toContain('duyệt hoặc từ chối');
    await owner.query(
      `UPDATE dms_edit_grants SET status = 'APPROVED', decided_by = $2, decided_at = now(), expires_at = now() + interval '24 hours' WHERE id = $1`,
      [gid, U.adm],
    );
    const ok = await textOf(U.staff, 'edit_grant.approved');
    expect(ok.title).toBe('Yêu cầu sửa Vi bằng số 021/2026/VB-THV đã được duyệt');
    expect(ok.body).toMatch(/đến \d{2}:\d{2} ngày \d{2}\/\d{2}\/\d{4}/);

    await owner.query(
      `INSERT INTO dms_case_voids (tenant_id, case_id, voided_by, reason) VALUES ($1,$2,$3,'nhầm')`,
      [T, cid, U.adm],
    );
    const voided = await textOf(U.staff, 'case.voided');
    expect(voided.title).toBe('Vi bằng số 021/2026/VB-THV do bạn tạo đã bị xóa khỏi sổ');
    expect(voided.body).not.toContain('nhầm');

    await owner.query(
      `INSERT INTO of_thv_cards (tenant_id, office_id, user_id, full_name, card_no, updated_by, effective_from, effective_to)
       VALUES ($1,$2,$3,'Trần THV','01.THV',$4, current_date - 400, current_date + 10)`,
      [T, OFF, U.thv, U.adm],
    );
    await call('SELECT thv_card_expiry_sweep($1, 30)', [T]);
    const card = await textOf(U.thv, 'thv.card_soon');
    expect(card.title).toBe('Thẻ Thừa hành viên của bạn sắp hết hạn');
    expect(card.body).toContain('Thẻ số 01.THV sẽ hết hạn vào ngày');
    expect(card.body).toContain('không được gắn phụ trách hồ sơ mới');

    for (let i = 0; i < 12; i++)
      await call(`SELECT app_notify($1,$2,$3,'case.test',$4,'nội dung','/',NULL,'work')`, [
        T,
        U.noMail,
        OFF,
        `Việc số ${i}`,
      ]);
    await owner.query(
      `INSERT INTO auth_credentials (tenant_id, user_id, email, password_hash) VALUES ($1,$2,'nm@vp.test','x')`,
      [T, U.noMail],
    );
    await call('SELECT mail_outbox_digest($1, 100, 10)', [T]);
    const digest = (
      await owner.query(
        `SELECT subject, body FROM mail_outbox WHERE kind = 'mail.digest' AND user_id = $1`,
        [U.noMail],
      )
    ).rows[0] as { subject: string; body: string };
    expect(digest.subject).toBe('Bạn có 12 thông báo mới');
    expect(digest.body).toContain('và 4 thông báo khác');
    expect(digest.body).toContain('Mở mục Thông báo');
  });

  it('không có chữ kỹ thuật (mã quyền, mã nội bộ, UUID) trong bất kỳ thông báo hay thư nào đã tạo', async () => {
    const texts = (await allTexts()).filter((t) => !t.kind.startsWith('case.test'));
    expect(texts.length).toBeGreaterThan(20);
    for (const t of texts)
      for (const re of TECH) expect(t.text, `${t.kind} khớp ${re}`).not.toMatch(re);
  });
});
