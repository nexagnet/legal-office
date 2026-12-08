import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/',
}));
vi.mock('../lib/server', () => ({
  API_URL: 'http://api',
  requestCookie: async () => 'sid=1',
  currentSession: async () => ({ status: 'unauthenticated' }),
}));

import { SearchPalette } from '../components/SearchPalette';
import { DMS_DOMAINS, VAN_THU_DOMAINS } from '../lib/dms';
import { DMS_DOMAIN_LABEL, DMS_DOMAIN_SLUG, dmsCaseDocsHref } from '../lib/dms-domain-slugs';
import { highlightParts, highlightTerms } from '../lib/highlight';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  push.mockReset();
});

describe('tô sáng từ khóa', () => {
  const hits = (text: string, q: string) =>
    highlightParts(text, q)
      .filter((p) => p.hit)
      .map((p) => p.text);

  it('gõ không dấu vẫn tô chữ có dấu, không phân biệt hoa thường', () => {
    expect(hits('Hợp đồng thuê nhà số 12', 'hop dong')).toEqual(['Hợp đồng']);
    expect(hits('HỢP ĐỒNG', 'hợp đồng')).toEqual(['HỢP ĐỒNG']);
    expect(hits('Đường Lê Lợi', 'duong')).toEqual(['Đường']);
  });

  it('nhiều từ: có đúng cụm thì chỉ tô cụm, không tô chữ lẻ chỗ khác', () => {
    expect(hits('Nghĩa vụ. Thừa hành viên: Nguyễn Đức Nghĩa, hết', 'nguyễn đức nghĩa')).toEqual([
      'Nguyễn Đức Nghĩa',
    ]);
  });
  it('nhiều từ nhưng không có đúng cụm thì tô từng chữ khớp như cũ', () => {
    expect(hits('Đức ở đây. Nghĩa ở kia', 'nguyễn đức nghĩa')).toEqual(['Đức', 'Nghĩa']);
  });

  it('cụm có dấu câu hoặc xuống dòng xen giữa vẫn tô đủ cụm', () => {
    expect(hits('ông Nguyễn,  Đức - Nghĩa ở', 'nguyễn đức nghĩa')).toEqual([
      'Nguyễn,  Đức - Nghĩa',
    ]);
  });
  it('cụm lặp thì tô từng lần, không tô chữ lẻ giữa hai lần', () => {
    expect(hits('Đức Nghĩa, rồi Nghĩa vụ, rồi Đức Nghĩa', 'đức nghĩa')).toEqual([
      'Đức Nghĩa',
      'Đức Nghĩa',
    ]);
  });
  it('từ trước phải khớp trọn từ: "ao đức" chỉ tô chỗ có "ao Đức", không tô "Bảo Đức"', () => {
    expect(hits('Bảo Đức, ao Đức', 'ao đức')).toEqual(['ao Đức']);
  });
  it('gõ không dấu, viết hoa vẫn tô đúng cụm có dấu', () => {
    expect(hits('Thừa hành viên: Nguyễn Đức Nghĩa.', 'NGUYEN DUC NGHIA')).toEqual([
      'Nguyễn Đức Nghĩa',
    ]);
  });
  it('một từ khoá vẫn tô mọi lần xuất hiện như cũ', () => {
    expect(hits('Đức và đức và ĐỨC', 'đức')).toEqual(['Đức', 'đức', 'ĐỨC']);
  });

  it('tô mọi lần xuất hiện và ghép đúng văn bản gốc', () => {
    const parts = highlightParts('nhà A, nhà B', 'nha');
    expect(parts.map((p) => p.text).join('')).toBe('nhà A, nhà B');
    expect(parts.filter((p) => p.hit)).toHaveLength(2);
  });

  it('bỏ từ một chữ cái và từ khóa rỗng thì không tô gì', () => {
    expect(highlightTerms('a  bc  BC')).toEqual(['bc']);
    expect(hits('abc', '')).toEqual([]);
    expect(highlightParts('', 'abc')).toEqual([]);
  });
});

