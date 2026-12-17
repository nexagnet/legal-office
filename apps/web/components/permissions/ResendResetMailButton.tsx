'use client';

import { useState } from 'react';
import { messageFor } from '../../lib/messages';

/**
 * Admin gửi lại thư đặt mật khẩu tới email của tài khoản (người dùng không tự bấm "Quên mật khẩu" được). Khác "Đặt lại mật khẩu"
 * (Admin tự đặt mật khẩu): ở đây người dùng tự đặt mật khẩu mới qua liên kết trong thư, hạn 30 phút, dùng một lần.
 */
export function ResendResetMailButton({
  userId,
  officeId,
}: {
  readonly userId: string;
  readonly officeId: string;
}) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function send() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/auth/users/${userId}/reset-mail`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ officeId }),
      });
      const json = (await res.json().catch(() => ({}))) as { code?: string };
      setMsg(
        res.ok
          ? { ok: true, text: 'Đã gửi thư đặt mật khẩu tới email của tài khoản.' }
          : { ok: false, text: messageFor(json.code) },
      );
    } catch {
      setMsg({ ok: false, text: 'Không kết nối được máy chủ. Vui lòng thử lại.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" disabled={busy} aria-busy={busy} onClick={() => void send()}>
        Gửi lại thư đặt mật khẩu
      </button>
      {msg ? (
        <span role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'muted' : 'error'}>
          {' '}
          {msg.text}
        </span>
      ) : null}
    </>
  );
}
