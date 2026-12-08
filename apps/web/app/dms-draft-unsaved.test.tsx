import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DmsAttributesForm } from '../components/DmsAttributesForm';
import { DmsCaseExtrasForm } from '../components/DmsCaseExtrasForm';
import { DmsDraftActions } from '../components/DmsCaseActions';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Page() {
  return (
    <>
      <DmsAttributesForm
        url="/api/dms/cases/c1/draft"
        columns={[{ no: 4, heading: 'Người yêu cầu', key: 'nguoi_yeu_cau' }]}
        current={{ nguoi_yeu_cau: 'Cũ' }}
        fixed={{ title: 'HS' }}
        legend="Nội dung vào sổ S-02"
      />
      <DmsCaseExtrasForm caseId="c1" title="HS" current={{}} withPhone={false} />
      <DmsDraftActions caseId="c1" canRecord canCancel={false} />
    </>
  );
}

const recordBtn = () => screen.getByRole('button', { name: 'Xác nhận lưu chính thức' });

describe('sửa bản nháp mà chưa Lưu nháp thì không cho lưu chính thức', () => {
  it('khóa nút, nêu mục chưa lưu; lưu nháp xong thì mở lại', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue({ ok: true, json: async () => ({}) } as Response);
    render(<Page />);
    expect((recordBtn() as HTMLButtonElement).disabled).toBe(false);

    fireEvent.change(screen.getByLabelText(/Người yêu cầu/), { target: { value: 'Mới' } });
    expect((recordBtn() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('chưa bấm Lưu nháp');
    expect(screen.getByRole('alert').textContent).toContain('Nội dung vào sổ S-02');

    fireEvent.change(screen.getByLabelText('Ghi chú'), { target: { value: 'x' } });
    expect(screen.getByRole('alert').textContent).toContain('C. Thông tin khác');

    const [saveA, saveC] = screen.getAllByRole('button', { name: 'Lưu nháp' });
    fireEvent.click(saveA!);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).not.toContain('Nội dung vào sổ S-02'),
    );
    expect((recordBtn() as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(saveC!);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect((recordBtn() as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('lưu nháp lỗi thì vẫn còn khóa', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({}),
    } as Response);
    render(<Page />);
    fireEvent.change(screen.getByLabelText(/Người yêu cầu/), { target: { value: 'Mới' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Lưu nháp' })[0]!);
    await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(1));
    expect((recordBtn() as HTMLButtonElement).disabled).toBe(true);
  });
});
