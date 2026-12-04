// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DmsExcelImport } from '../components/DmsExcelImport';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const reply = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

const row = (line: number, over: Record<string, unknown> = {}) => ({
  line,
  title: null,
  attributes: {
    loai_van_ban: 'Bản án',
    so_ngay_van_ban: `${line}/QĐ ngày 01/10/2026`,
    co_quan_toa_an: 'TAND quận Hai Bà Trưng',
  },
  errors: [],
  warnings: [],
  ...over,
});

function mockApi(preview: unknown, branches: unknown[] = [], commit?: (n: number) => unknown) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
    const u = String(url);
    if (u.includes('/me/branches')) return reply(200, { rows: branches });
    if (u.endsWith('/preview')) return reply(200, preview);
    if (u.endsWith('/commit')) {
      const n = (JSON.parse((init as RequestInit).body as string) as { rows: unknown[] }).rows
        .length;
      return reply(
        200,
        commit?.(n) ?? { created: Array.from({ length: n }, () => ({})), failed: [] },
      );
    }
    return reply(404, {});
  });
}

async function pick() {
  render(<DmsExcelImport officeId="o1" base="/dms/tong-dat" />);
  const file = new File(['x'], 'ds.xlsx');
  fireEvent.change(screen.getByLabelText('Chọn tệp Excel', { selector: 'input' }), {
    target: { files: [file] },
  });
  fireEvent.submit(screen.getByRole('form', { name: 'Chọn tệp Excel' }));
}

describe('nhập Tống đạt từ Excel (giao diện)', () => {
  it('có liên kết tải tệp mẫu và nói rõ nhập tên cơ quan, không đánh dấu', () => {
    mockApi({});
    render(<DmsExcelImport officeId="o1" base="/dms/tong-dat" />);
    expect(screen.getByRole('link', { name: /Tải tệp mẫu/ }).getAttribute('href')).toBe(
      '/api/dms/import/tongdat/template',
    );
    expect(screen.getByText(/tên cơ quan/)).toBeTruthy();
  });

  it('xem trước: hiện từng dòng, dòng lỗi nói rõ lý do, chỉ nhập dòng hợp lệ', async () => {
    const spy = mockApi({
      rows: [
        row(3),
        row(4, { errors: ['Ngày tống đạt phải đúng dạng ngày/tháng/năm.'] }),
        row(5, {
          warnings: ['Thiếu tên cơ quan giao văn bản: bổ sung trước khi xác nhận lưu chính thức.'],
        }),
      ],
      recognized: ['Loại văn bản'],
      ignored: ['Cột lạ'],
    });
    await pick();
    expect(await screen.findByText(/3 dòng, 2 dòng nhập được/)).toBeTruthy();
    expect(screen.getByText(/1 dòng lỗi sẽ bị bỏ qua/)).toBeTruthy();
    expect(screen.getByText(/Ngày tống đạt phải đúng/)).toBeTruthy();
    expect(screen.getByText('Cột lạ')).toBeTruthy();
    // Tên cơ quan hiện bằng chữ.
    expect(screen.getAllByText('TAND quận Hai Bà Trưng').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Nhập 2 hồ sơ nháp' }));
    expect(await screen.findByText(/Đã tạo 2 hồ sơ nháp/)).toBeTruthy();
    const commit = spy.mock.calls.find((c) => String(c[0]).endsWith('/commit'))!;
    const sent = JSON.parse((commit[1] as RequestInit).body as string) as {
      rows: { line: number }[];
    };
    expect(sent.rows.map((r) => r.line)).toEqual([3, 5]);
    expect(screen.getByRole('link', { name: 'Xem các bản nháp' }).getAttribute('href')).toBe(
      '/dms/tong-dat?loc=nhap',
    );
  });

  it('nhập theo lô 50 hồ sơ và báo dòng bị máy chủ từ chối', async () => {
    const rows = Array.from({ length: 120 }, (_, i) => row(i + 2));
    const spy = mockApi({ rows, recognized: [], ignored: [] }, [], (n) => ({
      created: Array.from({ length: n }, () => ({})),
      failed: [],
    }));
    await pick();
    fireEvent.click(await screen.findByRole('button', { name: 'Nhập 120 hồ sơ nháp' }));
    await screen.findByText(/Đã tạo 120 hồ sơ nháp/);
    const sizes = spy.mock.calls
      .filter((c) => String(c[0]).endsWith('/commit'))
      .map(
        (c) =>
          (JSON.parse((c[1] as RequestInit).body as string) as { rows: unknown[] }).rows.length,
      );
    expect(sizes).toEqual([50, 50, 20]);
  });

  it('dòng bị DB từ chối hiện ở kết quả kèm lý do tiếng Việt', async () => {
    mockApi({ rows: [row(2), row(3)], recognized: [], ignored: [] }, [], () => ({
      created: [{ line: 2, id: 'a' }],
      failed: [{ line: 3, code: 'BRANCH_REQUIRED', errors: [] }],
    }));
    await pick();
    fireEvent.click(await screen.findByRole('button', { name: 'Nhập 2 hồ sơ nháp' }));
    expect(await screen.findByText(/1 dòng không nhập được/)).toBeTruthy();
    expect(screen.getByText(/Dòng 3: Hãy chọn chi nhánh/)).toBeTruthy();
  });

  it('nhiều chi nhánh thì bắt chọn chi nhánh trước khi nhập', async () => {
    const spy = mockApi({ rows: [row(2)], recognized: [], ignored: [] }, [
      { id: 'b1', name: 'Hà Nội' },
      { id: 'b2', name: 'Hải Phòng' },
    ]);
    await pick();
    fireEvent.click(await screen.findByRole('button', { name: 'Nhập 1 hồ sơ nháp' }));
    expect(await screen.findByText('Hãy chọn chi nhánh của các hồ sơ.')).toBeTruthy();
    expect(spy.mock.calls.some((c) => String(c[0]).endsWith('/commit'))).toBe(false);
    fireEvent.change(screen.getByLabelText('Chi nhánh của các hồ sơ'), { target: { value: 'b2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Nhập 1 hồ sơ nháp' }));
    await screen.findByText(/Đã tạo 1 hồ sơ nháp/);
    const commit = spy.mock.calls.find((c) => String(c[0]).endsWith('/commit'))!;
    expect(JSON.parse((commit[1] as RequestInit).body as string)).toMatchObject({ branchId: 'b2' });
  });

  it('tệp sai định dạng: báo lỗi tiếng Việt, không hiện bảng xem trước', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) =>
      String(url).includes('/me/branches')
        ? reply(200, { rows: [] })
        : reply(422, { code: 'IMPORT_NO_HEADER', label: null }),
    );
    await pick();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('hàng tiêu đề'));
    expect(screen.queryByRole('table')).toBeNull();
  });
});
