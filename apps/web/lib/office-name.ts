import { getJson } from './case-api';

interface OfficeSettingsBody {
  readonly officeName?: string;
  readonly legalName?: string;
  readonly displayName?: string;
}

/**
 * Tên văn phòng hiện trên thanh bên và tiêu đề: lấy từ "Cài đặt văn phòng" để đổi tên xong là thấy ngay.
 * Ưu tiên tên hiển thị, rồi tên pháp lý (cái nào Admin đã đổi khác tên gốc), cuối cùng là tên gốc.
 * Lỗi tải thì trả null để giao diện dùng tên mặc định, không làm hỏng khung trang.
 */
export function pickOfficeName(s: OfficeSettingsBody): string | null {
  const base = s.officeName?.trim() ?? '';
  const display = s.displayName?.trim() ?? '';
  const legal = s.legalName?.trim() ?? '';
  if (display && display !== base) return display;
  if (legal && legal !== base) return legal;
  return display || legal || base || null;
}

export async function loadOfficeName(
  cookie: string | null,
  officeId: string,
): Promise<string | null> {
  const body = await getJson<OfficeSettingsBody>(
    `/office/settings?officeId=${encodeURIComponent(officeId)}`,
    cookie,
  );
  return body === 404 || body === 'error' ? null : pickOfficeName(body);
}