describe('bảng mã nghiệp vụ cho hộp tìm kiếm', () => {
  it('khớp với danh sách nghiệp vụ của lib/dms', () => {
    const expected = Object.fromEntries(
      [...DMS_DOMAINS, ...VAN_THU_DOMAINS].map((d) => [d.code, d.slug]),
    );
    expect(DMS_DOMAIN_SLUG).toEqual(expected);
  });

  it('tên nghiệp vụ khớp với danh sách của lib/dms', () => {
    const expected = Object.fromEntries(
      [...DMS_DOMAINS, ...VAN_THU_DOMAINS].map((d) => [d.code, d.label]),
    );
    expect(DMS_DOMAIN_LABEL).toEqual(expected);
  });

  it('dựng đường mở hồ sơ ở tab Tài liệu, mã lạ thì null', () => {
    expect(dmsCaseDocsHref('vibang', 'c1')).toBe('/dms/vi-bang/c1?tab=tai-lieu');
    expect(dmsCaseDocsHref('khong-co', 'c1')).toBeNull();
  });
});

describe('hộp tìm kiếm: nhóm "Trong nội dung tài liệu"', () => {
  let searchCalls: string[];

  beforeEach(() => {
    vi.useFakeTimers();
    searchCalls = [];
  });

  function stubFetch(rows: unknown[] | 'error') {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith('/api/dms/search')) {
        searchCalls.push(url);
        if (rows === 'error') return { ok: false, status: 500 } as Response;
        return { ok: true, json: async () => ({ rows }) } as Response;
      }
      return { ok: true, json: async () => ({ items: [] }) } as Response;
    });
  }

  const hit = {
    case_id: 'c1',
    case_title: 'Vi bằng 012/2026',
    domain: 'vibang',
    document_title: 'Hợp đồng thuê nhà',
    file_id: 'f1',
    file_label: 'hd.pdf',
    snippet: 'bên A cho thuê nhà theo hợp đồng này',
  };

  async function openAndType(text: string, officeId: string | null = 'o1') {
    render(<SearchPalette items={[]} officeId={officeId} />);
    fireEvent.click(screen.getByRole('button', { name: 'Tìm kiếm' }));
    fireEvent.change(screen.getByLabelText('Từ khóa tìm kiếm'), { target: { value: text } });
  }
  const wait = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  it('chờ 300 ms mới gọi máy chủ và chỉ gọi một lần khi gõ liên tục', async () => {
    stubFetch([hit]);
    await openAndType('ho');
    await wait(200);
    fireEvent.change(screen.getByLabelText('Từ khóa tìm kiếm'), { target: { value: 'hop dong' } });
    await wait(299);
    expect(searchCalls).toHaveLength(0);
    await wait(2);
    expect(searchCalls).toHaveLength(1);
    expect(searchCalls[0]).toContain('officeId=o1');
    expect(searchCalls[0]).toContain('q=hop+dong');
    expect(searchCalls[0]).toContain('limit=5');
  });

  it('hiện tên hồ sơ, tên tài liệu, đoạn trích có tô sáng; bấm mở đúng tệp kèm từ khoá để tô sáng', async () => {
    stubFetch([hit]);
    await openAndType('hop dong');
    await wait(400);
    expect(screen.getByText('Trong nội dung tài liệu')).toBeTruthy();
    expect(screen.getByText('Vi bằng 012/2026')).toBeTruthy();
    expect(screen.getByText('Hợp đồng thuê nhà · hd.pdf')).toBeTruthy();
    const marks = document.querySelectorAll('.search-snippet mark');
    expect([...marks].map((m) => m.textContent)).toEqual(['hợp đồng']);
    fireEvent.click(screen.getByRole('button', { name: /Vi bằng 012\/2026/ }));
    expect(push).toHaveBeenCalledWith('/dms/vi-bang/c1?tab=tai-lieu&file=f1&q=hop%20dong');
  });

  it('"Xem tất cả kết quả" và Enter khi không có trang khớp đều sang trang kết quả đầy đủ', async () => {
    stubFetch([hit]);
    await openAndType('hop dong');
    await wait(400);
    fireEvent.click(screen.getByRole('button', { name: 'Xem tất cả kết quả' }));
    expect(push).toHaveBeenCalledWith('/dms/tim-kiem?q=hop%20dong');
    push.mockReset();
    cleanup();
    stubFetch([]);
    await openAndType('zzz khong co');
    fireEvent.keyDown(screen.getByLabelText('Từ khóa tìm kiếm'), { key: 'Enter' });
    expect(push).toHaveBeenCalledWith('/dms/tim-kiem?q=zzz%20khong%20co');
  });

  it('không có kết quả thì báo rõ; lỗi máy chủ thì báo lỗi', async () => {
    stubFetch([]);
    await openAndType('khong co');
    await wait(400);
    expect(screen.getByText(/Không có tài liệu nào có chữ/)).toBeTruthy();
    cleanup();
    vi.restoreAllMocks();
    stubFetch('error');
    await openAndType('loi may chu');
    await wait(400);
    expect(screen.getByRole('alert').textContent).toContain('Không tìm được trong nội dung');
  });

  it('gõ dưới 2 ký tự hoặc không có văn phòng thì không tìm trong nội dung', async () => {
    stubFetch([hit]);
    await openAndType('h');
    await wait(500);
    expect(searchCalls).toHaveLength(0);
    cleanup();
    await openAndType('hop dong', null);
    await wait(500);
    expect(searchCalls).toHaveLength(0);
    expect(screen.queryByText('Trong nội dung tài liệu')).toBeNull();
  });
});

