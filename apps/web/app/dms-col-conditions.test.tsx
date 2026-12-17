// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DmsColumnFilter, type DmsListView } from '../components/DmsColumnFilter';
import {
  colChipText,
  parseCols,
  sortChipText,
  sortKeyKnown,
  COLUMN_FILTERS,
} from '../lib/dms-col-filters';
import {
  applyDateOp,
  applyNumOp,
  applyTextOp,
  dateOpOf,
  numOpOf,
  numTextsOf,
  parseNum,
  textOpOf,
  textValueOf,
} from '../lib/dms-col-ops';
import { parseSort } from '../lib/dms-filter-params';

const push = vi.fn();
let search = 'p=2';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh: vi.fn() }),
  usePathname: () => '/dms/vi-bang',
  useSearchParams: () => new URLSearchParams(search),
}));
afterEach(() => {
  cleanup();
  push.mockClear();
  search = 'p=2';
  vi.restoreAllMocks();
});

const view: DmsListView = {
  sort: 'stt',
  sortDefault: 'stt',
  sortChanged: false,
  hideVoid: true,
  canHideVoid: true,
  sttSort: true,
};

describe('điều kiện lọc: phần thuần', () => {
  it('điều kiện chữ: đổi qua lại giữ phần chọn giá trị, Trống/Không trống dùng b', () => {
    const d = { in: ['A'], nul: true, c: 'x' };
    expect(textOpOf(d)).toBe('c');
    const nc = applyTextOp(d, 'nc', 'abc');
    expect(nc).toEqual({ in: ['A'], nul: true, nc: 'abc' });
    expect(textOpOf(nc)).toBe('nc');
    expect(textValueOf(nc)).toBe('abc');
    expect(applyTextOp(nc, 'blank', '')).toEqual({ in: ['A'], nul: true, b: false });
    expect(textOpOf({ b: false })).toBe('blank');
    expect(textOpOf({ b: true })).toBe('nonblank');
    expect(applyTextOp({ b: true }, 'sw', 'tr')).toEqual({ sw: 'tr' });
    // Gõ dở (chữ rỗng) vẫn nhớ điều kiện đã chọn.
    expect(textOpOf(applyTextOp(undefined, 'ew', ''))).toBe('ew');
  });

  it('điều kiện ngày: khoảng, từ, đến, đúng ngày, ngày tương đối, trống', () => {
    expect(applyDateOp(undefined, 'range', '2026-03-01', '2026-03-31')).toEqual({
      d: { from: '2026-03-01', to: '2026-03-31' },
    });
    expect(applyDateOp(undefined, 'from', '2026-03-01', '2026-03-31')).toEqual({
      d: { from: '2026-03-01' },
    });
    expect(applyDateOp(undefined, 'to', '2026-03-01', '2026-03-31')).toEqual({
      d: { to: '2026-03-31' },
    });
    expect(applyDateOp(undefined, 'on', '2026-03-05', '')).toEqual({
      d: { from: '2026-03-05', to: '2026-03-05' },
    });
    expect(applyDateOp({ d: { from: '2026-01-01' } }, 'week', '', '')).toEqual({ dp: 'week' });
    expect(applyDateOp({ dp: 'week' }, 'blank', '', '')).toEqual({ b: false });
    expect(dateOpOf({ d: { from: '2026-03-05', to: '2026-03-05' } })).toBe('on');
    expect(dateOpOf({ d: { from: '2026-03-01', to: '2026-03-05' } })).toBe('range');
    expect(dateOpOf({ d: { from: '2026-03-01' } })).toBe('from');
    expect(dateOpOf({ d: { to: '2026-03-01' } })).toBe('to');
    expect(dateOpOf({ dp: 'month' })).toBe('month');
    expect(dateOpOf(undefined)).toBe('range');
  });

  it('điều kiện số: nhận dấu phẩy kiểu Việt Nam, bỏ giá trị không phải số', () => {
    expect(parseNum('12,5')).toBe(12.5);
    expect(parseNum(' -3 ')).toBe(-3);
    expect(parseNum('abc')).toBeUndefined();
    expect(parseNum('')).toBeUndefined();
    expect(applyNumOp(undefined, 'gt', '5', '')).toEqual({ n: { gt: 5 } });
    expect(applyNumOp(undefined, 'lt', '5', '')).toEqual({ n: { lt: 5 } });
    expect(applyNumOp(undefined, 'range', '1', '3')).toEqual({ n: { ge: 1, le: 3 } });
    expect(applyNumOp(undefined, 'range', '', '3')).toEqual({ n: { le: 3 } });
    expect(applyNumOp(undefined, 'eq', '7', '')).toEqual({ n: { ge: 7, le: 7 } });
    expect(applyNumOp(undefined, 'gt', 'x', '')).toEqual({});
    expect(numOpOf({ n: { ge: 7, le: 7 } })).toBe('eq');
    expect(numOpOf({ n: { ge: 1 } })).toBe('range');
    expect(numTextsOf({ n: { ge: 1, le: 3.5 } })).toEqual(['1', '3,5']);
  });

  it('đọc/ghi URL: khóa mới được giữ, giá trị sai bị bỏ', () => {
    const cols = {
      a: { nc: 'x', eq: 'y' },
      b: { n: { gt: 1, le: 9 }, dp: 'week' },
      c: { sw: 'tr', ew: 'nh' },
    };
    expect(parseCols(JSON.stringify(cols))).toEqual(cols);
    expect(parseCols(JSON.stringify({ a: { dp: 'khong_co' }, b: { n: { gt: 'x' } } }))).toEqual({});
  });

  it('chip và cách sắp xếp có chữ tiếng Việt dễ hiểu', () => {
    expect(colChipText('Người', { nc: 'ánh' })).toBe('Người: không chứa "ánh"');
    expect(colChipText('SL', { n: { ge: 1, le: 3 } })).toBe('SL: từ 1 đến 3');
    expect(colChipText('SL', { n: { gt: 2 } })).toBe('SL: > 2');
    expect(colChipText('Ngày', { dp: 'month' })).toBe('Ngày: tháng này');
    expect(sortChipText('vibang', '-nguoi_yeu_cau')).toBe('Người yêu cầu (Z → A)');
    expect(sortChipText('vibang', 'so_ngay_vi_bang.d')).toBe('Ngày vi bằng (cũ → mới)');
    expect(sortChipText('vtdi', '-so_luong_ban.n')).toBe('Số lượng bản (lớn → nhỏ)');
    expect(parseSort('-so_ngay_vi_bang.d')).toBe('-so_ngay_vi_bang.d');
    expect(parseSort('a.x')).toBeUndefined();
    expect(COLUMN_FILTERS.vtdi!.so_luong_ban![0]!.type).toBe('num');
  });
});

