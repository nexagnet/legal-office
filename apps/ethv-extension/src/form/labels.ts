import type { FieldKey } from '../lib/types';

/**
 * Nhãn của từng ô trên form "Khai báo Vi bằng". Tìm theo CHỮ của nhãn (không theo vị trí hay mã nội bộ) để chịu được eTHV đổi
 * giao diện; nhãn đã chuẩn hóa bằng `norm`. `exact` = phải trùng hẳn; `prefix` = nhãn bắt đầu bằng chuỗi này.
 * Nhãn thật do khách xác nhận; nếu khác thì sửa ở đây (một chỗ duy nhất) và chạy lại bộ kiểm thử.
 */
export interface LabelRule {
  readonly exact: readonly string[];
  readonly prefix: readonly string[];
}

export const LABELS: Readonly<Record<FieldKey, LabelRule>> = {
  soVibang: { exact: ['số vi bằng'], prefix: [] },
  ngayLap: { exact: ['ngày lập vi bằng', 'ngày lập'], prefix: [] },
  thvHoTen: { exact: ['thừa hành viên lập vi bằng', 'thừa hành viên'], prefix: [] },
  thvSoThe: { exact: [], prefix: [] },
  thongTinSuKien: { exact: [], prefix: ['thông tin sự kiện'] },
};

/** Các ô có điều khiển riêng trên form (số thẻ nằm chung ô chọn Thừa hành viên nên không có nhãn riêng). */
export const CONTROL_KEYS = ['soVibang', 'ngayLap', 'thvHoTen', 'thongTinSuKien'] as const;
export type ControlKey = (typeof CONTROL_KEYS)[number];

/** Chữ trên nút gửi của form; chỉ dùng để chặn bấm khi dữ liệu đã điền bị sửa lệch. */
export const SUBMIT_BUTTON_TEXTS: readonly string[] = ['gửi', 'gửi khai báo', 'khai báo', 'gửi đi'];
