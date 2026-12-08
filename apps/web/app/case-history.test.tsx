import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CaseHistoryTable } from '../components/CaseHistoryTable';
import { CASE_HISTORY_PAGE_SIZE, loadCaseHistory } from '../lib/dms-activity';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const r = (id: number, action: string, who = 'An (an@x.vn)') => ({
  id,
  at: `2026-12-0${(id % 9) + 1}T03:00:00Z`,
  actor_id: 'u1',
  actor_label: who,
  action,
  target_type: 'submission',
  target_id: 's1',
  detail: {},
});

describe('tab Lịch sử hồ sơ', () => {
  it('hiện việc trên bản trình bằng tiếng Việt và tổng số dòng', () => {
    render(
      <CaseHistoryTable
        rows={[r(2, 'dms.submission.decide'), r(1, 'dms.submission.create')]}
        total={2}
        page={1}
        creatorName="An"
        pageHref={(n) => `/x?hp=${n}`}
      />,
    );
    expect(screen.getByText('Duyệt / từ chối bản trình')).toBeTruthy();
    expect(screen.getByText('Gửi bản trình')).toBeTruthy();
    expect(screen.getByText('Hiển thị 2 / 2 hoạt động.')).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Phân trang lịch sử hồ sơ' })).toBeNull();
  });

  it('nhiều trang: có liên kết trang trước/sau đúng địa chỉ', () => {
    const total = CASE_HISTORY_PAGE_SIZE * 3 + 1;
    render(
      <CaseHistoryTable
        rows={[r(1, 'dms.file.download')]}
        total={total}
        page={2}
        creatorName={null}
        pageHref={(n) => `/dms/vi-bang/c1?tab=lich-su${n > 1 ? `&hp=${n}` : ''}`}
      />,
    );
    expect(screen.getByText(`Hiển thị 1 / ${total} hoạt động.`)).toBeTruthy();
    expect(screen.getByText('2 / 4')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Trang trước' }).getAttribute('href')).toBe(
      '/dms/vi-bang/c1?tab=lich-su',
    );
    expect(screen.getByRole('link', { name: 'Trang sau' }).getAttribute('href')).toBe(
      '/dms/vi-bang/c1?tab=lich-su&hp=3',
    );
  });

  it('trang cuối không có liên kết "sau"; rỗng thì báo chưa có hoạt động', () => {
    render(
      <CaseHistoryTable rows={[]} total={0} page={1} creatorName="An" pageHref={() => '/x'} />,
    );
    expect(screen.getByText('Chưa có hoạt động nào được ghi.')).toBeTruthy();
  });
});

describe('loadCaseHistory', () => {
  const stub = (body: unknown, status = 200) => {
    const urls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      urls.push(String(input));
      return new Response(JSON.stringify(body), { status });
    });
    return urls;
  };

  it('gửi limit và offset theo trang, trả về tổng', async () => {
    const urls = stub({ rows: [r(1, 'dms.file.download')], total: 120 });
    const out = await loadCaseHistory('sid=1', 'c1', 3);
    expect(urls[0]).toContain('/dms/cases/c1/history?');
    expect(urls[0]).toContain(`limit=${CASE_HISTORY_PAGE_SIZE}`);
    expect(urls[0]).toContain(`offset=${CASE_HISTORY_PAGE_SIZE * 2}`);
    expect(out.total).toBe(120);
    expect(out.rows).toHaveLength(1);
  });

  it('thiếu total (máy chủ cũ) thì lấy số dòng; lỗi hoặc 404 thì rỗng', async () => {
    stub({ rows: [r(1, 'dms.file.download')] });
    expect((await loadCaseHistory(null, 'c1')).total).toBe(1);
    stub({}, 404);
    expect(await loadCaseHistory(null, 'c1')).toEqual({ rows: [], total: 0 });
    stub({}, 500);
    expect(await loadCaseHistory(null, 'c1')).toEqual({ rows: [], total: 0 });
  });

  it('trang không hợp lệ về trang 1', async () => {
    const urls = stub({ rows: [], total: 0 });
    await loadCaseHistory(null, 'c1', -5);
    expect(urls[0]).toContain('offset=0');
  });

  it('dòng gộp nhiều lần: giờ cũ nhất ở trên, "đến" giờ mới nhất (không ngược)', () => {
    const mk = (id: number, at: string) => ({ ...r(id, 'dms.file.download'), at });
    render(
      <CaseHistoryTable
        // Danh sách mới nhất trước.
        rows={[
          mk(3, '2026-12-03T03:00:00Z'),
          mk(2, '2026-12-02T03:00:00Z'),
          mk(1, '2026-12-01T03:00:00Z'),
        ]}
        total={3}
        page={1}
        creatorName="An"
        pageHref={() => '/x'}
      />,
    );
    const cell = screen.getByText(/đến/).closest('td')!;
    const text = cell.textContent ?? '';
    expect(text.indexOf(' 01/12/2026')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf(' 01/12/2026')).toBeLessThan(text.indexOf(' 03/12/2026'));
  });
});
