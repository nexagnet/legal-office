import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DmsDraftActions } from '../components/DmsCaseActions';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const okFetch = () =>
  vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({}) } as Response);

describe('hộp xác nhận trong trang (không dùng hộp thoại gốc của trình duyệt)', () => {
  it('ghi sổ: bấm nút mở modal, chỉ gửi khi bấm "Lưu chính thức"', async () => {
    const confirm = vi.spyOn(window, 'confirm');
    const fetchMock = okFetch();
    render(<DmsDraftActions caseId="c1" canRecord canCancel={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận lưu chính thức' }));
    expect(fetchMock).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('không thể sửa trực tiếp');
    // Chưa gõ cụm xác nhận thì nút Lưu chính thức bị khóa.
    const save = screen.getByRole('button', { name: 'Lưu chính thức' });
    expect(save).toHaveProperty('disabled', true);
    fireEvent.change(screen.getByLabelText(/Gõ đúng "xac nhan xuat ban"/), {
      target: { value: 'Xac Nhan Xuat Ban' },
    });
    expect(save).toHaveProperty('disabled', false);
    fireEvent.click(save);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/dms/cases/c1/record',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    expect(confirm).not.toHaveBeenCalled();
  });

  it('đóng hộp rồi mở lại thì ô cụm xác nhận trống và nút Lưu chính thức bị khóa lại', async () => {
    okFetch();
    render(<DmsDraftActions caseId="c1" canRecord canCancel={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận lưu chính thức' }));
    await screen.findByRole('dialog');
    fireEvent.change(screen.getByLabelText(/Gõ đúng "xac nhan xuat ban"/), {
      target: { value: 'xac nhan xuat ban' },
    });
    expect(screen.getByRole('button', { name: 'Lưu chính thức' })).toHaveProperty(
      'disabled',
      false,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Quay lại' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận lưu chính thức' }));
    await screen.findByRole('dialog');
    expect((screen.getByLabelText(/Gõ đúng/) as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('button', { name: 'Lưu chính thức' })).toHaveProperty('disabled', true);
  });
});
