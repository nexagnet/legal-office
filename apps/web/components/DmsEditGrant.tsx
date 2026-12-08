'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { DmsEditGrant } from '../lib/dms';
import { messageFor } from '../lib/messages';
import { Avatar } from './ui/avatar';
import { Button } from './ui/button';
import { Modal } from './ui/dialog';
import { Select, Textarea } from './ui/field';

const TIME = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  hour: '2-digit',
  minute: '2-digit',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
const when = (iso: string | null): string => (iso ? TIME.format(new Date(iso)) : '');

/** Câu mô tả ngắn một yêu cầu sửa tạm thời, dùng làm chú thích avatar và thông báo. */
export function editGrantText(g: DmsEditGrant): string {
  const who = g.requested_by_name ?? 'Một nhân viên';
  return g.status === 'PENDING'
    ? `${who} xin sửa tạm thời, chờ Admin duyệt`
    : `${who} được sửa tạm thời đến ${when(g.expires_at)}`;
}

/**
 * Nhãn nhỏ dưới mã hồ sơ ở cột "STT · Mã hồ sơ" của danh sách: "Chờ duyệt sửa" (viền nét đứt) hoặc "Đang được sửa" (nền xanh),
 * kèm avatar người xin. Bấm vào mở hồ sơ, nơi Admin duyệt hoặc người xin kết thúc.
 */
export function EditGrantBadge({
  grant,
  href,
}: {
  readonly grant: DmsEditGrant;
  readonly href: string;
}) {
  const text = editGrantText(grant);
  const pending = grant.status === 'PENDING';
  return (
    <Link
      href={href}
      className="dms-grant-chip"
      data-state={pending ? 'pending' : 'active'}
      title={text}
      aria-label={text}
    >
      <Avatar
        name={grant.requested_by_name ?? ''}
        id={grant.requested_by}
        size="sm"
        className="size-5 text-[9px]"
      />
      {pending ? 'Chờ duyệt sửa' : 'Đang được sửa'}
    </Link>
  );
}

type Post = (path: string, body?: unknown) => Promise<boolean>;

function usePost() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const post: Post = async (path, body) => {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as { code?: string };
      if (!res.ok) {
        setError(messageFor(json.code));
        return false;
      }
      router.refresh();
      return true;
    } catch {
      setError('Không kết nối được máy chủ. Vui lòng thử lại.');
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { post, busy, error, setError };
}

/** Nút "Xin sửa tạm thời" cho nhân viên: nhập lý do rồi gửi Admin. */
export function DmsEditGrantRequest({ caseId }: { readonly caseId: string }) {
  const [open, setOpen] = useState(false);
  const { post, busy, error, setError } = usePost();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const reason = String(new FormData(e.currentTarget).get('reason') ?? '').trim();
    if (!reason) return setError('Cần nhập lý do xin sửa.');
    if (await post(`/api/dms/cases/${caseId}/edit-grants`, { reason })) setOpen(false);
  }
  return (
    <>
      <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
        Xin sửa tạm thời
      </Button>
      <Modal
        open={open}
        onOpenChange={setOpen}
        title="Xin sửa tạm thời"
        description="Hồ sơ đã ghi sổ không sửa trực tiếp được. Gửi lý do để Admin duyệt; được duyệt thì bạn sửa được trong thời hạn Admin chọn, mỗi lần sửa lưu thành phiên bản mới."
      >
        <form onSubmit={submit} className="grid gap-3" aria-label="Xin sửa tạm thời">
          <label className="grid gap-1 text-[13px] font-semibold">
            Lý do cần sửa
            <Textarea name="reason" required maxLength={1000} rows={3} />
          </label>
          {error ? <p role="alert">{error}</p> : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Hủy
            </Button>
            <Button type="submit" loading={busy}>
              Gửi yêu cầu
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

const HOURS = [
  [2, '2 giờ'],
  [8, '8 giờ'],
  [24, '1 ngày'],
  [72, '3 ngày'],
] as const;

/**
 * Khung ở trang chi tiết hồ sơ đã ghi sổ khi có yêu cầu sửa tạm thời đang mở.
 * Admin: duyệt (chọn thời hạn) hoặc từ chối yêu cầu chờ; thu hồi quyền đang có. Người xin: rút yêu cầu chờ, kết thúc quyền đang có.
 * Người khác chỉ đọc. Quyền do máy chủ kiểm lại.
 */
export function DmsEditGrantPanel({
  grant,
  isAdmin,
  mine,
}: {
  readonly grant: DmsEditGrant;
  readonly isAdmin: boolean;
  readonly mine: boolean;
}) {
  const { post, busy, error } = usePost();
  const [hours, setHours] = useState(24);
  const pending = grant.status === 'PENDING';
  const decide = (approve: boolean) =>
    post(
      `/api/dms/edit-grants/${grant.grant_id}/decision`,
      approve ? { approve, hours } : { approve },
    );
  const end = () => post(`/api/dms/edit-grants/${grant.grant_id}/end`);
  return (
    <section
      aria-label="Quyền sửa tạm thời"
      className="dms-grant-panel mb-4 rounded-xl px-4 py-3 text-[13px]"
      data-state={pending ? 'pending' : 'active'}
    >
      {/* Chữ ở trên, nút ở dưới: lý do dài không còn bị hàng nút ép thành cột hẹp. */}
      <div className="flex items-start gap-3">
        <Avatar name={grant.requested_by_name ?? ''} id={grant.requested_by} size="md" />
        <div className="grid min-w-0 flex-1 gap-2">
          <p className="m-0 break-words">
            <strong>{editGrantText(grant)}.</strong>
            <br />
            <span className="text-muted">
              Lý do: {grant.reason} · gửi lúc {when(grant.requested_at)}
            </span>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {pending && isAdmin ? (
              <>
                <label className="flex items-center gap-2 text-[13px] whitespace-nowrap">
                  Cho sửa trong
                  <Select
                    className="w-auto"
                    value={hours}
                    onChange={(e) => setHours(Number(e.target.value))}
                    aria-label="Thời hạn cho sửa"
                  >
                    {HOURS.map(([h, label]) => (
                      <option key={h} value={h}>
                        {label}
                      </option>
                    ))}
                  </Select>
                </label>
                <Button type="button" loading={busy} onClick={() => void decide(true)}>
                  Duyệt
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  loading={busy}
                  onClick={() => void decide(false)}
                >
                  Từ chối
                </Button>
              </>
            ) : null}
            {pending && !isAdmin && mine ? (
              <Button type="button" variant="secondary" loading={busy} onClick={() => void end()}>
                Rút yêu cầu
              </Button>
            ) : null}
            {!pending && (isAdmin || mine) ? (
              <Button type="button" variant="secondary" loading={busy} onClick={() => void end()}>
                {isAdmin && !mine ? 'Thu hồi quyền sửa' : 'Kết thúc sửa'}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
      {error ? (
        <p role="alert" className="m-0 mt-2">
          {error}
        </p>
      ) : null}
    </section>
  );
}
