/** Chờ tối đa chừng này cho mỗi lần gọi API từ máy chủ web. */
export const API_TIMEOUT_MS = 8_000;

/**
 * `fetch` dùng cho mọi lần máy chủ web gọi API. Trước đây không có hạn chờ: một kết nối bị kẹt (ổ cắm cũ, API đang bận)
 * làm cả trang treo rất lâu, trong khi F5 (kết nối mới) tải gần như tức thì. Giờ mỗi lần chờ tối đa `API_TIMEOUT_MS`;
 * yêu cầu đọc (GET) hết hạn hoặc đứt mạng được thử lại đúng một lần bằng kết nối mới, giống hệt việc người dùng bấm F5.
 * Yêu cầu ghi không bao giờ tự thử lại. Lỗi cuối cùng vẫn ném ra như `fetch`, nơi gọi tự đưa về trạng thái lỗi của nó.
 */
export async function apiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase();
  const attempt = () =>
    fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(API_TIMEOUT_MS) });
  if (method !== 'GET') return attempt();
  try {
    return await attempt();
  } catch (error) {
    if (init.signal?.aborted) throw error;
    return attempt();
  }
}
