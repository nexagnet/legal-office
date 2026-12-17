import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DmsAttributesForm } from '../components/DmsAttributesForm';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const options = [
  { userId: 'u1', label: 'Lê Thu Hà (ha@x.vn)', ledgerText: 'Lê Thu Hà (số thẻ: 12.01.THV)' },
  { userId: 'u2', label: 'Trần Văn B (b@x.vn)' },
];

const columns = [
  { no: 5, heading: 'Địa chỉ', key: 'dia_chi' },
  { no: 6, heading: 'Thừa hành viên lập vi bằng (ghi rõ họ tên, số Thẻ)', key: 'thua_hanh_vien' },
  { no: 7, heading: 'Ghi chú', key: 'ghi_chu' },
];

function stubFetch() {
  const calls: { method: string; url: string; body: Record<string, unknown> }[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    calls.push({
      method: String(init?.method),
      url: String(input),
      body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
    });
    return { ok: true, json: async () => ({}) } as Response;
  });
  return calls;
}

const renderForm = (text = '', extra: Record<string, unknown> = {}) =>
  render(
    <DmsAttributesForm
      url="/api/dms/cases/c1/draft"
      columns={columns}
      current={{ ghi_chu: 'giữ', thua_hanh_vien: text }}
      fixed={{ title: 'Hồ sơ A' }}
      legend="Nội dung vào sổ S-02"
      thvOptions={options}
      caseId="c1"
      {...extra}
    />,
  );

const box = () => screen.getByLabelText(/Cột 6: Thừa hành viên/) as HTMLSelectElement;

describe('cột Thừa hành viên của sổ: chỉ chọn trong danh sách THV', () => {
  it('nằm trong lưới cột đúng thứ tự; không có nút Lưu riêng hay chip chờ xác nhận', () => {
    renderForm();
    expect(screen.queryByRole('button', { name: 'Lưu' })).toBeNull();
    expect(screen.queryByText(/Chờ THV xác nhận/)).toBeNull();
    const labels = Array.from(document.querySelectorAll('fieldset label')).map((l) =>
      (l.textContent ?? '').slice(0, 6),
    );
    expect(labels).toEqual(['Cột 5:', 'Cột 6:', 'Cột 7:']);
  });

  it('chọn "họ tên, số thẻ" (THV chưa có thẻ thì nhãn đăng nhập); lưu chỉ gọi lưu nháp khi không có quyền gắn', async () => {
    const calls = stubFetch();
    renderForm();
    expect(Array.from(box().options).map((o) => o.textContent)).toEqual([
      '— Chưa chọn —',
      'Lê Thu Hà (số thẻ: 12.01.THV)',
      'Trần Văn B (b@x.vn)',
    ]);
    fireEvent.change(box(), { target: { value: 'u1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ method: 'PUT', url: '/api/dms/cases/c1/draft' });
    expect(calls[0]!.body).toEqual({
      title: 'Hồ sơ A',
      attributes: { dia_chi: '', ghi_chu: 'giữ', thua_hanh_vien: 'Lê Thu Hà (số thẻ: 12.01.THV)' },
    });
  });

  it('chữ nhập tay cũ vẫn hiện và giữ nguyên khi lưu nếu không chọn lại; không gọi gắn THV', async () => {
    const calls = stubFetch();
    renderForm('THV ngoài văn phòng', { canAssignThv: true });
    expect(box().selectedOptions[0]?.textContent).toBe('THV ngoài văn phòng (chữ nhập tay cũ)');
    fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.body).toMatchObject({ attributes: { thua_hanh_vien: 'THV ngoài văn phòng' } });
  });

  it('có quyền gắn: đồng ý ở hộp xác nhận rồi lưu thì gắn THV mới; xóa chọn thì gỡ', async () => {
    const calls = stubFetch();
    renderForm('', { canAssignThv: true });
    fireEvent.change(box(), { target: { value: 'u1' } });
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Đồng ý gắn' }));
    await waitFor(() => expect(box().value).toBe('u1'));
    fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toMatchObject({ method: 'PUT', url: '/api/dms/cases/c1/thv-assignee' });
    expect(calls[1]!.body).toEqual({ thvUserId: 'u1', ack: true });
    cleanup();

    const calls2 = stubFetch();
    renderForm('Lê Thu Hà (số thẻ: 12.01.THV)', { canAssignThv: true, assigneeUserId: 'u1' });
    expect(box().value).toBe('u1');
    fireEvent.change(box(), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));
    await waitFor(() => expect(calls2).toHaveLength(2));
    expect(calls2[1]!.body).toEqual({ thvUserId: null, ack: false });
  });
});
