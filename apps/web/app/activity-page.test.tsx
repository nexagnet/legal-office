import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  notFound: () => {
    throw new Error('notFound');
  },
}));
vi.mock('../lib/server', () => ({
  API_URL: 'http://api',
  requestCookie: async () => 'sid=1',
  currentSession: async () => ({
    status: 'authenticated',
    roles: ['ADMIN'],
    tenantName: 'T',
    memberships: [{ officeId: 'o1' }],
    branches: [],
  }),
}));

import ActivityPage from './dms/lich-su/page';
import { ActivityView } from '../components/ActivityView';
import { PermissionTabs, activePermissionTab } from '../components/permissions/PermissionTabs';
import { actionLabel, activityNote } from '../lib/dms-activity';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const row = (over: Record<string, unknown>) => ({
  id: 1,
  at: '2026-11-03T03:00:00Z',
  actor_id: 'u1',
  actor_label: 'Nguyễn Admin (admin@x.vn)',
  action: 'dms.case.record',
  target_type: 'case',
  target_id: 'c1',
  detail: {},
  case_id: 'c1',
  case_number: '030/2026/VB-THV',
  case_title: 'Hồ sơ A',
  domain: 'vibang',
  submission_id: null,
  submission_title: null,
  ...over,
});

function stubApi(permissions: string[], rows: unknown[]) {
  const urls: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    urls.push(url);
    const json = (b: unknown) => ({ ok: true, json: async () => b }) as Response;
    if (url.includes('/dms/me/permissions')) return json({ permissions });
    if (url.includes('/dms/activity')) return json({ rows, total: rows.length });
    return json({ rows: [] });
  });
  return urls;
}

const page = async (sp: { group?: string; q?: string; p?: string } = {}) =>
  render(await ActivityPage({ searchParams: Promise.resolve(sp) }));

describe('Lịch sử hoạt động', () => {
  it('Admin thấy giờ, người làm, hoạt động bằng tiếng Việt và liên kết tới hồ sơ/bản trình', async () => {
    stubApi(
      ['dms.permission.approve'],
      [
        row({}),
        row({
          id: 2,
          action: 'dms.submission.decide',
          target_type: 'submission',
          detail: { status: 'APPROVED' },
          case_id: null,
          case_number: null,
          domain: null,
          submission_id: 's1',
          submission_title: 'Bổ sung ủy quyền',
        }),
        row({
          id: 3,
          action: 'dms.scan.purge',
          actor_label: null,
          target_type: 'file',
          detail: {},
        }),
      ],
    );
    await page();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Lịch sử hoạt động');
    expect(screen.getByText('Xác nhận lưu chính thức (cấp số hồ sơ)')).toBeTruthy();
    expect(screen.getByText('Duyệt / từ chối bản trình')).toBeTruthy();
    expect(screen.getAllByText('Nguyễn Admin (admin@x.vn)').length).toBeGreaterThan(0);
    // Dọn scan tự động do hệ thống làm.
    expect(screen.getByText('Hệ thống')).toBeTruthy();
    expect(
      screen.getAllByRole('link', { name: 'Hồ sơ · 030/2026/VB-THV' })[0]!.getAttribute('href'),
    ).toBe('/dms/vi-bang/c1');
    expect(
      screen.getByRole('link', { name: 'Bản trình · Bổ sung ủy quyền' }).getAttribute('href'),
    ).toBe('/dms/trinh-duyet/s1');
    expect(screen.getByText('Đã duyệt')).toBeTruthy();
    // Chỉ đọc: không có nút sửa hay xóa nhật ký.
    expect(screen.queryByRole('button', { name: /xóa|sửa/i })).toBeNull();
  });

  it('chuyển nhóm và từ khóa xuống API', async () => {
    const urls = stubApi(['dms.permission.approve'], []);
    await page({ group: 'file', q: 'VB-THV' });
    const call = urls.find((u) => u.includes('/dms/activity'))!;
    expect(call).toContain('group=file');
    expect(call).toContain('q=VB-THV');
    expect(screen.getByText('Chưa có hoạt động')).toBeTruthy();
  });

  it('nhóm lạ bị bỏ qua, không gửi xuống API', async () => {
    const urls = stubApi(['dms.permission.approve'], []);
    await page({ group: 'khac' });
    expect(urls.find((u) => u.includes('/dms/activity'))).not.toContain('group=');
  });

  it('người không phải Admin chỉ thấy thông báo, không gọi nhật ký', async () => {
    const urls = stubApi([], [row({})]);
    await page();
    expect(screen.getByText('Bạn chưa có quyền xem mục này')).toBeTruthy();
    expect(urls.some((u) => u.includes('/dms/activity'))).toBe(false);
  });
});

