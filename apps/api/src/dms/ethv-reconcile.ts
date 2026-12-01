import type { WorkingCalendar } from '../deadlines/working-days';
import { ethvDeclareDue, vnToday } from './ethv-deadline';
import { parseEthvDate } from './ethv-vibang';

export interface OverviewCase {
  readonly case_id: string;
  readonly office_id: string;
  readonly case_number: string | null;
  readonly number_key: string | null;
  readonly date_text: string | null;
  readonly declared: boolean;
  readonly ethv_code: string | null;
}

/** Một dòng đọc từ danh sách "Dữ liệu đã khai báo" trên eTHV (do tiện ích đọc chữ hiển thị). */
export interface ListedItem {
  readonly soVibang: string;
  readonly ngayLap: string | null;
  readonly code: string | null;
  readonly status: string | null;
}

export interface ReconcileResult {
  /** Số dòng eTHV đã đối chiếu. */
  readonly checked: number;
  /** Khớp hoàn toàn (số, ngày và mã) với hồ sơ đã ghi nhận khai báo. */
  readonly matched: number;
  /** Có trên eTHV nhưng không có hồ sơ vi bằng nào trong Legal Office (ví dụ nhập tay thẳng trên eTHV). */
  readonly notInLegalOffice: readonly { soVibang: string; code: string | null }[];
  /** Có trên eTHV và có hồ sơ, nhưng Legal Office chưa ghi nhận khai báo. */
  readonly notRecordedHere: readonly {
    caseId: string;
    caseNumber: string | null;
    code: string | null;
  }[];
  /** Có cả hai nơi nhưng lệch ngày lập hoặc mã khai báo. */
  readonly differs: readonly {
    caseId: string;
    caseNumber: string | null;
    issues: readonly ('DATE' | 'CODE')[];
  }[];
  /** Số vi bằng trên eTHV khớp nhiều hơn một hồ sơ (ví dụ nhiều chi nhánh trùng số): không tự chọn, người dùng tự kiểm. */
  readonly ambiguous: readonly { soVibang: string; caseNumbers: readonly (string | null)[] }[];
  /** Hồ sơ đã ghi sổ, chưa khai báo và không thấy trong danh sách đã đọc (chỉ đúng khi danh sách hiện đủ). */
  readonly missingOnEthv: readonly {
    caseId: string;
    caseNumber: string | null;
    dueDate: string | null;
    overdue: boolean;
  }[];
}

const keyOf = (s: string): string => s.trim().replace(/^0+/, '');

/** Ngày lập về dạng DD/MM/YYYY để so; không đọc được thì null. */
function dateOf(s: string | null): string | null {
  if (s === null) return null;
  const d = parseEthvDate(s);
  return d.kind === 'ok' ? d.ddmmyyyy : null;
}

/**
 * Đối chiếu hai chiều giữa Legal Office và danh sách đã khai báo trên eTHV. Chỉ so số vi bằng (bỏ số 0 đầu), ngày lập và mã;
 * eTHV không công bố nội dung nên không so nội dung ở đây. Hàm thuần để kiểm thử.
 */
export function reconcileEthv(
  cases: readonly OverviewCase[],
  items: readonly ListedItem[],
  calendarOf: (officeId: string) => WorkingCalendar,
  now: Date,
): ReconcileResult {
  const byKey = new Map<string, OverviewCase[]>();
  for (const c of cases)
    if (c.number_key) byKey.set(c.number_key, [...(byKey.get(c.number_key) ?? []), c]);

  const seen = new Set<string>();
  let matched = 0;
  const notInLegalOffice: { soVibang: string; code: string | null }[] = [];
  const notRecordedHere: { caseId: string; caseNumber: string | null; code: string | null }[] = [];
  const differs: { caseId: string; caseNumber: string | null; issues: ('DATE' | 'CODE')[] }[] = [];
  const ambiguous: { soVibang: string; caseNumbers: (string | null)[] }[] = [];

  for (const it of items) {
    const hits = byKey.get(keyOf(it.soVibang)) ?? [];
    if (hits.length === 0) {
      notInLegalOffice.push({ soVibang: it.soVibang, code: it.code });
      continue;
    }
    if (hits.length > 1) {
      // Trùng số giữa nhiều hồ sơ: không đoán; đánh dấu đã thấy để không báo oan "thiếu trên eTHV".
      for (const h of hits) seen.add(h.case_id);
      ambiguous.push({ soVibang: it.soVibang, caseNumbers: hits.map((h) => h.case_number) });
      continue;
    }
    const c = hits[0]!;
    seen.add(c.case_id);
    if (!c.declared) {
      notRecordedHere.push({ caseId: c.case_id, caseNumber: c.case_number, code: it.code });
      continue;
    }
    const issues: ('DATE' | 'CODE')[] = [];
    const mine = dateOf(c.date_text);
    const theirs = dateOf(it.ngayLap);
    if (theirs !== null && mine !== null && theirs !== mine) issues.push('DATE');
    if (it.code !== null && c.ethv_code !== null && it.code.trim() !== c.ethv_code.trim())
      issues.push('CODE');
    if (issues.length > 0) differs.push({ caseId: c.case_id, caseNumber: c.case_number, issues });
    else matched += 1;
  }

  const today = vnToday(now);
  const missingOnEthv = cases
    .filter((c) => !c.declared && !seen.has(c.case_id))
    .map((c) => {
      const d = dateOf(c.date_text);
      const dueDate = d ? ethvDeclareDue(d, calendarOf(c.office_id)) : null;
      return {
        caseId: c.case_id,
        caseNumber: c.case_number,
        dueDate,
        overdue: dueDate !== null && today > dueDate,
      };
    })
    .sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'));

  return {
    checked: items.length,
    matched,
    notInLegalOffice,
    notRecordedHere,
    differs,
    ambiguous,
    missingOnEthv,
  };
}
