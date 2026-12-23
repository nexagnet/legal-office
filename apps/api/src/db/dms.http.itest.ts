import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../app.module';
import { SyntheticHeaderResolver } from '../http/actor';
import { LocalFileStore } from '../storage/file-store';
import { loadEthvSigner } from '../dms/ethv-ticket';
import { withRequiredColumns } from './dms-required-fixture';

// DMS qua HTTP thật + PostgreSQL thật + kho tệp trên đĩa. Toàn bộ dữ liệu giả lập.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const MIGRATION = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const DB = `lo_dmsh_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};
type Row = Record<string, unknown> & { id?: string; name?: string };
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const PDF = Buffer.from('%PDF-1.4\n% synthetic scan\n');

describe.skipIf(!ADMIN_URL)('DMS HTTP (PostgreSQL + kho tệp)', () => {
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  let owner: pg.Pool;
  let appPool: pg.Pool;
  let server: INestApplication;
  let base = '';
  const storeDir = mkdtempSync(join(tmpdir(), 'lo-dms-'));
  const id = () => randomUUID();
  const T = id();
  const OFF = id();
  const U = { a: id(), b: id(), approver1: id(), approver2: id(), proposer: id(), none: id() };

  const api = async (method: string, path: string, user: string, rawBody?: unknown) => {
    const body = withRequiredColumns(method, path, rawBody);
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        'x-synthetic-user': user,
        'x-synthetic-tenant': T,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const t = await res.text();
    return { status: res.status, json: t ? (JSON.parse(t) as Json) : {} };
  };
  const upload = async (path: string, user: string, bytes: Buffer, type = 'application/pdf') => {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': type, 'x-synthetic-user': user, 'x-synthetic-tenant': T },
      body: bytes,
    });
    const t = await res.text();
    return { status: res.status, json: t ? (JSON.parse(t) as Json) : {} };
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
        fileStore: new LocalFileStore(storeDir),
        ethvSigner: loadEthvSigner({
          ETHV_SIGNING_KEY: generateKeyPairSync('ed25519')
            .privateKey.export({ type: 'pkcs8', format: 'der' })
            .toString('base64'),
        }),
      }),
      { logger: false },
    );
    await server.listen(0);
    base = (await server.getUrl()).replace('[::1]', 'localhost');

    await owner.query(`INSERT INTO tenants (id, name) VALUES ($1,'A')`, [T]);
    await owner.query(`INSERT INTO offices (id, tenant_id, name) VALUES ($1,$2,'VP A')`, [OFF, T]);
    for (const u of Object.values(U)) {
      await owner.query(`INSERT INTO users (id, tenant_id, external_ref) VALUES ($1,$2,$3)`, [
        u,
        T,
        u,
      ]);
    }
    const mk = async (name: string, perms: string[], users: string[]) => {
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
      return g as string;
    };
    const own = ['read', 'draft', 'confirm', 'add_document', 'download', 'amend_request'].map(
      (x) => `vibang.${x}.own`,
    );
    await mk('THV tạo', own, [U.a, U.b]);
    await mk('Xuất sổ nghiệp vụ', ['dms.book.export'], [U.a]);
    await mk('Đọc hồ sơ', ['vibang.read.all'], [U.approver1, U.approver2]);
    await mk('Người đề xuất', ['dms.permission.propose'], [U.proposer]);
    await mk(
      'Quản trị phân quyền',
      ['dms.permission.propose', 'dms.permission.approve', 'dms.amendment.approve'],
      [U.approver1, U.approver2],
    );
  });

  afterAll(async () => {
    await server?.close();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
    rmSync(storeDir, { recursive: true, force: true });
  });

  it('chưa đăng nhập thì 401; không có nhóm quyền thì 403', async () => {
    const res = await fetch(`${base}/dms/cases?officeId=${OFF}`);
    expect(res.status).toBe(401);
    const r = await api('POST', '/dms/cases', U.none, {
      officeId: OFF,
      domain: 'vibang',
      title: 'x',
    });
    expect(r.status).toBe(403);
    expect(r.json.code).toBe('PERMISSION_DENIED');
  });

  it('ghi sổ bị chặn khi thiếu cột bắt buộc hoặc ngày không có thật; xem trước báo đúng cột', async () => {
    const c = await api('POST', '/dms/cases', U.a, {
      officeId: OFF,
      domain: 'vibang',
      title: 'Thiếu cột',
      attributes: { nguoi_yeu_cau: '', so_ngay_vi_bang: '31/02/2026' },
    });
    expect(c.status).toBe(201);
    const id = c.json.label as string;
    const check = await api('GET', `/dms/cases/${id}/record-check`, U.a);
    expect(check.status).toBe(200);
    expect(check.json.problems).toEqual(
      expect.arrayContaining([
        { key: 'nguoi_yeu_cau', problem: 'missing' },
        { key: 'so_ngay_vi_bang', problem: 'bad_date' },
      ]),
    );
    const blocked = await api('POST', `/dms/cases/${id}/record`, U.a);
    expect(blocked.status).toBe(422);
    expect(blocked.json.code).toBe('REQUIRED_COLUMNS_MISSING');
    expect(
      (
        await api('PUT', `/dms/cases/${id}/draft`, U.a, {
          title: 'Đủ cột',
          attributes: {
            nguoi_yeu_cau: 'A',
            noi_dung_yeu_cau: 'N',
            so_ngay_vi_bang: '01/11/2026',
            dia_chi_noi_lap: 'Hà Nội',
          },
        })
      ).status,
    ).toBe(200);
    expect((await api('GET', `/dms/cases/${id}/record-check`, U.a)).json.problems).toEqual([]);
    expect((await api('POST', `/dms/cases/${id}/record`, U.a)).status).toBe(200);
  });

  it('vòng đời: tạo nháp → thêm tài liệu → tải tệp scan → ghi sổ → đếm → tải về → bất biến', async () => {
    const c = await api('POST', '/dms/cases', U.a, {
      officeId: OFF,
      domain: 'vibang',
      title: 'Vi bằng thử',
      attributes: { k: 1 },
    });
    expect(c.status).toBe(201);
    const caseId = c.json.label as string;
    expect(
      (
        await api('PUT', `/dms/cases/${caseId}/draft`, U.a, {
          title: 'Vi bằng thử 2',
          attributes: {
            nguoi_yeu_cau: 'A',
            noi_dung_yeu_cau: 'N',
            so_ngay_vi_bang: '01/11/2026',
            dia_chi_noi_lap: 'Hà Nội',
          },
        })
      ).status,
    ).toBe(200);

    const d = await api('POST', `/dms/cases/${caseId}/documents`, U.a, {
      kind: 'N-04',
      title: 'Vi bằng',
      isOfficial: true,
    });
    expect(d.status).toBe(201);
    const docId = d.json.label as string;

    const bad = await upload(
      `/dms/documents/${docId}/files?label=scan&isScan=true`,
      U.a,
      Buffer.from('không phải pdf'),
    );
    expect(bad.status).toBe(422);
    const up = await upload(
      `/dms/documents/${docId}/files?label=${encodeURIComponent('bản scan')}&isScan=true`,
      U.a,
      PDF,
    );
    expect(up.status).toBe(200);
    const fileId = up.json.label as string;

    expect((await api('POST', `/dms/cases/${caseId}/record`, U.a)).status).toBe(200);
    const one = await api('GET', `/dms/cases/${caseId}`, U.a);
    expect(one.status).toBe(200);
    expect(one.json).toMatchObject({
      id: caseId,
      status: 'RECORDED',
      title: 'Vi bằng thử 2',
      document_count: 1,
      scan_count: 1,
    });
    const list = await api('GET', `/dms/cases?officeId=${OFF}&domain=vibang`, U.a);
    const row = list.json.rows.find((r: Row) => r.id === caseId);
    expect(row).toMatchObject({ status: 'RECORDED', document_count: 1, scan_count: 1 });

    const dl = await fetch(`${base}/dms/files/${fileId}/download`, {
      headers: { 'x-synthetic-user': U.a, 'x-synthetic-tenant': T },
    });
    expect(dl.status).toBe(200);
    expect(Buffer.from(await dl.arrayBuffer())).toEqual(PDF);

    // Đã ghi sổ: sửa nháp bị 409; không có DELETE/PATCH; PUT lên tài liệu đã ghi sổ bị 409.
    expect(
      (await api('PUT', `/dms/cases/${caseId}/draft`, U.a, { title: 'hack', attributes: {} }))
        .status,
    ).toBe(409);
    expect(
      (await api('PUT', `/dms/documents/${docId}/draft`, U.a, { kind: 'x', title: 'hack' })).status,
    ).toBe(409);
    expect((await api('DELETE', `/dms/cases/${caseId}`, U.a)).status).toBe(404);
    expect((await api('PATCH', `/dms/cases/${caseId}`, U.a, {})).status).toBe(404);
    // Bổ sung tệp MỚI vẫn được; tệp cũ nguyên vẹn.
    expect((await upload(`/dms/documents/${docId}/files?label=phu-luc`, U.a, PDF)).status).toBe(
      200,
    );
    const files = await api('GET', `/dms/documents/${docId}/files`, U.a);
    expect(files.json.rows).toHaveLength(2);
    expect(files.json.rows[0]).toMatchObject({ label: 'bản scan', version: 1 });
  });

  it('xuất sổ: STT cấp lúc ghi sổ, JSON và CSV đúng mẫu, người khác không thấy', async () => {
    const spec = await api('GET', '/dms/books', U.a);
    expect(spec.json.books.map((b: Json) => b.code)).toEqual(['S-01', 'S-02', 'S-04', 'S-05']);
    const caseId = (
      await api('POST', '/dms/cases', U.a, {
        officeId: OFF,
        domain: 'vibang',
        title: 'Xác minh thử',
        attributes: { nguoi_yeu_cau: 'Nguyễn Văn G', ghi_chu: '=1+1' },
      })
    ).json.label as string;
    const year = new Date().getFullYear();
    const before = await api('GET', `/dms/books/S-02?officeId=${OFF}&year=${year}`, U.a);
    expect(before.status).toBe(200);
    expect(before.json.rows.some((r: Row) => r.case_id === caseId)).toBe(false);
    expect((await api('POST', `/dms/cases/${caseId}/record`, U.a)).status).toBe(200);
    const after = await api('GET', `/dms/books/S-02?officeId=${OFF}&year=${year}`, U.a);
    const docs = await api('GET', `/dms/cases/${caseId}/documents`, U.a);
    expect(docs.json.rows).toEqual([]);
    const mine = after.json.rows.find((r: Row) => r.case_id === caseId);
    expect(mine.stt).toBeGreaterThanOrEqual(1);
    const csv = await fetch(`${base}/dms/books/S-02?officeId=${OFF}&year=${year}&format=csv`, {
      headers: { 'x-synthetic-user': U.a, 'x-synthetic-tenant': T },
    });
    expect(csv.status).toBe(200);
    expect(csv.headers.get('content-type')).toContain('text/csv');
    const text = await csv.text();
    expect(text).toContain('NGƯỜI YÊU CẦU LẬP VI BẰNG');
    expect(text).toContain('Nguyễn Văn G');
    expect(text).toContain("'=1+1");
    const pdf = await fetch(`${base}/dms/books/S-02?officeId=${OFF}&year=${year}&format=pdf`, {
      headers: { 'x-synthetic-user': U.a, 'x-synthetic-tenant': T },
    });
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toContain('application/pdf');
    expect(pdf.headers.get('content-disposition')).toContain('TP-THV-S-02');
    expect(
      Buffer.from(await pdf.arrayBuffer())
        .subarray(0, 5)
        .toString(),
    ).toBe('%PDF-');
    expect(
      (await api('GET', `/dms/books/S-02?officeId=${OFF}&year=${year}`, U.b)).json.rows,
    ).toEqual([]);
    // Người không có quyền "Xuất sổ nghiệp vụ" không tải được PDF/Word/CSV (chặn ở máy chủ), dù có quyền xem hồ sơ.
    for (const format of ['csv', 'pdf', 'docx']) {
      const denied = await fetch(
        `${base}/dms/books/S-02?officeId=${OFF}&year=${year}&format=${format}`,
        { headers: { 'x-synthetic-user': U.b, 'x-synthetic-tenant': T } },
      );
      expect(denied.status, format).toBe(403);
      expect(((await denied.json()) as Row).code).toBe('BOOK_EXPORT_FORBIDDEN');
    }
    expect((await api('GET', `/dms/books/S-03?officeId=${OFF}&year=${year}`, U.a)).status).toBe(
      400,
    );
    expect((await api('GET', `/dms/books/S-02?officeId=${OFF}`, U.a)).status).toBe(400);
  });

  it('THV được ghi tên phải tự xác nhận qua HTTP trước khi hồ sơ ghi sổ', async () => {
    const caseId = (
      await api('POST', '/dms/cases', U.a, {
        officeId: OFF,
        domain: 'vibang',
        title: 'Cần THV xác nhận',
      })
    ).json.label as string;
    expect((await api('PUT', `/dms/cases/${caseId}/thv`, U.a, { thvUserId: U.b })).status).toBe(
      200,
    );
    expect(
      (await api('PUT', `/dms/cases/${caseId}/thv`, U.a, { thvUserId: 'không phải uuid' })).status,
    ).toBe(400);
    const blocked = await api('POST', `/dms/cases/${caseId}/record`, U.a);
    expect(blocked.status).toBe(409);
    expect(blocked.json.code).toBe('THV_CONFIRMATION_REQUIRED');
    const pending = await api('GET', '/dms/thv/pending', U.b);
    expect(pending.json.rows.map((r: Row) => r.case_id)).toContain(caseId);
    expect((await api('GET', `/dms/thv/cases/${caseId}`, U.b)).json.title).toBe('Cần THV xác nhận');
    expect((await api('GET', `/dms/thv/cases/${caseId}`, U.a)).status).toBe(404);
    expect((await api('POST', `/dms/thv/cases/${caseId}/confirm`, U.a)).status).toBe(404);
    expect((await api('POST', `/dms/thv/cases/${caseId}/confirm`, U.b)).status).toBe(200);
    expect((await api('POST', `/dms/cases/${caseId}/record`, U.a)).status).toBe(200);
  });

  it('THV B không thấy, không tải, không ghi vào hồ sơ của THV A', async () => {
    const caseId = (
      await api('POST', '/dms/cases', U.a, { officeId: OFF, domain: 'vibang', title: 'Riêng A' })
    ).json.label as string;
    const docId = (
      await api('POST', `/dms/cases/${caseId}/documents`, U.a, { kind: 'N-04', title: 'T' })
    ).json.label as string;
    const fileId = (await upload(`/dms/documents/${docId}/files?label=s&isScan=true`, U.a, PDF))
      .json.label as string;
    await api('POST', `/dms/cases/${caseId}/record`, U.a);

    expect(
      (await api('GET', `/dms/cases?officeId=${OFF}`, U.b)).json.rows.some(
        (r: Row) => r.id === caseId,
      ),
    ).toBe(false);
    expect((await api('GET', `/dms/cases/${caseId}/documents`, U.b)).json.rows).toEqual([]);
    expect((await api('GET', `/dms/cases/${caseId}`, U.b)).status).toBe(404);
    expect((await api('GET', `/dms/cases/${id()}`, U.a)).status).toBe(404);
    expect(
      (await api('POST', `/dms/cases/${caseId}/documents`, U.b, { kind: 'N', title: 't' })).status,
    ).toBe(404);
    expect((await upload(`/dms/documents/${docId}/files?label=x`, U.b, PDF)).status).toBe(404);
    const dl = await fetch(`${base}/dms/files/${fileId}/download`, {
      headers: { 'x-synthetic-user': U.b, 'x-synthetic-tenant': T },
    });
    expect(dl.status).toBe(404);
  });

  it('Lịch sử hồ sơ qua HTTP: người tạo thấy việc đã làm, người khác nhận rỗng, hồ sơ lạ rỗng', async () => {
    const caseId = (
      await api('POST', '/dms/cases', U.a, { officeId: OFF, domain: 'vibang', title: 'Có lịch sử' })
    ).json.label as string;
    await api('POST', `/dms/cases/${caseId}/documents`, U.a, { kind: 'N-04', title: 'T' });
    const mine = await api('GET', `/dms/cases/${caseId}/history`, U.a);
    expect(mine.status).toBe(200);
    const actions = mine.json.rows.map((r: { action: string }) => r.action);
    expect(actions).toContain('dms.case.create_draft');
    expect(actions).toContain('dms.document.add');
    // Có tổng số dòng (không lộ cột total trong từng dòng) và phân trang theo limit/offset.
    expect(mine.json.total).toBe(mine.json.rows.length);
    expect(mine.json.rows[0]).not.toHaveProperty('total');
    const page = await api('GET', `/dms/cases/${caseId}/history?limit=1&offset=1`, U.a);
    expect(page.json.rows).toHaveLength(1);
    expect(page.json.total).toBe(mine.json.total);
    expect((await api('GET', `/dms/cases/${caseId}/history?limit=0`, U.a)).status).toBe(400);
    expect((await api('GET', `/dms/cases/${caseId}/history?x=1`, U.a)).status).toBe(400);
    expect((await api('GET', `/dms/cases/${caseId}/history`, U.b)).json.rows).toEqual([]);
    expect((await api('GET', `/dms/cases/${id()}/history`, U.a)).json.rows).toEqual([]);
    expect((await api('GET', `/dms/cases/khong-phai-uuid/history`, U.a)).status).toBe(400);
  });

  it('nhóm quyền qua HTTP: chỉ Admin tạo / xóa; nhóm Admin hệ thống không xóa được', async () => {
    const denied = await api('POST', '/dms/groups', U.proposer, { officeId: OFF, name: 'Của PX' });
    expect(denied.status).toBe(403);
    const made = await api('POST', '/dms/groups', U.approver1, { officeId: OFF, name: 'Tạm xóa' });
    expect(made.status).toBe(201);
    const gid = made.json.label as string;
    expect((await api('POST', `/dms/groups/${gid}/delete`, U.proposer)).status).toBeGreaterThan(
      399,
    );
    const del = await api('POST', `/dms/groups/${gid}/delete`, U.approver1);
    expect(del.status).toBe(200);
    expect(del.json.code).toBe('GROUP_DELETED');
    const groups = await api('GET', `/dms/groups?officeId=${OFF}`, U.approver1);
    const sys = groups.json.rows.find((g: Row) => g.kind === 'SYSTEM');
    expect(sys?.name).toBe('Admin');
    const protectedDel = await api('POST', `/dms/groups/${sys.id}/delete`, U.approver1);
    expect(protectedDel.json.code).toBe('ADMIN_GROUP_PROTECTED');
    expect(protectedDel.status).toBeGreaterThan(399);
  });

  it('kiểm tra đầu vào: miền lạ, thân thừa trường, thiếu officeId', async () => {
    expect(
      (await api('POST', '/dms/cases', U.a, { officeId: OFF, domain: 'khac', title: 'x' })).status,
    ).toBe(400);
    expect(
      (
        await api('POST', '/dms/cases', U.a, {
          officeId: OFF,
          domain: 'vibang',
          title: 'x',
          createdBy: U.b,
        })
      ).status,
    ).toBe(400);
    expect((await api('GET', '/dms/cases', U.a)).status).toBe(400);
  });

  it('đổi quyền qua HTTP: chỉ Admin đổi trực tiếp, áp dụng ngay; người chỉ có quyền đề xuất bị từ chối', async () => {
    const groups = await api('GET', `/dms/groups?officeId=${OFF}`, U.approver1);
    expect(groups.status).toBe(200);
    const thvGroup = groups.json.rows.find((g: Row) => g.name === 'THV tạo').id as string;
    expect((await api('GET', `/dms/groups?officeId=${OFF}`, U.a)).json.rows).toEqual([]);

    // Người chỉ có quyền đề xuất không còn đường đổi quyền.
    expect(
      (
        await api('POST', `/dms/groups/${thvGroup}/changes`, U.proposer, {
          kind: 'GRANT',
          permission: 'tongdat.read.own',
          reason: 'cần đọc tống đạt',
        })
      ).status,
    ).toBe(404);
    // Route đề xuất cũ đã gỡ.
    expect(
      (
        await api('POST', `/dms/groups/${thvGroup}/requests`, U.approver1, {
          kind: 'GRANT',
          permission: 'tongdat.read.own',
          reason: 'x',
        })
      ).status,
    ).toBe(404);
    expect(
      (await api('GET', `/dms/me/permissions?officeId=${OFF}`, U.a)).json.permissions,
    ).not.toContain('tongdat.read.own');

    // Admin đổi trực tiếp, có hiệu lực ngay và có dòng lịch sử.
    const grant = await api('POST', `/dms/groups/${thvGroup}/changes`, U.approver1, {
      kind: 'GRANT',
      permission: 'tongdat.read.own',
      reason: 'cần đọc tống đạt',
    });
    expect(grant.status).toBe(201);
    expect(grant.json.code).toBe('REQUEST_APPLIED');
    expect(
      (await api('GET', `/dms/me/permissions?officeId=${OFF}`, U.a)).json.permissions,
    ).toContain('tongdat.read.own');
    const applied = await api(
      'GET',
      `/dms/permission-requests?officeId=${OFF}&status=APPROVED`,
      U.approver2,
    );
    expect(applied.json.rows.some((r: Row) => r.id === grant.json.label)).toBe(true);
    const urgent = await api('POST', `/dms/groups/${thvGroup}/changes`, U.approver1, {
      kind: 'REVOKE',
      permission: 'tongdat.read.own',
      reason: 'thu hồi khẩn cấp',
    });
    expect(urgent.status).toBe(201);
    expect(
      (await api('GET', `/dms/me/permissions?officeId=${OFF}`, U.a)).json.permissions,
    ).not.toContain('tongdat.read.own');
    // Không có endpoint ghi cả khối quyền.
    expect(
      (
        await api('PUT', `/dms/groups/${thvGroup}/permissions`, U.approver1, {
          permissions: ['vibang.read.all'],
        })
      ).status,
    ).toBe(404);
    // Người thường không đổi được.
    expect(
      (
        await api('POST', `/dms/groups/${thvGroup}/changes`, U.a, {
          kind: 'GRANT',
          permission: 'vibang.read.all',
          reason: 'x',
        })
      ).status,
    ).toBe(404);
  });

  it('luồng yêu cầu sửa đổi cũ chỉ còn đọc: gửi và duyệt qua HTTP đã gỡ, đường đọc vẫn dùng được (N4)', async () => {
    // Cấu hình cửa sổ tự duyệt đã gỡ từ trước: không còn đường nào.
    expect((await api('GET', `/dms/amendment-window?officeId=${OFF}`, U.a)).status).toBe(404);
    const c = (
      await api('POST', '/dms/cases', U.a, {
        officeId: OFF,
        domain: 'vibang',
        title: 'Vi bằng không còn yêu cầu sửa đổi',
        attributes: { ghi_chu: 'gốc' },
      })
    ).json.label as string;
    expect((await api('POST', `/dms/cases/${c}/record`, U.a)).status).toBe(200);
    const changes = encodeURIComponent(JSON.stringify({ attributes: { ghi_chu: 'đã sửa' } }));
    // Không còn tuyến gửi yêu cầu sửa đổi và duyệt: cả hai đều 404, hồ sơ không đổi.
    expect(
      (
        await upload(
          `/dms/cases/${c}/amendments?reason=${encodeURIComponent('Văn bản 01')}&changes=${changes}`,
          U.a,
          PDF,
        )
      ).status,
    ).toBe(404);
    expect(
      (await api('POST', `/dms/amendments/${id()}/review`, U.approver1, { approve: true })).status,
    ).toBe(404);
    expect((await api('GET', `/dms/cases/${c}`, U.a)).json.attributes.ghi_chu).toBe('gốc');
    // Đọc dữ liệu cũ vẫn dùng được và vẫn theo phạm vi quyền.
    const list = await api('GET', `/dms/amendments?officeId=${OFF}`, U.approver1);
    expect(list.status).toBe(200);
    expect(list.json.rows).toEqual([]);
    expect(
      (
        await fetch(`${base}/dms/amendments/${id()}/evidence`, {
          headers: { 'x-synthetic-user': U.approver1, 'x-synthetic-tenant': T },
        })
      ).status,
    ).toBe(404);
  });

  // Chạy cuối: thêm chi nhánh vào văn phòng làm thay đổi cách tạo hồ sơ của mọi test phía sau.
  it('phạm vi chi nhánh qua HTTP: cấp, chọn khi tạo, thu hồi; người không có quyền duyệt bị chặn', async () => {
    const branchA = id();
    const branchB = id();
    await owner.query(
      `INSERT INTO branches (id, tenant_id, office_id, name) VALUES ($1,$3,$4,'CN A'),($2,$3,$4,'CN B')`,
      [branchA, branchB, T, OFF],
    );
    await owner.query(
      `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,'THANH_VIEN')`,
      [T, U.a, OFF],
    );
    const grant = (user: string, branch: string, granted: boolean, actor = U.approver1) =>
      api('POST', '/dms/branch-access', actor, {
        officeId: OFF,
        userId: user,
        branchId: branch,
        granted,
        reason: 'phân công',
      });

    expect(
      (await api('POST', '/dms/cases', U.a, { officeId: OFF, domain: 'vibang', title: 'X' }))
        .status,
    ).toBe(403);
    expect((await grant(U.a, branchA, true, U.a)).status).toBe(403);
    expect((await grant(U.a, branchA, true)).json.code).toBe('BRANCH_ACCESS_GRANTED');
    expect((await grant(U.a, branchB, true)).status).toBe(200);

    const mine = await api('GET', `/dms/me/branches?officeId=${OFF}`, U.a);
    expect(mine.json.rows.map((r: Row) => r.name)).toEqual(['CN A', 'CN B']);
    const list = await api('GET', `/dms/branch-access?officeId=${OFF}`, U.approver1);
    expect(list.json.rows.filter((r: Json) => r.userId === U.a)).toHaveLength(2);
    expect((await api('GET', `/dms/branch-access?officeId=${OFF}`, U.a)).json.rows).toEqual([]);

    const need = await api('POST', '/dms/cases', U.a, {
      officeId: OFF,
      domain: 'vibang',
      title: 'X',
    });
    expect(need.status).toBe(422);
    expect(need.json.code).toBe('BRANCH_REQUIRED');
    const made = await api('POST', '/dms/cases', U.a, {
      officeId: OFF,
      domain: 'vibang',
      title: 'Y',
      branchId: branchB,
    });
    expect(made.json.code).toBe('CASE_DRAFT_CREATED');
    expect((await api('GET', `/dms/cases/${made.json.label}`, U.a)).status).toBe(200);

    expect((await grant(U.a, branchB, false)).json.code).toBe('BRANCH_ACCESS_REVOKED');
    // Chi nhánh B đã thu hồi: nháp do chính mình tạo vẫn thấy (quy tắc 0111, người tạo vượt ràng buộc chi nhánh).
    expect((await api('GET', `/dms/cases/${made.json.label}`, U.a)).status).toBe(200);
  });

  it('hồ sơ chưa có chi nhánh qua HTTP: chỉ Admin thấy và gắn được; người khác nhận rỗng / 403', async () => {
    const legacy = (
      await owner.query(
        `INSERT INTO dms_case_files (tenant_id, office_id, domain, title, created_by, status, recorded_by, recorded_at)
         VALUES ($1,$2,'vibang','Hồ sơ cũ không chi nhánh',$3,'RECORDED',$3,now()) RETURNING id`,
        [T, OFF, U.approver1],
      )
    ).rows[0].id as string;
    const asAdmin = await api('GET', `/dms/cases-without-branch?officeId=${OFF}`, U.approver1);
    expect(asAdmin.status).toBe(200);
    expect(asAdmin.json.total).toBeGreaterThanOrEqual(1);
    expect((asAdmin.json.rows as Row[]).map((r) => r.id)).toContain(legacy);
    const asOther = await api('GET', `/dms/cases-without-branch?officeId=${OFF}`, U.a);
    expect(asOther.json).toEqual({ total: 0, rows: [] });
    const body = {
      officeId: OFF,
      caseIds: [legacy],
      branchId: (await api('GET', `/dms/me/branches?officeId=${OFF}`, U.approver1)).json.rows[0].id,
    };
    expect((await api('POST', '/dms/cases-without-branch/assign', U.a, body)).status).toBe(403);
    const done = await api('POST', '/dms/cases-without-branch/assign', U.approver1, body);
    expect(done.status).toBe(200);
    expect(done.json.code).toBe('BRANCH_ASSIGNED');
    expect((await api('POST', '/dms/cases-without-branch/assign', U.approver1, body)).status).toBe(
      422,
    );
  });

  it('xuất bản sao nhật ký phân quyền: quyền riêng, bị từ chối cũng ghi, xuất xong có dòng nhật ký', async () => {
    const exporter = id();
    await owner.query(`INSERT INTO users (id, tenant_id, external_ref) VALUES ($1,$2,$3)`, [
      exporter,
      T,
      exporter,
    ]);
    const fetchXlsx = (user: string) =>
      fetch(`${base}/dms/permission-log/export?officeId=${OFF}`, {
        headers: { 'x-synthetic-user': user, 'x-synthetic-tenant': T },
      });
    // Không có quyền riêng (kể cả người duyệt phân quyền): 403 và có dòng từ chối
    const denied = await fetchXlsx(U.approver1);
    expect(denied.status).toBe(403);
    const deniedRows = await owner.query(
      `SELECT outcome FROM audit_log WHERE tenant_id = $1 AND action = 'dms.audit.export' ORDER BY id DESC LIMIT 1`,
      [T],
    );
    expect(deniedRows.rows[0].outcome).toBe('deny');
    // Cấp quyền riêng cho một nhóm rồi xuất
    const g = (
      await owner.query(
        `INSERT INTO dms_permission_groups (tenant_id, office_id, name) VALUES ($1,$2,'Xuất nhật ký') RETURNING id`,
        [T, OFF],
      )
    ).rows[0].id;
    await owner.query(
      `INSERT INTO dms_group_permissions (tenant_id, group_id, permission) VALUES ($1,$2,'dms.audit.export')`,
      [T, g],
    );
    await owner.query(
      `INSERT INTO dms_group_members (tenant_id, group_id, user_id) VALUES ($1,$2,$3)`,
      [T, g, exporter],
    );
    const ok = await fetchXlsx(exporter);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toContain('spreadsheetml');
    const bytes = Buffer.from(await ok.arrayBuffer());
    expect(bytes.subarray(0, 2).toString()).toBe('PK');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes as unknown as ExcelJS.Buffer);
    const ws = wb.worksheets[0]!;
    expect(String(ws.getRow(3).getCell(1).value)).toBe('Mã yêu cầu');
    expect(ws.rowCount).toBeGreaterThan(3); // có dòng dữ liệu từ các test trước
    // Việc xuất được ghi lại: ai, bao nhiêu dòng
    const logged = await owner.query(
      `SELECT actor_id, detail FROM dms_audit_records WHERE tenant_id = $1 AND action = 'dms.audit.export'`,
      [T],
    );
    expect(logged.rows).toHaveLength(1);
    expect(logged.rows[0].actor_id).toBe(exporter);
    expect(logged.rows[0].detail.rows).toBe(ws.rowCount - 3);
    // Quyền riêng này không được sao chép sang nhóm mới
    const copy = await api('POST', `/dms/groups/${g}/copy`, U.approver1, {
      name: 'Bản sao xuất nhật ký',
    });
    expect(copy.status).toBe(200);
    const perms = await owner.query(
      `SELECT permission FROM dms_group_permissions WHERE group_id = (SELECT id FROM dms_permission_groups WHERE name = 'Bản sao xuất nhật ký' AND tenant_id = $1)`,
      [T],
    );
    expect(perms.rows).toEqual([]);
    // Danh mục quyền hiệu lực của người xuất có mã mới
    const mine = await api('GET', `/dms/me/permissions?officeId=${OFF}`, exporter);
    expect(mine.json.permissions).toContain('dms.audit.export');
  });

  it('GĐ 2a: số hồ sơ + SĐT + ô đã trả trong danh sách/chi tiết/tìm kiếm; SĐT sai bị chặn; chỉ Admin sửa sau ghi sổ', async () => {
    const adm = id();
    await owner.query(`INSERT INTO users (id, tenant_id, external_ref) VALUES ($1,$2,$3)`, [
      adm,
      T,
      adm,
    ]);
    await owner.query(
      `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,'ADMIN')`,
      [T, adm, OFF],
    );
    const bad = await api('POST', '/dms/cases', U.a, {
      officeId: OFF,
      domain: 'vibang',
      title: 'SĐT sai',
      attributes: { so_dien_thoai: 'abc' },
    });
    expect(bad.status).toBe(400);

    const c = await api('POST', '/dms/cases', U.a, {
      officeId: OFF,
      domain: 'vibang',
      title: 'Có SĐT',
      attributes: { so_dien_thoai: '0912 345 678', nguoi_yeu_cau: 'A' },
    });
    expect(c.status).toBe(201);
    const caseId = c.json.label as string;
    // Chưa ghi sổ: chưa có số hồ sơ, không tích được "đã trả".
    expect(
      (await api('POST', `/dms/cases/${caseId}/returned`, U.a, { returned: true })).status,
    ).toBe(409);
    expect((await api('GET', `/dms/cases/${caseId}`, U.a)).json.case_number).toBeNull();
    await api('POST', `/dms/cases/${caseId}/documents`, U.a, {
      kind: 'N-04',
      title: 'Vi bằng',
      isOfficial: true,
    });
    expect((await api('POST', `/dms/cases/${caseId}/record`, U.a)).status).toBe(200);

    const one = await api('GET', `/dms/cases/${caseId}`, U.a);
    expect(one.json.case_number).toMatch(/^\d{3,}\/\d{4}\/VB-THV$/);
    expect(one.json.phone).toBe('0912 345 678');
    expect(one.json.returned).toBe(false);

    expect(
      (await api('POST', `/dms/cases/${caseId}/returned`, U.a, { returned: true })).status,
    ).toBe(200);
    expect(
      (await api('POST', `/dms/cases/${caseId}/returned`, U.a, { returned: 'có' })).status,
    ).toBe(400);
    // Thẻ số "Đã trả kết quả" của báo cáo đếm hồ sơ vừa tích.
    const report = await api(
      'GET',
      `/dms/report?officeId=${OFF}&year=${new Date().getFullYear()}`,
      U.a,
    );
    expect(
      (report.json.returned as Json[]).find((r) => r.domain === 'vibang')?.returned,
    ).toBeGreaterThanOrEqual(1);
    const list = await api('GET', `/dms/cases?officeId=${OFF}&domain=vibang&status=RECORDED`, U.a);
    const row = (list.json.rows as Json[]).find((r) => r.id === caseId);
    expect(row).toMatchObject({ returned: true, phone: '0912 345 678' });
    expect(row?.case_number).toBe(one.json.case_number);
    const found = await api('GET', `/dms/case-search?officeId=${OFF}&domain=vibang`, U.a);
    const hit = (found.json.rows as Json[]).find((r) => r.id === caseId);
    expect(hit).toMatchObject({ returned: true, case_number: one.json.case_number });

    // Sau ghi sổ: nhân viên không sửa được; Admin sửa được nhưng phải có lý do và SĐT đúng dạng.
    const asStaff = await api('POST', `/dms/cases/${caseId}/admin-edit`, U.a, {
      attributes: { nguoi_yeu_cau: 'B' },
      reason: 'thử',
    });
    expect(asStaff.status).toBe(403);
    expect(asStaff.json.code).toBe('ADMIN_ONLY');
    expect(
      (await api('POST', `/dms/cases/${caseId}/admin-edit`, adm, { attributes: { x: 1 } })).status,
    ).toBe(400);
    expect(
      (
        await api('POST', `/dms/cases/${caseId}/admin-edit`, adm, {
          attributes: { so_dien_thoai: '12' },
          reason: 'sai',
        })
      ).status,
    ).toBe(400);
    const ok = await api('POST', `/dms/cases/${caseId}/admin-edit`, adm, {
      title: 'Có SĐT (đã sửa)',
      attributes: { so_dien_thoai: '0987654321' },
      reason: 'Khách đổi số',
    });
    expect(ok.status).toBe(200);
    expect(ok.json.code).toBe('CASE_EDITED');
    const after = await api('GET', `/dms/cases/${caseId}`, U.a);
    expect(after.json).toMatchObject({ title: 'Có SĐT (đã sửa)', phone: '0987654321' });
    expect(after.json.case_number).toBe(one.json.case_number);
    const versions = await api('GET', `/dms/cases/${caseId}/revisions`, U.a);
    expect((versions.json.rows as Json[]).map((r) => r.rev)).toEqual([0, 1]);
    // Mã người của từng phiên bản để web hiện đúng avatar.
    expect((versions.json.rows as Json[]).map((r) => r.created_by)).toEqual([U.a, adm]);
    // Xóa SĐT bằng null.
    expect(
      (
        await api('POST', `/dms/cases/${caseId}/admin-edit`, adm, {
          attributes: { so_dien_thoai: null },
          reason: 'Xóa số',
        })
      ).status,
    ).toBe(200);
    expect((await api('GET', `/dms/cases/${caseId}`, U.a)).json.phone).toBeNull();
  });
  it('eTHV: xuất 5 ô của hồ sơ vi bằng đã ghi sổ; nháp chưa sẵn sàng; THV khác văn phòng không lộ; hồ sơ lạ 404', async () => {
    await owner.query(
      `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,'THV'),($1,$4,$3,'THV') ON CONFLICT DO NOTHING`,
      [T, U.a, OFF, U.b],
    );
    await owner.query(
      `INSERT INTO of_thv_cards (tenant_id, office_id, user_id, full_name, card_no, updated_by)
       VALUES ($1,$2,$3,'Nguyễn Văn Thử','THU-001',$4) ON CONFLICT DO NOTHING`,
      [T, OFF, U.b, U.a],
    );
    const c = await api('POST', '/dms/cases', U.a, {
      officeId: OFF,
      domain: 'vibang',
      title: 'Xuất eTHV',
      attributes: {
        so_ngay_vi_bang: 'ngày 5/11/2026',
        noi_dung_yeu_cau: 'Ghi nhận việc A\r\ntại B  ',
      },
    });
    const caseId = c.json.label as string;
    await api('PUT', `/dms/cases/${caseId}/thv`, U.a, { thvUserId: U.b });
    const draft = await api('GET', `/dms/cases/${caseId}/ethv-export`, U.a);
    expect(draft.status).toBe(200);
    expect(draft.json.ready).toBe(false);
    expect((draft.json.issues as Json[]).map((i) => i.code)).toContain('NOT_RECORDED');

    await api('POST', `/dms/cases/${caseId}/documents`, U.a, {
      kind: 'N-04',
      title: 'Vi bằng',
      isOfficial: true,
    });
    expect((await api('POST', `/dms/thv/cases/${caseId}/confirm`, U.b)).status).toBe(200);
    expect((await api('POST', `/dms/cases/${caseId}/record`, U.a)).status).toBe(200);
    const number = (await api('GET', `/dms/cases/${caseId}`, U.a)).json.case_number as string;
    const seq = String(Number(number.split('/')[0]));

    const r = await api('GET', `/dms/cases/${caseId}/ethv-export`, U.a);
    expect(r.status).toBe(200);
    expect(r.json.fields).toEqual({
      soVibang: `${seq}/${number.split('/')[1]}/VB-THV`,
      ngayLap: '05/11/2026',
      thvHoTen: 'Nguyễn Văn Thử',
      thvSoThe: 'THU-001',
      thongTinSuKien: 'Ghi nhận việc A\ntại B',
    });
    expect(r.json.payloadSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(r.json)).not.toContain('Người yêu cầu thử');

    // Người không xem được hồ sơ thì không xuất được.
    expect((await api('GET', `/dms/cases/${caseId}/ethv-export`, U.none)).status).toBe(404);
    expect((await api('GET', `/dms/cases/không-phải-uuid/ethv-export`, U.a)).status).toBe(400);

    expect((await api('GET', `/dms/cases/${id()}/ethv-export`, U.a)).status).toBe(404);
  });
  it('eTHV: phát phiếu có chữ ký, phiếu cũ bị thay thế, sự kiện chỉ ghi thêm, người ngoài 404', async () => {
    await owner.query(
      `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,'THV'),($1,$4,$3,'THV') ON CONFLICT DO NOTHING`,
      [T, U.a, OFF, U.b],
    );
    await owner.query(
      `INSERT INTO of_thv_cards (tenant_id, office_id, user_id, full_name, card_no, updated_by)
       VALUES ($1,$2,$3,'Nguyễn Văn Thử','THU-001',$4) ON CONFLICT DO NOTHING`,
      [T, OFF, U.b, U.a],
    );
    const caseId = (
      await api('POST', '/dms/cases', U.a, {
        officeId: OFF,
        domain: 'vibang',
        title: 'Phiếu eTHV',
        attributes: { so_ngay_vi_bang: '05/11/2026' },
      })
    ).json.label as string;
    await api('PUT', `/dms/cases/${caseId}/thv`, U.a, { thvUserId: U.b });
    // Bản nháp: chưa sẵn sàng nên không phát phiếu.
    expect((await api('POST', `/dms/cases/${caseId}/ethv-tickets`, U.a)).status).toBe(422);
    await api('POST', `/dms/cases/${caseId}/documents`, U.a, {
      kind: 'N-04',
      title: 'Vi bằng',
      isOfficial: true,
    });
    await api('POST', `/dms/thv/cases/${caseId}/confirm`, U.b);
    expect((await api('POST', `/dms/cases/${caseId}/record`, U.a)).status).toBe(200);

    const keys = await api('GET', '/dms/ethv/public-keys', U.a);
    expect(keys.status).toBe(200);
    expect((keys.json.keys as Json[])[0]).toMatchObject({ alg: 'Ed25519' });

    expect((await api('POST', `/dms/cases/${caseId}/ethv-tickets`, U.none)).status).toBe(404);
    const t1 = await api('POST', `/dms/cases/${caseId}/ethv-tickets`, U.a);
    expect(t1.status).toBe(201);
    expect(String(t1.json.ticket)).toMatch(/^v1\.[\w-]+\.[\w-]+$/);
    const t2 = await api('POST', `/dms/cases/${caseId}/ethv-tickets`, U.a);
    expect(t2.status).toBe(201);
    expect(t2.json.ticketId).not.toBe(t1.json.ticketId);

    const ev = await api('GET', `/dms/cases/${caseId}/ethv-events`, U.a);
    const names = (ev.json.rows as Json[]).map(
      (r) => `${r.ticket_id === t1.json.ticketId ? '1' : '2'}:${r.event}`,
    );
    expect(names).toEqual(['2:ISSUED', '1:SUPERSEDED', '1:ISSUED']);
    expect((await api('GET', `/dms/cases/${caseId}/ethv-events`, U.none)).json.rows).toEqual([]);

    // Sự kiện và phiếu chỉ ghi thêm, kể cả với chủ cơ sở dữ liệu.
    await expect(owner.query(`UPDATE dms_ethv_events SET event = 'CANCELLED'`)).rejects.toThrow(
      /append-only/,
    );
    await expect(owner.query(`DELETE FROM dms_ethv_tickets`)).rejects.toThrow(/append-only/);
  });
  it('eTHV: bắt đầu bắt xác nhận quá hạn, dùng một lần, hoàn tất đối chiếu, chặn khai báo lần hai, chỉ Admin mở lại', async () => {
    await owner.query(
      `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,'THV'),($1,$4,$3,'THV') ON CONFLICT DO NOTHING`,
      [T, U.a, OFF, U.b],
    );
    await owner.query(
      `INSERT INTO of_thv_cards (tenant_id, office_id, user_id, full_name, card_no, updated_by)
       VALUES ($1,$2,$3,'Nguyễn Văn Thử','THU-001',$4) ON CONFLICT DO NOTHING`,
      [T, OFF, U.b, U.a],
    );
    const record = async (title: string) => {
      const caseId = (
        await api('POST', '/dms/cases', U.a, {
          officeId: OFF,
          domain: 'vibang',
          title,
          attributes: { so_ngay_vi_bang: '05/11/2026', noi_dung_yeu_cau: 'Nội dung ghi nhận' },
        })
      ).json.label as string;
      await api('PUT', `/dms/cases/${caseId}/thv`, U.a, { thvUserId: U.b });
      await api('POST', `/dms/cases/${caseId}/documents`, U.a, {
        kind: 'N-04',
        title: 'Vi bằng',
        isOfficial: true,
      });
      await api('POST', `/dms/thv/cases/${caseId}/confirm`, U.b);
      expect((await api('POST', `/dms/cases/${caseId}/record`, U.a)).status).toBe(200);
      return caseId;
    };
    const caseId = await record('Bắt đầu eTHV');
    const exp = (await api('GET', `/dms/cases/${caseId}/ethv-export`, U.a)).json;
    const fields = exp.fields as Record<string, string>;

    const t1 = await api('POST', `/dms/cases/${caseId}/ethv-tickets`, U.a);
    const tid1 = t1.json.ticketId as string;
    // Người khác (kể cả cùng văn phòng) và người ngoài không thấy phiếu: 404.
    expect((await api('POST', `/dms/ethv-tickets/${tid1}/begin`, U.b, {})).status).toBe(404);
    expect((await api('POST', `/dms/ethv-tickets/${tid1}/begin`, U.none, {})).status).toBe(404);
    expect((await api('POST', `/dms/ethv-tickets/${id()}/begin`, U.a, {})).status).toBe(404);
    // Ngày lập đã quá 3 ngày làm việc: phải xác nhận mới bắt đầu được.
    const noAck = await api('POST', `/dms/ethv-tickets/${tid1}/begin`, U.a, {});
    expect(noAck.status).toBe(409);
    expect(noAck.json.code).toBe('ETHV_OVERDUE_ACK_REQUIRED');
    const begun = await api('POST', `/dms/ethv-tickets/${tid1}/begin`, U.a, { overdueAck: true });
    expect(begun.status).toBe(200);
    expect(begun.json.overdue).toBe(true);
    expect(String(begun.json.receipt)).toMatch(/^r1\.[\w-]+\.[\w-]+$/);
    // Phiếu dùng một lần: bắt đầu lần hai bị từ chối.
    const again = await api('POST', `/dms/ethv-tickets/${tid1}/begin`, U.a, { overdueAck: true });
    expect(again.status).toBe(409);
    expect(again.json.code).toBe('ETHV_TICKET_NOT_OPEN');

    // Phát phiếu mới thay thế phiếu đang bắt đầu; phiếu cũ không hoàn tất được.
    const t2 = await api('POST', `/dms/cases/${caseId}/ethv-tickets`, U.a);
    const tid2 = t2.json.ticketId as string;
    const staleDone = await api('POST', `/dms/ethv-tickets/${tid1}/complete`, U.a, {
      ethvCode: 'MA-X',
      observed: fields,
    });
    expect(staleDone.status).toBe(409);
    expect(staleDone.json.code).toBe('ETHV_TICKET_NOT_BEGUN');
    // Chưa bắt đầu thì chưa hoàn tất được.
    expect(
      (
        await api('POST', `/dms/ethv-tickets/${tid2}/complete`, U.a, {
          ethvCode: 'MA-X',
          observed: fields,
        })
      ).json.code,
    ).toBe('ETHV_TICKET_NOT_BEGUN');

    expect(
      (await api('POST', `/dms/ethv-tickets/${tid2}/begin`, U.a, { overdueAck: true })).status,
    ).toBe(200);
    // Đọc lại thấy lệch một ô: vẫn ghi nhận khai báo nhưng đánh dấu lệch kèm tên ô.
    const done = await api('POST', `/dms/ethv-tickets/${tid2}/complete`, U.a, {
      ethvCode: 'MA-001',
      ethvStatus: 'Chờ duyệt',
      observed: { ...fields, thvSoThe: 'SAI' },
    });
    expect(done.status).toBe(200);
    expect(done.json.match).toBe(false);
    expect(done.json.mismatch).toEqual(['thvSoThe']);
    const evs = (await api('GET', `/dms/cases/${caseId}/ethv-events`, U.a)).json.rows as Json[];
    expect(evs[0]).toMatchObject({
      event: 'COMPLETED_MISMATCH',
      ethv_code: 'MA-001',
      ethv_status: 'Chờ duyệt',
    });
    expect(JSON.stringify(evs[0])).not.toContain('Nội dung ghi nhận');

    // Đã khai báo: không phát phiếu mới, không bắt đầu lại.
    const reissue = await api('POST', `/dms/cases/${caseId}/ethv-tickets`, U.a);
    expect(reissue.status).toBe(409);
    expect(reissue.json.code).toBe('ETHV_ALREADY_DECLARED');

    // Một mã khai báo chỉ thuộc một hồ sơ.
    const case2 = await record('Mã trùng eTHV');
    const t3 = await api('POST', `/dms/cases/${case2}/ethv-tickets`, U.a);
    await api('POST', `/dms/ethv-tickets/${t3.json.ticketId}/begin`, U.a, { overdueAck: true });
    const dup = await api('POST', `/dms/ethv-tickets/${t3.json.ticketId}/complete`, U.a, {
      ethvCode: 'MA-001',
      observed: fields,
    });
    expect(dup.status).toBe(409);
    expect(dup.json.code).toBe('ETHV_CODE_DUPLICATE');

    const adm = id();
    await owner.query(`INSERT INTO users (id, tenant_id, external_ref) VALUES ($1,$2,$3)`, [
      adm,
      T,
      adm,
    ]);
    await owner.query(
      `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,'ADMIN')`,
      [T, adm, OFF],
    );
    // Mở lại: cần lý do và quyền Admin văn phòng.
    expect(
      (await api('POST', `/dms/cases/${caseId}/ethv-reopen`, U.a, { reason: 'eTHV trả lại' }))
        .status,
    ).toBe(403);
    expect((await api('POST', `/dms/cases/${caseId}/ethv-reopen`, adm, {})).status).toBe(400);
    expect(
      (await api('POST', `/dms/cases/${case2}/ethv-reopen`, adm, { reason: 'x' })).json.code,
    ).toBe('ETHV_NOT_DECLARED');
    const reopened = await api('POST', `/dms/cases/${caseId}/ethv-reopen`, adm, {
      reason: 'eTHV trả lại',
    });
    expect(reopened.status).toBe(200);
    expect((await api('POST', `/dms/cases/${caseId}/ethv-tickets`, U.a)).status).toBe(201);
  });
  it('eTHV lô: công tắc mặc định tắt, chỉ Admin duyệt; chạy tuần tự; nội dung đổi sau khi duyệt thì dừng; xác nhận đã xem', async () => {
    await owner.query(
      `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,'THV'),($1,$4,$3,'THV') ON CONFLICT DO NOTHING`,
      [T, U.a, OFF, U.b],
    );
    await owner.query(
      `INSERT INTO of_thv_cards (tenant_id, office_id, user_id, full_name, card_no, updated_by)
       VALUES ($1,$2,$3,'Nguyễn Văn Thử','THU-001',$4) ON CONFLICT DO NOTHING`,
      [T, OFF, U.b, U.a],
    );
    const adm = id();
    await owner.query(`INSERT INTO users (id, tenant_id, external_ref) VALUES ($1,$2,$3)`, [
      adm,
      T,
      adm,
    ]);
    await owner.query(
      `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,'ADMIN')`,
      [T, adm, OFF],
    );
    const record = async (title: string) => {
      const caseId = (
        await api('POST', '/dms/cases', U.a, {
          officeId: OFF,
          domain: 'vibang',
          title,
          attributes: { so_ngay_vi_bang: '05/11/2026', noi_dung_yeu_cau: `Nội dung ${title}` },
        })
      ).json.label as string;
      await api('PUT', `/dms/cases/${caseId}/thv`, U.a, { thvUserId: U.b });
      await api('POST', `/dms/cases/${caseId}/documents`, U.a, {
        kind: 'N-04',
        title: 'Vi bằng',
        isOfficial: true,
      });
      await api('POST', `/dms/thv/cases/${caseId}/confirm`, U.b);
      expect((await api('POST', `/dms/cases/${caseId}/record`, U.a)).status).toBe(200);
      return caseId;
    };
    const c1 = await record('Lô 1');
    const c2 = await record('Lô 2');
    const c3 = await record('Lô 3');
    const draft = (
      await api('POST', '/dms/cases', U.a, {
        officeId: OFF,
        domain: 'vibang',
        title: 'Nháp lô',
        attributes: { so_ngay_vi_bang: '05/11/2026' },
      })
    ).json.label as string;

    // Công tắc mặc định TẮT: chưa tạo lô được; chỉ Admin bật/tắt, bắt buộc lý do; thành viên xem được.
    const sw0 = await api('GET', `/dms/offices/${OFF}/ethv-switch`, U.a);
    expect(sw0.status).toBe(200);
    expect(sw0.json.enabled).toBe(false);
    expect((await api('GET', `/dms/offices/${OFF}/ethv-switch`, U.none)).status).toBe(403);
    const off = await api('POST', '/dms/ethv/batches', adm, { officeId: OFF, caseIds: [c1] });
    expect(off.status).toBe(409);
    expect(off.json.code).toBe('ETHV_BATCH_SWITCHED_OFF');
    expect(
      (await api('POST', `/dms/offices/${OFF}/ethv-switch`, U.a, { enabled: true, reason: 'x' }))
        .status,
    ).toBe(403);
    expect(
      (await api('POST', `/dms/offices/${OFF}/ethv-switch`, adm, { enabled: true })).status,
    ).toBe(400);
    expect(
      (await api('POST', `/dms/offices/${OFF}/ethv-switch`, adm, { enabled: true, reason: 'thử' }))
        .status,
    ).toBe(200);

    // Xem trước: sắp theo hạn rồi số; nháp báo chưa sẵn sàng.
    const pv = await api('POST', '/dms/ethv/batches/preview', U.a, { caseIds: [c3, c1, draft] });
    expect(pv.status).toBe(200);
    expect((pv.json.items as Json[]).filter((i) => i.ready === false).map((i) => i.caseId)).toEqual(
      [draft],
    );

    // Tạo lô: chỉ Admin; hồ sơ chưa sẵn sàng thì không tạo gì; vượt hạn mức 5 bị chặn; trùng hồ sơ bị chặn.
    expect(
      (await api('POST', '/dms/ethv/batches', U.a, { officeId: OFF, caseIds: [c1] })).status,
    ).toBe(403);
    const notReady = await api('POST', '/dms/ethv/batches', U.a, {
      officeId: OFF,
      caseIds: [c1, draft],
    });
    expect(notReady.status).toBe(422);
    expect(notReady.json.code).toBe('ETHV_NOT_READY');
    expect(
      (
        await api('POST', '/dms/ethv/batches', adm, {
          officeId: OFF,
          caseIds: Array.from({ length: 6 }, () => id()),
        })
      ).status,
    ).toBe(422);
    const made = await api('POST', '/dms/ethv/batches', adm, {
      officeId: OFF,
      caseIds: [c1, c2, c3],
    });
    expect(made.status).toBe(201);
    const batch = made.json.batchId as string;
    const busy = await api('POST', '/dms/ethv/batches', adm, { officeId: OFF, caseIds: [c2] });
    expect(busy.status).toBe(409);
    expect(busy.json.code).toBe('ETHV_BATCH_CASE_BUSY');
    const fieldsOf = async (caseId: string) =>
      (await api('GET', `/dms/cases/${caseId}/ethv-export`, U.a)).json.fields as Record<
        string,
        string
      >;
    const detail0 = await api('GET', `/dms/ethv/batches/${batch}`, adm);
    expect(detail0.json.batch).toMatchObject({ status: 'RUNNING', total: 3, done: 0 });
    const order = (detail0.json.items as Json[]).map((i) => i.caseId as string);
    expect(order).toHaveLength(3);

    // Người ngoài không thấy lô; không phát được phiếu.
    expect((await api('GET', `/dms/ethv/batches/${batch}`, U.none)).status).toBe(404);
    expect((await api('POST', `/dms/ethv/batches/${batch}/next`, U.none)).status).toBe(404);
    // Người chỉ có quyền xem hồ sơ thấy được lô nhưng không phát được phiếu và không dừng được lô.
    expect((await api('GET', `/dms/ethv/batches/${batch}`, U.approver1)).status).toBe(200);
    const viewerNext = await api('POST', `/dms/ethv/batches/${batch}/next`, U.approver1);
    expect(viewerNext.status).toBe(403);
    expect(
      ((await api('GET', `/dms/ethv/batches/${batch}`, adm)).json.events as Json[]).some(
        (e) => e.event === 'BLOCKED' || e.event === 'TICKET_ISSUED',
      ),
    ).toBe(false);

    // Hồ sơ đầu: phát phiếu, phát lại (thay phiếu cũ, tính 2 lượt), bắt đầu thì hồ sơ kế tiếp phải chờ.
    const n1 = await api('POST', `/dms/ethv/batches/${batch}/next`, U.a);
    expect(n1.status).toBe(201);
    expect(n1.json.caseId).toBe(order[0]);
    expect(String(n1.json.ticket)).toMatch(/^v1\./);
    const n1b = await api('POST', `/dms/ethv/batches/${batch}/next`, U.a);
    expect(n1b.status).toBe(201);
    expect(n1b.json.caseId).toBe(order[0]);
    expect(n1b.json.ticketId).not.toBe(n1.json.ticketId);
    expect(
      (await api('POST', `/dms/ethv-tickets/${n1b.json.ticketId}/begin`, U.a, { overdueAck: true }))
        .status,
    ).toBe(200);
    const wait = await api('POST', `/dms/ethv/batches/${batch}/next`, U.a);
    expect(wait.status).toBe(409);
    expect(wait.json.code).toBe('ETHV_BATCH_ITEM_IN_PROGRESS');
    const done1 = await api('POST', `/dms/ethv-tickets/${n1b.json.ticketId}/complete`, U.a, {
      ethvCode: 'LO-1',
      observed: await fieldsOf(order[0]!),
    });
    expect(done1.status).toBe(200);
    expect(done1.json.match).toBe(true);

    // Sau khi duyệt, Admin sửa nội dung hồ sơ thứ ba: hồ sơ đó không được phát phiếu, lô dừng chờ xem lại.
    const third = order[2]!;
    expect(
      (
        await api('POST', `/dms/cases/${third}/admin-edit`, adm, {
          attributes: { noi_dung_yeu_cau: 'Nội dung đã sửa sau khi duyệt lô' },
          reason: 'Sửa lỗi chính tả',
        })
      ).status,
    ).toBe(200);
    const n2 = await api('POST', `/dms/ethv/batches/${batch}/next`, U.a);
    expect(n2.status).toBe(201);
    expect(n2.json.caseId).toBe(order[1]);
    await api('POST', `/dms/ethv-tickets/${n2.json.ticketId}/begin`, U.a, { overdueAck: true });
    expect(
      (
        await api('POST', `/dms/ethv-tickets/${n2.json.ticketId}/complete`, U.a, {
          ethvCode: 'LO-2',
          observed: await fieldsOf(order[1]!),
        })
      ).json.match,
    ).toBe(true);
    const changed = await api('POST', `/dms/ethv/batches/${batch}/next`, U.a);
    expect(changed.status).toBe(409);
    expect(changed.json.code).toBe('ETHV_BATCH_CONTENT_CHANGED');
    const again = await api('POST', `/dms/ethv/batches/${batch}/next`, U.a);
    expect(again.json.code).toBe('ETHV_BATCH_NEEDS_REVIEW');
    const detail1 = await api('GET', `/dms/ethv/batches/${batch}`, adm);
    expect(detail1.json.batch).toMatchObject({ status: 'NEEDS_REVIEW', done: 2, needsReview: 1 });
    // Chỉ Admin xác nhận đã xem, bắt buộc lý do; sau đó lô hoàn tất. Sự kiện đủ và chỉ ghi thêm.
    expect(
      (
        await api('POST', `/dms/ethv/batches/${batch}/control`, U.a, {
          action: 'REVIEW',
          reason: 'x',
        })
      ).status,
    ).toBe(403);
    expect(
      (await api('POST', `/dms/ethv/batches/${batch}/control`, adm, { action: 'REVIEW' })).status,
    ).toBe(400);
    expect(
      (
        await api('POST', `/dms/ethv/batches/${batch}/control`, adm, {
          action: 'REVIEW',
          reason: 'Đã kiểm tay',
        })
      ).status,
    ).toBe(200);
    const detail2 = await api('GET', `/dms/ethv/batches/${batch}`, adm);
    expect(detail2.json.batch).toMatchObject({ status: 'FINISHED', done: 3 });
    const kinds = (detail2.json.events as Json[]).map((e) => e.event);
    expect(kinds).toEqual(
      expect.arrayContaining(['APPROVED', 'TICKET_ISSUED', 'BLOCKED', 'REVIEWED']),
    );
    await expect(owner.query(`UPDATE dms_ethv_batch_events SET event = 'STOPPED'`)).rejects.toThrow(
      /append-only/,
    );
    await expect(owner.query(`DELETE FROM dms_ethv_batch_items`)).rejects.toThrow(/append-only/);
    const lst = await api('GET', '/dms/ethv/batches', adm);
    expect((lst.json.items as Json[]).some((b) => b.id === batch)).toBe(true);
    expect((await api('GET', '/dms/ethv/batches', U.none)).json.items).toEqual([]);
  });
  it('eTHV lô: tạm dừng, tiếp tục, công tắc tắt là dừng khẩn cấp, hạn mức ngày, kết quả không rõ, lệch khi hoàn tất, dừng hẳn', async () => {
    const adm = (
      await owner.query(
        `SELECT user_id FROM memberships WHERE tenant_id = $1 AND office_id = $2 AND role = 'ADMIN' LIMIT 1`,
        [T, OFF],
      )
    ).rows[0].user_id as string;
    const record = async (title: string) => {
      const caseId = (
        await api('POST', '/dms/cases', U.a, {
          officeId: OFF,
          domain: 'vibang',
          title,
          attributes: { so_ngay_vi_bang: '05/11/2026', noi_dung_yeu_cau: `Nội dung ${title}` },
        })
      ).json.label as string;
      await api('PUT', `/dms/cases/${caseId}/thv`, U.a, { thvUserId: U.b });
      await api('POST', `/dms/cases/${caseId}/documents`, U.a, {
        kind: 'N-04',
        title: 'Vi bằng',
        isOfficial: true,
      });
      await api('POST', `/dms/thv/cases/${caseId}/confirm`, U.b);
      expect((await api('POST', `/dms/cases/${caseId}/record`, U.a)).status).toBe(200);
      return caseId;
    };
    const d1 = await record('Dừng 1');
    const d2 = await record('Dừng 2');
    const d3 = await record('Dừng 3');
    const batch = (
      await api('POST', '/dms/ethv/batches', adm, { officeId: OFF, caseIds: [d1, d2, d3] })
    ).json.batchId as string;
    const ctl = (user: string, action: string, reason?: string) =>
      api('POST', `/dms/ethv/batches/${batch}/control`, user, { action, reason });
    expect((await ctl(adm, 'RESUME', 'x')).json.code).toBe('ETHV_BATCH_BAD_STATE');
    expect((await ctl(U.a, 'PAUSE', 'x')).status).toBe(403);
    expect((await ctl(adm, 'PAUSE', 'Kiểm lại')).status).toBe(200);
    expect((await api('POST', `/dms/ethv/batches/${batch}/next`, U.a)).json.code).toBe(
      'ETHV_BATCH_PAUSED',
    );
    expect((await ctl(adm, 'RESUME', 'Xong')).status).toBe(200);
    const t1 = await api('POST', `/dms/ethv/batches/${batch}/next`, U.a);
    expect(t1.status).toBe(201);

    // Tối đa 3 lần phát phiếu mỗi hồ sơ: lần thứ 4 bị từ chối dù phiếu mới nhất còn hạn.
    const first = t1.json.caseId as string;
    const t1b = await api('POST', `/dms/ethv/batches/${batch}/next`, U.a);
    const t1c = await api('POST', `/dms/ethv/batches/${batch}/next`, U.a);
    expect([t1b.status, t1c.status, t1b.json.caseId, t1c.json.caseId]).toEqual([
      201,
      201,
      first,
      first,
    ]);
    const fourth = await api('POST', `/dms/ethv/batches/${batch}/next`, U.a);
    expect(fourth.status).toBe(409);
    expect(fourth.json.code).toBe('ETHV_BATCH_MAX_ATTEMPTS');
    const tLast = t1c.json.ticketId as string;

    // Hạn mức ngày (gọi thẳng hàm DB với trần 1): đã phát 3 phiếu hôm nay nên bị chặn.

    const capped = await owner.query(
      `SELECT * FROM dms_ethv_batch_issue($1,$2,$3,$4,$5,$6,$7,$8,1)`,
      [
        T,
        U.a,
        batch,
        first,
        id(),
        'a'.repeat(64),
        null,
        new Date(Date.now() + 5 * 60_000).toISOString(),
      ],
    );
    expect(capped.rows[0].code).toBe('ETHV_BATCH_DAILY_CAP');

    // Kết quả không rõ: phiếu đã bắt đầu quá 30 phút mà không hoàn tất => cần xem lại, không tự thử lại.
    await owner.query(
      `INSERT INTO dms_ethv_events (tenant_id, ticket_id, case_id, event, actor_id, at)
       VALUES ($1,$2,$3,'BEGUN',$4, now() - interval '2 hours')`,
      [T, tLast, first, U.a],
    );
    const lost = await api('GET', `/dms/ethv/batches/${batch}`, adm);
    expect(lost.json.batch).toMatchObject({ status: 'NEEDS_REVIEW', needsReview: 1 });
    expect((await api('POST', `/dms/ethv/batches/${batch}/next`, U.a)).json.code).toBe(
      'ETHV_BATCH_NEEDS_REVIEW',
    );
    expect((await ctl(adm, 'REVIEW', 'Đã đối chiếu danh sách eTHV')).status).toBe(200);
    expect((await ctl(adm, 'REVIEW', 'lại')).json.code).toBe('ETHV_BATCH_NOTHING_TO_REVIEW');

    // Lệch khi hoàn tất => cần xem lại.
    const t2 = await api('POST', `/dms/ethv/batches/${batch}/next`, U.a);
    expect(t2.status).toBe(201);
    expect(t2.json.caseId).not.toBe(first);
    await api('POST', `/dms/ethv-tickets/${t2.json.ticketId}/begin`, U.a, { overdueAck: true });
    const f2 = (await api('GET', `/dms/cases/${t2.json.caseId}/ethv-export`, U.a)).json
      .fields as Record<string, string>;
    const mis = await api('POST', `/dms/ethv-tickets/${t2.json.ticketId}/complete`, U.a, {
      ethvCode: 'LO-LECH',
      observed: { ...f2, thvSoThe: 'SAI' },
    });
    expect(mis.json.match).toBe(false);
    expect((await api('GET', `/dms/ethv/batches/${batch}`, adm)).json.batch).toMatchObject({
      status: 'NEEDS_REVIEW',
    });
    expect((await ctl(adm, 'REVIEW', 'Admin đã xem lệch')).status).toBe(200);

    // Công tắc tắt = dừng khẩn cấp: không phát được phiếu; bật lại thì chạy tiếp; dừng hẳn thì không hoàn lại.
    expect(
      (
        await api('POST', `/dms/offices/${OFF}/ethv-switch`, adm, {
          enabled: false,
          reason: 'Khẩn cấp',
        })
      ).status,
    ).toBe(200);
    expect((await api('POST', `/dms/ethv/batches/${batch}/next`, U.a)).json.code).toBe(
      'ETHV_BATCH_SWITCHED_OFF',
    );
    expect(
      (await api('POST', '/dms/ethv/batches', adm, { officeId: OFF, caseIds: [d3] })).json.code,
    ).toBe('ETHV_BATCH_SWITCHED_OFF');
    expect(
      (
        await api('POST', `/dms/offices/${OFF}/ethv-switch`, adm, {
          enabled: true,
          reason: 'Hết sự cố',
        })
      ).status,
    ).toBe(200);
    expect((await ctl(adm, 'STOP', 'Dừng hẳn lô này')).status).toBe(200);
    expect((await api('POST', `/dms/ethv/batches/${batch}/next`, U.a)).json.code).toBe(
      'ETHV_BATCH_STOPPED',
    );
    expect((await ctl(adm, 'RESUME', 'x')).json.code).toBe('ETHV_BATCH_BAD_STATE');
    // Hồ sơ chưa khai báo của lô đã dừng được đưa vào lô mới.
    const again = await api('POST', '/dms/ethv/batches', adm, { officeId: OFF, caseIds: [d3] });
    expect(again.status).toBe(201);
  });
  it('eTHV: đối chiếu hai chiều theo hồ sơ xem được, người ngoài không thấy hồ sơ nào', async () => {
    const mine = await api('POST', '/dms/ethv/reconcile', U.a, {
      items: [{ soVibang: '999/2026/VB-THV', code: 'KB-LA' }],
    });
    expect(mine.status).toBe(200);
    expect(mine.json.notInLegalOffice).toEqual([{ soVibang: '999/2026/VB-THV', code: 'KB-LA' }]);
    // Các hồ sơ vi bằng đã ghi sổ ở các test trước (chưa khai báo hết) hiện ra ở "thiếu trên eTHV".
    expect((mine.json.missingOnEthv as Json[]).length).toBeGreaterThan(0);
    const none = await api('POST', '/dms/ethv/reconcile', U.none, { items: [] });
    expect(none.status).toBe(200);
    expect(none.json.missingOnEthv).toEqual([]);
    expect((await api('POST', '/dms/ethv/reconcile', U.a, { items: 'x' })).status).toBe(400);
  });
});
