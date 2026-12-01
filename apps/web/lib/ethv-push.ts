import { readExtMessage, sendToExtension } from './ethv-bridge';

export const PUSH_REASONS: Record<string, string> = {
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

export type PushOutcome = { readonly ok: true } | { readonly ok: false; readonly message: string };

/** Chuyển phiếu cho tiện ích qua cầu nối cùng origin và chờ kết quả (tối đa 5 giây). */
export function pushTicketToExtension(ticket: string, actorId: string): Promise<PushOutcome> {
  return new Promise<PushOutcome>((resolve) => {
    const finish = (o: PushOutcome) => {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      resolve(o);
    };
    const onMessage = (ev: MessageEvent) => {
      const d = readExtMessage(ev, window, window.location.origin);
      if (!d || d.type !== 'PUSH_RESULT') return;
      if (d.ok === true) return finish({ ok: true });
      const reason = typeof d.reason === 'string' ? d.reason : '';
      finish({
        ok: false,
        message: PUSH_REASONS[reason] ?? `Tiện ích từ chối phiếu (${reason || 'không rõ lý do'}).`,
      });
    };
    const timer = setTimeout(
      () => finish({ ok: false, message: 'Tiện ích không trả lời. Tải lại trang rồi thử lại.' }),
      5000,
    );
    window.addEventListener('message', onMessage);
    sendToExtension({ type: 'PUSH', ticket, actorId });
  });
}
