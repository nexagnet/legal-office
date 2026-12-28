import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Nhật ký truy cập (0150): đăng nhập, sai mật khẩu, khóa, đổi mật khẩu đọc được qua ad_access_log. PostgreSQL thật, dữ liệu giả lập.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const MIGRATION = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const DB = `lo_acclog_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};
const HASH = 'a'.repeat(64);

interface LogRow {
  action: string;
  outcome: string;
  reason: string;
  subject_id: string | null;
  subject_label: string | null;
  target_id: string | null;
  target_label: string | null;
  total: string;
}

describe.skipIf(!ADMIN_URL)('Nhật ký truy cập (PostgreSQL)', () => {
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  let owner: pg.Pool;
  let app: pg.Pool;
  const id = () => randomUUID();
  const T = id();
  const T2 = id();
  const OFF = id();
  const OFF2 = id();
  const U = { boss: id(), an: id(), binh: id(), staff: id(), other: id() };

  const call = async (tenant: string, sql: string, args: unknown[]) => {
    const client = await app.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenant]);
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
  const fn = (name: string, args: unknown[], tenant = T) =>
    call(
      tenant,
      `SELECT (r).ok, (r).code FROM (SELECT ${name}(${args.map((_, i) => `$${i + 1}`).join(',')}) AS r) q`,
      args,
    ).then((r) => r[0] as { ok: boolean; code: string });
  const log = (
    viewer: string,
    o: Partial<{
      office: string;
      kind: string | null;
      outcome: string | null;
      user: string | null;
      q: string | null;
      from: string | null;
      to: string | null;
      limit: number;
      offset: number;
    }> = {},
  ) =>
    call(T, `SELECT * FROM ad_access_log($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [
      T,
      viewer,
      o.office ?? OFF,
      o.kind ?? null,
      o.outcome ?? null,
      o.user ?? null,
      o.from ?? null,
      o.to ?? null,
      o.q ?? null,
      o.limit ?? 50,
      o.offset ?? 0,
    ]) as Promise<LogRow[]>;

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

    for (const t of [T, T2])
      await owner.query(`INSERT INTO tenants (id, name) VALUES ($1,'A')`, [t]);
    await owner.query(`INSERT INTO offices (id, tenant_id, name) VALUES ($1,$2,'VP A')`, [OFF, T]);
    await owner.query(`INSERT INTO offices (id, tenant_id, name) VALUES ($1,$2,'VP B')`, [OFF2, T]);
    const rows: [string, string, string, string, string][] = [
      ['boss', 'Sếp', 'boss@vp.test', 'ADMIN', OFF],
      ['an', 'An', 'an@vp.test', 'THANH_VIEN', OFF],
      ['binh', 'Bình', 'binh@vp.test', 'THANH_VIEN', OFF],
      ['staff', 'Nhân viên VP A', 'staff@vp.test', 'THANH_VIEN', OFF],
      ['other', 'Người VP B', 'other@vp.test', 'ADMIN', OFF2],
    ];
    for (const [k, name, email, role, off] of rows) {
      const uid = U[k as keyof typeof U];
      await owner.query(
        `INSERT INTO users (id, tenant_id, external_ref, full_name) VALUES ($1,$2,$3,$4)`,
        [uid, T, uid, name],
      );
      await owner.query(
        `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,$4)`,
        [T, uid, off, role],
      );
      await owner.query(
        `INSERT INTO auth_credentials (tenant_id, user_id, email, password_hash) VALUES ($1,$2,$3,'x')`,
        [T, uid, email],
      );
    }
  });

  afterAll(async () => {
    await app?.end();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });

  it('ghi đăng nhập đúng, sai, khóa, thử khi đang khóa và đăng xuất', async () => {
    expect((await fn('au_login_ok', [T, U.an, HASH, 60])).ok).toBe(true);
    for (let i = 0; i < 4; i++) await fn('au_login_failed', [T, 'an@vp.test']);
    const locked = await fn('au_login_failed', [T, 'an@vp.test']);
    expect(locked.code).toBe('ACCOUNT_LOCKED');
    await fn('au_login_locked_attempt', [T, U.an]);
    // Thử lặp lại liên tục trong 5 phút chỉ để lại một dòng.
    await fn('au_login_locked_attempt', [T, U.an]);
    await fn('au_login_locked_attempt', [T, U.an]);
    await fn('au_login_failed', [T, 'khong-ton-tai@vp.test']);

    const rows = await log(U.boss, { kind: 'login' });
    const reasons = rows.map((r) => r.reason);
    expect(reasons).toContain('ALLOWED');
    expect(reasons).toContain('ACCOUNT_LOCKED');
    expect(reasons.filter((r) => r === 'LOCKED_ATTEMPT')).toHaveLength(1);
    expect(reasons.filter((r) => r === 'INVALID_CREDENTIALS')).toHaveLength(5);
    // Đoán định danh lạ: không có người làm, không lộ định danh đã gõ.
    const stranger = rows.filter((r) => r.subject_label === null);
    expect(stranger).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain('khong-ton-tai');
    // Chỉ tính lần thử khi khóa, không tăng bộ đếm sai.
    const failed = await owner.query(
      `SELECT failed_attempts FROM auth_credentials WHERE user_id = $1`,
      [U.an],
    );
    expect(failed.rows[0].failed_attempts).toBe(5);
  });

  it('ghi Admin đặt mật khẩu cho ai và người dùng tự đổi mật khẩu', async () => {
    const reset = [U.binh, 'binh@vp.test', 'h'.repeat(20), 'Quên mật khẩu'];
    expect((await fn('au_set_password', [T, U.boss, ...reset])).ok).toBe(true);
    expect((await fn('au_change_password', [T, U.binh, 'h2'.repeat(10), HASH])).ok).toBe(true);
    const denied = await fn('au_set_password', [T, U.an, ...reset]);
    expect(denied.ok).toBe(false);

    const rows = await log(U.boss, { kind: 'password' });
    const set = rows.find((r) => r.action === 'auth.set_password' && r.outcome === 'allow');
    expect(set?.subject_id).toBe(U.boss);
    expect(set?.target_id).toBe(U.binh);
    expect(set?.target_label).toContain('Bình');
    const own = rows.find((r) => r.action === 'auth.change_password');
    expect(own?.subject_id).toBe(U.binh);
    expect(rows.some((r) => r.action === 'auth.set_password' && r.reason === 'ADMIN_ONLY')).toBe(
      true,
    );
    // Không có mật khẩu hay mã băm nào trong kết quả.
    expect(JSON.stringify(rows)).not.toContain('hhhhhhhh');
  });

  it('chỉ Admin của văn phòng xem; không thấy người của văn phòng khác', async () => {
    expect(await log(U.an)).toEqual([]);
    expect(await log(U.staff)).toEqual([]);
    const own = await log(U.boss);
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((r) => r.subject_label === null || r.subject_label !== 'Người VP B')).toBe(
      true,
    );
    // Văn phòng B có Admin riêng; họ không thấy người của VP A.
    await fn('au_login_ok', [T, U.other, 'b'.repeat(64), 60]);
    const b = await log(U.other, { office: OFF2 });
    expect(b.some((r) => r.subject_id === U.other)).toBe(true);
    expect(b.some((r) => r.subject_id === U.an || r.subject_id === U.binh)).toBe(false);
    const a = await log(U.boss);
    expect(a.some((r) => r.subject_id === U.other)).toBe(false);
    // Admin không được dùng văn phòng khác để đọc.
    expect(await log(U.boss, { office: OFF2 })).toEqual([]);
  });

  it('lọc theo kết quả, người, tên, ngày và phân trang', async () => {
    const denied = await log(U.boss, { outcome: 'deny' });
    expect(denied.every((r) => r.outcome === 'deny')).toBe(true);
    const mine = await log(U.boss, { user: U.an });
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((r) => r.subject_id === U.an || r.target_id === U.an)).toBe(true);
    const byName = await log(U.boss, { q: 'Bình' });
    expect(byName.length).toBeGreaterThan(0);
    expect(await log(U.boss, { from: '2999-01-01T00:00:00+07:00' })).toEqual([]);
    expect((await log(U.boss, { to: '2000-01-01T00:00:00+07:00' })).length).toBe(0);
    const page1 = await log(U.boss, { limit: 3, offset: 0 });
    const page2 = await log(U.boss, { limit: 3, offset: 3 });
    expect(page1).toHaveLength(3);
    expect(Number(page1[0]!.total)).toBeGreaterThan(3);
    expect(page2[0]).not.toEqual(page1[0]);
  });

  it('nhật ký vẫn chỉ-thêm: không sửa, không xóa được', async () => {
    await expect(owner.query(`UPDATE audit_log SET reason = 'x'`)).rejects.toThrow(/append-only/);
    await expect(owner.query(`DELETE FROM audit_log`)).rejects.toThrow(/append-only/);
  });
});
