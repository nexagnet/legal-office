/** Kiểu và nhãn cho trang Nhật ký thư (không import mô-đun chỉ chạy ở máy chủ để dùng được trong component client). */
export type MailStatus = 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED';

export interface MailLogItem {
  readonly id: string;
  readonly createdAt: string;
  readonly sentAt: string | null;
  readonly status: MailStatus;
  readonly mailClass: 'security' | 'work';
  readonly kind: string;
  readonly subject: string;
  readonly attempts: number;
  readonly lastError: string | null;
  readonly userId?: string;
  readonly userLabel: string;
  readonly otherAddress: boolean;
}

export interface MailLog {
  readonly stats: readonly { readonly status: MailStatus; readonly count: number }[];
  readonly missingEmail: readonly { readonly userId: string; readonly label: string }[];
  readonly items: readonly MailLogItem[];
}

export const MAIL_STATUS_LABEL: Record<MailStatus, string> = {
  PENDING: 'Đang chờ gửi',
  SENT: 'Đã gửi',
  FAILED: 'Gửi lỗi',
  SKIPPED: 'Bỏ qua',
};

/** Lý do bỏ qua / lỗi → câu cho người dùng. */
export function mailErrorText(status: MailStatus, error: string | null): string {
  if (!error) return '';
  if (error === 'NO_SMTP') return 'Chưa cấu hình gửi thư (SMTP)';
  if (error === 'NO_EMAIL') return 'Người nhận chưa có email hợp lệ';
  if (error === 'DIGESTED') return 'Đã gộp vào thư tóm tắt';
  return status === 'SENT' ? '' : error;
}
