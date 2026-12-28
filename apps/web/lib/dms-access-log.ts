import { getJson } from './case-api';

/** Nhóm lọc của Nhật ký truy cập; khớp tham số `kind` của `GET /dms/access-log`. */
export type AccessKind = 'login' | 'password' | 'other';

export const ACCESS_KINDS: readonly (readonly [AccessKind, string])[] = [
  ['login', 'Đăng nhập'],
  ['password', 'Mật khẩu'],
  ['other', 'Khác'],
];

export const isAccessKind = (v: string | undefined): v is AccessKind =>
  ACCESS_KINDS.some(([k]) => k === v);

export interface AccessRow {
  readonly id: number | string;
  readonly at: string;
  readonly action: string;
  readonly outcome: 'allow' | 'deny';
  readonly reason: string;
  readonly subject_id: string | null;
  /** Người làm; null khi định danh không khớp tài khoản nào (đoán tên đăng nhập). */
  readonly subject_label: string | null;
  readonly target_id: string | null;
  readonly target_label: string | null;
  /** Địa chỉ mạng của người làm; null với sự kiện ghi trước khi có cột này. */
  readonly ip: string | null;
}

export interface AccessList {
  readonly rows: readonly AccessRow[];
  readonly total: number;
}

export function loadAccessLog(
  cookie: string | null,
  p: {
    readonly officeId: string;
    readonly kind?: AccessKind;
    readonly outcome?: 'allow' | 'deny';
    readonly userId?: string;
    readonly from?: string;
    readonly to?: string;
    readonly q?: string;
    readonly limit?: number;
    readonly offset?: number;
  },
): Promise<AccessList | 404 | 'error'> {
  const q = new URLSearchParams({
    officeId: p.officeId,
    limit: String(p.limit ?? 50),
    offset: String(p.offset ?? 0),
  });
  if (p.kind) q.set('kind', p.kind);
  if (p.outcome) q.set('outcome', p.outcome);
  if (p.userId) q.set('userId', p.userId);
  if (p.from) q.set('from', p.from);
  if (p.to) q.set('to', p.to);
  if (p.q?.trim()) q.set('q', p.q.trim().slice(0, 200));
  return getJson<AccessList>(`/dms/access-log?${q}`, cookie);
}

export function accessEventLabel(row: Pick<AccessRow, 'action' | 'outcome'>): string {
  switch (row.action) {
    case 'auth.login':
      return row.outcome === 'allow' ? 'Đăng nhập' : 'Đăng nhập không thành công';
    case 'auth.logout':
      return 'Đăng xuất';
    case 'auth.set_password':
      return 'Admin đặt mật khẩu cho tài khoản';
    case 'auth.change_password':
      return 'Tự đổi mật khẩu';
    case 'auth.reset.create':
      return 'Quên mật khẩu: gửi link đặt lại';
    case 'auth.reset.redeem':
      return 'Đặt lại mật khẩu bằng link email';
    case 'auth.set_cccd':
      return 'Admin đặt số CCCD';
    case 'auth.admin_verification.set':
      return 'Bật/tắt xác thực email của Admin';
    default:
      return row.action.startsWith('auth.challenge.')
        ? 'Xác thực bằng link email (luồng cũ)'
        : row.action;
  }
}

const REASON: Readonly<Record<string, string>> = {
  ALLOWED: 'Thành công',
  INVALID_CREDENTIALS: 'Sai tên đăng nhập hoặc mật khẩu',
  ACCOUNT_LOCKED: 'Sai quá nhiều lần: khóa 15 phút',
  LOCKED_ATTEMPT: 'Thử đăng nhập khi đang bị khóa',
  ACCOUNT_SUSPENDED: 'Tài khoản đang tạm khóa hoặc đã nghỉ việc',
  ADMIN_ONLY: 'Từ chối: không phải Admin',
  USER_NOT_FOUND: 'Không tìm thấy tài khoản',
  EMAIL_IN_USE: 'Email đã có người dùng',
  INVALID_CREDENTIAL: 'Dữ liệu không hợp lệ',
  RESET_INVALID: 'Link đặt lại không đúng, đã dùng hoặc hết hạn',
  RESET_RATE_LIMITED: 'Yêu cầu quá nhiều lần',
  INVALID_CCCD: 'Số CCCD không hợp lệ',
  CCCD_IN_USE: 'Số CCCD đã có người dùng',
  REASON_REQUIRED: 'Thiếu lý do',
  EMAIL_CHANGE_NOT_ALLOWED: 'Từ chối: không đổi email khi đặt lại mật khẩu',
  SELF_TARGET_NOT_ALLOWED: 'Từ chối: tự đặt lại mật khẩu của mình',
};

export const accessReasonLabel = (reason: string): string => REASON[reason] ?? reason;
