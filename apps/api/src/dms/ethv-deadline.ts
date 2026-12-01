import { addWorkingDays, type WorkingCalendar } from '../deadlines/working-days';

/** Số ngày làm việc tối đa kể từ ngày lập vi bằng để khai báo lên eTHV (quy định hiện hành theo kế hoạch, mục 12). */
export const ETHV_DECLARE_WORKING_DAYS = 3;

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Ngày hiện tại theo lịch Asia/Ho_Chi_Minh, dạng YYYY-MM-DD. */
export function vnToday(now: Date): string {
  return new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Hạn khai báo (YYYY-MM-DD) tính từ ngày lập dạng DD/MM/YYYY theo lịch làm việc của văn phòng; null khi ngày không đọc được.
 * Hàm thuần để kiểm thử. Hạn tính cả ngày cuối: hết ngày hạn mới là quá hạn.
 */
export function ethvDeclareDue(ngayLap: string, calendar: WorkingCalendar): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(ngayLap);
  if (!m) return null;
  const start = new Date(`${m[3]}-${m[2]}-${m[1]}T00:00:00+07:00`);
  if (Number.isNaN(start.getTime())) return null;
  const due = addWorkingDays(start, ETHV_DECLARE_WORKING_DAYS, calendar);
  return vnToday(due);
}

export function isEthvOverdue(ngayLap: string, now: Date, calendar: WorkingCalendar): boolean {
  const due = ethvDeclareDue(ngayLap, calendar);
  return due !== null && vnToday(now) > due;
}