describe('nhãn hoạt động', () => {
  it('mã lạ giữ nguyên để dễ báo lỗi; ghi chú chỉ lấy trường đã biết', () => {
    expect(actionLabel('dms.case.admin_edit')).toBe('Admin sửa hồ sơ đã ghi sổ');
    expect(actionLabel('dms.khong.biet')).toBe('dms.khong.biet');
    expect(
      activityNote({ action: 'dms.scan.delete', detail: { label: 'a.pdf', secret: 'x' } }),
    ).toBe('a.pdf');
    expect(activityNote({ action: 'dms.case.set_returned', detail: { returned: true } })).toBe(
      'Đã trả kết quả',
    );
    expect(activityNote({ action: 'dms.file.download', detail: { x: 1 } })).toBe('');
  });
});

describe('ghi chú xuất dữ liệu và tải tài liệu cũ', () => {
  it('xuất Excel: sổ, số dòng và tên bộ lọc đã dùng, không có từ khóa', () => {
    const note = activityNote({
      action: 'dms.case.export',
      detail: {
        book: 'S-02',
        format: 'xlsx',
        rows: 42,
        filters: { year: 2026, keyword: true, open: true, from: '2026-01-01', to: '2026-02-01' },
      },
    });
    expect(note).toBe(
      'S-02 · 42 dòng · lọc: năm 2026, từ khóa, việc còn dở, ngày 2026-01-01 → 2026-02-01',
    );
    expect(
      activityNote({
        action: 'dms.book.export',
        detail: { book: 'S-01', year: 2026, format: 'pdf', rows: 300, filters: {} },
      }),
    ).toBe('S-01 · năm 2026 · PDF · 300 dòng');
    expect(actionLabel('dms.case.export')).toBe('Xuất Excel danh sách hồ sơ');
  });

  it('tải tài liệu cũ lên: tên tệp và dung lượng', () => {
    expect(
      activityNote({
        action: 'dms.legacy.register',
        detail: { file_name: 'phieu.pdf', size: 2_621_440, path: '2017/x/phieu.pdf' },
      }),
    ).toBe('phieu.pdf (2.5 MB)');
    expect(actionLabel('dms.legacy.register')).toBe('Tải tài liệu cũ lên');
  });

  it('hiện đối tượng Danh sách hồ sơ / Tài liệu cũ ở trang lịch sử', async () => {
    stubApi(
      ['dms.permission.approve'],
      [
        row({ id: 5, action: 'dms.case.export', target_type: 'export', case_id: null }),
        row({
          id: 6,
          action: 'dms.legacy.register',
          target_type: 'legacy_file',
          case_id: null,
          detail: { file_name: 'a.pdf', size: 100 },
        }),
      ],
    );
    await page();
    expect(screen.getByText('Danh sách hồ sơ')).toBeTruthy();
    expect(
      screen
        .getAllByRole('link', { name: 'Tài liệu cũ' })
        .some((a) => a.getAttribute('href') === '/dms/tai-lieu-cu'),
    ).toBe(true);
  });
});

