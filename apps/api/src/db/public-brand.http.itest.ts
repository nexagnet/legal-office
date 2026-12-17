import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../app.module';
import { poolRunner, resolveMailBrand } from '../brand/brand';
import { SyntheticHeaderResolver } from '../http/actor';
import { renderNoticeMail } from '../mail/notice';
import { LocalFileStore, type FileStore } from '../storage/file-store';

// Tên + logo văn phòng công khai (không cần đăng nhập) cho trang đăng nhập và khung thư. PostgreSQL thật, dữ liệu giả lập.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const MIGRATION = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const DB = `lo_pbrand_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('fake-png-body'),
]);

describe.skipIf(!ADMIN_URL)('Tên và logo văn phòng công khai (HTTP + PostgreSQL)', () => {
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  let owner: pg.Pool;
  let appPool: pg.Pool;
  let server: INestApplication;
  let base = '';
  const id = () => randomUUID();
  const [T, T2, OFF, OFF2] = [id(), id(), id(), id()];
  const store = new LocalFileStore(mkdtempSync(resolve(tmpdir(), 'lo-brand-')));
  const KEY = `t/${T}/logos/${OFF}/aaaa.png`;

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
        resolver: new SyntheticHeaderResolver(),
        fileStore: store,
      }),
      { logger: false },
    );
    await server.listen(0);
    base = (await server.getUrl()).replace('[::1]', 'localhost');
    await owner.query(`INSERT INTO tenants (id, name) VALUES ($1,'A'),($2,'B')`, [T, T2]);
    await owner.query(
      `INSERT INTO offices (id, tenant_id, name) VALUES ($1,$3,'Văn phòng gốc'),($2,$4,'Văn phòng của B')`,
      [OFF, OFF2, T, T2],
    );
  });

  afterAll(async () => {
    await server?.close();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });

  const get = (path: string) => fetch(`${base}${path}`);

  it('chưa cấu hình logo: trả tên, logo rỗng, ảnh 404; tên đổi theo Cài đặt văn phòng', async () => {
    const r = await get(`/public/brand?tenantId=${T}`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ name: 'Văn phòng gốc', logo: null });
    expect((await get(`/public/brand/logo?tenantId=${T}&officeId=${OFF}`)).status).toBe(404);
    await owner.query(
      `INSERT INTO office_settings (office_id, tenant_id, display_name) VALUES ($1,$2,'VP Hai Bà Trưng')`,
      [OFF, T],
    );
    expect(await (await get(`/public/brand?tenantId=${T}`)).json()).toEqual({
      name: 'VP Hai Bà Trưng',
      logo: null,
    });
  });

  it('có logo: phục vụ ảnh không cần đăng nhập, đúng kiểu và có lưu đệm; chỉ trả tên + logo', async () => {
    await (store as FileStore).put(KEY, PNG, 'image/png');
    await owner.query(
      `UPDATE office_settings SET logo_key = $3, logo_mime = 'image/png', logo_updated_at = now() WHERE office_id = $1 AND tenant_id = $2`,
      [OFF, T, KEY],
    );
    const meta = (await (await get(`/public/brand?tenantId=${T}`)).json()) as {
      name: string;
      logo: { officeId: string; version: number };
    };
    expect(Object.keys(meta).sort()).toEqual(['logo', 'name']);
    expect(Object.keys(meta.logo).sort()).toEqual(['officeId', 'version']);
    expect(meta.logo.officeId).toBe(OFF);
    expect(meta.logo.version).toBeGreaterThan(0);
    const img = await get(
      `/public/brand/logo?tenantId=${T}&officeId=${OFF}&v=${meta.logo.version}`,
    );
    expect(img.status).toBe(200);
    expect(img.headers.get('content-type')).toBe('image/png');
    expect(img.headers.get('x-content-type-options')).toBe('nosniff');
    expect(img.headers.get('cache-control')).toContain('public');
    expect(Buffer.from(await img.arrayBuffer()).equals(PNG)).toBe(true);
  });

  it('không lộ chéo: tenant lạ, văn phòng của tenant khác, mã sai đều 404/400', async () => {
    expect((await get(`/public/brand?tenantId=${randomUUID()}`)).status).toBe(404);
    expect((await get(`/public/brand?tenantId=khong-phai-uuid`)).status).toBe(400);
    // Văn phòng của tenant B không có logo của A, và khóa của A không lấy ra bằng tenant B.
    expect((await get(`/public/brand/logo?tenantId=${T2}&officeId=${OFF}`)).status).toBe(404);
    expect((await get(`/public/brand/logo?tenantId=${T}&officeId=${OFF2}`)).status).toBe(404);
    expect((await get(`/public/brand/logo?tenantId=${T}`)).status).toBe(400);
    // Khóa logo trỏ ra ngoài thư mục logo của chính văn phòng bị từ chối.
    await owner.query(`UPDATE office_settings SET logo_key = $2 WHERE office_id = $1`, [
      OFF,
      `t/${T2}/logos/${OFF2}/x.png`,
    ]);
    expect((await get(`/public/brand/logo?tenantId=${T}&officeId=${OFF}`)).status).toBe(404);
    await owner.query(`UPDATE office_settings SET logo_key = $2 WHERE office_id = $1`, [OFF, KEY]);
  });

  it('khung thư: logo và tên văn phòng đã cấu hình, địa chỉ ảnh công khai; chưa có logo thì ô chữ cái đầu', async () => {
    const withLogo = await resolveMailBrand(poolRunner(appPool), T, 'https://vp.example.vn/');
    expect(withLogo.name).toBe('VP Hai Bà Trưng');
    expect(withLogo.logoUrl).toMatch(
      new RegExp(
        `^https://vp\\.example\\.vn/api/public/brand/logo\\?tenantId=${T}&officeId=${OFF}&v=\\d+$`,
      ),
    );
    const mail = await renderNoticeMail({
      subject: 'Bạn được cấp thêm quyền: Xóa file scan',
      body: 'Quản trị viên đã cấp thêm cho bạn quyền "Xóa file scan".\nBạn có thể xóa file scan của hồ sơ.',
      url: 'https://vp.example.vn/',
      link: '/',
      mailClass: 'security',
      brand: withLogo,
    });
    expect(mail.html).toContain(`<img src="${withLogo.logoUrl!.replaceAll('&', '&amp;')}"`);
    expect(mail.html).toContain('VP Hai Bà Trưng');
    expect(mail.html).not.toContain('Legal Office');
    expect(mail.html).not.toContain('nexagnet.com');
    expect(mail.html).toContain('href="https://vp.example.vn/"');
    expect(mail.html).toContain('Mở hệ thống');
    // Không biết địa chỉ web https (hoặc không phải https): không nhúng ảnh, vẽ chữ cái đầu của tên.
    for (const bad of [undefined, '', 'http://vp.example.vn']) {
      const b = await resolveMailBrand(poolRunner(appPool), T, bad);
      expect(b).toEqual({ name: 'VP Hai Bà Trưng', logoUrl: null });
      const m = await renderNoticeMail({
        subject: 'x',
        body: 'y',
        url: null,
        mailClass: 'work',
        brand: b,
      });
      expect(m.html).not.toContain('<img');
      expect(m.html).toContain('>VH<');
    }
    // Lỗi đọc cấu hình (tenant lạ) vẫn ra thư với tên chung.
    expect(await resolveMailBrand(poolRunner(appPool), randomUUID(), 'https://x.vn')).toEqual({
      name: 'Quản lý văn phòng',
      logoUrl: null,
    });
  });
});
