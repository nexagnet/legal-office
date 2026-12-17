// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DmsColumnFilter } from '../components/DmsColumnFilter';
import { DmsListBusy, useReportListBusy } from '../components/DmsListBusy';
import {
  colChipText,
  colLabel,
  colsToParam,
  COLUMN_FILTERS,
  parseCols,
  withCol,
} from '../lib/dms-col-filters';
import { savedParamsToHref, viewToSavedParams } from '../lib/dms-browse';
import { parseExtraView, viewToQuery } from '../lib/dms-filter-params';

const push = vi.fn();
let search = 'loc=chinh-thuc&p=3';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh: vi.fn() }),
  usePathname: () => '/dms/vi-bang',
  useSearchParams: () => new URLSearchParams(search),
}));
afterEach(() => {
  cleanup();
  push.mockClear();
  search = 'loc=chinh-thuc&p=3';
});

describe('lọc theo cột: tham số', () => {
  it('đọc/ghi qua URL, bỏ khóa sai và dữ liệu sai dạng', () => {
    const cols = { nguoi_yeu_cau: { c: 'Ánh' }, so_ngay_vi_bang: { d: { from: '2026-03-01' } } };
    expect(parseCols(colsToParam(cols))).toEqual(cols);
    expect(parseCols('khong phai json')).toEqual({});
    expect(
      parseCols(JSON.stringify({ 'a b': { c: 'x' }, ok: { c: ' ' }, ghi_chu: { b: true } })),
    ).toEqual({
      ghi_chu: { b: true },
    });
    expect(parseCols(JSON.stringify({ x: { d: { from: '03/2026' } } }))).toEqual({});
    expect(colsToParam({})).toBeUndefined();
  });

  it('withCol thêm, thay và bỏ một cột', () => {
    const a = withCol({}, 'ghi_chu', { c: 'abc' });
    expect(a).toEqual({ ghi_chu: { c: 'abc' } });
    expect(withCol(a, 'ghi_chu', { c: '' })).toEqual({});
    expect(withCol(a, 'ghi_chu', undefined)).toEqual({});
  });

  it('chip có nhãn cột và giá trị', () => {
    expect(colChipText('Người yêu cầu', { c: 'Ánh' })).toBe('Người yêu cầu: chứa "Ánh"');
    expect(colChipText('Ngày', { d: { from: '2026-03-05', to: '2026-04-01' } })).toBe(
      'Ngày: 05/03/2026 – 01/04/2026',
    );
    expect(colChipText('Tòa án', { b: true })).toBe('Tòa án: có');
    expect(colLabel('vibang', 'nguoi_yeu_cau')).toBe('Người yêu cầu');
  });

  it('không có cột lọc nào là "Loại tài liệu"', () => {
    for (const d of Object.values(COLUMN_FILTERS))
      for (const fields of Object.values(d))
        for (const f of fields) expect(f.label).not.toMatch(/Loại tài liệu/);
  });

  it('nằm trên URL, lưu được và mở lại đúng, xuất Excel dùng cùng bộ lọc', () => {
    const view = { filter: 'chinh-thuc' as const, cols: { ghi_chu: { c: 'x' } } };
    const qs = viewToQuery(view);
    expect(parseExtraView({ cl: qs.get('cl')! }).cols).toEqual(view.cols);
    const saved = viewToSavedParams(view);
    expect(saved.cols).toBe(JSON.stringify(view.cols));
    const href = savedParamsToHref('/dms/vi-bang', saved);
    expect(parseCols(new URLSearchParams(href.split('?')[1]).get('cl')!)).toEqual(view.cols);
    expect(viewToQuery(view, { drop: ['cl'] }).get('cl')).toBeNull();
  });

  it('bộ lọc đã lưu cũ (máy chủ từng lưu `cols` dạng đối tượng) vẫn mở lại đúng lọc cột', () => {
    const cols = { ghi_chu: { c: 'x' }, ngay: { d: { from: '2026-01-01' } } };
    const href = savedParamsToHref('/dms/vi-bang', { status: 'RECORDED', cols } as never);
    expect(parseCols(new URLSearchParams(href.split('?')[1]).get('cl')!)).toEqual(cols);
  });
});

