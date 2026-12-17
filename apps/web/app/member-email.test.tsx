// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemberEmailButton } from '../components/permissions/MemberEmailButton';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = vi.fn();
  HTMLDialogElement.prototype.close = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  refresh.mockClear();
});

const reply = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

describe('MemberEmailButton', () => {
  it('gửi email mới và lý do bằng PUT rồi làm mới trang', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => reply(200, { code: 'ALLOWED' }));
    render(<MemberEmailButton userId="u1" officeId="o1" email="cu@vp.test" />);
    fireEvent.change(screen.getByLabelText('Email mới'), { target: { value: 'moi@vp.test' } });
    fireEvent.change(screen.getByLabelText('Lý do', { selector: 'input' }), {
      target: { value: 'Gõ nhầm lúc tạo' },
    });
    fireEvent.submit(screen.getByLabelText('Email mới').closest('form')!);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(spy.mock.calls[0]![0]).toBe('/api/admin/members/u1/email');
    expect((spy.mock.calls[0]![1] as RequestInit).method).toBe('PUT');
    expect(JSON.parse((spy.mock.calls[0]![1] as RequestInit).body as string)).toEqual({
      officeId: 'o1',
      email: 'moi@vp.test',
      reason: 'Gõ nhầm lúc tạo',
    });
  });

  it('email trùng: hiện câu báo, không làm mới trang', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      reply(409, { code: 'EMAIL_IN_USE', label: null }),
    );
    render(<MemberEmailButton userId="u1" officeId="o1" email="cu@vp.test" />);
    fireEvent.change(screen.getByLabelText('Email mới'), { target: { value: 'a@vp.test' } });
    fireEvent.change(screen.getByLabelText('Lý do', { selector: 'input' }), {
      target: { value: 'x' },
    });
    fireEvent.submit(screen.getByLabelText('Email mới').closest('form')!);
    expect((await screen.findByRole('alert', { hidden: true })).textContent).toContain(
      'Email này đã có tài khoản',
    );
    expect(refresh).not.toHaveBeenCalled();
  });
});
