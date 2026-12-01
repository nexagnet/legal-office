'use client';

import { useEffect, useRef, useState } from 'react';
import { readExtMessage, sendToExtension } from '../lib/ethv-bridge';
import { messageFor } from '../lib/messages';

const PUSH_REASONS: Record<string, string> = {
  NOT_CONFIGURED:
    'Tiện ích chưa được cấu hình. Nhờ quản trị cấu hình ở trang tùy chọn của tiện ích.',
  FORBIDDEN: 'Tiện ích chưa được cấp quyền cho địa chỉ Legal Office này.',
  TENANT_MISMATCH: 'Tiện ích đang cấu hình cho văn phòng khác.',
  ACTOR_MISMATCH: 'Phiếu không phải của tài khoản đang đăng nhập.',
  EXTENSION_TOO_OLD: 'Cần cập nhật tiện ích lên bản mới hơn.',
  EXPIRED: 'Phiếu đã hết hạn. Bấm đẩy lại.',
  SIGNATURE: 'Khóa trong tiện ích không khớp máy chủ. Nhờ quản trị cấu hình lại khóa công khai.',
  KEY: 'Khóa trong tiện ích không khớp máy chủ. Nhờ quản trị cấu hình lại khóa công khai.',
  FORMAT: 'Tiện ích không đọc được phiếu. Cập nhật tiện ích hoặc báo quản trị.',
  HASH_MISMATCH: 'Phiếu không hợp lệ. Bấm đẩy lại.',
  NOT_YET_VALID: 'Đồng hồ máy tính lệch so với máy chủ. Chỉnh lại giờ máy.',
};

type Phase = 'checking' | 'absent' | 'idle' | 'working' | 'pushed' | 'error';

/**
 * Nút "Đẩy sang eTHV": xin phiếu có chữ ký từ máy chủ rồi chuyển cho tiện ích trình duyệt. Chỉ hiện khi phát hiện tiện ích.
 * Việc điền form và bấm Gửi do nhân viên làm trên eTHV; trang này phải giữ mở để tiện ích nhờ bắt đầu/hoàn tất.
 */
export function DmsEthvPushButton({
  caseId,
  userId,
}: {
  readonly caseId: string;
  readonly userId: string;
}) {
  const [phase, setPhase] = useState<Phase>('checking');
  const [message, setMessage] = useState<string | null>(null);
  const waiter = useRef<((m: Record<string, unknown>) => void) | null>(null);

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const d = readExtMessage(ev, window, window.location.origin);
      if (!d) return;
      if (d.type === 'READY') setPhase((p) => (p === 'checking' || p === 'absent' ? 'idle' : p));
      if (d.type === 'PUSH_RESULT') waiter.current?.(d);
    };
    window.addEventListener('message', onMessage);
    sendToExtension({ type: 'PING' });
    const t = setTimeout(() => setPhase((p) => (p === 'checking' ? 'absent' : p)), 1500);
    return () => {
      window.removeEventListener('message', onMessage);
      clearTimeout(t);
    };
  }, []);

  async function push() {
    setPhase('working');
    setMessage(null);
    try {
      const res = await fetch(`/api/dms/cases/${encodeURIComponent(caseId)}/ethv-tickets`, {
        method: 'POST',
      });
      const body = (await res.json().catch(() => ({}))) as { ticket?: string; code?: string };
      if (!res.ok || !body.ticket) {
        setPhase('error');
        return setMessage(messageFor(body.code));
      }
      const result = await new Promise<Record<string, unknown>>((resolve) => {
        const timer = setTimeout(() => resolve({ ok: false, reason: 'TIMEOUT' }), 5000);
        waiter.current = (m) => {
          clearTimeout(timer);
          resolve(m);
        };
        sendToExtension({ type: 'PUSH', ticket: body.ticket, actorId: userId });
      });
      waiter.current = null;
      if (result.ok === true) {
        setPhase('pushed');
        return setMessage(
          'Đã chuyển phiếu cho tiện ích (hiệu lực 10 phút). Mở form "Khai báo Vi bằng" trên eTHV trong cùng trình duyệt rồi bấm "Điền sẵn vào form". Giữ trang này mở.',
        );
      }
      setPhase('error');
      const reason = typeof result.reason === 'string' ? result.reason : '';
      setMessage(
        reason === 'TIMEOUT'
          ? 'Tiện ích không trả lời. Tải lại trang rồi thử lại.'
          : (PUSH_REASONS[reason] ?? `Tiện ích từ chối phiếu (${reason || 'không rõ lý do'}).`),
      );
    } catch {
      setPhase('error');
      setMessage('Không kết nối được máy chủ. Vui lòng thử lại.');
    }
  }

  if (phase === 'checking') return null;
  if (phase === 'absent')
    return (
      <p className="m-0 mt-4 text-sm text-muted">
        Chưa phát hiện tiện ích trình duyệt &quot;Legal Office: điền sẵn eTHV&quot;. Nếu đã cài, tải
        lại trang. Nếu chưa, dùng nút sao chép từng ô ở trên.
      </p>
    );
  return (
    <div className="mt-4">
      <button
        type="button"
        className="primary"
        disabled={phase === 'working'}
        onClick={() => void push()}
      >
        {phase === 'working' ? 'Đang chuẩn bị…' : 'Đẩy sang eTHV'}
      </button>
      {message ? (
        <p
          role={phase === 'error' ? 'alert' : 'status'}
          className={`m-0 mt-2 text-sm ${phase === 'error' ? 'text-[#7a1f1f]' : 'text-ink'}`}
        >
          {message}
        </p>
      ) : null}
    </div>
  );
}
