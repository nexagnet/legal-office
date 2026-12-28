// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ResetMemberPasswordButton } from '../components/permissions/ResetMemberPasswordButton';
import { activityNote, actionLabel } from '../lib/dms-activity';

beforeAll(() => {
  // jsdom chưa có <dialog>.showModal.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Đặt lại mật khẩu cho thành viên', () => {
  it('bắt nhập lý do và gửi kèm cho máy chủ', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(new Response('{}', { status: 200 })));
    render(<ResetMemberPasswordButton userId="u1" email="an@x.vn" />);
    fireEvent.click(screen.getByRole('button', { name: 'Đặt lại mật khẩu' }));
    const reason = screen.getByLabelText('Lý do') as HTMLTextAreaElement;
    expect(reason.required).toBe(true);
    fireEvent.change(screen.getByLabelText(/Mật khẩu tạm/), {
      target: { value: 'Mat-khau-tam-9x' },
    });
    fireEvent.change(reason, { target: { value: 'Quên mật khẩu' } });
    fireEvent.submit(reason.closest('form')!);
    expect((await screen.findByRole('status')).textContent).toContain('Đã đặt lại mật khẩu');
    expect(JSON.parse((spy.mock.calls[0]![1] as RequestInit).body as string)).toEqual({
      email: 'an@x.vn',
      password: 'Mat-khau-tam-9x',
      reason: 'Quên mật khẩu',
    });
  });

  it('Lịch sử hoạt động nói rõ việc và lý do', () => {
    expect(actionLabel('auth.set_password')).toBe('Đặt lại mật khẩu cho tài khoản');
    expect(activityNote({ action: 'auth.set_password', detail: { reason: 'Quên' } })).toBe(
      'Lý do: Quên',
    );
  });
});