describe('ghi chú thao tác quản trị: cũ → mới', () => {
  it('đổi tên thành viên và chi nhánh, đặt lần đầu', () => {
    expect(
      activityNote({ action: 'ad.member.rename', detail: { from: 'An', to: 'An Nguyễn' } }),
    ).toBe('An → An Nguyễn');
    expect(activityNote({ action: 'ad.branch.rename', detail: { from: null, to: 'CN 1' } })).toBe(
      'đặt thành CN 1',
    );
    expect(activityNote({ action: 'ad.branch.create', detail: { to: 'CN 1' } })).toBe('Tên: CN 1');
    expect(
      activityNote({
        action: 'ad.member.create',
        detail: { name: 'Bình', groups: 2, branches: 1 },
      }),
    ).toBe('Bình · 2 nhóm quyền · 1 chi nhánh');
  });

  it('cài đặt văn phòng và lịch: từng trường, ngày làm việc bằng chữ', () => {
    expect(
      activityNote({
        action: 'of.settings.set',
        detail: {
          changes: {
            legal_name: { from: 'VP cũ', to: 'VP mới' },
            display_name: { from: null, to: 'VP A' },
          },
        },
      }),
    ).toBe('Tên pháp lý: VP cũ → VP mới; Tên hiển thị: đặt thành VP A');
    expect(
      activityNote({
        action: 'of.calendar.weekdays',
        detail: { from: [1, 2, 3, 4, 5], to: [1, 2, 3, 4, 5, 6, 7] },
      }),
    ).toBe(
      'Ngày làm việc: Thứ 2, Thứ 3, Thứ 4, Thứ 5, Thứ 6 → Thứ 2, Thứ 3, Thứ 4, Thứ 5, Thứ 6, Thứ 7, CN',
    );
    expect(
      activityNote({
        action: 'of.calendar.holiday.add',
        detail: { day: '2027-02-06', label: 'Tết' },
      }),
    ).toBe('2027-02-06 · Tết');
  });

  it('gán THV có tên cũ, gán chi nhánh có tên', () => {
    expect(
      activityNote({
        action: 'dms.case.set_thv',
        detail: {
          thv_user_id: 'u2',
          thv_name: 'Bình',
          from_thv_user_id: 'u1',
          from_thv_name: 'An',
        },
      }),
    ).toBe('An → Bình');
    expect(
      activityNote({
        action: 'dms.case.set_thv',
        detail: { thv_user_id: null, from_thv_name: 'An' },
      }),
    ).toBe('Bỏ tên THV (trước đó: An)');
    expect(
      activityNote({ action: 'ad.case.assign_branch', detail: { count: 12, branch_name: 'CN 1' } }),
    ).toBe('12 hồ sơ → CN 1');
    expect(
      activityNote({ action: 'dms.case.set_branch', detail: { branch: 'b', branch_name: 'CN 1' } }),
    ).toBe('Chi nhánh: CN 1');
  });

  it('dòng cũ không có chi tiết thì ghi chú để trống', () => {
    expect(activityNote({ action: 'ad.member.rename', detail: { code: 'ALLOWED' } })).toBe('');
    expect(activityNote({ action: 'of.settings.set', detail: { code: 'ALLOWED' } })).toBe('');
  });
});

