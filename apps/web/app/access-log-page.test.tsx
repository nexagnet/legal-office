import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  notFound: () => {
    throw new Error('notFound');
  },
}));

const session = vi.hoisted(() => ({ roles: ['ADMIN'] as string[] }));
vi.mock('../lib/server', () => ({
  API_URL: 'http://api',
  requestCookie: async () => 'sid=1',
  currentSession: async () => ({
    status: 'authenticated',
    roles: session.roles,
    tenantName: 'T',
    memberships: [{ officeId: 'o1' }],
    branches: [],
  }),
}));

import AccessLogPage from './quan-tri/nhat-ky-truy-cap/page';
import { accessEventLabel, accessReasonLabel } from '../lib/dms-access-log';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  session.roles = ['ADMIN'];
});

const row = (over: Record<string, unknown>) => ({
  id: 1,
  at: '2026-12-06T03:00:00Z',
  action: 'auth.login',
  outcome: 'allow',
  reason: 'ALLOWED',
  subject_id: 'u1',
  subject_label: 'An Nguyễn (an@x.vn)',
  target_id: null,
  target_label: null,
  ip: null,
  ...over,
});

function stubApi(rows: unknown[]) {
  const urls: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    urls.push(String(input));
    return { ok: true, json: async () => ({ rows, total: rows.length }) } as Response;
  });
  return urls;
}

const page = async (sp: Record<string, string> = {}) =>
  render(await AccessLogPage({ searchParams: Promise.resolve(sp) }));

describe('Nhật ký truy cập', () => {
  it('Admin thấy giờ, người, sự kiện và lý do bằng tiếng Việt', async () => {
    stubApi([
      row({ ip: '203.0.113.7' }),
      row({ id: 2, outcome: 'deny', reason: 'ACCOUNT_LOCKED' }),
      row({
        id: 3,
        action: 'auth.set_password',
        subject_id: 'boss',
        subject_label: 'Sếp (boss@x.vn)',
        target_id: 'u1',
        target_label: 'An Nguyễn (an@x.vn)',
      }),
      row({
        id: 4,
        outcome: 'deny',
        reason: 'INVALID_CREDENTIALS',
        subject_id: '00000000-0000-0000-0000-000000000000',
        subject_label: null,
      }),
    ]);
    await page();
    expect(screen.getByRole('heading', { name: 'Nhật ký truy cập' })).toBeTruthy();
    const table = screen.getByRole('table');
    expect(within(table).getByRole('columnheader', { name: 'Địa chỉ mạng' })).toBeTruthy();
    expect(within(table).getByText('203.0.113.7')).toBeTruthy();
    expect(within(table).getByText('Đăng nhập')).toBeTruthy();
    expect(within(table).getByText('Sai quá nhiều lần: khóa 15 phút')).toBeTruthy();
    expect(within(table).getByText('Admin đặt mật khẩu cho tài khoản')).toBeTruthy();
    expect(within(table).getByText('Không rõ (tài khoản không tồn tại)')).toBeTruthy();
    const link = within(table).getByRole('link', { name: 'An Nguyễn' });
    expect(link.getAttribute('href')).toBe('/quan-tri/phan-quyen/nguoi-dung/u1');
  });

  it('chuyển bộ lọc sang tham số gọi API', async () => {
    const urls = stubApi([]);
    await page({ kind: 'login', outcome: 'deny', from: '2026-12-01', to: '2026-12-06', q: 'an' });
    const url = urls.find((u) => u.includes('/dms/access-log')) ?? '';
    expect(url).toContain('kind=login');
    expect(url).toContain('outcome=deny');
    expect(url).toContain('from=2026-12-01');
    expect(url).toContain('to=2026-12-06');
    expect(url).toContain('q=an');
    expect(screen.getByText('Không có sự kiện nào khớp bộ lọc.')).toBeTruthy();
  });

  it('người không phải Admin không gọi API và thấy thông báo', async () => {
    session.roles = ['THANH_VIEN'];
    const urls = stubApi([]);
    await page();
    expect(screen.getByText('Bạn chưa có quyền xem mục này')).toBeTruthy();
    expect(urls).toHaveLength(0);
  });

  it('bỏ qua tham số lọc sai định dạng', async () => {
    const urls = stubApi([]);
    await page({ kind: 'x', outcome: 'y', from: 'hôm qua', to: '12/12' });
    const url = urls.find((u) => u.includes('/dms/access-log')) ?? '';
    expect(url).not.toMatch(/kind=|outcome=|from=|to=/);
  });

  it('nhãn: đăng nhập thất bại và mã lạ giữ nguyên', () => {
    expect(accessEventLabel({ action: 'auth.login', outcome: 'deny' })).toBe(
      'Đăng nhập không thành công',
    );
    expect(accessReasonLabel('MA_LA')).toBe('MA_LA');
  });
});
