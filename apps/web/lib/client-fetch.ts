import { messageFor } from './messages';

/** Chờ tối đa chừng này cho một lần LƯU (ghi) từ trình duyệt; quá hạn thì báo thay vì để nút xám mãi. */
export const WRITE_TIMEOUT_MS = 30_000;
/** Tải tệp có thể lâu hơn (tệp lớn, mạng yếu). */
export const UPLOAD_TIMEOUT_MS = 180_000;

/** Cỡ tối đa một tệp tài liệu, khớp `MAX_UPLOAD_BYTES` của API. */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

/** Báo ngay, khỏi gửi đi, khi tệp vượt cỡ cho phép; `null` khi cỡ hợp lệ. */
export function tooLargeText(file: { readonly size: number }): string | null {
  if (file.size <= MAX_FILE_BYTES) return null;
  // Làm tròn lên để tệp vừa quá mức không hiện thành "25,0 MB".
  const mb = (Math.ceil((file.size / (1024 * 1024)) * 10) / 10).toFixed(1).replace('.', ',');
  return `Tệp nặng ${mb} MB, quá mức tối đa 25 MB. Hãy nén hoặc tách tệp rồi tải lại.`;
}

export const NETWORK_ERROR = 'Không kết nối được máy chủ. Vui lòng thử lại.';
export const TIMEOUT_ERROR =
  'Máy chủ phản hồi quá lâu nên chưa rõ đã lưu hay chưa. Hãy tải lại trang để kiểm tra, rồi lưu lại nếu chưa thấy.';
export const SESSION_ERROR =
  'Phiên đăng nhập đã hết. Hãy đăng nhập lại (mở trang đăng nhập ở tab khác để giữ nội dung đang nhập), rồi bấm lưu lại.';

/** `fetch` có hạn chờ. Quá hạn thì ném lỗi tên `TimeoutError` (xem `failureText`). */
export function timedFetch(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = WRITE_TIMEOUT_MS,
): Promise<Response> {
  return fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(timeoutMs) });
}

/** Câu báo cho lỗi ném ra từ `timedFetch`/`fetch`: quá hạn khác với đứt mạng. */
export function failureText(error: unknown): string {
  const name = (error as { name?: string } | null)?.name;
  return name === 'TimeoutError' || name === 'AbortError' ? TIMEOUT_ERROR : NETWORK_ERROR;
}

/** Câu báo cho phản hồi không thành công: hết phiên (401) nói rõ phải đăng nhập lại, còn lại theo mã lỗi của API. */
export function responseText(status: number, code: string | undefined): string {
  return status === 401 ? SESSION_ERROR : messageFor(code);
}
