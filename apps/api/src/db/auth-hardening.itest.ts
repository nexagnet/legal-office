import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../app.module';
import { hashPassword } from '../auth/password';

// Siết đăng nhập (0178): khóa theo địa chỉ mạng, ép đổi mật khẩu tạm ở máy chủ, Admin đặt lại mật khẩu có lý do và báo.
// PostgreSQL thật, dữ liệu giả lập; địa chỉ mạng đi qua X-Forwarded-For như sau Caddy (TRUST_PROXY=1).
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const MIGRATION = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const DB = `lo_authhard_${randomUUID().replaceAll('-', '').slice(0, 10)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};
const PW = 'mat-khau-gia-lap-1';
const TEMP_PW = 'mat-khau-tam-gia-lap-2';
const OWN_PW = 'mat-khau-rieng-gia-lap-3';
const BAD_PW = 'sai-mat-khau-xx';

describe.skipIf(!ADMIN_URL)('Siết đăng nhập (HTTP + PostgreSQL)', () => {
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  let owner: pg.Pool;
  let appPool: pg.Pool;
  let server: INestApplication;
  let base = '';
  const id = () => randomUUID();
  const T = id();
  const OFF = id();
  const OFF2 = id();
  const U = { boss: id(), phu: id(), an: id(), binh: id(), chi: id(), dung: id(), xa: id() };

  const call = async (
    method: string,
    path: string,
    opts: { body?: unknown; cookie?: string; ip?: string } = {},
  ) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (opts.cookie) headers.cookie = opts.cookie;
    if (opts.ip) headers['x-forwarded-for'] = opts.ip;
    const res = await fetch(`${base}${path}`, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
    const text = await res.text();
    return {
      status: res.status,
      cookie: res.headers.get('set-cookie')?.split(';')[0],
      json: text ? (JSON.parse(text) as Record<string, unknown>) : {},
    };
  };
  const login = (name: string, password = PW, ip = '198.51.100.10') =>
    call('POST', '/auth/login', {
      ip,
      body: { tenantId: T, email: `${name}@example.test`, password },
    });
  const sql = async (ip: string, text: string, args: unknown[]) => {
    const client = await appPool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT set_config('app.tenant_id', $1, true), set_config('app.client_ip', $2, true)`,
        [T, ip],
      );
      const res = await client.query(text, args);
      await client.query('COMMIT');
      return res.rows;
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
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
    appPool = new pg.Pool({ connectionString: appUrl.toString(), max: 6 });
    server = await NestFactory.create(
      AppModule.register({
        pool: appPool,
        resolver: 'session',
        auth: { sessionTtlMinutes: 60, secureCookie: false, allowedOrigins: [] },
      }),
      { logger: false },
    );
    server.getHttpAdapter().getInstance().set('trust proxy', 1);
    await server.listen(0);
    base = (await server.getUrl()).replace('[::1]', 'localhost');

    await owner.query(`INSERT INTO tenants (id, name) VALUES ($1,'A')`, [T]);
    await owner.query(`INSERT INTO offices (id, tenant_id, name) VALUES ($1,$3,'A'),($2,$3,'B')`, [
      OFF,
      OFF2,
      T,
    ]);
    const hash = await hashPassword(PW);
    for (const [name, role, office] of [
      ['boss', 'ADMIN', OFF],
      ['phu', 'ADMIN', OFF],
      ['an', 'THANH_VIEN', OFF],
      ['binh', 'THANH_VIEN', OFF],
      ['chi', 'THANH_VIEN', OFF],
      ['dung', 'THANH_VIEN', OFF],
      ['xa', 'THANH_VIEN', OFF2],
    ] as const) {
      await owner.query(`INSERT INTO users (id, tenant_id, external_ref) VALUES ($1,$2,$3)`, [
        U[name],
        T,
        name,
      ]);
      await owner.query(
        `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,$4)`,
        [T, U[name], office, role],
      );
      await owner.query(
        `INSERT INTO auth_credentials (tenant_id, user_id, email, password_hash) VALUES ($1,$2,$3,$4)`,
        [T, U[name], `${name}@example.test`, hash],
      );
    }
  });

  afterAll(async () => {
    await server?.close();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });

  it('sai 5 lần chỉ khóa địa chỉ đó; chủ tài khoản ở nơi khác vẫn vào được; nhật ký ghi địa chỉ', async () => {
    for (let i = 0; i < 5; i += 1) await login('an', BAD_PW, '203.0.113.1');
    expect((await login('an', PW, '203.0.113.1')).status).toBe(429);
    expect((await login('an', PW, '203.0.113.2')).status).toBe(200);
    // Người kia đăng nhập không mở khóa cho địa chỉ đang dò.
    expect((await login('an', PW, '203.0.113.1')).status).toBe(429);

    const boss = await login('boss');
    const log = await call('GET', `/dms/access-log?officeId=${OFF}&userId=${U.an}`, {
      cookie: boss.cookie,
    });
    expect(log.status).toBe(200);
    const rows = log.json.rows as { reason: string; ip: string | null }[];
    expect(rows.find((r) => r.reason === 'ACCOUNT_LOCKED')?.ip).toBe('203.0.113.1');
    expect(rows.find((r) => r.reason === 'ALLOWED')?.ip).toBe('203.0.113.2');
  });

  it('IPv6 khóa theo cả dải /64', async () => {
    for (let i = 0; i < 5; i += 1) await login('binh', BAD_PW, `2001:db8:1:2::${i + 1}`);
    expect((await login('binh', PW, '2001:db8:1:2::ffff')).status).toBe(429);
    expect((await login('binh', PW, '2001:db8:1:3::1')).status).toBe(200);
  });

  it('đăng nhập đúng đến sau khi đã khóa (yêu cầu song song) vẫn bị từ chối', async () => {
    for (let i = 0; i < 5; i += 1) await login('chi', BAD_PW, '203.0.113.3');
    const rows = await sql(
      '203.0.113.3',
      `SELECT (r).ok, (r).code FROM (SELECT au_login_ok($1,$2,$3,60) AS r) q`,
      [T, U.chi, 'b'.repeat(64)],
    );
    expect(rows[0]).toEqual({ ok: false, code: 'LOCKED_ATTEMPT' });
  });

  it('dò từ nhiều địa chỉ: quá 100 lần sai trong một giờ thì khóa cả tài khoản', async () => {
    for (let i = 0; i < 100; i += 1)
      await sql(`192.0.2.${i + 1}`, `SELECT au_login_failed($1,$2)`, [T, 'dung@example.test']);
    expect((await login('dung', PW, '203.0.113.4')).status).toBe(429);
    const lock = await owner.query(
      `SELECT max(extract(epoch FROM locked_until - now()))::float AS seconds FROM auth_credentials WHERE tenant_id = $1`,
      [T],
    );
    expect(lock.rows[0].seconds).toBeGreaterThan(0);
    expect(lock.rows[0].seconds).toBeLessThanOrEqual(60);
  });

  it('Admin đặt lại mật khẩu: bắt lý do, không đổi email, không tự đặt, không sang văn phòng khác', async () => {
    const boss = await login('boss');
    const put = (user: string, email: string, reason?: string) =>
      call('PUT', `/auth/users/${user}/password`, {
        cookie: boss.cookie,
        body: { email, password: TEMP_PW, reason },
      });
    const noReason = await put(U.an, 'an@example.test');
    expect([noReason.status, noReason.json.code]).toEqual([422, 'REASON_REQUIRED']);
    const otherEmail = await put(U.phu, 'gia-mao@example.test', 'Thử');
    expect([otherEmail.status, otherEmail.json.code]).toEqual([409, 'EMAIL_CHANGE_NOT_ALLOWED']);
    expect((await put(U.boss, 'boss@example.test', 'Thử')).status).toBe(403);
    expect((await put(U.xa, 'xa@example.test', 'Thử')).status).toBe(404);
    expect((await login('phu')).status).toBe(200);
  });

  it('mật khẩu tạm: máy chủ chặn mọi việc khác cho tới khi đổi; chủ tài khoản và Admin khác được báo', async () => {
    const boss = await login('boss');
    const set = await call('PUT', `/auth/users/${U.an}/password`, {
      cookie: boss.cookie,
      ip: '198.51.100.10',
      body: { email: 'an@example.test', password: TEMP_PW, reason: 'Quên mật khẩu' },
    });
    expect(set.status).toBe(200);

    const an = await login('an', TEMP_PW);
    expect(an.json.mustChangePassword).toBe(true);
    const inbox = () => call('GET', `/office/notifications?officeId=${OFF}`, { cookie: an.cookie });
    const blocked = await inbox();
    expect([blocked.status, blocked.json.code]).toEqual([403, 'PASSWORD_CHANGE_REQUIRED']);
    expect((await call('GET', '/auth/me', { cookie: an.cookie })).status).toBe(200);
    const changed = await call('POST', '/auth/change-password', {
      cookie: an.cookie,
      body: { currentPassword: TEMP_PW, newPassword: OWN_PW },
    });
    expect(changed.status).toBe(200);
    expect((await inbox()).status).toBe(200);

    const history = await owner.query(
      `SELECT actor_id, detail FROM dms_audit_records WHERE action = 'auth.set_password' AND target_id = $1`,
      [U.an],
    );
    expect(history.rows).toEqual([{ actor_id: U.boss, detail: { reason: 'Quên mật khẩu' } }]);
    const notes = await owner.query(
      `SELECT user_id, kind FROM app_notifications WHERE kind LIKE 'account.password_reset%' ORDER BY kind`,
    );
    expect(notes.rows).toEqual([
      { user_id: U.an, kind: 'account.password_reset' },
      { user_id: U.phu, kind: 'account.password_reset_admin' },
    ]);
  });
});
