'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { postJson } from '../../lib/post-json';
import { permissionMessage } from '../../lib/permission-model';

/**
 * Xóa tài khoản = cho nghỉ việc (xóa mềm) / khôi phục. Chặn đăng nhập và mọi quyền ngay, kể cả phiên đang mở.
 * Không xóa dữ liệu: hồ sơ, tài liệu và nhật ký do người này tạo vẫn còn và vẫn hiện đúng tên (dữ liệu đã lưu là bất biến).
 */
export function MemberOffboardButton({
  userId,
  officeId,
  offboarded,
}: {
  readonly userId: string;
  readonly officeId: string;
  readonly offboarded: boolean;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const verb = offboarded ? 'Khôi phục tài khoản' : 'Xóa tài khoản';

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const reason = String(new FormData(e.currentTarget).get('reason') ?? '').trim();
    setBusy(true);
    setError(null);
    try {
      const r = await postJson(`/admin/members/${userId}/offboarding`, {
        officeId,
        offboarded: !offboarded,
        reason,
      });
      if (!r.ok) return setError(permissionMessage(r.code));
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
        className={offboarded ? undefined : 'danger-outline'}
        onClick={() => {
          setError(null);
          dialog.current?.showModal();
        }}
      >
        {verb}
      </button>
      <dialog ref={dialog} className="branch-dialog" aria-labelledby={`offboard-${userId}`}>
        <form className="form" onSubmit={submit}>
          <h2 id={`offboard-${userId}`}>{offboarded ? verb : 'Xóa tài khoản (nghỉ việc)'}</h2>
          <p className="muted">
            {offboarded
              ? 'Người này đăng nhập lại được và có lại quyền theo các nhóm quyền hiện có.'
              : 'Chặn đăng nhập và mọi quyền ngay lập tức, kể cả khi người này đang đăng nhập. Hồ sơ, tài liệu và nhật ký do người này tạo vẫn được giữ nguyên, không mất. Người này ẩn khỏi danh sách đang hoạt động; Admin vẫn khôi phục được.'}
          </p>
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
              {verb}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
