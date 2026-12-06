import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Lịch sử hoạt động (0152): thao tác quản trị ghi đối tượng thật và giá trị cũ → mới. PostgreSQL thật, dữ liệu giả lập.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const MIGRATION = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const DB = `lo_adlog_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};

describe.skipIf(!ADMIN_URL)('Lịch sử thao tác quản trị (PostgreSQL)', () => {
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  let owner: pg.Pool;
  let app: pg.Pool;
  const id = () => randomUUID();
  const T = id();
  const OFF = id();
  const U = { boss: id(), staff: id() };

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
  const recs = async (action: string) =>
    (
      await call(
        `SELECT actor_id, target_type, target_id, detail FROM dms_audit_records WHERE tenant_id = $1 AND action = $2 ORDER BY id`,
        [T, action],
      )
    ).map(
      (r) =>
        r as {
          actor_id: string;
          target_type: string;
          target_id: string;
          detail: Record<string, unknown>;
        },
    );
  const activity = (viewer: string) =>
    call(
      `SELECT action, target_type, target_id, detail FROM dms_activity_list($1,$2,$3,NULL,NULL,200,0)`,
      [T, viewer, OFF],
    );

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
    for (const [k, uid] of Object.entries(U)) {
      await owner.query(
        `INSERT INTO users (id, tenant_id, external_ref, full_name) VALUES ($1,$2,$3,$4)`,
        [uid, T, uid, k === 'boss' ? 'Sếp' : 'Nhân viên cũ'],
      );
      await owner.query(
        `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,$4)`,
        [T, uid, OFF, k === 'boss' ? 'ADMIN' : 'VAN_THU'],
      );
    }
  });

  afterAll(async () => {
    await app?.end();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });

  it('đổi tên thành viên ghi đúng tài khoản, tên cũ và tên mới; đổi sang đúng tên cũ thì không ghi', async () => {
    expect((await op('ad_member_set_name', [T, U.staff, OFF, U.staff, 'x'])).ok).toBe(false);
    expect((await op('ad_member_set_name', [T, U.boss, OFF, U.staff, 'Nhân viên mới'])).ok).toBe(
      true,
    );
    expect((await op('ad_member_set_name', [T, U.boss, OFF, U.staff, 'Nhân viên mới'])).ok).toBe(
      true,
    );
    const rows = await recs('ad.member.rename');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor_id: U.boss, target_type: 'user', target_id: U.staff });
    expect(rows[0]!.detail).toEqual({ from: 'Nhân viên cũ', to: 'Nhân viên mới' });
  });

  it('tạo và đổi tên chi nhánh ghi đối tượng là chi nhánh', async () => {
    const b = await op('ad_branch_create', [T, U.boss, OFF, 'Chi nhánh 1']);
    expect(b.ok).toBe(true);
    expect(
      (await op('ad_branch_rename', [T, U.boss, OFF, b.label, 'Chi nhánh Hải Bà Trưng'])).ok,
    ).toBe(true);
    const created = await recs('ad.branch.create');
    const renamed = await recs('ad.branch.rename');
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ target_type: 'branch', target_id: b.label });
    expect(created[0]!.detail).toEqual({ to: 'Chi nhánh 1' });
    expect(renamed[0]).toMatchObject({ target_type: 'branch', target_id: b.label });
    expect(renamed[0]!.detail).toEqual({ from: 'Chi nhánh 1', to: 'Chi nhánh Hải Bà Trưng' });
    // Không có hai dòng cho một việc: trước đây còn dòng chép từ nhật ký kỹ thuật.
    expect((await activity(U.boss)).filter((r) => r.action === 'ad.branch.rename')).toHaveLength(1);
  });

  it('cài đặt văn phòng chỉ ghi trường thật sự đổi, mỗi trường cũ → mới', async () => {
    expect(
      (await op('of_set_office_settings', [T, U.boss, OFF, 'Văn phòng Thừa hành viên A', null])).ok,
    ).toBe(true);
    expect(
      (await op('of_set_office_settings', [T, U.boss, OFF, 'Văn phòng Thừa hành viên A', 'VP A']))
        .ok,
    ).toBe(true);
    // Đặt lại đúng giá trị hiện có: không ghi thêm.
    expect(
      (await op('of_set_office_settings', [T, U.boss, OFF, 'Văn phòng Thừa hành viên A', 'VP A']))
        .ok,
    ).toBe(true);
    const rows = await recs('of.settings.set');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ target_type: 'office', target_id: OFF });
    expect(rows[0]!.detail.changes).toEqual({
      legal_name: { from: null, to: 'Văn phòng Thừa hành viên A' },
    });
    expect(rows[1]!.detail.changes).toEqual({ display_name: { from: null, to: 'VP A' } });
  });

  it('lịch làm việc: ngày làm việc cũ → mới, ngày nghỉ thêm và bỏ có tên ngày', async () => {
    expect((await op('of_set_work_weekdays', [T, U.boss, OFF, [1, 2, 3, 4, 5]])).ok).toBe(true);
    expect((await op('of_set_work_weekdays', [T, U.boss, OFF, [1, 2, 3, 4, 5, 6]])).ok).toBe(true);
    expect((await op('of_set_work_weekdays', [T, U.boss, OFF, [1, 2, 3, 4, 5, 6]])).ok).toBe(true);
    const w = await recs('of.calendar.weekdays');
    expect(w.map((r) => r.detail)).toEqual([
      { from: null, to: [1, 2, 3, 4, 5] },
      { from: [1, 2, 3, 4, 5], to: [1, 2, 3, 4, 5, 6] },
    ]);
    expect((await op('of_add_holiday', [T, U.boss, OFF, '2027-02-06', 'Tết'])).ok).toBe(true);
    expect((await op('of_remove_holiday', [T, U.boss, OFF, '2027-02-06'])).ok).toBe(true);
    expect((await recs('of.calendar.holiday.add'))[0]!.detail).toEqual({
      day: '2027-02-06',
      label: 'Tết',
    });
    expect((await recs('of.calendar.holiday.remove'))[0]!.detail).toEqual({
      day: '2027-02-06',
      label: 'Tết',
    });
  });

  it('việc bị từ chối không ghi dòng nghiệp vụ', async () => {
    const before = (await recs('of.settings.set')).length + (await recs('ad.member.rename')).length;
    expect((await op('of_set_office_settings', [T, U.staff, OFF, 'Trái quyền', null])).ok).toBe(
      false,
    );
    expect((await op('ad_member_set_name', [T, U.staff, OFF, U.boss, 'Trái quyền'])).ok).toBe(
      false,
    );
    expect((await recs('of.settings.set')).length + (await recs('ad.member.rename')).length).toBe(
      before,
    );
  });

  it('email gửi thư vẫn được chép từ nhật ký kỹ thuật, không kèm máy chủ hay mật khẩu', async () => {
    const r = await op('of_set_mail_settings', [
      T,
      U.boss,
      OFF,
      'smtp.test',
      587,
      true,
      'user',
      'bí-mật-smtp',
      false,
      'no-reply@x.test',
    ]);
    expect(r.ok).toBe(true);
    const rows = await recs('of.mail_settings.set');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.target_type).toBe('office');
    expect(JSON.stringify(rows[0]!.detail)).not.toMatch(/bí-mật-smtp|smtp\.test/);
  });
});
