// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NewDmsCasePage } from '../components/NewDmsCasePage';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  push.mockClear();
});

const reply = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));
const mockApi = (
  branches: readonly { id: string; name: string }[] = [],
  createStatus = 200,
  createBody: unknown = { code: 'CASE_DRAFT_CREATED', label: 'c1' },
) =>
  vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation((url) =>
      String(url).includes('/me/branches')
        ? reply(200, { rows: branches })
        : reply(createStatus, createBody),
    );
const createBodyOf = (spy: { mock: { calls: unknown[][] } }) =>
  JSON.parse(
    (spy.mock.calls.find((c) => String(c[0]) === '/api/dms/cases')![1] as RequestInit)
      .body as string,
  ) as { title: string; attributes: Record<string, unknown>; branchId?: string };

const COLUMNS = [
  { no: 2, heading: 'Người yêu cầu', key: 'nguoi_yeu_cau' },
  { no: 3, heading: 'Nội dung', key: 'noi_dung' },
] as const;

const view = () =>
  render(
    <NewDmsCasePage
      officeId="o1"
      domainCode="vibang"
      domainLabel="Vi bằng"
      bookCode="S-02"
      columns={COLUMNS}
      creatorName="Lê Hà"
      createdOn="03/11/2026"
      cancelHref="/dms/vi-bang"
      redirectBase="/dms/vi-bang"
    />,
  );

