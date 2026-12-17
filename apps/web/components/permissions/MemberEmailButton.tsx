'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { permissionMessage } from '../../lib/permission-model';

/**
 * Admin sửa email đăng nhập của một tài khoản. Máy chủ kiểm định dạng và không trùng, ghi nhật ký (từ ... sang ...), thu hồi phiên cũ,
 * gửi thư báo vào địa chỉ cũ và hướng dẫn vào địa chỉ mới. Không áp dụng cho chính mình (tránh tự khóa mình ra ngoài).
 */
export function MemberEmailButton({
  userId,
  officeId,
  email,
}: {
  readonly userId: string;
  readonly officeId: string;
  readonly email: string;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const next = String(f.get('email') ?? '').trim();
    const reason = String(f.get('reason') ?? '').trim();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/members/${userId}/email`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ officeId, email: next, reason }),
      });
      const json = (await res.json().catch(() => ({}))) as { code?: string };
      if (!res.ok) return setError(permissionMessage(json.code));
      dialog.current?.close();
      router.refresh();
    } catch {
      setError('Không kết nối được máy chủ. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setError(null);
          dialog.current?.showModal();
        }}
      >
        Sửa email
      </button>
      <dialog ref={dialog} className="branch-dialog" aria-labelledby={`email-${userId}`}>
        <form className="form" onSubmit={submit}>
          <h2 id={`email-${userId}`}>Sửa email đăng nhập</h2>
          <p className="muted">
            Người này đăng nhập bằng email mới từ giờ, phiên đang mở bị đăng xuất. Thư báo gửi tới
            địa chỉ cũ và địa chỉ mới; mật khẩu giữ nguyên (quên thì đặt lại qua "Quên mật khẩu").
          </p>
          <label>
            Email hiện tại
            <input value={email} readOnly tabIndex={-1} />
          </label>
          <label>
            Email mới
            <input name="email" type="email" required maxLength={254} autoComplete="off" />
          </label>
          <label>
            Lý do
            <input name="reason" required maxLength={1000} autoComplete="off" />
          </label>
          <p role="alert" className="error" hidden={!error}>
            {error}
          </p>
          <div className="admin-toolbar">
            <button type="button" onClick={() => dialog.current?.close()}>
              Hủy
            </button>
            <button type="submit" className="primary" disabled={busy} aria-busy={busy}>
              Đổi email
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
