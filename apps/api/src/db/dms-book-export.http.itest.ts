import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../app.module';
import { SyntheticHeaderResolver } from '../http/actor';

// Xuất sổ nghiệp vụ qua HTTP thật: quyền "Xuất sổ nghiệp vụ", xem trước, tự kiểm tra thiếu dòng, nhật ký. Dữ liệu giả lập.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const MIGRATION = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const DB = `lo_dmsbh_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

describe.skipIf(!ADMIN_URL)('Xuất sổ nghiệp vụ theo quyền (HTTP)', () => {
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  let owner: pg.Pool;
  let appPool: pg.Pool;
  let server: INestApplication;
  let base = '';
  const id = () => randomUUID();
  const T = id();
  const OFF = id();
  const B1 = id();
  const B2 = id();
  const U = { admin: id(), a: id(), b: id(), exporter: id() };
  const YEAR = new Date().getFullYear();
  const URL_OF = (format: string, extra = '') =>
    `/dms/books/S-02?officeId=${OFF}&year=${YEAR}&format=${format}${extra}`;

  const get = (path: string, user: string) =>
    fetch(`${base}${path}`, { headers: { 'x-synthetic-user': user, 'x-synthetic-tenant': T } });
  const sql = async (text: string, args: unknown[]) => {
    const client = await appPool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [T]);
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
  const op = async (fn: string, args: unknown[]) =>
    (
      await sql(
        `SELECT (r).ok, (r).code, (r).label FROM (SELECT ${fn}(${args.map((_, i) => '$' + String(i + 1)).join(',')}) AS r) q`,
        args,
      )
    )[0] as { ok: boolean; code: string; label: string | null };
  const mk = async (user: string, branch: string, n: number) => {
    const c = await op('dms_case_create_draft', [
      T,
      user,
      OFF,
      'vibang',
      `Hồ sơ ${n}`,
      JSON.stringify({
        nguoi_yeu_cau: `Người yêu cầu ${n}`,
        noi_dung_yeu_cau: `Nội dung ${n}`,
        so_dien_thoai: '0987654321',
        ghi_chu_noi_bo: 'BÍ MẬT NỘI BỘ',
      }),
      branch,
    ]);
    expect(c.ok, c.code).toBe(true);
    expect((await op('dms_case_record', [T, user, c.label])).ok).toBe(true);
    return c.label!;
  };
  const exportLogs = () =>
    sql(
      `SELECT actor_id, detail FROM dms_audit_records WHERE tenant_id = $1 AND action = 'dms.book.export' ORDER BY id`,
      [T],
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
    appPool = new pg.Pool({ connectionString: appUrl.toString(), max: 6 });
    server = await NestFactory.create(
      AppModule.register({ pool: appPool, resolver: new SyntheticHeaderResolver() }),
      { logger: false },
    );
    await server.listen(0);
    base = (await server.getUrl()).replace('[::1]', 'localhost');

    await owner.query(`INSERT INTO tenants (id, name) VALUES ($1,'A')`, [T]);
    await owner.query(`INSERT INTO offices (id, tenant_id, name) VALUES ($1,$2,'VP A')`, [OFF, T]);
    await owner.query(
      `INSERT INTO branches (id, tenant_id, office_id, name) VALUES ($1,$3,$4,'Chi nhánh 1'),($2,$3,$4,'Chi nhánh 2')`,
      [B1, B2, T, OFF],
    );
    for (const [k, uid] of Object.entries(U)) {
      await owner.query(`INSERT INTO users (id, tenant_id, external_ref) VALUES ($1,$2,$3)`, [
        uid,
        T,
        uid,
      ]);
      await owner.query(
        `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,$4)`,
        [T, uid, OFF, k === 'admin' ? 'ADMIN' : 'THANH_VIEN'],
      );
    }
    const group = async (name: string, perms: string[], users: string[]) => {
      const g = (
        await owner.query(
          `INSERT INTO dms_permission_groups (tenant_id, office_id, name) VALUES ($1,$2,$3) RETURNING id`,
          [T, OFF, name],
        )
      ).rows[0].id;
      for (const p of perms)
        await owner.query(
          `INSERT INTO dms_group_permissions (tenant_id, group_id, permission) VALUES ($1,$2,$3)`,
          [T, g, p],
        );
      for (const u of users)
        await owner.query(
          `INSERT INTO dms_group_members (tenant_id, group_id, user_id) VALUES ($1,$2,$3)`,
          [T, g, u],
        );
    };
    await group(
      'Soạn vi bằng',
      ['vibang.read.all', 'vibang.draft.all', 'vibang.confirm.all'],
      [U.a, U.b],
    );
    await group('Xuất sổ', ['dms.book.export'], [U.exporter]);
    await op('dms_branch_access_set', [T, U.admin, OFF, U.a, B1, true, 'phân công']);
    await op('dms_branch_access_set', [T, U.admin, OFF, U.b, B2, true, 'phân công']);
    await mk(U.a, B1, 1);
    const c2 = await mk(U.b, B2, 2);
    await mk(U.a, B1, 3);
    expect((await op('dms_case_void', [T, U.admin, c2, 'Nhập nhầm'])).ok).toBe(true);
  }, 120_000);

  afterAll(async () => {
    await server?.close();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });

  it('người có quyền xuất tải CSV ĐỦ 3 dòng (cả chi nhánh khác và dòng hủy), không lộ cột ngoài sổ', async () => {
    const res = await get(URL_OF('csv'), U.exporter);
    expect(res.status).toBe(200);
    const text = await res.text();
    for (const n of [1, 2, 3]) expect(text).toContain(`Người yêu cầu ${n}`);
    expect(text).toMatch(/hủy/i);
    expect(text).not.toContain('0987654321');
    expect(text).not.toContain('BÍ MẬT NỘI BỘ');
    // Admin mặc nhiên có quyền.
    expect((await get(URL_OF('csv'), U.admin)).status).toBe(200);
  });

  it('người chỉ có quyền xem (kể cả xem mọi hồ sơ của một chi nhánh) bị chặn tải PDF, Word, CSV ở máy chủ', async () => {
    for (const format of ['csv', 'pdf', 'docx']) {
      for (const u of [U.a, U.b]) {
        const res = await get(URL_OF(format), u);
        expect(res.status, `${u} ${format}`).toBe(403);
        expect(((await res.json()) as Json).code).toBe('BOOK_EXPORT_FORBIDDEN');
      }
    }
  });

  it('xem trước PDF: ai xem được hồ sơ cũng xem trước được; có quyền thì đủ dòng, thiếu quyền thì có cảnh báo', async () => {
    const before = (await exportLogs()).length;
    const full = await get(URL_OF('pdf', '&preview=1'), U.exporter);
    const partial = await get(URL_OF('pdf', '&preview=1'), U.a);
    expect(full.status).toBe(200);
    expect(partial.status).toBe(200);
    const fullBuf = Buffer.from(await full.arrayBuffer());
    const partialBuf = Buffer.from(await partial.arrayBuffer());
    expect(fullBuf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(partialBuf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(full.headers.get('content-disposition')).toBeNull();
    // Xem trước không phải là xuất: không ghi nhật ký xuất sổ.
    expect((await exportLogs()).length).toBe(before);
    // preview chỉ dùng với PDF.
    expect((await get(URL_OF('csv', '&preview=1'), U.exporter)).status).toBe(400);
  });

  it('JSON (trang chi tiết hồ sơ) vẫn theo quyền xem, không phải bản xuất', async () => {
    const a = (await (await get(URL_OF('json'), U.a)).json()) as Json;
    expect(a.rows.map((r: Json) => r.stt)).toEqual([1, 3]);
    const none = (await (await get(URL_OF('json'), U.exporter)).json()) as Json;
    expect(none.rows).toEqual([]);
  });

  it('kiểm tra trước khi xuất: người có quyền nhận kết quả đủ dòng; người không có quyền chỉ nhận allowed=false', async () => {
    const ok = (await (
      await get(`/dms/books/S-02/check?officeId=${OFF}&year=${YEAR}`, U.exporter)
    ).json()) as Json;
    expect(ok.allowed).toBe(true);
    expect(ok.check).toMatchObject({
      complete: true,
      rows: 3,
      lastStt: 3,
      missingCount: 0,
      missing: [],
    });
    const no = (await (
      await get(`/dms/books/S-02/check?officeId=${OFF}&year=${YEAR}`, U.a)
    ).json()) as Json;
    expect(no).toEqual({ allowed: false, check: null });
  });

  it('xuất ghi nhật ký: ai xuất, định dạng, số dòng và "đủ dòng"; lần bị từ chối không ghi nhật ký xuất', async () => {
    const logs = await exportLogs();
    const mine = logs.filter((l) => l.actor_id === U.exporter);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.detail).toMatchObject({
      book: 'S-02',
      format: 'csv',
      rows: 3,
      filters: { complete: true, missing: 0, last_stt: 3 },
    });
    expect(logs.some((l) => l.actor_id === U.a)).toBe(false);
    const deny = await sql(
      `SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = $1 AND action = 'dms.book.export' AND reason = 'BOOK_EXPORT_FORBIDDEN'`,
      [T],
    );
    expect(deny[0]!.n).toBeGreaterThanOrEqual(6);
  });

  it('cảnh báo thiếu dòng: bộ đếm vượt số dòng thì báo STT thiếu, vẫn tải được và nhật ký ghi chưa đủ', async () => {
    await owner.query(
      `UPDATE dms_book_counters SET last_value = last_value + 2 WHERE tenant_id = $1 AND book = 'S-02'`,
      [T],
    );
    const chk = (await (
      await get(`/dms/books/S-02/check?officeId=${OFF}&year=${YEAR}`, U.exporter)
    ).json()) as Json;
    expect(chk.check).toMatchObject({
      complete: false,
      missing: [4, 5],
      missingCount: 2,
      lastStt: 5,
    });
    expect((await get(URL_OF('pdf'), U.exporter)).status).toBe(200);
    const last = (await exportLogs()).filter((l) => l.actor_id === U.exporter).at(-1)!;
    expect(last.detail).toMatchObject({
      format: 'pdf',
      filters: { complete: false, missing: 2, last_stt: 5 },
    });
  });
});
