import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// DMS (0148): xóa hồ sơ mới nhất thì gỡ dòng sổ; xóa ở giữa thì ghi chèn bằng hồ sơ kế tiếp. PostgreSQL thật, dữ liệu giả lập.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const MIGRATION = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const DB = `lo_dmsv_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};

const BOOK: Record<string, string> = {
  vibang: 'S-02',
  tongdat: 'S-01',
  xacminh: 'S-04',
  tochuc: 'S-05',
};
const PREFIX: Record<string, RegExp> = {
  vibang: /^\d{3}\/\d{4}\/VB-THV$/,
  tongdat: /^\d{3}\/\d{4}\/TĐ-TPL$/,
  xacminh: /^\d{3}\/\d{4}\/HĐDV-XM$/,
  tochuc: /^\d{3}\/\d{4}\/HĐDV-THA$/,
};

describe.skipIf(!ADMIN_URL)('DMS xóa hồ sơ và ghi chèn vào dòng sổ (PostgreSQL)', () => {
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  let owner: pg.Pool;
  let app: pg.Pool;
  const id = () => randomUUID();
  const T = id();
  const U = { a: id(), admin: id() };
  const YEAR = new Date().getFullYear();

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

  /** Mỗi ca thử một văn phòng riêng để bộ đếm sổ không dính nhau. */
  const newOffice = async () => {
    const off = id();
    await owner.query(`INSERT INTO offices (id, tenant_id, name) VALUES ($1,$2,'VP')`, [off, T]);
    await owner.query(
      `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,'ADMIN')`,
      [T, U.admin, off],
    );
    const domains = Object.keys(BOOK);
    const all = domains.flatMap((d) =>
      ['read', 'draft', 'confirm', 'add_document', 'download'].map((a) => `${d}.${a}.all`),
    );
    for (const [name, perms, user] of [
      ['THV', all, U.a],
      ['QT', [...all, 'dms.permission.approve'], U.admin],
    ] as const) {
      const g = await owner.query(
        `INSERT INTO dms_permission_groups (tenant_id, office_id, name) VALUES ($1,$2,$3) RETURNING id`,
        [T, off, name],
      );
      for (const p of perms)
        await owner.query(
          `INSERT INTO dms_group_permissions (tenant_id, group_id, permission) VALUES ($1,$2,$3)`,
          [T, g.rows[0].id, p],
        );
      await owner.query(
        `INSERT INTO dms_group_members (tenant_id, group_id, user_id) VALUES ($1,$2,$3)`,
        [T, g.rows[0].id, user],
      );
    }
    return off;
  };
  const rec = async (off: string, domain: string, title: string) => {
    const c = (await op('dms_case_create_draft', [T, U.a, off, domain, title, '{}'])).label!;
    expect(await op('dms_case_record', [T, U.a, c])).toMatchObject({ ok: true });
    return c;
  };
  const rows = async (off: string, domain: string) =>
    (
      await call('SELECT * FROM dms_book_rows($1,$2,$3,$4,$5,500,0)', [
        T,
        U.admin,
        off,
        BOOK[domain],
        YEAR,
      ])
    ).map((r) => ({
      stt: r.stt as number,
      title: r.case_title as string,
      case_id: r.case_id as string,
    }));
  const numberOf = async (c: string) =>
    (await call('SELECT case_number FROM dms_case_files WHERE id = $1', [c]))[0]
      .case_number as string;
  const slot = async (c: string) =>
    (await call('SELECT dms_case_book_slot($1,$2,$3) AS s', [T, U.admin, c]))[0].s as string | null;
  const last = async (off: string, domain: string) =>
    (
      await call(
        'SELECT last_value FROM dms_book_counters WHERE office_id = $1 AND book = $2 AND year = $3',
        [off, BOOK[domain], YEAR],
      )
    )[0].last_value as number;
  const del = (c: string, reason = 'Nhập nhầm') => op('dms_case_void', [T, U.admin, c, reason]);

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
    app = new pg.Pool({ connectionString: appUrl.toString(), max: 6 });
    await owner.query(`INSERT INTO tenants (id, name) VALUES ($1,'A')`, [T]);
    for (const uid of [U.a, U.admin])
      await owner.query(`INSERT INTO users (id, tenant_id, external_ref) VALUES ($1,$2,$3)`, [
        uid,
        T,
        uid,
      ]);
  });

  afterAll(async () => {
    await app?.end();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });

  describe.each(Object.keys(BOOK))('%s', (domain) => {
    it('số dự kiến (dms_case_next_number) khớp số ghi sổ thật, không tăng bộ đếm, dùng lại dòng hủy', async () => {
      const off = await newOffice();
      const preview = async (c: string) =>
        (await call('SELECT * FROM dms_case_next_number($1,$2,$3)', [T, U.a, c]))[0] as
          { book: string; stt: number; case_number: string; reuse: boolean } | undefined;
      const draft = async (title: string) =>
        (await op('dms_case_create_draft', [T, U.a, off, domain, title, '{}'])).label!;
      const d1 = await draft('P1');
      expect(await preview(d1)).toMatchObject({ book: BOOK[domain], stt: 1, reuse: false });
      // Xem trước nhiều lần không làm bộ đếm nhảy số.
      await preview(d1);
      await preview(d1);
      expect(
        await call('SELECT 1 FROM dms_book_counters WHERE office_id = $1', [off]),
      ).toHaveLength(0);
      const p1 = (await preview(d1))!;
      expect(p1.case_number).toMatch(PREFIX[domain]!);
      expect(await op('dms_case_record', [T, U.a, d1])).toMatchObject({ ok: true });
      expect(await numberOf(d1)).toBe(p1.case_number);
      // Hồ sơ đã ghi sổ thì không còn số dự kiến.
      expect(await preview(d1)).toBeUndefined();
      const b = await rec(off, domain, 'B');
      const c = await rec(off, domain, 'C');
      // Xóa B ở giữa: hồ sơ nháp kế tiếp sẽ ghi chèn vào dòng 2 và số dự kiến đúng như vậy.
      expect(await del(b)).toMatchObject({ ok: true });
      const d4 = await draft('P4');
      const p4 = (await preview(d4))!;
      expect(p4).toMatchObject({ stt: 2, reuse: true });
      expect(await op('dms_case_record', [T, U.a, d4])).toMatchObject({ ok: true });
      expect(await numberOf(d4)).toBe(p4.case_number);
      const d5 = await draft('P5');
      expect(await preview(d5)).toMatchObject({ stt: 4, reuse: false });
      // Người không được xem bản nháp thì không thấy số.
      expect(
        await call('SELECT * FROM dms_case_next_number($1,$2,$3)', [T, id(), d5]),
      ).toHaveLength(0);
      void c;
    });

    it('xóa hồ sơ mới nhất: gỡ dòng khỏi sổ, hồ sơ kế tiếp dùng lại đúng STT và số', async () => {
      const off = await newOffice();
      const a = await rec(off, domain, 'A');
      const b = await rec(off, domain, 'B');
      const c = await rec(off, domain, 'C');
      expect(await slot(c)).toBe('newest');
      const numC = await numberOf(c);
      expect(numC).toMatch(PREFIX[domain]!);
      expect(await del(c)).toMatchObject({ ok: true });
      expect(await slot(c)).toBe('removed');
      expect((await rows(off, domain)).map((r) => [r.stt, r.title])).toEqual([
        [1, 'A'],
        [2, 'B'],
      ]);
      expect(await last(off, domain)).toBe(2);
      const d = await rec(off, domain, 'D');
      expect((await rows(off, domain)).map((r) => [r.stt, r.title])).toEqual([
        [1, 'A'],
        [2, 'B'],
        [3, 'D'],
      ]);
      expect(await numberOf(d)).toBe(numC);
      expect(await slot(c)).toBe('replaced');
      // Dữ liệu cũ vẫn còn nguyên: dòng sổ cũ của hồ sơ đã xóa không bị sửa hay xóa.
      const e3 = await call(
        'SELECT case_id, gen FROM dms_book_entries WHERE office_id = $1 AND book = $2 AND stt = 3 ORDER BY gen',
        [off, BOOK[domain]],
      );
      expect(e3).toEqual([
        { case_id: c, gen: 1 },
        { case_id: d, gen: 2 },
      ]);
      expect(await call('SELECT 1 FROM dms_case_files WHERE id = $1', [c])).toHaveLength(1);
      void a;
      void b;
    });

    it('xóa hồ sơ ở giữa: dòng còn nguyên chỗ, hồ sơ kế tiếp ghi chèn vào đúng dòng đó', async () => {
      const off = await newOffice();
      await rec(off, domain, 'A');
      const b = await rec(off, domain, 'B');
      await rec(off, domain, 'C');
      expect(await slot(b)).toBe('middle');
      const numB = await numberOf(b);
      expect(await del(b)).toMatchObject({ ok: true });
      expect(await slot(b)).toBe('noted');
      // Chưa có hồ sơ mới: dòng hủy vẫn nằm trong sổ (kèm chữ hủy do tầng ghi chú nối vào).
      expect((await rows(off, domain)).map((r) => [r.stt, r.title])).toEqual([
        [1, 'A'],
        [2, 'B'],
        [3, 'C'],
      ]);
      expect(await last(off, domain)).toBe(3);
      const d = await rec(off, domain, 'D');
      expect(await numberOf(d)).toBe(numB);
      expect(await slot(b)).toBe('replaced');
      expect((await rows(off, domain)).map((r) => [r.stt, r.title])).toEqual([
        [1, 'A'],
        [2, 'D'],
        [3, 'C'],
      ]);
      // Hồ sơ kế tiếp nữa không còn dòng hủy để ghi chèn: STT mới ở cuối sổ.
      await rec(off, domain, 'E');
      expect((await rows(off, domain)).map((r) => r.stt)).toEqual([1, 2, 3, 4]);
    });

    it('xóa hết các dòng cuối thì cả dòng hủy ở giữa nằm sát đó cũng gỡ khỏi sổ', async () => {
      const off = await newOffice();
      await rec(off, domain, 'A');
      const b = await rec(off, domain, 'B');
      const c = await rec(off, domain, 'C');
      expect(await del(b)).toMatchObject({ ok: true });
      expect(await last(off, domain)).toBe(3);
      expect(await del(c)).toMatchObject({ ok: true });
      expect(await last(off, domain)).toBe(1);
      expect((await rows(off, domain)).map((r) => r.title)).toEqual(['A']);
      expect(await slot(b)).toBe('removed');
      await rec(off, domain, 'D');
      await rec(off, domain, 'E');
      expect((await rows(off, domain)).map((r) => [r.stt, r.title])).toEqual([
        [1, 'A'],
        [2, 'D'],
        [3, 'E'],
      ]);
    });

    it('nhiều dòng hủy ở giữa: hồ sơ mới lần lượt ghi chèn từ dòng thấp nhất', async () => {
      const off = await newOffice();
      await rec(off, domain, 'A');
      const b = await rec(off, domain, 'B');
      const c = await rec(off, domain, 'C');
      await rec(off, domain, 'D');
      expect(await del(c)).toMatchObject({ ok: true });
      expect(await del(b)).toMatchObject({ ok: true });
      await rec(off, domain, 'E');
      await rec(off, domain, 'F');
      expect((await rows(off, domain)).map((r) => [r.stt, r.title])).toEqual([
        [1, 'A'],
        [2, 'E'],
        [3, 'F'],
        [4, 'D'],
      ]);
      await rec(off, domain, 'G');
      expect((await rows(off, domain)).map((r) => r.stt)).toEqual([1, 2, 3, 4, 5]);
    });
  });

  it('STT cuối đã nhập từ sổ giấy là mốc dưới: xóa dòng cuối không hạ xuống dưới mốc đó', async () => {
    const off = await newOffice();
    expect(await op('dms_import_last_number', [T, U.admin, off, 'S-02', YEAR, 10])).toMatchObject({
      ok: true,
    });
    const a = await rec(off, 'vibang', 'A');
    expect((await rows(off, 'vibang')).map((r) => r.stt)).toEqual([11]);
    expect(await del(a)).toMatchObject({ ok: true });
    expect(await last(off, 'vibang')).toBe(10);
    expect(await rows(off, 'vibang')).toEqual([]);
    await rec(off, 'vibang', 'B');
    expect((await rows(off, 'vibang')).map((r) => [r.stt, r.title])).toEqual([[11, 'B']]);
  });

  it('nhập STT cuối từ sổ giấy cao hơn dòng đã gỡ: dòng đó hiện lại như dòng hủy ở giữa và được ghi chèn trước', async () => {
    const off = await newOffice();
    const a = await rec(off, 'vibang', 'A');
    expect(await del(a)).toMatchObject({ ok: true });
    expect(await rows(off, 'vibang')).toEqual([]);
    expect(await op('dms_import_last_number', [T, U.admin, off, 'S-02', YEAR, 5])).toMatchObject({
      ok: true,
    });
    // Dòng 1 đã gỡ nay nằm trong phạm vi sổ giấy đã nhập nên hiện lại với chữ hủy (dữ liệu không mất).
    expect((await rows(off, 'vibang')).map((r) => r.stt)).toEqual([1]);
    expect(await slot(a)).toBe('noted');
    await rec(off, 'vibang', 'B');
    expect((await rows(off, 'vibang')).map((r) => [r.stt, r.title])).toEqual([[1, 'B']]);
    await rec(off, 'vibang', 'C');
    expect((await rows(off, 'vibang')).map((r) => r.stt)).toEqual([1, 6]);
  });

  it('chạy song song: nhiều hồ sơ ghi sổ cùng lúc không trùng STT và dùng đủ các dòng hủy', async () => {
    const off = await newOffice();
    const cs = [];
    for (let i = 0; i < 4; i++) cs.push(await rec(off, 'vibang', `S${i}`));
    expect(await del(cs[1]!)).toMatchObject({ ok: true });
    expect(await del(cs[2]!)).toMatchObject({ ok: true });
    const drafts = [];
    for (let i = 0; i < 6; i++)
      drafts.push(
        (await op('dms_case_create_draft', [T, U.a, off, 'vibang', `P${i}`, '{}'])).label!,
      );
    const results = await Promise.all(drafts.map((d) => op('dms_case_record', [T, U.a, d])));
    expect(results.every((r) => r.ok)).toBe(true);
    const stts = (await rows(off, 'vibang')).map((r) => r.stt);
    expect(stts).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('người không phải Admin vẫn không xóa được; dữ liệu cũ không bị sửa hay xóa', async () => {
    const off = await newOffice();
    const a = await rec(off, 'vibang', 'A');
    expect(await op('dms_case_void', [T, U.a, a, 'x'])).toMatchObject({
      ok: false,
      code: 'ADMIN_ONLY',
    });
    expect(await slot(a)).toBe('newest');
    expect(await del(a)).toMatchObject({ ok: true });
    await expect(
      owner.query('UPDATE dms_book_entries SET stt = stt + 1 WHERE case_id = $1', [a]),
    ).rejects.toThrow();
    await expect(
      owner.query('DELETE FROM dms_book_entries WHERE case_id = $1', [a]),
    ).rejects.toThrow();
  });
});
