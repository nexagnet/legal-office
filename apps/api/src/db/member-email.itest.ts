import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// 0162: Admin sửa email đăng nhập của một tài khoản. PostgreSQL thật, dữ liệu giả lập.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const MIGRATION = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const DB = `lo_mem_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};
const HASH = (c: string) => c.repeat(64);

describe.skipIf(!ADMIN_URL)('Admin sửa email tài khoản (PostgreSQL)', () => {
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  let owner: pg.Pool;
  let app: pg.Pool;
  const id = () => randomUUID();
  const T = id();
  const OFF = id();
  const U = { adm: id(), adm2: id(), staff: id(), other: id(), outsider: id() };
  const EMAIL: Record<string, string> = {
    [U.adm]: 'adm@vp.test',
    [U.adm2]: 'adm2@vp.test',
    [U.staff]: 'staff@vp.test',
    [U.other]: 'other@vp.test',
    [U.outsider]: 'outsider@vp.test',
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
  const setEmail = (
    actor: string,
    user: string,
    email: string | null,
    reason: string | null = 'đổi theo yêu cầu',
  ) => op('ad_member_email_set', [T, actor, OFF, user, email, reason]);
  const emailOf = async (u: string) =>
    (
      await owner.query(
        `SELECT email FROM auth_credentials WHERE tenant_id = $1 AND user_id = $2`,
        [T, u],
      )
    ).rows[0]?.email as string | undefined;
  const outbox = async (u: string) =>
    (
      await owner.query(
        `SELECT kind, to_email, mail_class, status FROM mail_outbox WHERE tenant_id = $1 AND user_id = $2 ORDER BY created_at, id`,
        [T, u],
      )
    ).rows as { kind: string; to_email: string | null; mail_class: string; status: string }[];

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
        `INSERT INTO auth_credentials (tenant_id, user_id, email, password_hash) VALUES ($1,$2,$3,'x')`,
        [T, u, EMAIL[u]],
      );
    }
    for (const [u, role] of [
      [U.adm, 'ADMIN'],
      [U.adm2, 'ADMIN'],
      [U.staff, 'THANH_VIEN'],
      [U.other, 'THANH_VIEN'],
    ] as const)
      await owner.query(
        `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,$4)`,
        [T, u, OFF, role],
      );
  });

  afterAll(async () => {
    await app?.end();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });

  it('chỉ Admin đổi được; thiếu lý do, sai định dạng, trùng email, không có người, tự đổi của mình đều bị từ chối', async () => {
    expect(await setEmail(U.staff, U.other, 'x@vp.test')).toMatchObject({
      ok: false,
      code: 'ADMIN_ONLY',
    });
    for (const bad of ['khong-co-a-cong', 'a@b', 'a b@vp.test'])
      expect(await setEmail(U.adm, U.staff, bad)).toMatchObject({
        ok: false,
        code: 'INVALID_EMAIL',
      });
    expect(await setEmail(U.adm, U.staff, 'moi@vp.test', '  ')).toMatchObject({
      ok: false,
      code: 'REASON_REQUIRED',
    });
    expect(await setEmail(U.adm, U.staff, 'other@vp.test')).toMatchObject({
      ok: false,
      code: 'EMAIL_IN_USE',
    });
    expect(await setEmail(U.adm, U.staff, 'OTHER@vp.test ')).toMatchObject({
      ok: false,
      code: 'EMAIL_IN_USE',
    });
    expect(await setEmail(U.adm, U.staff, 'staff@vp.test')).toMatchObject({
      ok: false,
      code: 'NO_CHANGE',
    });
    expect(await setEmail(U.adm, U.outsider, 'moi2@vp.test')).toMatchObject({
      ok: false,
      code: 'USER_NOT_FOUND',
    });
    expect(await setEmail(U.adm, U.adm, 'adm-moi@vp.test')).toMatchObject({
      ok: false,
      code: 'SELF_TARGET_NOT_ALLOWED',
    });
    expect(await emailOf(U.staff)).toBe('staff@vp.test');
    expect(await emailOf(U.adm)).toBe('adm@vp.test');
  });

  it('đổi thành công: chuẩn hóa chữ thường, thu hồi phiên và thư đặt lại mật khẩu cũ, ghi nhật ký từ-sang', async () => {
    await op('au_login_ok', [T, U.staff, HASH('a'), 60]);
    expect((await call('SELECT user_id FROM au_session($1,$2)', [T, HASH('a')])).length).toBe(1);
    await owner.query(
      `INSERT INTO auth_password_resets (tenant_id, user_id, token_hash, expires_at) VALUES ($1,$2,$3, now() + interval '1 hour')`,
      [T, U.staff, HASH('b')],
    );
    expect(await setEmail(U.adm, U.staff, '  Nhan.Vien.Moi@VP.test ')).toMatchObject({
      ok: true,
      code: 'ALLOWED',
    });
    expect(await emailOf(U.staff)).toBe('nhan.vien.moi@vp.test');
    expect((await call('SELECT user_id FROM au_session($1,$2)', [T, HASH('a')])).length).toBe(0);
    const reset = await owner.query(
      `SELECT used_at FROM auth_password_resets WHERE tenant_id = $1 AND user_id = $2`,
      [T, U.staff],
    );
    expect(reset.rows[0].used_at).not.toBeNull();
    const log = await owner.query(
      `SELECT actor_id, detail FROM dms_audit_records WHERE tenant_id = $1 AND action = 'ad.member.email_set' AND target_id = $2`,
      [T, U.staff],
    );
    expect(log.rows).toHaveLength(1);
    expect(log.rows[0].actor_id).toBe(U.adm);
    expect(log.rows[0].detail).toMatchObject({
      from: 'staff@vp.test',
      to: 'nhan.vien.moi@vp.test',
      reason: 'đổi theo yêu cầu',
    });
    // Đăng nhập được bằng email mới, không còn bằng email cũ.
    expect(
      (await call('SELECT * FROM au_login_state($1,$2)', [T, 'nhan.vien.moi@vp.test'])).length,
    ).toBe(1);
    expect((await call('SELECT * FROM au_login_state($1,$2)', [T, 'staff@vp.test'])).length).toBe(
      0,
    );
  });

  it('thư: báo vào địa chỉ cũ, hướng dẫn vào địa chỉ mới; Admin khác được báo; địa chỉ cũ dùng lại được', async () => {
    const mails = await outbox(U.staff);
    const old = mails.find((m) => m.kind === 'account.email_changed_old');
    expect(old).toMatchObject({
      to_email: 'staff@vp.test',
      mail_class: 'security',
      status: 'PENDING',
    });
    const fresh = mails.find((m) => m.kind === 'account.email_changed');
    expect(fresh).toMatchObject({ to_email: null, mail_class: 'security' });
    const adm2 = await outbox(U.adm2);
    expect(adm2.some((m) => m.kind === 'account.email_changed_admin')).toBe(true);
    expect((await outbox(U.adm)).some((m) => m.kind === 'account.email_changed_admin')).toBe(false);
    // Hàng đợi gửi thư cũ tới đúng địa chỉ cũ, thư mới tới địa chỉ mới.
    const claimed = await call('SELECT * FROM mail_outbox_claim($1, 50, 100, 10)', [T]);
    const to = claimed
      .filter(
        (r) =>
          r.subject === 'Email đăng nhập của bạn đã được đổi sang địa chỉ khác' ||
          r.subject === 'Email đăng nhập của bạn đã được đổi',
      )
      .map((r) => `${r.subject}|${r.email}`)
      .sort();
    expect(to).toEqual(
      [
        'Email đăng nhập của bạn đã được đổi sang địa chỉ khác|staff@vp.test',
        'Email đăng nhập của bạn đã được đổi|nhan.vien.moi@vp.test',
      ].sort(),
    );
    // Email cũ giờ được dùng cho người khác.
    expect(await setEmail(U.adm, U.other, 'staff@vp.test')).toMatchObject({ ok: true });
  });
});
