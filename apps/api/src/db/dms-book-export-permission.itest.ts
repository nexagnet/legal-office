import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bookColumnKeys, checkBook } from '../dms/book-completeness';
import { BOOKS } from '../dms/books';

// Quyền "Xuất sổ nghiệp vụ" (0170): sổ để in nộp Sở không phụ thuộc quyền xem của người xuất. PostgreSQL thật, dữ liệu giả lập.
const ADMIN_URL = process.env.DATABASE_URL;
const DIR = resolve(__dirname, '../../drizzle');
const MIGRATION = readdirSync(DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(resolve(DIR, f), 'utf8'))
  .join('\n');
const DB = `lo_dmsbx_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};

describe.skipIf(!ADMIN_URL)('Quyền Xuất sổ nghiệp vụ (PostgreSQL)', () => {
  const admin = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  let owner: pg.Pool;
  let app: pg.Pool;
  const id = () => randomUUID();
  const T = id();
  const OFF = id();
  const OFF_OTHER = id();
  const B1 = id();
  const B2 = id();
  const U = { admin: id(), a: id(), b: id(), viewer: id(), exporter: id(), outsider: id() };
  const YEAR = new Date().getFullYear();
  const KEYS = bookColumnKeys(BOOKS['S-02']);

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
  const mk = async (u: string, branch: string, attrs: object) => {
    const c = await op('dms_case_create_draft', [
      T,
      u,
      OFF,
      'vibang',
      'Hồ sơ vi bằng',
      JSON.stringify(attrs),
      branch,
    ]);
    expect(c.ok, c.code).toBe(true);
    expect((await op('dms_case_record', [T, u, c.label])).ok).toBe(true);
    return c.label!;
  };
  const seen = (u: string) =>
    call('SELECT * FROM dms_book_rows($1,$2,$3,$4,$5,500,0)', [T, u, OFF, 'S-02', YEAR]);
  const full = (u: string, office = OFF) =>
    call('SELECT * FROM dms_book_rows_full($1,$2,$3,$4,$5,500,0,$6)', [
      T,
      u,
      office,
      'S-02',
      YEAR,
      KEYS,
    ]);
  const gate = (u: string, book = 'S-02', office = OFF) =>
    op('dms_book_export_gate', [T, u, office, book]);
  const check = async (u: string) =>
    (
      await call('SELECT * FROM dms_book_export_check($1,$2,$3,$4,$5)', [T, u, OFF, 'S-02', YEAR])
    )[0];
  const perms = async (u: string) =>
    (await call('SELECT permission FROM dms_my_permissions($1,$2,$3)', [T, u, OFF])).map(
      (r) => r.permission as string,
    );
  let c1: string;
  let c2: string;
  let c3: string;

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
      `INSERT INTO offices (id, tenant_id, name) VALUES ($1,$3,'VP A'),($2,$3,'VP khác')`,
      [OFF, OFF_OTHER, T],
    );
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
      if (k !== 'outsider')
        await owner.query(
          `INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES ($1,$2,$3,$4)`,
          [T, uid, OFF, k === 'admin' ? 'ADMIN' : 'THANH_VIEN'],
        );
    }
    const group = async (name: string, ps: string[], users: string[]) => {
      const g = await owner.query(
        `INSERT INTO dms_permission_groups (tenant_id, office_id, name) VALUES ($1,$2,$3) RETURNING id`,
        [T, OFF, name],
      );
      for (const p of ps)
        await owner.query(
          `INSERT INTO dms_group_permissions (tenant_id, group_id, permission) VALUES ($1,$2,$3)`,
          [T, g.rows[0].id, p],
        );
      for (const u of users)
        await owner.query(
          `INSERT INTO dms_group_members (tenant_id, group_id, user_id) VALUES ($1,$2,$3)`,
          [T, g.rows[0].id, u],
        );
    };
    await group(
      'Soạn vi bằng',
      ['vibang.read.all', 'vibang.draft.all', 'vibang.confirm.all'],
      [U.a, U.b],
    );
    await group('Chỉ xem của mình', ['vibang.read.own'], [U.viewer]);
    await group('Xuất sổ', ['dms.book.export'], [U.exporter]);
    await op('dms_branch_access_set', [T, U.admin, OFF, U.a, B1, true, 'phân công']);
    await op('dms_branch_access_set', [T, U.admin, OFF, U.b, B2, true, 'phân công']);

    // 3 hồ sơ ở 2 chi nhánh; mỗi hồ sơ có SĐT và ghi chú nội bộ (không thuộc cột sổ). Hồ sơ giữa sẽ bị hủy.
    const extra = { so_dien_thoai: '0912345678', ghi_chu_noi_bo: 'KHÔNG ĐƯỢC LỘ' };
    c1 = await mk(U.a, B1, { nguoi_yeu_cau: 'Người 1', noi_dung_yeu_cau: 'Nội dung 1', ...extra });
    c2 = await mk(U.b, B2, { nguoi_yeu_cau: 'Người 2', noi_dung_yeu_cau: 'Nội dung 2', ...extra });
    c3 = await mk(U.a, B1, { nguoi_yeu_cau: 'Người 3', noi_dung_yeu_cau: 'Nội dung 3', ...extra });
    expect((await op('dms_case_void', [T, U.admin, c2, 'Nhập nhầm'])).ok).toBe(true);
  });

  afterAll(async () => {
    await app?.end();
    await owner?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
  });

  it('vấn đề cũ: người ít quyền xem ra sổ thiếu dòng (xem theo quyền xem hồ sơ và chi nhánh)', async () => {
    expect((await seen(U.a)).map((r) => r.stt)).toEqual([1, 3]); // thiếu dòng chi nhánh 2
    expect((await seen(U.b)).map((r) => r.stt)).toEqual([2]);
    expect(await seen(U.viewer)).toHaveLength(0);
  });

  it('người có quyền xuất thấy ĐỦ mọi dòng mọi chi nhánh, dù không có quyền xem hồ sơ nào', async () => {
    for (const u of [U.exporter, U.admin]) {
      const rows = await full(u);
      expect(rows.map((r) => r.stt)).toEqual([1, 2, 3]);
    }
    expect((await perms(U.exporter)).sort()).toEqual(['dms.book.export']);
    expect(await perms(U.viewer)).not.toContain('dms.book.export');
  });

  it('dòng hồ sơ hủy giữa sổ vẫn nằm trong sổ, có chữ hủy; số hồ sơ tự cấp đi kèm', async () => {
    const rows = await full(U.exporter);
    expect(rows[0]!.void_note).toBeNull();
    expect(rows[1]!.case_id).toBe(c2);
    expect(rows[1]!.void_note).toMatch(/hủy/i);
    expect(rows[1]!.case_attributes).toMatchObject({ nguoi_yeu_cau: 'Người 2' });
    expect(rows[0]!.case_number).toBeTruthy();
  });

  it('chỉ trả các cột của sổ: không lộ SĐT, ghi chú nội bộ hay cột ngoài sổ', async () => {
    const rows = await full(U.exporter);
    for (const r of rows) {
      expect(Object.keys(r.case_attributes as object).every((k) => KEYS.includes(k))).toBe(true);
      expect(JSON.stringify(r)).not.toContain('KHÔNG ĐƯỢC LỘ');
      expect(JSON.stringify(r)).not.toContain('0912345678');
      expect(Object.keys(r).sort()).toEqual(
        [
          'case_attributes',
          'case_id',
          'case_number',
          'case_title',
          'doc_attributes',
          'doc_kind',
          'document_id',
          'recorded_at',
          'stt',
          'void_note',
        ].sort(),
      );
    }
    // Không truyền khóa nào thì không ra thuộc tính nào.
    const none = await call('SELECT * FROM dms_book_rows_full($1,$2,$3,$4,$5,500,0,$6)', [
      T,
      U.exporter,
      OFF,
      'S-02',
      YEAR,
      [],
    ]);
    expect(none.every((r) => Object.keys(r.case_attributes as object).length === 0)).toBe(true);
  });

  it('người không có quyền xuất nhận 0 dòng từ hàm đủ dòng, kể cả có quyền xem mọi hồ sơ', async () => {
    for (const u of [U.a, U.b, U.viewer, U.outsider]) expect(await full(u)).toHaveLength(0);
    expect(await check(U.a)).toMatchObject({ expected_rows: 0, first_stt: null });
  });

  it('không xuyên văn phòng: quyền xuất ở văn phòng này không cho xuất sổ văn phòng khác', async () => {
    expect(await full(U.exporter, OFF_OTHER)).toHaveLength(0);
    expect(await gate(U.exporter, 'S-02', OFF_OTHER)).toMatchObject({ ok: false });
  });

  it('chốt chặn tải: có quyền thì qua; không có thì BOOK_EXPORT_FORBIDDEN và ghi nhật ký từ chối', async () => {
    expect(await gate(U.exporter)).toMatchObject({ ok: true, code: 'ALLOWED' });
    expect(await gate(U.admin, 'VT-DEN')).toMatchObject({ ok: true });
    for (const u of [U.a, U.viewer, U.outsider])
      expect(await gate(u)).toMatchObject({ ok: false, code: 'BOOK_EXPORT_FORBIDDEN' });
    expect(await gate(U.exporter, 'X-99')).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    const denied = await call(
      `SELECT actor_id FROM audit_log WHERE tenant_id = $1 AND action = 'dms.book.export' AND reason = 'BOOK_EXPORT_FORBIDDEN'`,
      [T],
    );
    // Gồm cả lần người có quyền ở văn phòng này thử xuất sổ văn phòng khác.
    expect(denied.map((r) => r.actor_id).sort()).toEqual(
      [U.a, U.viewer, U.outsider, U.exporter].sort(),
    );
  });

  it('Admin thu quyền riêng của một người thì người đó mất quyền xuất sổ, trả lại thì có lại', async () => {
    const before = await gate(U.exporter);
    expect(before.ok).toBe(true);
    await owner.query(
      `INSERT INTO dms_user_permission_overrides (tenant_id, user_id, office_id, permission, effect, reason, set_by)
       VALUES ($1,$2,$3,'dms.book.export','REVOKE','thu tạm',$4)`,
      [T, U.exporter, OFF, U.admin],
    );
    expect(await gate(U.exporter)).toMatchObject({ ok: false, code: 'BOOK_EXPORT_FORBIDDEN' });
    expect(await full(U.exporter)).toHaveLength(0);
    await owner.query(
      `UPDATE dms_user_permission_overrides SET ended_at = now(), ended_by = $2, end_reason = 'trả lại'
        WHERE user_id = $1 AND permission = 'dms.book.export'`,
      [U.exporter, U.admin],
    );
    expect(await gate(U.exporter)).toMatchObject({ ok: true });
  });

  it('tự kiểm tra: STT cuối, số dòng hiện hành, STT đầu; dòng hủy giữa sổ không bị tính là thiếu', async () => {
    const db = await check(U.exporter);
    expect(db).toMatchObject({ last_stt: 3, expected_rows: 3, first_stt: 1 });
    const rows = await full(U.exporter);
    expect(checkBook(rows, db).complete).toBe(true);
    // Giả lập mất dòng (như khi bị lọc theo quyền): API phải báo thiếu STT 2 và 3.
    const lost = checkBook(await seen(U.a).then((r) => r.filter((x) => x.stt === 1)), db);
    expect(lost).toMatchObject({ complete: false, missing: [2, 3] });
  });

  it('nhật ký xuất sổ ghi người xuất, số dòng và kết quả tự kiểm tra', async () => {
    const r = await op('dms_export_log', [
      T,
      U.exporter,
      OFF,
      'book',
      'S-02',
      YEAR,
      'pdf',
      3,
      JSON.stringify({ complete: true, missing: 0, last_stt: 3, bậy: 'x' }),
    ]);
    expect(r.ok).toBe(true);
    const rec = await call(
      `SELECT actor_id, detail FROM dms_audit_records WHERE tenant_id = $1 AND action = 'dms.book.export' ORDER BY id DESC LIMIT 1`,
      [T],
    );
    expect(rec[0]!.actor_id).toBe(U.exporter);
    expect(rec[0]!.detail).toMatchObject({
      book: 'S-02',
      format: 'pdf',
      rows: 3,
      filters: { complete: true, missing: 0, last_stt: 3 },
    });
    expect(JSON.stringify(rec[0]!.detail)).not.toContain('bậy');
  });

  it('Admin cấp quyền cho nhóm được; mã quyền có tên tiếng Việt; Admin mặc nhiên có', async () => {
    expect(await perms(U.admin)).toContain('dms.book.export');
    const g = (
      await owner.query(
        `INSERT INTO dms_permission_groups (tenant_id, office_id, name) VALUES ($1,$2,'Kế toán xuất sổ') RETURNING id`,
        [T, OFF],
      )
    ).rows[0].id as string;
    const r = await op('dms_permission_propose', [
      T,
      U.admin,
      g,
      'GRANT',
      'dms.book.export',
      null,
      'cấp',
    ]);
    expect(r.ok, r.code).toBe(true);
    const labels = await call(
      `SELECT dms_permission_label('dms.book.export') AS l, dms_permission_effect('dms.book.export') AS e`,
      [],
    );
    expect(labels[0]!.l).toBe('Xuất sổ nghiệp vụ');
    expect(labels[0]!.e).toMatch(/đủ mọi dòng/);
  });

  it('bộ lọc ẩn hồ sơ hủy chỉ của danh sách hồ sơ: sổ vẫn giữ dòng hủy ở cả hai đường đọc', async () => {
    const search = (hide: boolean) =>
      call(
        `SELECT id FROM dms_search_cases(${Array.from({ length: 20 }, (_, i) => '$' + String(i + 1)).join(',')})`,
        [
          T,
          U.admin,
          OFF,
          'vibang',
          'RECORDED',
          ...Array.from({ length: 9 }, () => null), // q, năm, từ, đến, chi nhánh, người tạo, loại, scan, chờ
          'oldest',
          null,
          50,
          0,
          false,
          hide ? JSON.stringify({ hide_void: true }) : null,
        ],
      );
    expect((await search(false)).map((r) => r.id)).toContain(c2);
    expect((await search(true)).map((r) => r.id)).not.toContain(c2);
    expect((await seen(U.admin)).map((r) => r.stt)).toEqual([1, 2, 3]);
    expect((await full(U.admin)).map((r) => r.stt)).toEqual([1, 2, 3]);
    expect(c1).not.toBe(c3);
  });
});