describe('hộp tìm kiếm: nhóm "Hồ sơ" (tìm ở máy chủ theo số hồ sơ)', () => {
  let calls: string[];
  beforeEach(() => {
    vi.useFakeTimers();
    calls = [];
  });
  const wait = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  function stub(rows: unknown[] | 'error') {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith('/api/dms/case-search')) {
        calls.push(url);
        if (rows === 'error') return { ok: false, status: 500 } as Response;
        return { ok: true, json: async () => ({ rows }) } as Response;
      }
      return { ok: true, json: async () => ({ rows: [] }) } as Response;
    });
  }
  const type = (text: string) => {
    render(<SearchPalette items={[]} officeId="o1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Tìm kiếm' }));
    fireEvent.change(screen.getByLabelText('Từ khóa tìm kiếm'), { target: { value: text } });
  };
  const row = {
    id: 'c9',
    domain: 'vibang',
    title: 'Vi bằng Hòa Phát',
    case_number: '038/2026/VB-TPL',
  };

  it('gõ số hồ sơ thì gọi case-search (không lọc theo nghiệp vụ, không đếm tổng) và hiện số hồ sơ', async () => {
    stub([row]);
    type('038/2026/vb-tpl');
    await wait(100);
    expect(calls).toHaveLength(0);
    await wait(250);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('officeId=o1');
    expect(calls[0]).toContain('q=038%2F2026%2Fvb-tpl');
    expect(calls[0]).toContain('total=false');
    expect(calls[0]).not.toContain('domain=');
    expect(screen.getByText('038/2026/VB-TPL')).toBeTruthy();
    expect(screen.getByText('Vi bằng · Vi bằng Hòa Phát')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /038\/2026\/VB-TPL/ }));
    expect(push).toHaveBeenCalledWith('/dms/vi-bang/c9?tab=tai-lieu');
  });

  it('Enter mở hồ sơ đầu tiên khi không có trang khớp', async () => {
    stub([{ ...row, domain: 'tongdat', id: 'c7', case_number: '12/2026/TĐ-TPL' }]);
    type('12/2026');
    await wait(400);
    fireEvent.keyDown(screen.getByLabelText('Từ khóa tìm kiếm'), { key: 'Enter' });
    expect(push).toHaveBeenCalledWith('/dms/tong-dat/c7?tab=tai-lieu');
  });

  it('báo không có hồ sơ và báo lỗi', async () => {
    stub([]);
    type('999/2099');
    await wait(400);
    expect(screen.getByText('Không có hồ sơ nào khớp “999/2099”.')).toBeTruthy();
    cleanup();
    stub('error');
    type('999/2099');
    await wait(400);
    expect(screen.getByText('Không tìm được hồ sơ. Thử lại sau.')).toBeTruthy();
  });

  it('không có officeId thì không gọi máy chủ', async () => {
    stub([row]);
    render(<SearchPalette items={[]} officeId={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Tìm kiếm' }));
    fireEvent.change(screen.getByLabelText('Từ khóa tìm kiếm'), { target: { value: '038' } });
    await wait(500);
    expect(calls).toHaveLength(0);
  });
});
