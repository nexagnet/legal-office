import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { limitsFromEnv, runMailQueueForTenant } from '../notify/mail-queue';
import type { Mailer, MailMessage } from '../reminders/mailer';

// 0160: thông báo trong ứng dụng + hàng đợi thư. PostgreSQL thật, dữ liệu giả lập.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const MIGRATION = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const DB = `lo_mailq_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};
const log = { info: () => undefined, error: () => undefined };

describe.skipIf(!ADMIN_URL)('Thông báo và hàng đợi thư (PostgreSQL)', () => {
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  let owner: pg.Pool;
  let app: pg.Pool;
  const id = () => randomUUID();
  const T = id();
  const OFF = id();
  const U = { adm: id(), adm2: id(), staff: id(), noMail: id(), out: id() };
  const EMAIL: Record<string, string> = {
    [U.adm]: 'adm@vp.test',
    [U.adm2]: 'adm2@vp.test',
    [U.staff]: 'staff@vp.test',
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
  const notify = (
    user: string,
    kind: string,
    mailClass: 'security' | 'work' | null,
    title = 'Tiêu đề',
  ) =>
    call('SELECT app_notify($1,$2,$3,$4,$5,$6,$7,NULL,$8) AS id', [
      T,
      user,
      OFF,
      kind,
      title,
      'Vài dòng nội dung',
      '/dms/hoso/abc',
      mailClass,
    ]);
  const outbox = async (user?: string) =>
    (
      await owner.query(
        `SELECT status, mail_class, kind, attempts, last_error FROM mail_outbox WHERE tenant_id = $1 ${user ? 'AND user_id = $2' : ''} ORDER BY created_at, id`,
        user ? [T, user] : [T],
      )
    ).rows as {
      status: string;
      mail_class: string;
      kind: string;
      attempts: number;
      last_error: string | null;
    }[];
  const fakeMailer = (fail: (m: MailMessage) => boolean = () => false) => {
    const sent: MailMessage[] = [];
    const mailer: Mailer = {
      async send(m) {
        if (fail(m)) throw new Error(`SMTP từ chối ${m.to}: 550 <${m.to}> rejected`);
        sent.push(m);
      },
    };
    return { sent, mailer };
  };
  const env = { PUBLIC_WEB_URL: 'https://app.test' } as NodeJS.ProcessEnv;
  const clean = () => owner.query('DELETE FROM mail_outbox');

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
    }
    for (const [u, role] of [
      [U.adm, 'ADMIN'],
      [U.adm2, 'ADMIN'],
      [U.staff, 'THANH_VIEN'],
      [U.noMail, 'THANH_VIEN'],
    ] as const) {
      await owner.query(
        `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,$4)`,
        [T, u, OFF, role],
      );
    }
    for (const [u, email] of Object.entries(EMAIL)) {
      await owner.query(
        `INSERT INTO auth_credentials (tenant_id, user_id, email, password_hash) VALUES ($1,$2,$3,'x')`,
        [T, u, email],
      );
    }
  });

  afterAll(async () => {
    await app?.end();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });

  it('ghi thông báo; người nhận chỉ thấy của mình; đánh dấu đã đọc', async () => {
    await notify(U.staff, 'case.thv_assigned', null, 'Có hồ sơ mới');
    await notify(U.adm, 'case.other', null, 'Của Admin');
    const mine = await call('SELECT * FROM of_search_app_notifications($1,$2,$3,false,50)', [
      T,
      U.staff,
      OFF,
    ]);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      title: 'Có hồ sơ mới',
      link: '/dms/hoso/abc',
      unread_total: '1',
    });
    expect(
      await call('SELECT * FROM of_search_app_notifications($1,$2,$3,false,50)', [T, U.out, OFF]),
    ).toHaveLength(0);
    expect(await op('of_app_notifications_read', [T, U.staff, OFF, null])).toMatchObject({
      ok: true,
      label: '1',
    });
    const after = await call('SELECT * FROM of_search_app_notifications($1,$2,$3,true,50)', [
      T,
      U.staff,
      OFF,
    ]);
    expect(after).toHaveLength(0);
    await expect(
      owner.query(`UPDATE app_notifications SET title = 'x' WHERE user_id = $1`, [U.staff]),
    ).rejects.toThrow();
    await expect(owner.query(`DELETE FROM app_notifications`)).rejects.toThrow();
  });

  it('thư work theo tùy chọn của người nhận; thư security luôn gửi; không có mail thì chỉ thông báo', async () => {
    await clean();
    expect(await op('of_mail_prefs_set', [T, U.staff, OFF, false])).toMatchObject({ ok: true });
    await notify(U.staff, 'case.thv_assigned', 'work');
    await notify(U.staff, 'account.suspended', 'security');
    expect((await outbox(U.staff)).map((r) => r.mail_class)).toEqual(['security']);
    expect(await op('of_mail_prefs_set', [T, U.staff, OFF, true])).toMatchObject({ ok: true });
    await notify(U.staff, 'case.thv_assigned', 'work');
    expect((await outbox(U.staff)).map((r) => r.mail_class)).toEqual(['security', 'work']);
    const prefs = await call('SELECT * FROM of_search_mail_prefs($1,$2,$3)', [T, U.staff, OFF]);
    expect(prefs[0]).toMatchObject({ work_mail: true, has_email: true });

    // Người chưa có email: có thông báo trong ứng dụng, thư bị bỏ qua lúc gửi.
    await notify(U.noMail, 'case.thv_assigned', 'work');
    const f = fakeMailer();
    const r = await runMailQueueForTenant(app, T, f.mailer, env, log);
    expect(r.sent).toBe(2);
    expect(f.sent.map((m) => m.to).sort()).toEqual(['staff@vp.test', 'staff@vp.test']);
    expect((await outbox(U.noMail))[0]).toMatchObject({
      status: 'SKIPPED',
      last_error: 'NO_EMAIL',
    });
    expect(
      await call('SELECT 1 FROM of_search_app_notifications($1,$2,$3,false,50) WHERE true', [
        T,
        U.noMail,
        OFF,
      ]),
    ).toHaveLength(1);
  });

  it('thư dựng đúng: có đường dẫn đầy đủ, không có gì ngoài nội dung đã ghi; gửi xong là SENT', async () => {
    await clean();
    await notify(U.adm, 'edit_grant.requested', 'work', 'Có yêu cầu sửa');
    const f = fakeMailer();
    await runMailQueueForTenant(app, T, f.mailer, env, log);
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]!.subject).toBe('Có yêu cầu sửa');
    expect(f.sent[0]!.text).toContain('https://app.test/dms/hoso/abc');
    expect(f.sent[0]!.html).toContain('https://app.test/dms/hoso/abc');
    expect((await outbox(U.adm))[0]).toMatchObject({ status: 'SENT', attempts: 1 });
    // Chạy lại: không gửi lặp.
    const again = fakeMailer();
    await runMailQueueForTenant(app, T, again.mailer, env, log);
    expect(again.sent).toHaveLength(0);
  });

  it('lỗi gửi: hẹn thử lại, ghi lỗi đã bỏ địa chỉ, quá số lần thì FAILED; lỗi một thư không chặn thư khác', async () => {
    await clean();
    await notify(U.staff, 'a.b.c', 'work', 'Thư hỏng');
    await notify(U.adm, 'a.b.d', 'work', 'Thư tốt');
    const f = fakeMailer((m) => m.to === 'staff@vp.test');
    const limits = { ...limitsFromEnv({}), maxAttempts: 2 };
    const r1 = await runMailQueueForTenant(app, T, f.mailer, env, log, limits);
    expect(r1).toMatchObject({ sent: 1, failed: 1 });
    const bad = (await outbox(U.staff))[0]!;
    expect(bad).toMatchObject({ status: 'PENDING', attempts: 1 });
    expect(bad.last_error).not.toContain('staff@vp.test');
    // Chưa đến giờ hẹn lại thì không thử ngay.
    expect((await runMailQueueForTenant(app, T, f.mailer, env, log, limits)).failed).toBe(0);
    await owner.query(
      `UPDATE mail_outbox SET next_attempt_at = now() - interval '1 second' WHERE status = 'PENDING'`,
    );
    const r2 = await runMailQueueForTenant(app, T, f.mailer, env, log, limits);
    expect(r2.failed).toBe(1);
    expect((await outbox(U.staff))[0]).toMatchObject({ status: 'FAILED', attempts: 2 });
  });

  it('chưa cấu hình SMTP: bỏ qua thư, không treo, không dồn ứ', async () => {
    await clean();
    await notify(U.staff, 'a.b.c', 'work');
    const r = await runMailQueueForTenant(app, T, null, env, log);
    expect(r).toMatchObject({ sent: 0, skipped: 1 });
    expect((await outbox())[0]).toMatchObject({ status: 'SKIPPED', last_error: 'NO_SMTP' });
  });

  it('giới hạn mỗi giờ: thư work vượt mức nằm chờ, thư security vẫn đi', async () => {
    await clean();
    for (let i = 0; i < 4; i++) await notify(U.staff, 'a.b.c', 'work', `Việc ${i}`);
    await notify(U.staff, 'account.locked', 'security', 'Bảo mật');
    const f = fakeMailer();
    const limits = { ...limitsFromEnv({}), perUserPerHour: 2 };
    const r = await runMailQueueForTenant(app, T, f.mailer, env, log, limits);
    // Quá giới hạn từng người (4 > 2): 4 thư work chờ được gộp thành MỘT thư tóm tắt; thư bảo mật vẫn đi riêng.
    expect(r.sent).toBe(2);
    expect(f.sent[0]!.subject).toBe('Bảo mật');
    expect(f.sent[1]!.subject).toBe('Bạn có 4 thông báo mới');
    expect((await outbox(U.staff)).filter((x) => x.status === 'PENDING')).toHaveLength(0);
    expect((await outbox(U.staff)).filter((x) => x.last_error === 'DIGESTED')).toHaveLength(4);
    const r2 = await runMailQueueForTenant(app, T, f.mailer, env, log, limits);
    expect(r2.sent).toBe(0);

    // Chưa quá giới hạn từng người nhưng văn phòng chỉ còn 1 lượt/giờ: thư thừa nằm chờ lượt sau, không mất.
    await clean();
    for (let i = 0; i < 3; i++) await notify(i % 2 ? U.adm : U.adm2, 'a.b.c', 'work');
    const f2 = fakeMailer();
    const r3 = await runMailQueueForTenant(app, T, f2.mailer, env, log, {
      ...limitsFromEnv({}),
      perHour: 1,
    });
    expect(r3.sent).toBe(1);
  });

  it('tài khoản khóa không nhận thư công việc nhưng nhận thư bảo mật báo chính việc khóa', async () => {
    await clean();
    expect(
      await op('ad_member_suspend', [T, U.adm, OFF, U.staff, true, 'Tạm khóa thử']),
    ).toMatchObject({ ok: true });
    await notify(U.staff, 'case.thv_assigned', 'work');
    const rows = await outbox(U.staff);
    expect(rows.map((r) => r.kind)).toEqual(['account.suspended']);
    // Admin khác (không phải người làm) được báo.
    expect((await outbox(U.adm2)).map((r) => r.kind)).toEqual(['account.suspended_admin']);
    expect(await outbox(U.adm)).toHaveLength(0);
    expect(await op('ad_member_suspend', [T, U.adm, OFF, U.staff, false, 'Mở lại'])).toMatchObject({
      ok: true,
    });
  });

  it('tạo tài khoản: thư cho người mới có tên đăng nhập, KHÔNG có mật khẩu; Admin khác được báo', async () => {
    await clean();
    const r = await op('ad_member_create', [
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
    expect(r).toMatchObject({ ok: true });
    const f = fakeMailer();
    await runMailQueueForTenant(app, T, f.mailer, env, log);
    const toNew = f.sent.find((m) => m.to === 'moi@vp.test')!;
    expect(toNew.subject).toBe('Tài khoản của bạn đã được tạo');
    expect(toNew.text).toContain('moi@vp.test');
    expect(toNew.text + toNew.html).not.toContain('HASH-BI-MAT-1234');
    expect(f.sent.some((m) => m.to === 'adm2@vp.test')).toBe(true);
    expect(f.sent.some((m) => m.to === 'adm@vp.test')).toBe(false);
  });
});