describe('phễu lọc trên tiêu đề cột', () => {
  it('cột không lọc được chỉ hiện tiêu đề', () => {
    render(<DmsColumnFilter domain="vibang" officeId="o" columnId="scan" head="Tài liệu" />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Tài liệu')).toBeTruthy();
  });

  it('nhập chữ rồi Áp dụng: ghi `cl` lên URL và về trang 1', () => {
    render(<DmsColumnFilter domain="vibang" officeId="o" columnId="nguoi_yeu_cau" head="Người" />);
    fireEvent.click(screen.getByRole('button', { name: /Lọc cột Người yêu cầu/ }));
    fireEvent.change(screen.getByLabelText('Người yêu cầu chứa'), { target: { value: 'Ánh' } });
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    expect(push).toHaveBeenCalledTimes(1);
    const url = new URL(push.mock.calls[0]![0] as string, 'http://x');
    expect(url.pathname).toBe('/dms/vi-bang');
    expect(url.searchParams.get('p')).toBeNull();
    expect(url.searchParams.get('loc')).toBe('chinh-thuc');
    expect(parseCols(url.searchParams.get('cl')!)).toEqual({ nguoi_yeu_cau: { c: 'Ánh' } });
  });

  it('đang lọc thì phễu đặc và "Xóa lọc cột" bỏ bộ lọc của cột đó', () => {
    search = `cl=${encodeURIComponent(JSON.stringify({ nguoi_yeu_cau: { c: 'a' }, ghi_chu: { c: 'b' } }))}&p=2`;
    render(<DmsColumnFilter domain="vibang" officeId="o" columnId="nguoi_yeu_cau" head="Người" />);
    const trigger = screen.getByRole('button', { name: /Lọc cột Người yêu cầu/ });
    expect(trigger.getAttribute('data-active')).toBe('true');
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'Xóa lọc cột' }));
    const url = new URL(push.mock.calls[0]![0] as string, 'http://x');
    expect(parseCols(url.searchParams.get('cl')!)).toEqual({ ghi_chu: { c: 'b' } });
  });

  it('gõ được dấu cách: ô nhập giữ nguyên chữ đang gõ, chỉ cắt khoảng trắng đầu/cuối khi Áp dụng', () => {
    render(<DmsColumnFilter domain="vibang" officeId="o" columnId="nguoi_yeu_cau" head="Người" />);
    fireEvent.click(screen.getByRole('button', { name: /Lọc cột Người yêu cầu/ }));
    const input = screen.getByLabelText('Người yêu cầu chứa') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Nguyễn ' } });
    expect(input.value).toBe('Nguyễn ');
    fireEvent.change(input, { target: { value: 'Nguyễn Văn ' } });
    expect(input.value).toBe('Nguyễn Văn ');
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    const url = new URL(push.mock.calls[0]![0] as string, 'http://x');
    expect(parseCols(url.searchParams.get('cl')!)).toEqual({ nguoi_yeu_cau: { c: 'Nguyễn Văn' } });
  });

  it('chỉ gõ dấu cách rồi Áp dụng: không ghi bộ lọc rỗng', () => {
    render(<DmsColumnFilter domain="vibang" officeId="o" columnId="nguoi_yeu_cau" head="Người" />);
    fireEvent.click(screen.getByRole('button', { name: /Lọc cột Người yêu cầu/ }));
    fireEvent.change(screen.getByLabelText('Người yêu cầu chứa'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    const url = new URL(push.mock.calls[0]![0] as string, 'http://x');
    expect(url.searchParams.get('cl')).toBeNull();
  });
});

