import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../app.module';
import { SyntheticHeaderResolver } from '../http/actor';
import { XLSX_MIME } from '../office/xlsx-export';

// Nhập hồ sơ Tống đạt từ Excel qua HTTP thật + PostgreSQL thật. Toàn bộ dữ liệu giả lập.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const MIGRATION = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const DB = `lo_dmsi_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function workbook(rows: (string | null)[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Tống đạt');
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const HEAD = [
  'Loại văn bản',
  'Số, ngày, tháng, năm văn bản tống đạt',
  'Cơ quan Tòa án',
  'Cơ quan THADS',
  'Ngày, tháng, năm tống đạt',
  'Hình thức tống đạt đã thực hiện',
];

describe.skipIf(!ADMIN_URL)('Nhập Tống đạt từ Excel (PostgreSQL)', () => {
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  let owner: pg.Pool;
  let appPool: pg.Pool;
  let server: INestApplication;
  let base = '';
  const T = randomUUID();
  const OFF = randomUUID();
  const U = { td: randomUUID(), other: randomUUID(), none: randomUUID() };

  const call = async (
    method: string,
    path: string,
    user: string,
    body?: unknown,
    type?: string,
  ) => {
    const isJson = body !== undefined && type === undefined;
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        'x-synthetic-user': user,
        'x-synthetic-tenant': T,
        ...(body === undefined ? {} : { 'content-type': type ?? 'application/json' }),
      },
      body: body === undefined ? undefined : isJson ? JSON.stringify(body) : (body as Buffer),
    });
    const bytes = Buffer.from(await res.arrayBuffer());
    const text = bytes.toString('utf8');
    return {
      status: res.status,
      type: res.headers.get('content-type') ?? '',
      bytes,
      json: (text.startsWith('{') ? JSON.parse(text) : {}) as Json,
    };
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
    appPool = new pg.Pool({ connectionString: appUrl.toString(), max: 8 });
    server = await NestFactory.create(
      AppModule.register({
        pool: appPool,
        resolver: new SyntheticHeaderResolver(),
        fileStore: null,
      }),
      { logger: false },
    );
    await server.listen(0);
    base = (await server.getUrl()).replace('[::1]', 'localhost');
    await owner.query(`INSERT INTO tenants (id, name) VALUES ($1,'A')`, [T]);
    await owner.query(`INSERT INTO offices (id, tenant_id, name) VALUES ($1,$2,'VP A')`, [OFF, T]);
    for (const u of Object.values(U))
      await owner.query(`INSERT INTO users (id, tenant_id, external_ref) VALUES ($1,$2,$3)`, [
        u,
        T,
        u,
      ]);
    const g = (
      await owner.query(
        `INSERT INTO dms_permission_groups (tenant_id, office_id, name) VALUES ($1,$2,'Tống đạt') RETURNING id`,
        [T, OFF],
      )
    ).rows[0].id as string;
    for (const x of ['read', 'draft', 'confirm', 'add_document'])
      await owner.query(
        `INSERT INTO dms_group_permissions (tenant_id, group_id, permission) VALUES ($1,$2,$3)`,
        [T, g, `tongdat.${x}.own`],
      );
    await owner.query(
      `INSERT INTO dms_group_permissions (tenant_id, group_id, permission) VALUES ($1,$2,'dms.book.export')`,
      [T, g],
    );
    // `other` chỉ được nhập Vi bằng: không có quyền tạo hồ sơ Tống đạt.
    const g2 = (
      await owner.query(
        `INSERT INTO dms_permission_groups (tenant_id, office_id, name) VALUES ($1,$2,'Vi bằng') RETURNING id`,
        [T, OFF],
      )
    ).rows[0].id as string;
    await owner.query(
      `INSERT INTO dms_group_permissions (tenant_id, group_id, permission) VALUES ($1,$2,'vibang.draft.own')`,
      [T, g2],
    );
    await owner.query(
      `INSERT INTO dms_group_members (tenant_id, group_id, user_id) VALUES ($1,$2,$3)`,
      [T, g, U.td],
    );
    await owner.query(
      `INSERT INTO dms_group_members (tenant_id, group_id, user_id) VALUES ($1,$2,$3)`,
      [T, g2, U.other],
    );
  });

  afterAll(async () => {
    await server?.close();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });

  it('tệp mẫu tải được và là xlsx hợp lệ; chưa đăng nhập thì 401', async () => {
    const r = await call('GET', '/dms/import/tongdat/template', U.td);
    expect(r.status).toBe(200);
    expect(r.type).toContain(XLSX_MIME);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.bytes as unknown as ArrayBuffer);
    expect(wb.worksheets[0]!.getRow(2).getCell(4).value).toBe('CƠ QUAN TÒA ÁN');
    const anon = await fetch(`${base}/dms/import/tongdat/template`);
    expect(anon.status).toBe(401);
  });

  it('xem trước: đọc dòng, báo lỗi từng dòng, không tạo hồ sơ nào', async () => {
    const buf = await workbook([
      HEAD,
      [
        'Bản án',
        '12A/2026/QĐ-TA ngày 10/10/2026',
        'TAND quận Hai Bà Trưng',
        null,
        '15/10/2026',
        'niem yet',
      ],
      [
        'Quyết định',
        '45/QĐ-THA ngày 11/10/2026',
        null,
        'Chi cục THADS quận Cầu Giấy',
        '31/02/2026',
        null,
      ],
    ]);
    const r = await call(
      'POST',
      `/dms/import/tongdat/preview?officeId=${OFF}`,
      U.td,
      buf,
      XLSX_MIME,
    );
    expect(r.status).toBe(200);
    expect(r.json.rows).toHaveLength(2);
    expect(r.json.rows[0]).toMatchObject({
      line: 2,
      errors: [],
      attributes: { co_quan_toa_an: 'TAND quận Hai Bà Trưng', hinh_thuc_tong_dat: 'Niêm yết' },
    });
    expect(r.json.rows[1].errors[0]).toContain('Ngày tống đạt');
    const n = (
      await owner.query(`SELECT count(*)::int AS n FROM dms_case_files WHERE tenant_id = $1`, [T])
    ).rows[0].n;
    expect(n).toBe(0);
  });

  it('xem trước từ chối tệp sai loại hoặc giả xlsx', async () => {
    const pdf = await call(
      'POST',
      `/dms/import/tongdat/preview?officeId=${OFF}`,
      U.td,
      Buffer.from('%PDF-1.4'),
      'application/pdf',
    );
    expect(pdf.status).toBe(422);
    expect(pdf.json.code).toBe('INVALID_DOCUMENT');
    const fake = await call(
      'POST',
      `/dms/import/tongdat/preview?officeId=${OFF}`,
      U.td,
      Buffer.from('không phải zip'),
      XLSX_MIME,
    );
    expect(fake.status).toBe(422);
    const noHeader = await call(
      'POST',
      `/dms/import/tongdat/preview?officeId=${OFF}`,
      U.td,
      await workbook([
        ['a', 'b'],
        ['c', 'd'],
      ]),
      XLSX_MIME,
    );
    expect(noHeader.status).toBe(422);
    expect(noHeader.json.code).toBe('IMPORT_NO_HEADER');
  });

  it('xem trước cần quyền tạo nháp Tống đạt ở văn phòng (kiểm trước khi đọc tệp) và officeId', async () => {
    const buf = await workbook([HEAD, ['A', '1', 'T', null, null, null]]);
    const denied = await call(
      'POST',
      `/dms/import/tongdat/preview?officeId=${OFF}`,
      U.other,
      buf,
      XLSX_MIME,
    );
    expect(denied.status).toBe(403);
    const none = await call(
      'POST',
      `/dms/import/tongdat/preview?officeId=${OFF}`,
      U.none,
      buf,
      XLSX_MIME,
    );
    expect(none.status).toBe(403);
    const noOffice = await call('POST', '/dms/import/tongdat/preview', U.td, buf, XLSX_MIME);
    expect(noOffice.status).toBe(400);
  });

  it('nhập: mỗi dòng một hồ sơ NHÁP (chưa có STT); dòng lỗi bị bỏ qua; ghi sổ rồi sổ S-01 hiện tên cơ quan', async () => {
    const rows = [
      {
        line: 2,
        attributes: {
          loai_van_ban: 'Bản án',
          so_ngay_van_ban: '12A/2026/QĐ-TA ngày 10/10/2026',
          co_quan_toa_an: 'TAND quận Hai Bà Trưng',
          ngay_tong_dat: '15/10/2026',
        },
      },
      {
        line: 3,
        attributes: {
          loai_van_ban: 'Quyết định',
          so_ngay_van_ban: '45/QĐ ngày 11/10/2026',
          co_quan_thads: 'Chi cục THADS Cầu Giấy',
        },
      },
      { line: 4, attributes: { loai_van_ban: 'Lỗi', ngay_tong_dat: '31/02/2026' } },
      { line: 5, attributes: { loai_van_ban: 'Khóa lạ bị bỏ', hack: 'x' } },
    ];
    const r = await call('POST', '/dms/import/tongdat/commit', U.td, { officeId: OFF, rows });
    expect(r.status).toBe(200);
    expect(r.json.created.map((c: Json) => c.line)).toEqual([2, 3, 5]);
    expect(r.json.failed).toEqual([
      { line: 4, code: 'ROW_INVALID', errors: [expect.stringContaining('Ngày tống đạt')] },
    ]);
    const drafts = await owner.query(
      `SELECT id, status, domain, attributes FROM dms_case_files WHERE tenant_id = $1 ORDER BY created_at`,
      [T],
    );
    expect(drafts.rows).toHaveLength(3);
    expect(drafts.rows.every((d: Json) => d.status === 'DRAFT' && d.domain === 'tongdat')).toBe(
      true,
    );
    expect(drafts.rows[2].attributes).not.toHaveProperty('hack');
    expect(drafts.rows[0].attributes.co_quan_toa_an).toBe('TAND quận Hai Bà Trưng');

    const id = r.json.created[0].id as string;
    const rec = await call('POST', `/dms/cases/${id}/record`, U.td, {});
    expect(rec.status).toBe(200);
    const year = new Date().getUTCFullYear();
    const book = await call('GET', `/dms/books/S-01?officeId=${OFF}&year=${year}`, U.td);
    expect(book.status).toBe(200);
    expect(book.json.rows).toHaveLength(1);
    expect(book.json.rows[0].case_attributes.co_quan_toa_an).toBe('TAND quận Hai Bà Trưng');
    const csv = await call('GET', `/dms/books/S-01?officeId=${OFF}&year=${year}&format=csv`, U.td);
    expect(csv.bytes.toString('utf8')).toContain('TAND quận Hai Bà Trưng');
    expect(csv.bytes.toString('utf8')).not.toContain('✓');
  });

  it('người không có quyền tạo hồ sơ Tống đạt không nhập được (DB từ chối từng dòng), không hồ sơ nào được tạo', async () => {
    const before = (
      await owner.query(`SELECT count(*)::int AS n FROM dms_case_files WHERE tenant_id = $1`, [T])
    ).rows[0].n;
    const r = await call('POST', '/dms/import/tongdat/commit', U.other, {
      officeId: OFF,
      rows: [{ line: 2, attributes: { loai_van_ban: 'Bản án' } }],
    });
    expect(r.status).toBe(200);
    expect(r.json.created).toEqual([]);
    expect(r.json.failed).toHaveLength(1);
    expect(r.json.failed[0].code).toBe('PERMISSION_DENIED');
    const after = (
      await owner.query(`SELECT count(*)::int AS n FROM dms_case_files WHERE tenant_id = $1`, [T])
    ).rows[0].n;
    expect(after).toBe(before);
  });

  it('nhập từ chối dữ liệu sai dạng và quá 100 dòng một lượt', async () => {
    const tooMany = Array.from({ length: 101 }, (_, i) => ({
      line: i + 1,
      attributes: { loai_van_ban: 'A' },
    }));
    expect(
      (await call('POST', '/dms/import/tongdat/commit', U.td, { officeId: OFF, rows: tooMany }))
        .status,
    ).toBe(400);
    expect(
      (await call('POST', '/dms/import/tongdat/commit', U.td, { officeId: OFF, rows: [] })).status,
    ).toBe(400);
    expect(
      (
        await call('POST', '/dms/import/tongdat/commit', U.td, {
          officeId: OFF,
          rows: [{ line: 1, attributes: { loai_van_ban: 5 } }],
        })
      ).status,
    ).toBe(400);
  });
});