const lastCl = () =>
  parseCols(new URL(push.mock.calls.at(-1)![0] as string, 'http://x').searchParams.get('cl')!);
const lastParams = () => new URL(push.mock.calls.at(-1)![0] as string, 'http://x').searchParams;
const openFilter = async (columnId: string, name: RegExp, domain = 'vibang') => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => [] } as Response);
  render(
    <DmsColumnFilter
      domain={domain}
      officeId="o"
      columnId={columnId}
      head="Cột"
      listView={view}
      valuesQuery="officeId=o&domain=vibang"
    />,
  );
  fireEvent.click(screen.getByRole('button', { name }));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 10));
  });
};

describe('ô phễu cột: điều kiện, ngày, số, sắp xếp', () => {
  it('điều kiện chữ: chọn "Không chứa", gõ chữ, Áp dụng', async () => {
    await openFilter('nguoi_yeu_cau', /Lọc cột Người yêu cầu/);
    fireEvent.change(screen.getByLabelText('Điều kiện lọc Người yêu cầu'), {
      target: { value: 'nc' },
    });
    fireEvent.change(screen.getByLabelText('Người yêu cầu không chứa'), {
      target: { value: 'Ánh' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    expect(lastCl()).toEqual({ nguoi_yeu_cau: { nc: 'Ánh' } });
  });

  it('"Trống" không cần gõ gì và ẩn ô nhập; sửa lại bộ lọc cũ hiện đúng điều kiện và chữ', async () => {
    await openFilter('nguoi_yeu_cau', /Lọc cột Người yêu cầu/);
    fireEvent.change(screen.getByLabelText('Điều kiện lọc Người yêu cầu'), {
      target: { value: 'blank' },
    });
    expect(screen.queryByPlaceholderText('Chữ cần lọc…')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    expect(lastCl()).toEqual({ nguoi_yeu_cau: { b: false } });
    cleanup();
    search = `cl=${encodeURIComponent(JSON.stringify({ nguoi_yeu_cau: { sw: 'Trần' } }))}`;
    await openFilter('nguoi_yeu_cau', /Lọc cột Người yêu cầu/);
    expect((screen.getByLabelText('Điều kiện lọc Người yêu cầu') as HTMLSelectElement).value).toBe(
      'sw',
    );
    expect((screen.getByLabelText('Người yêu cầu bắt đầu bằng') as HTMLInputElement).value).toBe(
      'Trần',
    );
  });

  it('lọc "Trống" tự nó cũng làm sáng phễu của cột', async () => {
    search = `cl=${encodeURIComponent(JSON.stringify({ nguoi_yeu_cau: { b: false } }))}`;
    render(
      <DmsColumnFilter
        domain="vibang"
        officeId="o"
        columnId="nguoi_yeu_cau"
        head="Cột"
        listView={view}
        valuesQuery="officeId=o&domain=vibang"
      />,
    );
    expect(
      screen.getByRole('button', { name: /Lọc cột Người yêu cầu/ }).getAttribute('data-active'),
    ).toBe('true');
  });

  it('ngày tương đối: chọn "Tuần này" ghi dp, không ghi khoảng ngày', async () => {
    await openFilter('so_ngay', /Lọc cột/);
    fireEvent.click(screen.getByRole('tab', { name: 'Ngày vi bằng' }));
    fireEvent.change(screen.getByLabelText('Điều kiện lọc Ngày vi bằng'), {
      target: { value: 'week' },
    });
    expect(screen.queryByLabelText('Ngày vi bằng từ ngày')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    expect(lastCl()).toEqual({ so_ngay_vi_bang: { dp: 'week' } });
  });

  it('ngày: "Từ ngày" chỉ một đầu; "Trong khoảng" hai đầu', async () => {
    await openFilter('so_ngay', /Lọc cột/);
    fireEvent.click(screen.getByRole('tab', { name: 'Ngày vi bằng' }));
    fireEvent.change(screen.getByLabelText('Điều kiện lọc Ngày vi bằng'), {
      target: { value: 'from' },
    });
    expect(screen.queryByLabelText('Ngày vi bằng đến ngày')).toBeNull();
    fireEvent.change(screen.getByLabelText('Ngày vi bằng từ ngày'), {
      target: { value: '2026-03-01' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    expect(lastCl()).toEqual({ so_ngay_vi_bang: { d: { from: '2026-03-01' } } });
  });

  it('số: lớn hơn và trong khoảng', async () => {
    await openFilter('so_luong_ban', /Lọc cột Số lượng bản/, 'vtdi');
    fireEvent.change(screen.getByLabelText('Số lượng bản số'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    expect(lastCl()).toEqual({ so_luong_ban: { n: { gt: 5 } } });
    push.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Lọc cột Số lượng bản/ }));
    fireEvent.change(screen.getByLabelText('Điều kiện lọc Số lượng bản'), {
      target: { value: 'range' },
    });
    fireEvent.change(screen.getByLabelText('Số lượng bản từ'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Số lượng bản đến'), { target: { value: '3,5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    expect(lastCl()).toEqual({ so_luong_ban: { n: { ge: 1, le: 3.5 } } });
  });

  it('sắp xếp A → Z ghi sx; bấm lại bỏ chọn; Z → A có dấu trừ; ngày sắp theo .d', async () => {
    await openFilter('nguoi_yeu_cau', /Lọc cột Người yêu cầu/);
    const az = screen.getByRole('button', { name: 'A → Z' });
    fireEvent.click(az);
    expect(az.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    expect(lastParams().get('sx')).toBe('nguoi_yeu_cau');
    cleanup();
    push.mockClear();
    await openFilter('nguoi_yeu_cau', /Lọc cột Người yêu cầu/);
    fireEvent.click(screen.getByRole('button', { name: 'Z → A' }));
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    expect(lastParams().get('sx')).toBe('-nguoi_yeu_cau');
    cleanup();
    push.mockClear();
    await openFilter('so_ngay', /Lọc cột/);
    fireEvent.click(screen.getByRole('tab', { name: 'Ngày vi bằng' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mới → cũ' }));
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    expect(lastParams().get('sx')).toBe('-so_ngay_vi_bang.d');
  });

  it('đang sắp theo cột này: có mũi tên, phễu đặc; "Xóa lọc cột" trả về cách sắp mặc định', async () => {
    search = 'sx=-nguoi_yeu_cau&p=2';
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => [] } as Response);
    render(
      <DmsColumnFilter
        domain="vibang"
        officeId="o"
        columnId="nguoi_yeu_cau"
        head="Cột"
        listView={{ ...view, sort: '-nguoi_yeu_cau', sortChanged: true }}
      />,
    );
    expect(screen.getByTestId('sort-arrow').textContent).toBe('↓');
    const trigger = screen.getByRole('button', { name: /Lọc cột Người yêu cầu/ });
    expect(trigger.getAttribute('data-active')).toBe('true');
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'Xóa lọc cột' }));
    expect(lastParams().get('sx')).toBeNull();
  });

  it('lọc cột khác không làm mất cách sắp xếp đang dùng; cột STT của Văn thư không có ô sắp xếp riêng', async () => {
    search = 'sx=-nguoi_yeu_cau';
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => [] } as Response);
    render(
      <DmsColumnFilter
        domain="vibang"
        officeId="o"
        columnId="ghi_chu"
        head="Ghi chú"
        listView={{ ...view, sort: '-nguoi_yeu_cau', sortChanged: true }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Lọc cột Ghi chú/ }));
    fireEvent.change(screen.getByLabelText('Ghi chú chứa'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    expect(lastParams().get('sx')).toBe('-nguoi_yeu_cau');
    expect(lastCl()).toEqual({ ghi_chu: { c: 'x' } });
    cleanup();
    render(
      <DmsColumnFilter
        domain="vtdi"
        officeId="o"
        columnId="stt"
        head="STT"
        listView={{ ...view, sortDefault: 'moi', sort: 'moi', canHideVoid: false, sttSort: false }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Lọc cột STT/ }));
    expect(screen.queryByRole('button', { name: 'A → Z' })).toBeNull();
    expect(screen.queryByLabelText('Sắp xếp danh sách')).toBeNull();
  });
});

describe('khóa sắp xếp hợp lệ', () => {
  it('chỉ nhận khóa của ô có thật, đúng kiểu', () => {
    expect(sortKeyKnown('-stt')).toBe(true);
    expect(sortKeyKnown('so_dien_thoai', 'vibang')).toBe(true);
    expect(sortKeyKnown('-so_ngay_vi_bang.d', 'vibang')).toBe(true);
    expect(sortKeyKnown('so_ngay_vi_bang.n', 'vibang')).toBe(false);
    expect(sortKeyKnown('khong_co_cot', 'vibang')).toBe(false);
    expect(sortKeyKnown('so_ngay_van_ban.d', 'vibang')).toBe(false);
    expect(sortKeyKnown('so_ngay_van_ban.d')).toBe(true);
    expect(parseSort('abc', 'vibang')).toBeUndefined();
    expect(parseSort('-so_dien_thoai', 'vibang')).toBe('-so_dien_thoai');
  });
});
