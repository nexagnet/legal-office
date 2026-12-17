import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/dms/vi-bang',
  useSearchParams: () => new URLSearchParams(),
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

import DmsDomainPage from './dms/[domain]/page';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const caseRow = (n: number) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  domain: 'vibang',
  title: `Vi bằng số ${n}`,
  status: 'RECORDED',
  created_by: 'u1',
  created_at: '2026-01-01T00:00:00Z',
  recorded_at: '2026-01-02T00:00:00Z',
  document_count: 2,
  scan_count: 1,
});

/** Giả lập API: ghi lại mọi URL gọi để kiểm tra trang dùng đúng endpoint lọc ở DB. */
function stubApi(total: number, capped = false, empty = false) {
  const urls: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    urls.push(url);
    const json = (b: unknown) => ({ ok: true, json: async () => b }) as Response;
    if (url.includes('/dms/case-search'))
      return json({
        rows: empty || /limit=1&/.test(url) ? [] : [caseRow(1), caseRow(2)],
        total,
        totalCapped: capped,
      });
    if (url.includes('/dms/case-facet-counts'))
      return json({
        creator: [{ value: 'u1', label: 'Nguyễn Văn A', n: 7 }],
        branch: [{ value: 'b1', label: 'Hà Nội', n: 5 }],
        kind: [{ value: 'Biên bản', label: 'Biên bản', n: 9 }],
      });
    if (url.includes('/dms/book-rows-for-cases'))
      return json({ book: { code: 'S-02', columns: [], source: 'case' }, rows: [] });
    if (url.includes('/dms/me/permissions')) return json({ permissions: [] });
    if (url.includes('/dms/report'))
      return json({ rows: [{ domain: 'vibang', documents: 4321, recorded_cases: 1 }] });
    return json({ rows: [] });
  });
  return urls;
}

