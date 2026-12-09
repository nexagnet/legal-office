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

const renderForm = (text = '') =>
  render(
    <DmsAttributesForm
      url="/api/dms/cases/c1/draft"
      columns={columns}
      current={{ ghi_chu: 'giữ', thua_hanh_vien: text }}
      fixed={{ title: 'Hồ sơ A' }}
      legend="Nội dung vào sổ S-02"
      thvOptions={options}
    />,
  );

const box = () => screen.getByLabelText(/Cột 6: Thừa hành viên/) as HTMLInputElement;

describe('cột Thừa hành viên của sổ: MỘT ô vừa chọn gợi ý vừa gõ tùy ý', () => {
  it('nằm trong lưới cột đúng thứ tự; không có ô chọn riêng, nút Lưu riêng hay chip chờ xác nhận', () => {
    renderForm();
    expect(document.querySelector('select')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Lưu' })).toBeNull();
    expect(screen.queryByText(/Chờ THV xác nhận/)).toBeNull();
    const labels = Array.from(document.querySelectorAll('fieldset label')).map((l) =>
      (l.textContent ?? '').slice(0, 6),
    );
    expect(labels).toEqual(['Cột 5:', 'Cột 6:', 'Cột 7:']);
  });

  it('gợi ý là "họ tên, số thẻ" (THV chưa có thẻ thì nhãn đăng nhập); lưu chỉ gọi lưu nháp', async () => {
    const calls = stubFetch();
    renderForm();
    expect(
      Array.from(document.querySelectorAll('datalist#thv-options option')).map((o) =>
        o.getAttribute('value'),
      ),
    ).toEqual(['Lê Thu Hà (số thẻ: 12.01.THV)', 'Trần Văn B (b@x.vn)']);
    fireEvent.change(box(), { target: { value: 'Lê Thu Hà (số thẻ: 12.01.THV)' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ method: 'PUT', url: '/api/dms/cases/c1/draft' });
    expect(calls[0]!.body).toEqual({
      title: 'Hồ sơ A',
      attributes: { dia_chi: '', ghi_chu: 'giữ', thua_hanh_vien: 'Lê Thu Hà (số thẻ: 12.01.THV)' },
    });
  });

  it('gõ chữ tùy ý vẫn lưu được', async () => {
    const calls = stubFetch();
    renderForm('cũ');
    fireEvent.change(box(), { target: { value: 'THV ngoài văn phòng' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.body).toMatchObject({ attributes: { thua_hanh_vien: 'THV ngoài văn phòng' } });
  });
});
