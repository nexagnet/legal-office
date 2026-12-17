'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { DmsThvAssignee, DmsThvOption } from '../lib/dms';
import { failureText, responseText, timedFetch } from '../lib/client-fetch';
import { Button } from './ui/button';
import { ConfirmModal } from './ui/confirm-modal';
import { thvOptionText } from './ThvSelect';
import { Select } from './ui/field';

/**
 * Một dòng nhỏ trong mục A của hồ sơ: THV phụ trách và tình trạng quyền. Bản nháp đổi THV ngay trong ô cột THV của sổ; hồ sơ đã
 * ghi sổ chỉ Admin đổi, kèm lý do (nút "Đổi THV"). Cảnh báo đỏ khi THV không còn hợp lệ (thẻ hết hạn, nghỉ việc, khóa).
 */
export function DmsThvAssigneePanel({
  caseId,
  assignee,
  recorded,
  isAdmin,
  isMe,
  options,
}: {
  readonly caseId: string;
  readonly assignee: DmsThvAssignee | null;
  readonly recorded: boolean;
  readonly isAdmin: boolean;
  /** Người đang xem chính là THV phụ trách. */
  readonly isMe: boolean;
  readonly options: readonly DmsThvOption[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!assignee && !(recorded && isAdmin)) return null;
  const canChange = recorded && isAdmin;

  async function change(reason: string) {
    if (!pick) return setError('Chọn thừa hành viên.');
    setBusy(true);
    setError(null);
    try {
      const res = await timedFetch(`/api/dms/cases/${caseId}/thv-assignee`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ thvUserId: pick, ack: true, reason }),
      });
      const json = (await res.json().catch(() => ({}))) as { code?: string };
      if (!res.ok) return setError(responseText(res.status, json.code));
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(failureText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]"
      aria-label="THV phụ trách"
    >
      <span className="font-semibold">THV phụ trách:</span>
      {assignee ? (
        <>
          <span>{isMe ? 'Bạn' : (assignee.thvLabel ?? 'Chưa rõ')}</span>
          <span
            className={`rounded-full px-2 py-0.5 text-[12px] font-semibold ${
              assignee.status === 'ACTIVE'
                ? 'bg-[#e3f3e8] text-[#1d6b3a]'
                : 'bg-[#fdf0d5] text-[#5a3d00]'
            }`}
          >
            {assignee.status === 'ACTIVE' ? 'Đang có quyền' : 'Chờ Admin cấp'}
          </span>
        </>
      ) : (
        <span className="text-muted">Chưa gắn</span>
      )}
      {assignee && !assignee.valid ? (
        <span role="alert" className="font-semibold text-[#b3261e]">
          Thẻ THV hết hạn hoặc tài khoản không còn hiệu lực.
          {isAdmin ? (
            <>
              {' '}
              <Link href="/quan-tri/gan-thv">Chuyển THV khác</Link>
            </>
          ) : (
            ' Nhờ Admin chuyển sang THV khác.'
          )}
        </span>
      ) : null}
      {canChange ? (
        <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
          Đổi THV
        </Button>
      ) : null}
      {canChange ? (
        <ConfirmModal
          open={open}
          onOpenChange={setOpen}
          title="Đổi THV phụ trách hồ sơ đã ghi sổ"
          description="THV cũ mất quyền ngay. Nội dung hồ sơ đã ghi sổ không đổi."
          confirmLabel="Đổi THV"
          reasonLabel="Lý do đổi (bắt buộc)"
          busy={busy}
          onConfirm={(reason) => void change(reason)}
        >
          <label className="grid gap-1 text-sm font-medium">
            Thừa hành viên mới
            <Select value={pick} onChange={(e) => setPick(e.target.value)}>
              <option value="">— Chọn —</option>
              {options
                .filter((o) => o.userId !== assignee?.thvUserId)
                .map((o) => (
                  <option key={o.userId} value={o.userId}>
                    {thvOptionText(o)}
                  </option>
                ))}
            </Select>
          </label>
          {error ? <p role="alert">{error}</p> : null}
        </ConfirmModal>
      ) : null}
    </div>
  );
}
