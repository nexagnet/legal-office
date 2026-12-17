import { apiFetch } from './api-fetch';
import type { MailLog, MailStatus } from './mail-log-view';
import { API_URL } from './server';

/** Nhật ký thư của văn phòng (chỉ Admin). Lỗi hoặc không có quyền → 'error'. */
export async function loadMailLog(
  cookie: string | null,
  officeId: string,
  status?: MailStatus,
): Promise<MailLog | 'error'> {
  try {
    const qs = new URLSearchParams({ officeId, limit: '200' });
    if (status) qs.set('status', status);
    const res = await apiFetch(`${API_URL}/office/mail-log?${qs.toString()}`, {
      headers: cookie ? { cookie } : {},
      cache: 'no-store',
    });
    return res.ok ? ((await res.json()) as MailLog) : 'error';
  } catch {
    return 'error';
  }
}
