import { apiFetch } from './api-fetch';
import { API_URL } from './server';

/** Tên và logo văn phòng cho màn chưa đăng nhập (đăng nhập, quên mật khẩu). `logoHref` là địa chỉ ảnh công khai. */
export interface PublicBrand {
  readonly name: string;
  readonly logoHref: string | null;
}

interface PublicBrandBody {
  readonly name?: string;
  readonly logo?: { readonly officeId: string; readonly version: number } | null;
}

/** Địa chỉ ảnh logo công khai (qua máy chủ web, không cần phiên). */
export const publicLogoHref = (
  tenantId: string,
  logo: { readonly officeId: string; readonly version: number },
): string =>
  `/api/public/brand/logo?tenantId=${encodeURIComponent(tenantId)}&officeId=${encodeURIComponent(logo.officeId)}&v=${logo.version}`;

/**
 * Tên/logo đã cấu hình ở Cài đặt văn phòng, lấy không cần đăng nhập (API chỉ trả tên và logo). Lỗi hoặc chưa có văn phòng
 * thì trả null để màn đăng nhập dùng tên và biểu tượng mặc định, không làm hỏng trang.
 */
export async function loadPublicBrand(tenantId: string): Promise<PublicBrand | null> {
  try {
    const res = await apiFetch(`${API_URL}/public/brand?tenantId=${encodeURIComponent(tenantId)}`, {
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const body = (await res.json()) as PublicBrandBody;
    const name = body.name?.trim();
    if (!name) return null;
    return { name, logoHref: body.logo ? publicLogoHref(tenantId, body.logo) : null };
  } catch {
    return null;
  }
}
