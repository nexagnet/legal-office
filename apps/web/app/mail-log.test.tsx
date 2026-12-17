// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MailRetryButton } from '../components/MailRetryButton';
import { ResendResetMailButton } from '../components/permissions/ResendResetMailButton';
import { mailErrorText } from '../lib/mail-log-view';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  refresh.mockClear();
});

const reply = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

describe('Nhật ký thư', () => {
  it('"Gửi lại" gọi API xếp lại thư rồi làm mới trang', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => reply(200, { code: 'MAIL_REQUEUED' }));
    render(<MailRetryButton officeId="o1" id="m1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Gửi lại' }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(spy.mock.calls[0]![0]).toBe('/api/office/mail-log/retry');
    expect(JSON.parse((spy.mock.calls[0]![1] as RequestInit).body as string)).toEqual({
      officeId: 'o1',
      id: 'm1',
    });
  });

  it('lý do bỏ qua / lỗi đổi thành câu tiếng Việt, không lộ mã thô', () => {
    expect(mailErrorText('SKIPPED', 'NO_SMTP')).toContain('SMTP');
    expect(mailErrorText('SKIPPED', 'NO_EMAIL')).toContain('email');
    expect(mailErrorText('SKIPPED', 'DIGESTED')).toContain('tóm tắt');
    expect(mailErrorText('SENT', null)).toBe('');
  });
});

describe('ResendResetMailButton', () => {
  it('gửi được thì báo đã gửi', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => reply(200, { code: 'RESET_MAIL_SENT' }));
    render(<ResendResetMailButton userId="u1" officeId="o1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Gửi lại thư đặt mật khẩu' }));
    expect((await screen.findByRole('status')).textContent).toContain('Đã gửi thư đặt mật khẩu');
    expect(spy.mock.calls[0]![0]).toBe('/api/auth/users/u1/reset-mail');
  });

  it('chưa cấu hình SMTP thì nói rõ vì sao chưa gửi', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      reply(409, { code: 'NO_SMTP', label: null }),
    );
    render(<ResendResetMailButton userId="u1" officeId="o1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Gửi lại thư đặt mật khẩu' }));
    expect((await screen.findByRole('alert')).textContent).toContain('chưa cấu hình gửi thư');
  });
});
