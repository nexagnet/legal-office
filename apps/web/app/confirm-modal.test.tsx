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

  const nextFetch = (next: unknown) =>
    vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (url) =>
        String(url).endsWith('/next-number')
          ? ({ ok: true, json: async () => ({ next }) } as Response)
          : ({ ok: true, json: async () => ({}) } as Response),
      );

  it('Vi bằng: hộp xác nhận hiện số vi bằng dự kiến và nhắc số có thể đổi', async () => {
    nextFetch({ book: 'S-02', year: 2026, stt: 40, caseNumber: '040/2026/VB-THV', reuse: false });
    render(<DmsDraftActions caseId="c1" canRecord canCancel={false} domain="vibang" />);
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận lưu chính thức' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog.textContent).toContain('Số vi bằng sẽ ghi: 040/2026/VB-THV'));
    expect(dialog.textContent).toContain('Dòng số 40 của sổ S-02');
    expect(dialog.textContent).toContain('số có thể đổi');
  });

  it.each([
    ['xacminh', 'HĐDV-XM'],
    ['tochuc', 'HĐDV-THA'],
  ])('%s: hiện "Số hồ sơ sẽ ghi"', async (domain, suffix) => {
    nextFetch({ book: 'S-04', year: 2026, stt: 7, caseNumber: `007/2026/${suffix}`, reuse: false });
    render(<DmsDraftActions caseId="c1" canRecord canCancel={false} domain={domain} />);
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận lưu chính thức' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() =>
      expect(dialog.textContent).toContain(`Số hồ sơ sẽ ghi: 007/2026/${suffix}`),
    );
  });

  it('Tống đạt không tự đánh số: không hỏi và không hiện số', async () => {
    const fetchMock = nextFetch({
      book: 'S-01',
      year: 2026,
      stt: 5,
      caseNumber: '005/2026/TĐ-TPL',
    });
    render(<DmsDraftActions caseId="c1" canRecord canCancel={false} domain="tongdat" />);
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận lưu chính thức' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).not.toContain('sẽ ghi');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('không lấy được số thì vẫn lưu được (chỉ không hiện số)', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('down'));
    render(<DmsDraftActions caseId="c1" canRecord canCancel={false} domain="vibang" />);
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận lưu chính thức' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).not.toContain('sẽ ghi');
    expect(screen.getByRole('button', { name: 'Lưu chính thức' })).toBeTruthy();
  });
});
