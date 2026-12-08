'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BATCH_STATUS_LABEL,
  BLOCK_REASON_LABEL,
  EVENT_LABEL,
  ITEM_STATUS_LABEL,
  batchNeedsAttention,
  type EthvBatchDetail,
} from '../lib/ethv-batch';
import { pushTicketToExtension } from '../lib/ethv-push';
import { messageFor } from '../lib/messages';
import { postJson } from '../lib/post-json';

const fmt = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Ho_Chi_Minh',
});

type Control = 'PAUSE' | 'RESUME' | 'STOP' | 'REVIEW';
const CONTROL_LABEL: Record<Control, string> = {
  PAUSE: 'Tạm dừng',
  RESUME: 'Tiếp tục',
  STOP: 'Dừng hẳn',
  REVIEW: 'Xác nhận đã xem các hồ sơ cần xem lại',
};

/**
 * Chạy một lô đã duyệt: phát phiếu cho hồ sơ kế tiếp rồi đẩy sang tiện ích; nhân viên điền sẵn và tự bấm Gửi trên eTHV.
 * Trang này phải giữ mở để tiện ích nhờ bắt đầu/hoàn tất. Mọi kiểm tra (đúng hồ sơ kế tiếp, hạn mức, nội dung chưa đổi) do máy chủ làm.
 */
