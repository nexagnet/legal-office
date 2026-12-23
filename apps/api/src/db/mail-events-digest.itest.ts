import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// 0163: thư cho các sự kiện còn lại, gộp thư, nhật ký thư cho Admin. PostgreSQL thật, dữ liệu giả lập.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const MIGRATION = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const DB = `lo_mev_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};

describe.skipIf(!ADMIN_URL)('Thư sự kiện, gộp thư, nhật ký thư (PostgreSQL)', () => {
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
  const notes = async (user: string, kind: string) =>
    (
      await owner.query(
        `SELECT id FROM app_notifications WHERE tenant_id = $1 AND user_id = $2 AND kind = $3`,
        [T, user, kind],
      )
    ).rowCount ?? 0;
  const mails = async (user: string, kind: string) =>
    (
      await owner.query(
        `SELECT status, mail_class FROM mail_outbox WHERE tenant_id = $1 AND user_id = $2 AND kind = $3`,
        [T, user, kind],
      )
    ).rows as { status: string; mail_class: string }[];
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

  it('đổi nhóm quyền: người được thêm / bị gỡ nhận thông báo + thư bảo mật; tạo tài khoản (quiet) thì không', async () => {
    const g = id();
    await owner.query(
      `INSERT INTO dms_permission_groups (id, tenant_id, office_id, name) VALUES ($1,$2,$3,'Nhóm thử')`,
      [g, T, OFF],
    );
    await owner.query(
      `INSERT INTO dms_group_members (tenant_id, group_id, user_id) VALUES ($1,$2,$3)`,
      [T, g, U.staff],
    );
    expect(await notes(U.staff, 'perm.group_changed')).toBe(1);
    expect(await mails(U.staff, 'perm.group_changed')).toEqual([
      { status: 'PENDING', mail_class: 'security' },
    ]);
    await owner.query(`DELETE FROM dms_group_members WHERE group_id = $1 AND user_id = $2`, [
      g,
      U.staff,
    ]);
    expect(await notes(U.staff, 'perm.group_changed')).toBe(2);

    const c = await owner.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SELECT set_config('app.notify_quiet','1',true)`);
      await c.query(
        `INSERT INTO dms_group_members (tenant_id, group_id, user_id) VALUES ($1,$2,$3)`,
        [T, g, U.thv],
      );
      await c.query('COMMIT');
    } finally {
      c.release();
    }
    expect(await notes(U.thv, 'perm.group_changed')).toBe(0);
  });

  it('quyền riêng: người bị đổi và Admin khác được báo, người đặt thì không', async () => {
    await owner.query(
      `INSERT INTO dms_user_permission_overrides (tenant_id, office_id, user_id, permission, effect, set_by, reason)
       VALUES ($1,$2,$3,'vibang.download.all','GRANT',$4,'cần ghi sổ')`,
      [T, OFF, U.staff, U.adm],
    );
    expect(await notes(U.staff, 'perm.override_changed')).toBe(1);
    expect(await notes(U.adm2, 'perm.override_changed_admin')).toBe(1);
    expect(await notes(U.adm, 'perm.override_changed_admin')).toBe(0);
  });

  it('quyền sửa tạm thời: xin -> Admin khác được báo; duyệt / từ chối -> người xin được báo', async () => {
    const cid = await mkCase(U.staff, '012/2026/VB-THV');
    const gid = id();
    await owner.query(
      `INSERT INTO dms_edit_grants (id, tenant_id, office_id, case_id, requested_by, reason) VALUES ($1,$2,$3,$4,$5,'sửa lỗi chính tả')`,
      [gid, T, OFF, cid, U.staff],
    );
    expect(await notes(U.adm, 'edit_grant.requested')).toBe(1);
    expect(await notes(U.adm2, 'edit_grant.requested')).toBe(1);
    expect(await notes(U.staff, 'edit_grant.requested')).toBe(0);
    await owner.query(
      `UPDATE dms_edit_grants SET status = 'APPROVED', decided_by = $2, decided_at = now(), expires_at = now() + interval '24 hours' WHERE id = $1`,
      [gid, U.adm],
    );
    expect(await notes(U.staff, 'edit_grant.approved')).toBe(1);
    await owner.query(
      `UPDATE dms_edit_grants SET status = 'ENDED', ended_by = $2, ended_at = now() WHERE id = $1`,
      [gid, U.adm],
    );
    expect(await notes(U.staff, 'edit_grant.ended')).toBe(1);
  });

  it('xóa hồ sơ đã ghi sổ: Admin khác và người tạo được báo', async () => {
    const cid = await mkCase(U.staff, '013/2026/VB-THV');
    await owner.query(
      `INSERT INTO dms_case_voids (tenant_id, case_id, voided_by, reason) VALUES ($1,$2,$3,'nhầm')`,
      [T, cid, U.adm],
    );
    expect(await notes(U.adm2, 'case.voided')).toBe(1);
    expect(await notes(U.adm, 'case.voided')).toBe(0);
    expect(await notes(U.staff, 'case.voided')).toBe(1);
  });

  it('thẻ THV sắp hết hạn / đã hết hạn: báo một lần cho THV và Admin; gia hạn thì kỳ sau báo lại', async () => {
    await owner.query(
      `INSERT INTO of_thv_cards (tenant_id, office_id, user_id, full_name, card_no, updated_by, effective_from, effective_to)
       VALUES ($1,$2,$3,'Trần THV','01.THV',$4, current_date - 400, current_date + 10)`,
      [T, OFF, U.thv, U.adm],
    );
    expect((await call('SELECT thv_card_expiry_sweep($1, 30) AS n', [T]))[0]!.n).toBe(1);
    expect((await call('SELECT thv_card_expiry_sweep($1, 30) AS n', [T]))[0]!.n).toBe(0);
    expect(await notes(U.thv, 'thv.card_soon')).toBe(1);
    expect(await notes(U.adm, 'thv.card_soon_admin')).toBe(1);
    await owner.query(
      `UPDATE of_thv_cards SET effective_to = current_date - 2 WHERE user_id = $1`,
      [U.thv],
    );
    expect((await call('SELECT thv_card_expiry_sweep($1, 30) AS n', [T]))[0]!.n).toBe(1);
    expect(await notes(U.thv, 'thv.card_expired')).toBe(1);
    // Thẻ còn xa hạn: không báo.
    await owner.query(
      `UPDATE of_thv_cards SET effective_to = current_date + 200 WHERE user_id = $1`,
      [U.thv],
    );
    expect((await call('SELECT thv_card_expiry_sweep($1, 30) AS n', [T]))[0]!.n).toBe(0);
  });

  it('cảnh báo hệ thống: Admin được báo, cùng loại trong cùng ngày chỉ một lần', async () => {
    const first = (
      await call('SELECT system_alert_admins($1,$2,$3,$4,24) AS n', [
        T,
        'system.disk',
        'Ổ đĩa gần đầy',
        'Đã dùng 90%',
      ])
    )[0]!.n;
    expect(first).toBe(2);
    expect(
      (
        await call('SELECT system_alert_admins($1,$2,$3,$4,24) AS n', [
          T,
          'system.disk',
          'Ổ đĩa gần đầy',
          'Đã dùng 91%',
        ])
      )[0]!.n,
    ).toBe(0);
    await expect(
      call('SELECT system_alert_admins($1,$2,$3,$4,24)', [T, 'bad kind', 'x', 'y']),
    ).rejects.toThrow();
  });

  it('gộp thư: quá giới hạn thì các thư work chờ thành một thư tóm tắt, thư security giữ nguyên', async () => {
    await owner.query('DELETE FROM mail_outbox');
    for (let i = 0; i < 12; i++)
      await call(`SELECT app_notify($1,$2,$3,'case.test',$4,'nội dung','/',NULL,'work')`, [
        T,
        U.staff,
        OFF,
        `Việc số ${i}`,
      ]);
    await call(`SELECT app_notify($1,$2,$3,'perm.test','Bảo mật','nội dung','/',NULL,'security')`, [
      T,
      U.staff,
      OFF,
    ]);
    expect((await call('SELECT mail_outbox_digest($1, 100, 10) AS n', [T]))[0]!.n).toBe(1);
    const rows = (
      await owner.query(
        `SELECT kind, status, last_error, body FROM mail_outbox WHERE user_id = $1 ORDER BY created_at, id`,
        [U.staff],
      )
    ).rows as { kind: string; status: string; last_error: string | null; body: string }[];
    expect(rows.filter((r) => r.last_error === 'DIGESTED')).toHaveLength(12);
    const digest = rows.find((r) => r.kind === 'mail.digest')!;
    expect(digest.status).toBe('PENDING');
    expect(digest.body).toContain('và 4 thông báo khác');
    expect(rows.find((r) => r.kind === 'perm.test')!.status).toBe('PENDING');
    // Chạy lại: không gộp thư tóm tắt vào chính nó.
    expect((await call('SELECT mail_outbox_digest($1, 100, 10) AS n', [T]))[0]!.n).toBe(0);
    // Chưa chạm giới hạn: giữ nguyên từng thư.
    await owner.query('DELETE FROM mail_outbox');
    for (let i = 0; i < 3; i++)
      await call(`SELECT app_notify($1,$2,$3,'case.test',$4,'nội dung','/',NULL,'work')`, [
        T,
        U.thv,
        OFF,
        `Việc ${i}`,
      ]);
    expect((await call('SELECT mail_outbox_digest($1, 100, 10) AS n', [T]))[0]!.n).toBe(0);
    // Văn phòng đã chạm trần giờ: gộp dù chưa quá giới hạn từng người.
    await owner.query(
      `INSERT INTO mail_outbox (tenant_id, user_id, mail_class, kind, subject, body, status, sent_at) VALUES ($1,$2,'work','x.sent','đã gửi','b','SENT', now())`,
      [T, U.adm],
    );
    expect((await call('SELECT mail_outbox_digest($1, 1, 10) AS n', [T]))[0]!.n).toBe(1);
  });

  it('nhật ký thư: chỉ Admin xem được; liệt kê người chưa có email; thử gửi lại thư lỗi', async () => {
    await owner.query('DELETE FROM mail_outbox');
    await call(`SELECT app_notify($1,$2,$3,'case.test','Thư lỗi','nội dung','/',NULL,'security')`, [
      T,
      U.staff,
      OFF,
    ]);
    const mid = (await owner.query(`SELECT id FROM mail_outbox WHERE user_id = $1`, [U.staff]))
      .rows[0]!.id as string;
    await owner.query(
      `UPDATE mail_outbox SET status = 'FAILED', attempts = 5, last_error = 'SMTP lỗi' WHERE id = $1`,
      [mid],
    );

    const asAdmin = await call('SELECT * FROM of_search_mail_log($1,$2,$3,NULL,50)', [
      T,
      U.adm,
      OFF,
    ]);
    expect(asAdmin).toHaveLength(1);
    expect(asAdmin[0]).toMatchObject({ status: 'FAILED', subject: 'Thư lỗi', attempts: 5 });
    expect(asAdmin[0]!.user_id).toBeTruthy();
    expect(
      await call('SELECT * FROM of_search_mail_log($1,$2,$3,NULL,50)', [T, U.staff, OFF]),
    ).toHaveLength(0);
    expect(await call('SELECT * FROM of_search_mail_stats($1,$2,$3)', [T, U.adm, OFF])).toEqual([
      { status: 'FAILED', n: '1' },
    ]);

    const missing = await call('SELECT * FROM of_search_mail_missing_email($1,$2,$3)', [
      T,
      U.adm,
      OFF,
    ]);
    expect(missing.map((m) => m.user_id)).toEqual([U.noMail]);
    expect(
      await call('SELECT * FROM of_search_mail_missing_email($1,$2,$3)', [T, U.staff, OFF]),
    ).toHaveLength(0);

    expect(await op('ad_mail_retry', [T, U.staff, OFF, mid])).toMatchObject({
      ok: false,
      code: 'ADMIN_ONLY',
    });
    expect(await op('ad_mail_retry', [T, U.adm, OFF, id()])).toMatchObject({
      ok: false,
      code: 'MAIL_NOT_FOUND',
    });
    expect(await op('ad_mail_retry', [T, U.adm, OFF, mid])).toMatchObject({
      ok: true,
      code: 'MAIL_REQUEUED',
    });
    expect(await op('ad_mail_retry', [T, U.adm, OFF, mid])).toMatchObject({
      ok: false,
      code: 'MAIL_NOT_RETRYABLE',
    });
    const st = (await owner.query(`SELECT status, attempts FROM mail_outbox WHERE id = $1`, [mid]))
      .rows[0];
    expect(st).toMatchObject({ status: 'PENDING', attempts: 0 });
  });

  it('kiểm quyền gửi lại thư đặt mật khẩu: chỉ Admin, tài khoản phải có email và không bị khóa', async () => {
    expect(await op('au_admin_reset_mail_check', [T, U.staff, OFF, U.thv])).toMatchObject({
      ok: false,
      code: 'ADMIN_ONLY',
    });
    expect(await op('au_admin_reset_mail_check', [T, U.adm, OFF, id()])).toMatchObject({
      ok: false,
      code: 'USER_NOT_FOUND',
    });
    expect(await op('au_admin_reset_mail_check', [T, U.adm, OFF, U.noMail])).toMatchObject({
      ok: false,
      code: 'NO_EMAIL',
    });
    expect(await op('au_admin_reset_mail_check', [T, U.adm, OFF, U.thv])).toMatchObject({
      ok: true,
      code: 'ALLOWED',
    });
  });
});