describe('lọc theo giá trị có sẵn trong cột', () => {
  const values = [
    { value: 'Nguyễn Văn Ánh', n: 5 },
    { value: 'Trần Thị Bình', n: 2 },
    { value: '', n: 3 },
  ];
  function stubValues(list = values) {
    const urls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      urls.push(String(input));
      return { ok: true, json: async () => list } as Response;
    });
    return urls;
  }
  afterEach(() => vi.restoreAllMocks());
  /** Ô tích của một giá trị (nhãn gồm cả số hồ sơ bên cạnh nên so theo phần đầu). */
  const box = (name: string): HTMLInputElement =>
    screen.getByRole('checkbox', { name: new RegExp(`^${name}`) }) as HTMLInputElement;
  const open = async (props: Partial<Parameters<typeof DmsColumnFilter>[0]> = {}) => {
    render(
      <DmsColumnFilter
        domain="vibang"
        officeId="o"
        columnId="nguoi_yeu_cau"
        head="Người"
        {...props}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Lọc cột Người yêu cầu/ }));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 260));
    });
  };

  it('xổ danh sách giá trị có số hồ sơ và dòng (Trống); dùng bộ lọc khác của danh sách để đếm', async () => {
    const urls = stubValues();
    await open({ valuesQuery: 'officeId=o&domain=vibang&status=RECORDED&year=2026&hideVoid=true' });
    expect(box('Nguyễn Văn Ánh')).toBeTruthy();
    expect(box('\\(Trống\\)')).toBeTruthy();
    expect(screen.getByText('(Trống)').closest('label')!.textContent).toContain('3');
    const u = new URL(urls[0]!, 'http://x');
    expect(u.pathname).toBe('/api/dms/case-col-values');
    expect(u.searchParams.get('key')).toBe('nguoi_yeu_cau');
    expect(u.searchParams.get('hideVoid')).toBe('true');
    expect(u.searchParams.get('year')).toBe('2026');
  });

  it('chọn vài giá trị kèm ô trống rồi Áp dụng: ghi `in` và `nul` lên URL', async () => {
    stubValues();
    await open();
    fireEvent.click(box('Trần Thị Bình'));
    fireEvent.click(box('\\(Trống\\)'));
    expect(screen.getByRole('status').textContent).toBe('Đã chọn 2');
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    const url = new URL(push.mock.calls[0]![0] as string, 'http://x');
    expect(parseCols(url.searchParams.get('cl')!)).toEqual({
      nguoi_yeu_cau: { in: ['Trần Thị Bình'], nul: true },
    });
  });

  it('Chọn tất cả lấy mọi giá trị đang hiện (kể cả trống), Bỏ chọn xóa hết', async () => {
    stubValues();
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Chọn tất cả' }));
    expect(screen.getByRole('status').textContent).toBe('Đã chọn 3');
    fireEvent.click(screen.getByRole('button', { name: 'Bỏ chọn' }));
    expect(screen.getByRole('status').textContent).toBe('Chưa chọn');
    fireEvent.click(screen.getByRole('button', { name: 'Chọn tất cả' }));
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    const url = new URL(push.mock.calls[0]![0] as string, 'http://x');
    expect(parseCols(url.searchParams.get('cl')!).nguoi_yeu_cau).toEqual({
      in: ['Nguyễn Văn Ánh', 'Trần Thị Bình'],
      nul: true,
    });
  });

  it('sửa lại bộ lọc đã đặt: giá trị đã chọn vẫn tích sẵn, kể cả giá trị không còn trong danh sách', async () => {
    search = `cl=${encodeURIComponent(JSON.stringify({ nguoi_yeu_cau: { in: ['Giá trị cũ', 'Trần Thị Bình'], nul: true } }))}`;
    stubValues();
    await open();
    expect((box('Trần Thị Bình') as HTMLInputElement).checked).toBe(true);
    expect((box('Giá trị cũ') as HTMLInputElement).checked).toBe(true);
    expect((box('\\(Trống\\)') as HTMLInputElement).checked).toBe(true);
    expect(box('Nguyễn Văn Ánh').checked).toBe(false);
    fireEvent.click(box('Giá trị cũ'));
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    const url = new URL(push.mock.calls[0]![0] as string, 'http://x');
    expect(parseCols(url.searchParams.get('cl')!).nguoi_yeu_cau).toEqual({
      in: ['Trần Thị Bình'],
      nul: true,
    });
  });

  it('gõ vào ô tìm trong danh sách gửi `term` lên máy chủ và không có dòng (Trống) thừa', async () => {
    const urls = stubValues([{ value: 'Trần Thị Bình', n: 2 }]);
    await open();
    fireEvent.change(screen.getByLabelText('Tìm giá trị Người yêu cầu'), {
      target: { value: 'binh' },
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 260));
    });
    expect(urls.at(-1)).toContain('term=binh');
    expect(screen.queryByText('(Trống)')).toBeNull();
  });

  it('cột có nhiều ô lọc: chuyển ô bằng thẻ, ô đang lọc có dấu chấm; ô ngày không có danh sách', async () => {
    stubValues();
    search = `cl=${encodeURIComponent(JSON.stringify({ so_ngay_vi_bang: { c: '001' } }))}`;
    render(<DmsColumnFilter domain="vibang" officeId="o" columnId="so_ngay" head="Số, ngày" />);
    fireEvent.click(screen.getByRole('button', { name: /Lọc cột/ }));
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Số, ngày vi bằng •', 'Ngày vi bằng']);
    expect((screen.getByLabelText('Số, ngày vi bằng chứa') as HTMLInputElement).value).toBe('001');
    fireEvent.click(tabs[1]!);
    expect(screen.getByLabelText('Ngày vi bằng từ ngày')).toBeTruthy();
    expect(screen.queryByLabelText('Số, ngày vi bằng chứa')).toBeNull();
  });

  it('cột STT không có danh sách giá trị; chip ghi giá trị trống', () => {
    stubValues();
    render(<DmsColumnFilter domain="vibang" officeId="o" columnId="stt" head="STT" />);
    fireEvent.click(screen.getByRole('button', { name: /Lọc cột Mã hồ sơ/ }));
    expect(screen.queryByLabelText('Tìm giá trị Mã hồ sơ')).toBeNull();
    expect(colChipText('Người yêu cầu', { nul: true })).toBe('Người yêu cầu: (Trống)');
    expect(colChipText('Người yêu cầu', { in: ['A'], nul: true })).toBe('Người yêu cầu: 2 giá trị');
    expect(parseCols(JSON.stringify({ x: { nul: true } }))).toEqual({ x: { nul: true } });
    expect(parseCols(JSON.stringify({ x: { nul: false } }))).toEqual({});
  });
});

