import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// DMS (0153): nhóm lọc của Lịch sử hoạt động (xuất, sửa đổi, tài liệu cũ, eTHV) và tên đối tượng. PostgreSQL thật, dữ liệu giả lập.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const MIGRATION = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const DB = `lo_dmsg_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};

describe.skipIf(!ADMIN_URL)(
  'DMS nhóm lọc và tên đối tượng của Lịch sử hoạt động (PostgreSQL)',
  () => {
    const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
    let owner: pg.Pool;
    let app: pg.Pool;
    const id = () => randomUUID();
    const T = id();
    const OFF = id();
    const U = { boss: id(), member: id(), target: id() };
    const BRANCH = id();
    let group = '';
    let batch = '';
    let legacyFile = '';

    const list = async (viewer: string, g: string | null, q: string | null = null) => {
      const client = await app.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [T]);
        const res = await client.query(
          `SELECT action, target_type, target_label, total FROM dms_activity_list($1,$2,$3,$4,$5,200,0)`,
          [T, viewer, OFF, g, q],
        );
        await client.query('COMMIT');
        return res.rows as {
          action: string;
          target_type: string;
          target_label: string | null;
          total: string;
        }[];
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
    };
    const rec = (action: string, type: string, target: string, detail: object = {}) =>
      owner.query(`SELECT dms_audit_rec($1,$2,$3,$4,$5,$6,$7)`, [
        T,
        OFF,
        U.boss,
        action,
        type,
        target,
        JSON.stringify(detail),
      ]);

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
      await owner.query(`INSERT INTO offices (id, tenant_id, name) VALUES ($1,$2,'VP A')`, [
        OFF,
        T,
      ]);
      for (const [name, uid] of Object.entries(U)) {
        await owner.query(
          `INSERT INTO users (id, tenant_id, external_ref, full_name) VALUES ($1,$2,$3,$4)`,
          [uid, T, uid, name === 'target' ? 'Nguyễn Văn Đích' : name],
        );
        await owner.query(
          `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,$4)`,
          [T, uid, OFF, name === 'boss' ? 'ADMIN' : 'THANH_VIEN'],
        );
      }
      await owner.query(
        `INSERT INTO branches (id, tenant_id, office_id, name) VALUES ($1,$2,$3,'Chi nhánh Hải Phòng')`,
        [BRANCH, T, OFF],
      );
      group = (
        await owner.query(
          `INSERT INTO dms_permission_groups (tenant_id, office_id, name) VALUES ($1,$2,'Nhóm kiểm thử') RETURNING id`,
          [T, OFF],
        )
      ).rows[0].id;
      batch = (
        await owner.query(
          `INSERT INTO dms_legacy_batches (tenant_id, office_id, label, created_by) VALUES ($1,$2,'Ổ D lưu trữ',$3) RETURNING id`,
          [T, OFF, U.boss],
        )
      ).rows[0].id;
      legacyFile = (
        await owner.query(
          `INSERT INTO dms_legacy_files (tenant_id, office_id, batch_id, rel_path, file_name, size_bytes, sha256, mime, object_key, created_by)
         VALUES ($1,$2,$3,'a/vi-bang-1.pdf','vi-bang-1.pdf',10,$4,'application/pdf','k',$5) RETURNING id`,
          [T, OFF, batch, 'a'.repeat(64), U.boss],
        )
      ).rows[0].id;

      await rec('dms.case.export', 'export', id(), { book: 'S-02', rows: 3 });
      await rec('dms.book.export', 'export', id(), { book: 'S-02', rows: 5 });
      await rec('dms.edit_grant.request', 'office', OFF);
      await rec('dms.amendment.window', 'office', OFF, { hours: 48 });
      await rec('dms.legacy.register', 'legacy_file', legacyFile, { file_name: 'vi-bang-1.pdf' });
      await rec('dms.legacy.batch_open', 'legacy_batch', batch, { ocr: true });
      await rec('dms.ethv.batch_switch', 'office', OFF, { enabled: true });
      await rec('ad.member.suspend', 'user', U.target, { reason: 'nghỉ phép' });
      await rec('dms.group.create', 'group', group, { name: 'Nhóm kiểm thử' });
      await rec('ad.branch.rename', 'branch', BRANCH, { from: 'A', to: 'Chi nhánh Hải Phòng' });
    });

    afterAll(async () => {
      await app?.end();
      await owner?.end();
      await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
      await admin.end();
    });

    it('"Tất cả" không liệt kê từng tệp tài liệu cũ, nhóm "legacy" thì có', async () => {
      const all = await list(U.boss, null);
      expect(all.map((r) => r.action)).not.toContain('dms.legacy.register');
      expect(all.map((r) => r.action)).toContain('dms.legacy.batch_open');
      expect(Number(all[0]!.total)).toBe(all.length);
      const legacy = await list(U.boss, 'legacy');
      expect(legacy.map((r) => r.action).sort()).toEqual([
        'dms.legacy.batch_open',
        'dms.legacy.register',
      ]);
    });

    it('nhóm export, edit, ethv, permission lọc đúng', async () => {
      expect((await list(U.boss, 'export')).map((r) => r.action).sort()).toEqual([
        'dms.book.export',
        'dms.case.export',
      ]);
      expect((await list(U.boss, 'edit')).map((r) => r.action).sort()).toEqual([
        'dms.amendment.window',
        'dms.edit_grant.request',
      ]);
      expect((await list(U.boss, 'ethv')).map((r) => r.action)).toEqual(['dms.ethv.batch_switch']);
      const perm = (await list(U.boss, 'permission')).map((r) => r.action);
      expect(perm).toEqual(
        expect.arrayContaining(['ad.member.suspend', 'dms.group.create', 'ad.branch.rename']),
      );
      expect(perm).not.toContain('dms.case.export');
      // Việc xuất không còn lẫn vào nhóm hồ sơ.
      expect((await list(U.boss, 'case')).map((r) => r.action)).not.toContain('dms.case.export');
    });

    it('nhóm lạ trả rỗng; người thường không xem được', async () => {
      expect(await list(U.boss, 'khong-co')).toEqual([]);
      expect(await list(U.member, null)).toEqual([]);
    });

    it('target_label cho tài khoản, nhóm quyền, chi nhánh, đợt và tệp tài liệu cũ', async () => {
      const label = (rows: Awaited<ReturnType<typeof list>>, action: string) =>
        rows.find((r) => r.action === action)?.target_label;
      const all = await list(U.boss, null);
      expect(label(all, 'ad.member.suspend')).toContain('Nguyễn Văn Đích');
      expect(label(all, 'dms.group.create')).toBe('Nhóm kiểm thử');
      expect(label(all, 'ad.branch.rename')).toBe('Chi nhánh Hải Phòng');
      expect(label(all, 'dms.legacy.batch_open')).toBe('Ổ D lưu trữ');
      expect(label(await list(U.boss, 'legacy'), 'dms.legacy.register')).toBe('vi-bang-1.pdf');
      expect(label(all, 'dms.case.export')).toBeNull();
    });

    it('tìm theo người làm vẫn đúng và đếm total theo kết quả tìm', async () => {
      const found = await list(U.boss, 'export', 'boss');
      expect(found).toHaveLength(2);
      expect(Number(found[0]!.total)).toBe(2);
      expect(await list(U.boss, 'export', 'khong-ai-ten-nhu-vay')).toEqual([]);
    });
  },
);