describe('NewDmsCasePage (Figma "Tạo hồ sơ")', () => {
  it('có ba khối A, B, C, phần hệ thống tự sinh không hiện và nút Hủy về danh sách', () => {
    mockApi();
    view();
    expect(
      screen.getByRole('heading', { name: /A\. Thông tin Vi bằng — phục vụ Sổ S-02/ }),
    ).not.toBeNull();
    expect(screen.getByRole('heading', { name: 'B. Tài liệu đính kèm' })).not.toBeNull();
    expect(
      screen.getByRole('heading', { name: /C\. Thông tin khác — không vào sổ/ }),
    ).not.toBeNull();
    expect(screen.queryByText('Tự cấp khi xác nhận')).toBeNull();
    expect(screen.queryByText('Lê Hà')).toBeNull();
    expect((screen.getByLabelText('Chọn tệp đính kèm') as HTMLInputElement).multiple).toBe(true);
    expect(screen.getByRole('link', { name: 'Hủy' }).getAttribute('href')).toBe('/dms/vi-bang');
    expect(screen.getByLabelText(/Cột 2: Người yêu cầu/)).not.toBeNull();
  });

  it('lưu nháp gửi tên, các cột sổ, SĐT rồi chuyển vào hồ sơ vừa tạo', async () => {
    const spy = mockApi();
    view();
    fireEvent.change(screen.getByLabelText('Tên hồ sơ'), { target: { value: ' Vi bằng A ' } });
    fireEvent.change(screen.getByLabelText(/Cột 2: Người yêu cầu/), {
      target: { value: 'Cty B' },
    });
    fireEvent.change(screen.getByLabelText(/SĐT khách hàng/), {
      target: { value: '0912 345 678' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/dms/vi-bang/c1'));
    const body = createBodyOf(spy);
    expect(body.title).toBe('Vi bằng A');
    expect(body.attributes).toEqual({ nguoi_yeu_cau: 'Cty B', so_dien_thoai: '0912 345 678' });
  });

  it('mục A chỉ có đúng các cột sổ; Tên hồ sơ, SĐT, Ghi chú nằm ở mục C', () => {
    mockApi();
    view();
    const a = screen.getByRole('heading', { name: /^A\./ }).closest('section')!;
    const c = screen.getByRole('heading', { name: /^C\./ }).closest('section')!;
    const labelsOf = (el: Element) =>
      [...el.querySelectorAll('label')].map((l) => l.textContent?.trim() ?? '');
    expect(labelsOf(a).every((t) => /^Cột \d+:/.test(t))).toBe(true);
    expect(labelsOf(a)).toHaveLength(COLUMNS.length);
    expect(labelsOf(c)).toEqual(['Tên hồ sơ', 'SĐT khách hàng', 'Ghi chú']);
  });

  it('bỏ trống Tên hồ sơ thì hệ thống tự đặt từ cột sổ đầu tiên, ghi chú vào thuộc tính note', async () => {
    const spy = mockApi();
    view();
    fireEvent.change(screen.getByLabelText(/Cột 2: Người yêu cầu/), {
      target: { value: 'Cty B' },
    });
    fireEvent.change(screen.getByLabelText('Ghi chú'), { target: { value: 'gọi trước' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/dms/vi-bang/c1'));
    const body = createBodyOf(spy);
    expect(body.title).toBe('Vi bằng · Cty B');
    expect(body.attributes).toEqual({ nguoi_yeu_cau: 'Cty B', note: 'gọi trước' });
  });

  it('nhiều chi nhánh thì bắt chọn và gửi branchId', async () => {
    const spy = mockApi([
      { id: 'b1', name: 'Hai Bà Trưng' },
      { id: 'b2', name: 'Cầu Giấy' },
    ]);
    view();
    const select = await screen.findByLabelText('Chi nhánh');
    fireEvent.change(screen.getByLabelText('Tên hồ sơ'), { target: { value: 'A' } });
    fireEvent.change(select, { target: { value: 'b2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(createBodyOf(spy).branchId).toBe('b2');
  });

  it('một chi nhánh: không có ô chọn, vẫn hiện tên chi nhánh ở mục C và không gửi branchId', async () => {
    const spy = mockApi([{ id: 'b1', name: 'Trụ sở chính' }]);
    view();
    const line = await screen.findByTestId('single-branch');
    expect(line.textContent).toContain('Trụ sở chính');
    expect(screen.queryByLabelText('Chi nhánh')).toBeNull();
    fireEvent.change(screen.getByLabelText('Tên hồ sơ'), { target: { value: 'A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(createBodyOf(spy).branchId).toBeUndefined();
  });

  it('lỗi từ máy chủ hiện bằng tiếng Việt và không chuyển trang', async () => {
    mockApi([], 400, {});
    view();
    fireEvent.change(screen.getByLabelText('Tên hồ sơ'), { target: { value: 'A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('số điện thoại');
    expect(push).not.toHaveBeenCalled();
  });

  it('có tệp lỗi: vẫn vào hồ sơ vừa tạo, mở tab Tài liệu kèm tên tệp lỗi, tệp sau vẫn được tải', async () => {
    let files = 0;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const u = String(url);
      if (u.includes('/me/branches')) return reply(200, { rows: [] });
      if (u === '/api/dms/cases') return reply(200, { code: 'CASE_DRAFT_CREATED', label: 'c1' });
      if (u.includes('/other-document')) return reply(200, { label: 'doc-1' });
      return ++files === 1 ? reply(400, { code: 'FILE_TYPE' }) : reply(200, {});
    });
    view();
    fireEvent.change(screen.getByLabelText('Tên hồ sơ'), { target: { value: 'A' } });
    const input = screen.getByLabelText('Chọn tệp đính kèm') as HTMLInputElement;
    const f = (n: string) => new File(['x'], n, { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [f('hong.pdf'), f('tot.pdf')] } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    const url = new URL(String(push.mock.calls[0]![0]), 'http://x');
    expect(url.pathname).toBe('/dms/vi-bang/c1');
    expect(url.searchParams.get('tab')).toBe('tai-lieu');
    expect(url.searchParams.getAll('loi')).toHaveLength(1);
    expect(url.searchParams.get('loi')).toContain('hong.pdf');
    expect(spy.mock.calls.filter((c) => String(c[0]).includes('/files?'))).toHaveLength(2);
  });

  it('ví dụ số hồ sơ theo đúng nghiệp vụ (không lấy ví dụ Vi bằng cho nghiệp vụ khác)', () => {
    mockApi();
    const year = new Date().getFullYear();
    for (const [code, tail] of [
      ['xacminh', 'HĐDV-XM'],
      ['tochuc', 'HĐDV-THA'],
    ] as const) {
      const { unmount } = render(
        <NewDmsCasePage
          officeId="o1"
          domainCode={code}
          domainLabel="X"
          bookCode="S-0"
          columns={COLUMNS}
          createdOn="03/11/2026"
          cancelHref="/x"
          redirectBase="/x"
        />,
      );
      expect(document.body.textContent).toContain(`030/${year}/${tail}`);
      expect(document.body.textContent).not.toContain('VB-THV');
      unmount();
    }
  });
});

describe('NewDmsCasePage: cột Thừa hành viên chỉ chọn trong danh sách THV của văn phòng', () => {
  const THV_COLUMNS = [
    { no: 2, heading: 'Người yêu cầu', key: 'nguoi_yeu_cau' },
    { no: 6, heading: 'Thừa hành viên lập vi bằng (ghi rõ họ tên, số Thẻ)', key: 'thua_hanh_vien' },
  ] as const;
  const OPTIONS = [
    {
      userId: 'u1',
      label: 'Lê Thu Hà (ha@x.vn)',
      ledgerText: 'Lê Thu Hà (số thẻ: 12.01.THV)',
      branchNames: 'Chi nhánh Bắc',
      officeBranchCount: 2,
    },
    {
      userId: 'u2',
      label: 'Trần Văn B (b@x.vn)',
      ledgerText: 'Trần Văn B (số thẻ: 02.THV)',
      branchNames: '',
      officeBranchCount: 2,
    },
  ];
  const renderThv = (
    extra: { canAssignThv?: boolean; assignMode?: 'AUTO' | 'MANUAL' } = {},
    options = OPTIONS,
  ) =>
    render(
      <NewDmsCasePage
        officeId="o1"
        domainCode="vibang"
        domainLabel="Vi bằng"
        bookCode="S-02"
        columns={THV_COLUMNS}
        createdOn="03/11/2026"
        cancelHref="/dms/vi-bang"
        redirectBase="/dms/vi-bang"
        thvOptions={options}
        {...extra}
      />,
    );
  const thvBox = () => screen.getByLabelText(/Cột 6: Thừa hành viên/) as HTMLSelectElement;
  const assignCalls = (spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls.filter((c) => String(c[0]).endsWith('/thv-assignee'));

  it('chỉ chọn (không gõ): dòng chính là họ tên + số thẻ, chi nhánh là dòng phụ khi văn phòng có nhiều chi nhánh', () => {
    mockApi();
    renderThv();
    expect(thvBox().tagName).toBe('SELECT');
    expect(Array.from(thvBox().options).map((o) => o.textContent)).toEqual([
      '— Chưa chọn —',
      'Lê Thu Hà (số thẻ: 12.01.THV)',
      'Trần Văn B (số thẻ: 02.THV)',
    ]);
    expect(Array.from(thvBox().options).map((o) => o.dataset.hint ?? '')).toEqual([
      '',
      'Chi nhánh Bắc',
      '',
    ]);
  });

  it('văn phòng chỉ một chi nhánh thì không hiện chi nhánh', () => {
    mockApi();
    renderThv({}, [{ ...OPTIONS[0]!, officeBranchCount: 1 }]);
    expect(Array.from(thvBox().options).map((o) => o.textContent)).toContain(
      'Lê Thu Hà (số thẻ: 12.01.THV)',
    );
  });

  it('không có quyền gắn THV: chọn xong chỉ ghi chữ vào sổ, không hộp xác nhận, không gọi gắn THV', async () => {
    const spy = mockApi();
    renderThv();
    fireEvent.change(thvBox(), { target: { value: 'u1' } });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/dms/vi-bang/c1'));
    expect(createBodyOf(spy).attributes).toMatchObject({
      thua_hanh_vien: 'Lê Thu Hà (số thẻ: 12.01.THV)',
    });
    expect(assignCalls(spy)).toHaveLength(0);
  });

  it('có quyền gắn THV: hiện hộp xác nhận (Cấp tay: chờ Admin); Quay lại thì không chọn', async () => {
    mockApi();
    renderThv({ canAssignThv: true, assignMode: 'MANUAL' });
    fireEvent.change(thvBox(), { target: { value: 'u1' } });
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('tải bản scan lên nếu có quyền');
    expect(dialog.textContent).toContain('Cấp tay');
    fireEvent.click(screen.getByRole('button', { name: 'Quay lại' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(thvBox().value).toBe('');
  });

  it('Tự động: hộp báo có quyền ngay; đồng ý rồi lưu thì tạo nháp và gắn THV với xác nhận', async () => {
    const spy = mockApi();
    renderThv({ canAssignThv: true, assignMode: 'AUTO' });
    fireEvent.change(thvBox(), { target: { value: 'u1' } });
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Tự động');
    fireEvent.click(screen.getByRole('button', { name: 'Đồng ý gắn' }));
    await waitFor(() => expect(thvBox().value).toBe('u1'));
    fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/dms/vi-bang/c1'));
    expect(createBodyOf(spy).attributes).toMatchObject({
      thua_hanh_vien: 'Lê Thu Hà (số thẻ: 12.01.THV)',
    });
    const calls = assignCalls(spy);
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toBe('/api/dms/cases/c1/thv-assignee');
    expect(JSON.parse((calls[0]![1] as RequestInit).body as string)).toEqual({
      thvUserId: 'u1',
      ack: true,
    });
  });
});
