import type { ExtConfig, PublicKeyConfig } from './types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const B64 = /^[A-Za-z0-9+/_-]+={0,2}$/;

/** Chỉ nhận gốc HTTPS (hoặc http cho máy thử localhost), không đường dẫn, không thông tin đăng nhập. */
export function normalizeOrigin(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return null;
  if (u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== ''))
    return null;
  return u.origin;
}

export type ConfigResult =
  | { readonly ok: true; readonly config: ExtConfig }
  | { readonly ok: false; readonly error: string };

/** Kiểm cấu hình do nhân viên IT nhập ở trang tùy chọn. Không đoán, sai là báo lỗi. */
export function parseConfig(raw: unknown): ConfigResult {
  if (typeof raw !== 'object' || raw === null) return { ok: false, error: 'Thiếu cấu hình.' };
  const o = raw as Record<string, unknown>;
  const lo = typeof o.legalOfficeOrigin === 'string' ? normalizeOrigin(o.legalOfficeOrigin) : null;
  if (!lo)
    return {
      ok: false,
      error: 'Địa chỉ Legal Office phải là https://tên-miền (không có đường dẫn).',
    };
  const ethv = typeof o.ethvOrigin === 'string' ? normalizeOrigin(o.ethvOrigin) : null;
  if (!ethv)
    return { ok: false, error: 'Địa chỉ eTHV phải là https://tên-miền (không có đường dẫn).' };
  if (lo === ethv)
    return { ok: false, error: 'Địa chỉ Legal Office và eTHV không được trùng nhau.' };
  if (typeof o.tenantId !== 'string' || !UUID.test(o.tenantId))
    return { ok: false, error: 'Mã văn phòng (tenant) phải là UUID.' };
  if (!Array.isArray(o.keys) || o.keys.length === 0)
    return { ok: false, error: 'Cần ít nhất một khóa công khai.' };
  const keys: PublicKeyConfig[] = [];
  for (const k of o.keys as unknown[]) {
    const kk = k as Record<string, unknown> | null;
    if (
      !kk ||
      typeof kk.kid !== 'string' ||
      !kk.kid.trim() ||
      typeof kk.spki !== 'string' ||
      !B64.test(kk.spki.trim())
    )
      return { ok: false, error: 'Khóa công khai không đúng dạng (cần kid và spki base64).' };
    keys.push({ kid: kk.kid.trim(), spki: kk.spki.trim() });
  }
  return {
    ok: true,
    config: { legalOfficeOrigin: lo, ethvOrigin: ethv, tenantId: o.tenantId.toLowerCase(), keys },
  };
}
