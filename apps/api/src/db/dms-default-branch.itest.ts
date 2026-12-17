import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Mỗi văn phòng phải có ít nhất một chi nhánh (0167): văn phòng chưa có thì tự tạo "Trụ sở chính", gắn hồ sơ hiện có,
// cấp cho thành viên hiện có để không ai mất quyền xem. PostgreSQL thật, dữ liệu giả lập.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const FILES = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort();
const MIGRATION = FILES.map((f) => readFileSync(resolve(DIR, f), 'utf8')).join('\n');
const BACKFILL = readFileSync(
  resolve(
    DIR,
    FILES.find((f) => f.startsWith('0167_office_default_branch'))!,
  ),
  'utf8',
);
const DB = `lo_dmsdb_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};

describe.skipIf(!ADMIN_URL)(
  'Chi nhánh mặc định cho văn phòng chưa có chi nhánh (PostgreSQL)',
  () => {
    const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
    let owner: pg.Pool;
    let app: pg.Pool;
    const id = () => randomUUID();
    const T = id();
    const OFF = id(); // chưa có chi nhánh, có hồ sơ và thành viên
    const OFF_HAS = id(); // đã có chi nhánh: không được đụng tới
    const OFF_EMPTY = id(); // chưa có chi nhánh, chưa có ai
    const B_OLD = id();
    const U = { admin: id(), a: id(), b: id() };
    let draftId = '';
    let recordedId = '';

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
    const list = async (u: string) =>
      (
        await call('SELECT id FROM dms_list_cases($1,$2,$3,$4,NULL,100,0)', [T, u, OFF, 'vtden'])
      ).map((r) => r.id as string);
    const branchesOf = async (office: string) =>
      (
        await owner.query(`SELECT id, name FROM branches WHERE office_id = $1 ORDER BY name`, [
          office,
        ])
      ).rows as { id: string; name: string }[];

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
      await owner.query(
        `INSERT INTO offices (id, tenant_id, name) VALUES ($1,$4,'VP A'),($2,$4,'VP có chi nhánh'),($3,$4,'VP trống')`,
        [OFF, OFF_HAS, OFF_EMPTY, T],
      );
      await owner.query(
        `INSERT INTO branches (id, tenant_id, office_id, name) VALUES ($1,$2,$3,'Chi nhánh cũ')`,
        [B_OLD, T, OFF_HAS],
      );
      for (const u of Object.values(U)) {
        await owner.query(`INSERT INTO users (id, tenant_id, external_ref) VALUES ($1,$2,$3)`, [
          u,
          T,
          u,
        ]);
        await owner.query(
          `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,$4)`,
          [T, u, OFF, u === U.admin ? 'ADMIN' : 'THANH_VIEN'],
        );
      }
      const g = await owner.query(
        `INSERT INTO dms_permission_groups (tenant_id, office_id, name) VALUES ($1,$2,'Văn thư') RETURNING id`,
        [T, OFF],
      );
      for (const p of ['read', 'draft', 'confirm'].map((a) => `vtden.${a}.all`))
        await owner.query(
          `INSERT INTO dms_group_permissions (tenant_id, group_id, permission) VALUES ($1,$2,$3)`,
          [T, g.rows[0].id, p],
        );
      for (const u of [U.a, U.b])
        await owner.query(
          `INSERT INTO dms_group_members (tenant_id, group_id, user_id) VALUES ($1,$2,$3)`,
          [T, g.rows[0].id, u],
        );

      // Hồ sơ trước khi có chi nhánh: một đã ghi sổ (của a), một bản nháp (của b).
      const rec = await op('dms_case_create_draft', [T, U.a, OFF, 'vtden', 'Đã ghi sổ', '{}']);
      recordedId = rec.label!;
      expect((await op('dms_case_record', [T, U.a, recordedId])).ok).toBe(true);
      const dr = await op('dms_case_create_draft', [T, U.b, OFF, 'vtden', 'Bản nháp', '{}']);
      draftId = dr.label!;
    });

    afterAll(async () => {
      await app?.end();
      await owner?.end();
      await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
      await admin.end();
    });

    it('trước khi chạy: văn phòng chưa có chi nhánh, hồ sơ chưa gắn chi nhánh', async () => {
      expect(await branchesOf(OFF)).toHaveLength(0);
      const rows = (
        await owner.query(`SELECT branch_id FROM dms_case_files WHERE office_id = $1`, [OFF])
      ).rows;
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => r.branch_id === null)).toBe(true);
    });

    it('chạy 0167: tạo "Trụ sở chính", gắn mọi hồ sơ (cả đã ghi sổ), cấp cho mọi thành viên', async () => {
      await owner.query(BACKFILL);
      const bs = await branchesOf(OFF);
      expect(bs.map((b) => b.name)).toEqual(['Trụ sở chính']);
      const bid = bs[0]!.id;
      const cases = (
        await owner.query(`SELECT id, branch_id, status FROM dms_case_files WHERE office_id = $1`, [
          OFF,
        ])
      ).rows;
      expect(cases.map((c) => c.branch_id)).toEqual([bid, bid]);
      expect(cases.map((c) => c.status).sort()).toEqual(['DRAFT', 'RECORDED']);
      const access = (
        await owner.query(
          `SELECT user_id, granted_by, grant_reason FROM dms_branch_access WHERE branch_id = $1 AND revoked_at IS NULL`,
          [bid],
        )
      ).rows;
      expect(access.map((r) => r.user_id).sort()).toEqual([U.admin, U.a, U.b].sort());
      expect(access.every((r) => r.granted_by === U.admin)).toBe(true);
      expect(access[0]!.grant_reason).toContain('ít nhất một chi nhánh');
    });

    it('có nhật ký: tạo chi nhánh và từng hồ sơ được gắn', async () => {
      const bid = (await branchesOf(OFF))[0]!.id;
      const created = await owner.query(
        `SELECT actor_id, detail FROM dms_audit_records WHERE action = 'ad.branch.create' AND target_id = $1`,
        [bid],
      );
      expect(created.rows).toHaveLength(1);
      expect(created.rows[0].actor_id).toBe(U.admin);
      expect(created.rows[0].detail).toMatchObject({ by: 'AUTO_DEFAULT', to: 'Trụ sở chính' });
      const set = await owner.query(
        `SELECT target_id, detail FROM dms_audit_records WHERE action = 'dms.case.set_branch' AND office_id = $1`,
        [OFF],
      );
      expect(set.rows.map((r) => r.target_id).sort()).toEqual([recordedId, draftId].sort());
      expect(set.rows.every((r) => r.detail.by === 'AUTO_DEFAULT')).toBe(true);
    });

    it('không ai mất quyền xem: a và b vẫn thấy hồ sơ, tạo hồ sơ mới tự gắn chi nhánh mặc định', async () => {
      expect(await list(U.a)).toContain(recordedId);
      expect(await list(U.b)).toContain(recordedId);
      expect(await list(U.b)).toContain(draftId);
      const bid = (await branchesOf(OFF))[0]!.id;
      const r = await op('dms_case_create_draft', [T, U.a, OFF, 'vtden', 'Mới', '{}']);
      expect(r).toMatchObject({ ok: true, code: 'CASE_DRAFT_CREATED' });
      const row = await owner.query(`SELECT branch_id FROM dms_case_files WHERE id = $1`, [
        r.label,
      ]);
      expect(row.rows[0].branch_id).toBe(bid);
    });

    it('dms_case_branch trả tên chi nhánh của hồ sơ cho người xem được; hồ sơ lạ thì rỗng', async () => {
      const bid = (await branchesOf(OFF))[0]!.id;
      const r = await call('SELECT * FROM dms_case_branch($1,$2,$3)', [T, U.a, recordedId]);
      expect(r).toEqual([{ branch_id: bid, branch_name: 'Trụ sở chính' }]);
      expect(await call('SELECT * FROM dms_case_branch($1,$2,$3)', [T, U.a, id()])).toEqual([]);
    });

    it('văn phòng chưa có ai: vẫn có chi nhánh, không có cấp phát nào', async () => {
      const bs = await branchesOf(OFF_EMPTY);
      expect(bs.map((b) => b.name)).toEqual(['Trụ sở chính']);
      const n = await owner.query(
        `SELECT count(*)::int AS n FROM dms_branch_access WHERE office_id = $1`,
        [OFF_EMPTY],
      );
      expect(n.rows[0].n).toBe(0);
    });

    it('văn phòng đã có chi nhánh thì không bị đụng tới; chạy lại không đổi gì', async () => {
      expect((await branchesOf(OFF_HAS)).map((b) => b.id)).toEqual([B_OLD]);
      const before = await owner.query(`SELECT count(*)::int AS n FROM dms_branch_access`);
      const audits = await owner.query(`SELECT count(*)::int AS n FROM dms_audit_records`);
      await owner.query(BACKFILL);
      expect((await branchesOf(OFF)).map((b) => b.name)).toEqual(['Trụ sở chính']);
      expect(
        (await owner.query(`SELECT count(*)::int AS n FROM dms_branch_access`)).rows[0].n,
      ).toBe(before.rows[0].n);
      expect(
        (await owner.query(`SELECT count(*)::int AS n FROM dms_audit_records`)).rows[0].n,
      ).toBe(audits.rows[0].n);
    });
  },
);