export function EthvBatchRunner({
  initial,
  userId,
  isAdmin,
}: {
  readonly initial: EthvBatchDetail;
  readonly userId: string;
  readonly isAdmin: boolean;
}) {
  const [detail, setDetail] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [auto, setAuto] = useState(false);
  const [reason, setReason] = useState('');
  const doneAtPush = useRef(initial.batch.done);
  const busyRef = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/dms/ethv/batches/${encodeURIComponent(initial.batch.id)}`, {
        cache: 'no-store',
      });
      if (res.ok) setDetail((await res.json()) as EthvBatchDetail);
    } catch {
      /* lần sau thử lại */
    }
  }, [initial.batch.id]);

  const advance = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/dms/ethv/batches/${encodeURIComponent(initial.batch.id)}/next`,
        {
          method: 'POST',
        },
      );
      const body = (await res.json().catch(() => ({}))) as {
        ticket?: string;
        code?: string;
        seq?: number;
        total?: number;
      };
      if (!res.ok || !body.ticket) {
        setAuto(false);
        setMessage({ text: messageFor(body.code), error: true });
        return;
      }
      const pushed = await pushTicketToExtension(body.ticket, userId);
      if (pushed.ok) {
        setMessage({
          text: `Đã chuyển hồ sơ ${body.seq ?? ''}/${body.total ?? ''} cho tiện ích (phiếu hiệu lực 10 phút). Mở form "Khai báo Vi bằng" trên eTHV, bấm "Điền sẵn vào form", kiểm lại rồi tự bấm Gửi. Giữ trang này mở.`,
          error: false,
        });
      } else {
        setAuto(false);
        setMessage({ text: pushed.message, error: true });
      }
    } catch {
      setAuto(false);
      setMessage({ text: 'Không kết nối được máy chủ. Vui lòng thử lại.', error: true });
    } finally {
      busyRef.current = false;
      setBusy(false);
      await refresh();
      setDetail((d) => {
        doneAtPush.current = d.batch.done;
        return d;
      });
    }
  }, [initial.batch.id, refresh, userId]);

  // Cập nhật định kỳ để thấy tiến độ và cảnh báo.
  useEffect(() => {
    const t = setInterval(() => void refresh(), 4000);
    return () => clearInterval(t);
  }, [refresh]);

  // Tự phát hồ sơ kế tiếp: chỉ khi hồ sơ vừa rồi đã xong (số hồ sơ xong tăng) và không còn hồ sơ đang làm dở.
  useEffect(() => {
    if (!auto || busy) return;
    const b = detail.batch;
    const active = detail.items.some((i) => i.status === 'IN_PROGRESS' || i.status === 'ISSUED');
    if (b.status === 'RUNNING' && !active && detail.nextSeq !== null && b.done > doneAtPush.current)
      void advance();
  }, [auto, busy, detail, advance]);

  async function control(action: Control) {
    setBusy(true);
    setMessage(null);
    try {
      const r = await postJson(
        `/dms/ethv/batches/${encodeURIComponent(initial.batch.id)}/control`,
        {
          action,
          reason,
        },
      );
      if (r.ok) {
        setReason('');
        setMessage({ text: `${CONTROL_LABEL[action]}: đã ghi nhận.`, error: false });
        await refresh();
      } else setMessage({ text: messageFor(r.code), error: true });
    } catch {
      setMessage({ text: 'Không kết nối được máy chủ. Vui lòng thử lại.', error: true });
    } finally {
      setBusy(false);
    }
  }

  const b = detail.batch;
  const attention = batchNeedsAttention(b.status);
  const canRun = b.status === 'RUNNING' && detail.nextSeq !== null;
  const stop = b.status === 'STOPPED' || b.status === 'FINISHED';
  return (
    <div>
      <div
        role={attention ? 'alert' : 'status'}
        className={`mb-4 rounded-2xl p-4 text-sm ${attention ? 'bg-[#fdecec] text-[#7a1f1f]' : 'bg-surface'}`}
      >
        <strong>{BATCH_STATUS_LABEL[b.status]}</strong> · {b.done}/{b.total} hồ sơ đã khai báo
        {b.needsReview > 0 ? <> · {b.needsReview} cần xem lại</> : null}
        {b.status === 'SWITCHED_OFF' ? <> · công tắc văn phòng đang tắt</> : null}
        {detail.blocker === 'ITEM_IN_PROGRESS' ? <> · có hồ sơ đang khai báo dở</> : null}
      </div>

      {!stop ? (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            className="primary"
            disabled={busy || !canRun}
            onClick={() => void advance()}
          >
            {busy ? 'Đang chuẩn bị…' : 'Phát hồ sơ kế tiếp và đẩy sang eTHV'}
          </button>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
            Tự phát hồ sơ kế tiếp khi hồ sơ trước đã xong
          </label>
        </div>
      ) : null}
      {message ? (
        <p
          role={message.error ? 'alert' : 'status'}
          className={`m-0 mb-4 text-sm ${message.error ? 'text-[#7a1f1f]' : 'text-ink'}`}
        >
          {message.text}
        </p>
      ) : null}

      <table className="mb-6 w-full text-sm">
        <thead>
          <tr className="text-left text-muted">
            <th className="py-1">Thứ tự</th>
            <th>Số hồ sơ</th>
            <th>Trạng thái</th>
            <th>Số lần phát phiếu</th>
          </tr>
        </thead>
        <tbody>
          {detail.items.map((i) => (
            <tr key={i.caseId} className="border-t border-line">
              <td className="py-1">{i.seq}</td>
              <td>
                {i.visible && i.caseNumber ? (
                  <a href={`/dms/vi-bang/${i.caseId}?tab=ethv`}>{i.caseNumber}</a>
                ) : (
                  '(không có quyền xem)'
                )}
              </td>
              <td className={i.status === 'NEEDS_REVIEW' ? 'text-[#7a1f1f]' : undefined}>
                {ITEM_STATUS_LABEL[i.status]}
              </td>
              <td>{i.attempts}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {isAdmin && !stop ? (
        <div className="mb-6 rounded-2xl bg-surface p-4">
          <h2 className="m-0 mb-2 text-base">Điều khiển lô (Admin)</h2>
          <label className="block text-sm">
            Lý do (bắt buộc, ghi vào nhật ký)
            <input
              className="mt-1 block w-full"
              value={reason}
              maxLength={1000}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <div className="mt-3 flex flex-wrap gap-2">
            {(['PAUSE', 'RESUME', 'REVIEW', 'STOP'] as const).map((a) => (
              <button
                key={a}
                type="button"
                disabled={busy || reason.trim() === ''}
                onClick={() => void control(a)}
              >
                {CONTROL_LABEL[a]}
              </button>
            ))}
          </div>
          <p className="m-0 mt-2 text-xs text-muted">
            Dừng hẳn không hoàn lại được; hồ sơ chưa khai báo sẽ vào lô mới. Xác nhận đã xem nghĩa
            là bạn đã đối chiếu trên eTHV (hồ sơ lệch, không rõ đã gửi hay chưa, hoặc nội dung đã
            đổi) và cho hồ sơ đó rời lô.
          </p>
        </div>
      ) : null}

      <h2 className="m-0 mb-2 text-base">Nhật ký lô</h2>
      <ul className="m-0 list-none p-0 text-sm">
        {detail.events.map((e) => (
          <li key={e.id} className="border-t border-line py-1">
            {fmt.format(new Date(e.at))} · {EVENT_LABEL[e.event] ?? e.event}
            {e.detail?.reason ? ` · ${BLOCK_REASON_LABEL[e.detail.reason] ?? e.detail.reason}` : ''}
          </li>
        ))}
      </ul>
    </div>
  );
}
