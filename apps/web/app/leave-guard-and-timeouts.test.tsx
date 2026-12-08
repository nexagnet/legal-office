// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DmsAttributesForm } from '../components/DmsAttributesForm';
import { LeaveGuard } from '../components/LeaveGuard';
import { NewDmsCasePage } from '../components/NewDmsCasePage';
import { clearAllDirty } from '../lib/draft-dirty';
import { SESSION_ERROR, TIMEOUT_ERROR, timedFetch } from '../lib/client-fetch';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));

afterEach(() => {
  cleanup();
  clearAllDirty();
  vi.restoreAllMocks();
  push.mockClear();
});

const COLUMNS = [{ no: 2, heading: 'Người yêu cầu', key: 'nguoi_yeu_cau' }] as const;

function Page() {
  return (
    <>
      <LeaveGuard />
      <a href="/tong-quan">Tổng quan</a>
      <NewDmsCasePage
        officeId="o1"
        domainCode="vibang"
        domainLabel="Vi bằng"
        bookCode="S-02"
        columns={COLUMNS}
        createdOn="03/11/2026"
        cancelHref="/dms/vi-bang"
        redirectBase="/dms/vi-bang"
      />
    </>
  );
}

const quietFetch = () =>
  vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(new Response(JSON.stringify({ rows: [] }), { status: 200 }));

describe('hỏi lại khi bấm menu lúc đang nhập dở', () => {
  it('chưa nhập gì thì đi thẳng, không hỏi', () => {
    quietFetch();
    render(<Page />);
    const ev = fireEvent.click(screen.getByText('Tổng quan'));
    expect(ev).toBe(true); // không bị chặn
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('đã nhập mà bấm liên kết: chặn và hỏi; Quay lại thì ở lại, đồng ý thì đi', async () => {
    quietFetch();
    render(<Page />);
    fireEvent.change(screen.getByLabelText('Tên hồ sơ'), { target: { value: 'A' } });
    const notPrevented = fireEvent.click(screen.getByText('Tổng quan'));
    expect(notPrevented).toBe(false);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('chưa lưu');
    fireEvent.click(screen.getByRole('button', { name: 'Quay lại' }));
    expect(push).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Tổng quan'));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Rời trang, bỏ nội dung' }));
    expect(push).toHaveBeenCalledWith('/tong-quan');
    // Sau khi đã chọn rời: không hỏi lại.
    expect(fireEvent.click(screen.getByText('Tổng quan'))).toBe(true);
  });
});

describe('lưu bản nháp: hết phiên và máy chủ treo', () => {
  const form = () =>
    render(
      <DmsAttributesForm
        url="/api/dms/cases/c1/draft"
        columns={COLUMNS}
        current={{}}
        fixed={{ title: 'HS' }}
        legend="Nội dung vào sổ S-02"
      />,
    );

  it('401: nói rõ phải đăng nhập lại', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 401 }));
    form();
    fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));
    expect((await screen.findByRole('alert')).textContent).toBe(SESSION_ERROR);
  });

  it('máy chủ treo quá hạn: báo chưa rõ đã lưu chưa, nút hết quay', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new DOMException('t', 'TimeoutError'));
    form();
    fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));
    expect((await screen.findByRole('alert')).textContent).toBe(TIMEOUT_ERROR);
    const btn = screen.getByRole('button', { name: 'Lưu nháp' }) as HTMLButtonElement;
    await waitFor(() => expect(btn.disabled).toBe(false));
  });
});

describe('timedFetch', () => {
  it('hủy yêu cầu khi quá hạn chờ', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_u, init) =>
        new Promise((_res, rej) => {
          (init!.signal as AbortSignal).addEventListener('abort', () =>
            rej((init!.signal as AbortSignal).reason),
          );
        }),
    );
    await act(async () => {
      await expect(timedFetch('/x', {}, 20)).rejects.toMatchObject({ name: 'TimeoutError' });
    });
  });
});