describe('nhóm lọc, nhãn và liên kết đối tượng', () => {
  it('có nhóm xuất, sửa đổi, tài liệu cũ, eTHV và truyền xuống API', async () => {
    const urls = stubApi(['dms.permission.approve'], []);
    await page({ group: 'ethv' });
    expect(urls.find((u) => u.includes('/dms/activity'))).toContain('group=ethv');
    for (const name of ['Xuất dữ liệu', 'Sửa đổi', 'Tài liệu cũ', 'eTHV'])
      expect(screen.getByRole('link', { name })).toBeTruthy();
  });

  it('"Tất cả" nhắc xem tệp tài liệu cũ ở nhóm riêng, các nhóm khác thì không', async () => {
    stubApi(['dms.permission.approve'], []);
    await page();
    expect(screen.getByText(/xem ở nhóm "Tài liệu cũ"/)).toBeTruthy();
    cleanup();
    stubApi(['dms.permission.approve'], []);
    await page({ group: 'legacy' });
    expect(screen.queryByText(/xem ở nhóm "Tài liệu cũ"/)).toBeNull();
  });

  it('đề xuất / duyệt đổi quyền không còn gắn "luồng cũ"', () => {
    expect(actionLabel('dms.permission.propose')).toBe('Đề xuất đổi quyền');
    expect(actionLabel('dms.permission.review')).toBe('Duyệt đề xuất đổi quyền');
    expect(actionLabel('dms.amendment.propose')).toContain('luồng cũ');
  });

  it('mọi hành động ghi vào nhật ký đều có nhãn tiếng Việt', () => {
    for (const a of [
      'dms.ethv.ticket_issue',
      'dms.ethv.begin',
      'dms.ethv.complete',
      'dms.ethv.reopen',
      'dms.ethv.batch_create',
      'dms.ethv.batch_control',
      'dms.ethv.batch_switch',
      'dms.legacy.batch_open',
      'dms.legacy.batch_close',
      'dms.legacy.open',
      'dms.amendment.evidence',
      'dms.amendment.window',
      'dms.admin.bootstrap',
      'ad.branch_access.grant',
      'ad.branch_access.revoke',
    ])
      expect(actionLabel(a), a).not.toBe(a);
  });

  it('ghi chú cho chi tiết đã lưu: quyền riêng, đề xuất, khóa tài khoản, nhóm quyền, eTHV, tài liệu cũ', () => {
    expect(
      activityNote({
        action: 'dms.permission.override',
        detail: { added: ['vibang.read.all'], ended: [], reason: 'Trực thay' },
      }),
    ).toContain('Lý do: Trực thay');
    expect(
      activityNote({
        action: 'dms.permission.propose',
        detail: { kind: 'ADD_MEMBER', group_id: 'g' },
      }),
    ).toBe('Thêm thành viên vào nhóm');
    expect(
      activityNote({ action: 'dms.permission.review', detail: { approved: false, kind: 'GRANT' } }),
    ).toBe('Từ chối · Cấp quyền cho nhóm');
    expect(activityNote({ action: 'ad.member.suspend', detail: { reason: 'Nghỉ phép' } })).toBe(
      'Lý do: Nghỉ phép',
    );
    expect(activityNote({ action: 'dms.group.create', detail: { name: 'Thư ký' } })).toBe('Thư ký');
    expect(
      activityNote({
        action: 'dms.group.set_status',
        detail: { status: 'RETIRED', reason: 'Gộp nhóm' },
      }),
    ).toBe('Ngừng dùng · Lý do: Gộp nhóm');
    expect(
      activityNote({ action: 'dms.ethv.complete', detail: { ethv_code: 'VB-1', event: 'DONE' } }),
    ).toBe('Mã eTHV VB-1 · DONE');
    expect(
      activityNote({
        action: 'dms.ethv.batch_control',
        detail: { action: 'PAUSE', items: 4, reason: 'Lỗi mạng' },
      }),
    ).toBe('Tạm dừng · 4 mục · Lỗi mạng');
    expect(activityNote({ action: 'dms.legacy.batch_close', detail: { files: 12 } })).toBe(
      '12 tệp',
    );
    expect(activityNote({ action: 'dms.amendment.window', detail: { hours: 48 } })).toBe('48 giờ');
    expect(activityNote({ action: 'ad.login_link.set', detail: { enabled: false } })).toBe('Tắt');
    // Không in giá trị lạ (không phải chuỗi đã biết) và không vỡ khi thiếu chi tiết.
    expect(activityNote({ action: 'dms.permission.override', detail: { added: 'x' } })).toBe('');
  });

  it('đối tượng có tên: tài khoản, nhóm quyền, chi nhánh, đợt tài liệu cũ, lô eTHV', async () => {
    const base = { case_id: null, domain: null };
    stubApi(
      ['dms.permission.approve'],
      [
        row({
          id: 11,
          action: 'ad.member.suspend',
          target_type: 'user',
          target_id: 'u9',
          target_label: 'An',
          ...base,
        }),
        row({
          id: 12,
          action: 'dms.group.create',
          target_type: 'group',
          target_id: 'g9',
          target_label: 'Thư ký',
          ...base,
        }),
        row({
          id: 13,
          action: 'ad.branch.rename',
          target_type: 'branch',
          target_id: 'b9',
          target_label: 'CN Hải Phòng',
          ...base,
        }),
        row({
          id: 14,
          action: 'dms.legacy.batch_open',
          target_type: 'legacy_batch',
          target_id: 'l9',
          target_label: 'Ổ D',
          ...base,
        }),
        row({
          id: 15,
          action: 'dms.ethv.batch_control',
          target_type: 'ethv_batch',
          target_id: 'e9',
          ...base,
        }),
        row({
          id: 16,
          action: 'ad.member.rename',
          target_type: 'user',
          target_id: 'u8',
          target_label: null,
          ...base,
        }),
      ],
    );
    await page();
    const href = (name: string) => screen.getByRole('link', { name }).getAttribute('href');
    expect(href('Tài khoản · An')).toBe('/quan-tri/phan-quyen/nguoi-dung/u9');
    expect(href('Nhóm quyền · Thư ký')).toBe('/quan-tri/phan-quyen/nhom/g9');
    expect(href('Chi nhánh · CN Hải Phòng')).toBe('/quan-tri/chi-nhanh');
    expect(href('Đợt tải · Ổ D')).toBe('/dms/tai-lieu-cu');
    expect(href('Lô eTHV')).toBe('/quan-tri/ethv-lo/e9');
    // Dòng cũ không có tên (tài khoản đã xóa) vẫn có liên kết, chỉ không có tên.
    expect(href('Tài khoản')).toBe('/quan-tri/phan-quyen/nguoi-dung/u8');
  });
});