describe('trang danh sách hồ sơ DMS dùng lọc và phân trang ở cơ sở dữ liệu', () => {
  it('gọi case-search/facet có đếm, chỉ lấy dòng sổ của trang, hiện tổng và chọn lọc', async () => {
    const urls = stubApi(35);
    render(
      await DmsDomainPage({
        params: Promise.resolve({ domain: 'vi-bang' }),
        searchParams: Promise.resolve({ q: 'trần', nt: 'u1', p: '2' }),
      }),
    );
    const page = urls.find((u) => u.includes('case-search') && u.includes('limit=10'));
    expect(page).toContain('offset=10');
    expect(page).toContain('creator=u1');
    expect(page).toContain('q=');
    expect(urls.some((u) => u.includes('/dms/cases?'))).toBe(false); // không còn tải 200 dòng rồi lọc
    expect(urls.some((u) => u.includes('book-rows-for-cases'))).toBe(true);
    expect(urls.some((u) => u.includes('/dms/books/'))).toBe(false); // không tải cả sổ cả năm
    expect(screen.getByText('Vi bằng số 1')).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Nguyễn Văn A (7)' })).toBeTruthy();
    expect(screen.getByText(/Hiển thị 2 \/ 35 hồ sơ/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Trang trước' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Trang sau' })).toBeTruthy(); // trang 2/4
    expect(screen.getByText(/4\.321 tài liệu hiện hành/)).toBeTruthy(); // từ báo cáo
    expect(document.querySelector('.kpi')).toBeNull(); // không còn thẻ số đầu trang
  });

  it('tổng vượt trần hiện 10.000+ và không dựng hàng nghìn liên kết trang', async () => {
    stubApi(10001, true);
    render(
      await DmsDomainPage({
        params: Promise.resolve({ domain: 'vi-bang' }),
        searchParams: Promise.resolve({ p: '300' }),
      }),
    );
    expect(screen.getByText(/10\.000\+ hồ sơ/)).toBeTruthy();
    expect(document.querySelectorAll('nav[aria-label="Phân trang"] a').length).toBeLessThan(12);
  });

  it('Văn thư dùng cùng bố cục với bốn nghiệp vụ: thanh lọc, bộ lọc đã lưu, xuất Excel đang lọc, không có bộ lọc đã trả kết quả', async () => {
    stubApi(2);
    render(
      await DmsDomainPage({
        params: Promise.resolve({ domain: 'van-ban-den' }),
        searchParams: Promise.resolve({ q: 'công văn', cl: '{"co_quan_ban_hanh":{"c":"Sở"}}' }),
      }),
    );
    expect(screen.getByRole('navigation', { name: 'Ba sổ Văn thư' })).toBeTruthy();
    const work = screen.getByRole('navigation', { name: 'Việc cần làm' });
    expect(Array.from(work.querySelectorAll('a span')).map((e) => e.textContent)).toEqual([
      'Tất cả',
      'Thiếu scan',
    ]);
    const exp = screen.getByRole('link', { name: 'Xuất Excel (đang lọc)' });
    expect(exp.getAttribute('href')).toContain('/api/dms/case-search/export?');
    expect(exp.getAttribute('href')).toContain('domain=vtden');
    expect(exp.getAttribute('href')).toContain('cols=');
    expect(screen.getByRole('link', { name: 'Tìm trong nội dung scan' })).toBeTruthy();
    expect(screen.getByText('Tình trạng scan')).toBeTruthy();
    expect(screen.queryByText('Đã trả kết quả')).toBeNull();
    expect(screen.queryByText('Việc còn dở')).toBeNull();
    expect(screen.getByText(/Chính thức/)).toBeTruthy();
  });

  it('mặc định ẩn hồ sơ đã hủy và sắp theo STT tăng dần; có lối hiện lại hồ sơ hủy', async () => {
    const urls = stubApi(2);
    render(
      await DmsDomainPage({
        params: Promise.resolve({ domain: 'vi-bang' }),
        searchParams: Promise.resolve({}),
      }),
    );
    const page = urls.find((u) => u.includes('case-search') && u.includes('limit=10'))!;
    expect(page).toContain('hideVoid=true');
    expect(page).toContain('order=stt');
    expect(urls.find((u) => u.includes('case-facet-counts'))).toContain('hideVoid=true');
    // Số hồ sơ khớp ở chip trạng thái không bị ảnh hưởng (đếm cả hồ sơ ghi sổ).
    expect(
      urls
        .filter((u) => u.includes('case-search') && u.includes('limit=1&'))
        .every((u) => !u.includes('hideVoid')),
    ).toBe(true);
    expect(screen.getByText(/Đang ẩn hồ sơ đã hủy/)).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Hiện cả hồ sơ đã hủy' }).getAttribute('href'),
    ).toContain('hv=1');
    expect(screen.getByTestId('sort-arrow').textContent).toBe('↑');
    // Chưa đổi gì so với mặc định thì không có chip "Đang lọc".
    expect(screen.queryByRole('group', { name: 'Đang lọc' })).toBeNull();
    const exp = screen.getByRole('link', { name: 'Xuất Excel (đang lọc)' }).getAttribute('href')!;
    expect(exp).toContain('hideVoid=true');
    expect(exp).toContain('order=stt');
    expect(exp).not.toContain('sort=');
  });

  it('hv=1 hiện hồ sơ hủy, sx đổi cách sắp; có chip và nút bỏ', async () => {
    const urls = stubApi(2);
    render(
      await DmsDomainPage({
        params: Promise.resolve({ domain: 'vi-bang' }),
        searchParams: Promise.resolve({ hv: '1', sx: 'cu' }),
      }),
    );
    const page = urls.find((u) => u.includes('case-search') && u.includes('limit=10'))!;
    expect(page).toContain('hideVoid=false');
    expect(page).not.toContain('order=');
    expect(page).toContain('sort=oldest');
    expect(screen.getByRole('link', { name: 'Bỏ bộ lọc Hiện cả hồ sơ đã hủy' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Bỏ bộ lọc Sắp xếp: cũ nhất' })).toBeTruthy();
    expect(screen.queryByText(/Đang ẩn hồ sơ đã hủy/)).toBeNull();
    expect(screen.queryByTestId('sort-arrow')).toBeNull();
  });

  it('Văn thư và danh sách nháp không bị ép ẩn hồ sơ hủy hay sắp theo STT', async () => {
    const urls = stubApi(2);
    render(
      await DmsDomainPage({
        params: Promise.resolve({ domain: 'van-ban-den' }),
        searchParams: Promise.resolve({}),
      }),
    );
    const page = urls.find((u) => u.includes('case-search') && u.includes('limit=10'))!;
    expect(page).not.toContain('hideVoid');
    expect(page).not.toContain('order=');
  });

  it('sắp xếp theo cột bất kỳ (sx) đi thẳng xuống API; chip ghi tên cột và chiều sắp', async () => {
    const urls = stubApi(2);
    render(
      await DmsDomainPage({
        params: Promise.resolve({ domain: 'vi-bang' }),
        searchParams: Promise.resolve({ sx: '-so_ngay_vi_bang.d' }),
      }),
    );
    const page = urls.find((u) => u.includes('case-search') && u.includes('limit=10'))!;
    expect(decodeURIComponent(page)).toContain('order=-so_ngay_vi_bang.d');
    expect(
      screen.getByRole('link', { name: 'Bỏ bộ lọc Sắp xếp: Ngày vi bằng (mới → cũ)' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: /Lọc cột Số, ngày vi bằng/ })).toBeTruthy();
    expect(screen.getAllByTestId('sort-arrow')[0]!.textContent).toBe('↓');
  });
});
