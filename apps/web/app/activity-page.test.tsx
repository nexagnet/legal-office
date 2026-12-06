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
    expect(screen.getByRole('link', { name: 'Tài liệu cũ' }).getAttribute('href')).toBe(
      '/dms/tai-lieu-cu',
    );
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