const sttView = {
  sort: 'stt',
  sortDefault: 'stt',
  sortChanged: false,
  hideVoid: true,
  canHideVoid: true,
  sttSort: true,
};

describe('cột STT: sắp xếp và ẩn hồ sơ đã hủy', () => {
  it('cách nhìn mặc định không ghi gì lên URL; đổi sang khác mặc định thì ghi hv/sx', () => {
    render(
      <DmsColumnFilter domain="vibang" officeId="o" columnId="stt" head="STT" listView={sttView} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Lọc cột Mã hồ sơ/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    let url = new URL(push.mock.calls[0]![0] as string, 'http://x');
    expect(url.searchParams.get('sx')).toBeNull();
    expect(url.searchParams.get('hv')).toBeNull();
    push.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Lọc cột Mã hồ sơ/ }));
    fireEvent.change(screen.getByLabelText('Sắp xếp danh sách'), { target: { value: '-stt' } });
    fireEvent.click(screen.getByLabelText('Ẩn hồ sơ đã hủy'));
    fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }));
    url = new URL(push.mock.calls[0]![0] as string, 'http://x');
    expect(url.searchParams.get('sx')).toBe('-stt');
    expect(url.searchParams.get('hv')).toBe('1');
    expect(url.searchParams.get('p')).toBeNull();
  });

  it('"Xóa lọc cột" đưa STT về mặc định (hiện lại mặc định ẩn hủy, STT tăng dần)', () => {
    search = 'sx=cu&hv=1&p=2';
    render(
      <DmsColumnFilter
        domain="vibang"
        officeId="o"
        columnId="stt"
        head="STT"
        listView={{ ...sttView, sort: 'cu', sortChanged: true, hideVoid: false }}
      />,
    );
    const trigger = screen.getByRole('button', { name: /Lọc cột Mã hồ sơ/ });
    expect(trigger.getAttribute('data-active')).toBe('true');
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'Xóa lọc cột' }));
    const url = new URL(push.mock.calls[0]![0] as string, 'http://x');
    expect(url.searchParams.get('sx')).toBeNull();
    expect(url.searchParams.get('hv')).toBeNull();
  });

  it('mũi tên cho biết đang sắp theo STT; cột khác không có ô sắp xếp', () => {
    render(
      <DmsColumnFilter
        domain="vibang"
        officeId="o"
        columnId="nguoi_yeu_cau"
        head="Người"
        listView={sttView}
      />,
    );
    expect(screen.queryByTestId('sort-arrow')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Lọc cột Người yêu cầu/ }));
    expect(screen.queryByLabelText('Sắp xếp danh sách')).toBeNull();
  });

  it('URL và bộ lọc đã lưu: hv/sx đi theo, bộ lọc đã lưu cũ vẫn ẩn hồ sơ hủy', () => {
    const view = { filter: 'chinh-thuc' as const, showVoid: true, sort: '-stt' };
    const qs = viewToQuery(view);
    expect(qs.get('hv')).toBe('1');
    expect(qs.get('sx')).toBe('-stt');
    expect(parseExtraView({ hv: '1', sx: '-stt' })).toMatchObject({ showVoid: true, sort: '-stt' });
    expect(parseExtraView({ hv: '0', sx: 'a b' })).toMatchObject({
      showVoid: undefined,
      sort: undefined,
    });
    expect(parseExtraView({ sx: 'abc' }).sort).toBeUndefined();
    const saved = viewToSavedParams(view);
    expect(saved).toMatchObject({ hideVoid: 'false', order: '-stt' });
    const href = savedParamsToHref('/dms/vi-bang', saved);
    expect(new URLSearchParams(href.split('?')[1]).get('hv')).toBe('1');
    expect(new URLSearchParams(href.split('?')[1]).get('sx')).toBe('-stt');
    const mac = savedParamsToHref('/dms/vi-bang', { status: 'RECORDED' } as never);
    expect(mac).not.toContain('hv=');
    expect(viewToSavedParams({ filter: 'chinh-thuc' })).not.toHaveProperty('hideVoid');
  });
});

describe('lọc theo cột: báo đang tải', () => {
  function Reporter({ pending }: { readonly pending: boolean }) {
    useReportListBusy(pending);
    return null;
  }
  it('làm mờ bảng và hiện "Đang lọc" khi có lệnh lọc chờ máy chủ, hết thì bỏ', () => {
    const { rerender } = render(
      <>
        <Reporter pending={false} />
        <DmsListBusy>
          <table />
        </DmsListBusy>
      </>,
    );
    expect(screen.queryByRole('status')).toBeNull();
    act(() => {
      rerender(
        <>
          <Reporter pending />
          <DmsListBusy>
            <table />
          </DmsListBusy>
        </>,
      );
    });
    expect(screen.getByRole('status', { name: 'Đang lọc danh sách' })).toBeTruthy();
    act(() => {
      rerender(
        <>
          <Reporter pending={false} />
          <DmsListBusy>
            <table />
          </DmsListBusy>
        </>,
      );
    });
    expect(screen.queryByRole('status')).toBeNull();
  });
});