describe('giao diện Lịch sử hoạt động gọn và dễ đọc', () => {
  const override = (id: number, added: string[]) =>
    row({
      id,
      action: 'dms.permission.override',
      target_type: 'user',
      target_id: 'u7',
      target_label: 'Cao Anh Thúy',
      case_id: null,
      domain: null,
      detail: { added, ended: [], reason: 'Điều chỉnh' },
    });

  it('4 cột; quyền hiện tên tiếng Việt; danh sách dài gập lại kèm "xem thêm"', async () => {
    stubApi(
      ['dms.permission.approve'],
      [
        override(1, [
          'GRANT:vibang.read.all',
          'GRANT:vibang.draft.own',
          'GRANT:tongdat.read.all',
          'GRANT:xacminh.read.all',
          'REVOKE:dms.audit.export',
        ]),
      ],
    );
    await page({ group: 'permission' });
    const heads = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(heads).toEqual(['Thời gian', 'Người làm', 'Hoạt động', 'Đối tượng']);
    // Không còn mã thô như "GRANT:vibang.read.all"; tên quyền là tiếng Việt.
    expect(document.body.textContent).not.toMatch(/GRANT:|REVOKE:|vibang\.read/);
    expect(screen.getByText(/xem thêm 1/)).toBeTruthy();
    expect(document.querySelectorAll('details.act-more li').length).toBe(4);
    expect(screen.getByText(/Thu bớt quyền \(1\)/)).toBeTruthy();
    expect(screen.getByText('Lý do: Điều chỉnh')).toBeTruthy();
  });

  it('dòng không có chi tiết vẫn đủ nội dung, không có ô chỉ có dấu gạch', async () => {
    stubApi(
      ['dms.permission.approve'],
      [
        row({
          id: 2,
          action: 'auth.set_cccd',
          target_type: 'user',
          target_id: 'u8',
          case_id: null,
        }),
      ],
    );
    await page();
    const cells = Array.from(document.querySelectorAll('tbody td, tbody th')).map((c) =>
      (c.textContent ?? '').trim(),
    );
    expect(cells.length).toBe(4);
    expect(cells).not.toContain('—');
    expect(cells.every((c) => c.length > 0)).toBe(true);
  });

  it('nhúng trong Phân quyền: không có hàng tab nhóm, giữ tab=nhat-ky khi tìm và phân trang', async () => {
    const urls = stubApi(['dms.permission.approve'], [row({ id: 3 })]);
    const ui = await ActivityView({
      sp: { q: 'abc' },
      basePath: '/quan-tri/phan-quyen',
      extraParams: { tab: 'nhat-ky' },
      lockGroup: 'permission',
    });
    render(ui);
    expect(urls.find((u) => u.includes('/dms/activity'))).toContain('group=permission');
    expect(screen.queryByRole('navigation', { name: 'Nhóm hoạt động' })).toBeNull();
    const form = document.querySelector('form[role="search"]')!;
    expect(form.getAttribute('action')).toBe('/quan-tri/phan-quyen');
    expect(form.querySelector('input[name="tab"]')?.getAttribute('value')).toBe('nhat-ky');
    expect(form.querySelector('input[name="group"]')).toBeNull();
  });

  it('tab "Nhật ký phân quyền" nằm trong trang Phân quyền, không nhảy sang trang khác', () => {
    expect(activePermissionTab('nhat-ky')).toBe('nhat-ky');
    expect(activePermissionTab('la')).toBe('nguoi-dung');
    render(<PermissionTabs active="nhat-ky" />);
    const link = screen.getByRole('link', { name: 'Nhật ký phân quyền' });
    expect(link.getAttribute('href')).toBe('/quan-tri/phan-quyen?tab=nhat-ky');
    expect(link.getAttribute('aria-current')).toBe('true');
    expect(
      screen.getByRole('link', { name: 'Nhóm quyền' }).getAttribute('aria-current'),
    ).toBeNull();
  });
});

describe('lịch sử hồ sơ gọn', () => {
  it('rút gọn tên người làm và dịch mã thao tác', async () => {
    const { shortActor, actionLabel } = await import('../lib/dms-activity');
    expect(shortActor('phungviet (phungviet@gmail.com)')).toBe('phungviet');
    expect(shortActor('a@b.vn')).toBe('a');
    expect(shortActor(null)).toBe('Hệ thống');
    expect(actionLabel('dms.ocr.retry')).toBe('Thử lại OCR tệp');
  });

  it('gộp các dòng liền nhau giống nhau', async () => {
    const { collapseHistory } = await import('../lib/dms-activity');
    const r = (id: string, action: string, who = 'u') => ({
      id,
      action,
      actor_label: who,
      detail: null,
    });
    const g = collapseHistory([
      r('1', 'dms.file.download'),
      r('2', 'dms.file.download'),
      r('3', 'dms.ocr.retry'),
      r('4', 'dms.file.download'),
    ]);
    expect(g.map((x) => x.count)).toEqual([2, 1, 1]);
  });
});
