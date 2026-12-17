import type { BookSpec } from './books';

/**
 * Tự kiểm tra một bản xuất sổ: đối chiếu các dòng đã lấy với STT cuối của bộ đếm và số dòng hiện hành trong DB.
 * Sổ in nộp Sở không được thiếu dòng, nên STT nào nằm trong khoảng [STT đầu tiên của sổ năm đó, STT cuối] mà không có dòng
 * thì được liệt kê ra để người xuất xem lại trước khi nộp. Phần trước STT đầu tiên (sổ giấy dùng trước khi lên hệ thống) không tính.
 * Dòng hủy giữa sổ vẫn là một dòng (chữ "hủy"), nên không bị tính là thiếu.
 */
export interface BookCheckDb {
  readonly last_stt: number;
  readonly expected_rows: number;
  readonly first_stt: number | null;
}

export interface BookCheck {
  /** Đủ dòng: không thiếu STT nào và số dòng lấy được khớp số dòng hiện hành trong DB. */
  readonly complete: boolean;
  /** Số dòng đã lấy để xuất. */
  readonly rows: number;
  /** Số dòng hiện hành theo DB (để đối chiếu). */
  readonly expectedRows: number;
  /** STT cuối của bộ đếm. */
  readonly lastStt: number;
  readonly firstStt: number | null;
  /** Số STT bị thiếu (đếm đủ). */
  readonly missingCount: number;
  /** Tối đa 50 STT thiếu đầu tiên, để hiện trên màn hình. */
  readonly missing: number[];
}

const LIST_MAX = 50;
/** Chặn vòng đếm khi bộ đếm sai lệch bất thường (số cuối nhập tay rất lớn). */
const SCAN_MAX = 200_000;

export function checkBook(
  rows: ReadonlyArray<{ readonly stt: number }>,
  db: BookCheckDb | undefined,
): BookCheck {
  const have = new Set(rows.map((r) => r.stt));
  let lo: number | null = null;
  let hi = 0;
  for (const n of have) {
    if (lo === null || n < lo) lo = n;
    if (n > hi) hi = n;
  }
  const first = db?.first_stt ?? lo;
  const last = Math.max(db?.last_stt ?? 0, hi);
  const missing: number[] = [];
  let missingCount = 0;
  if (first !== null && first > 0) {
    for (let n = first; n <= last && n - first < SCAN_MAX; n++) {
      if (have.has(n)) continue;
      missingCount += 1;
      if (missing.length < LIST_MAX) missing.push(n);
    }
  }
  const expectedRows = db?.expected_rows ?? rows.length;
  return {
    complete: missingCount === 0 && rows.length === expectedRows,
    rows: rows.length,
    expectedRows,
    lastStt: db?.last_stt ?? last,
    firstStt: first,
    missingCount,
    missing,
  };
}

/** Bộ lọc ghi vào nhật ký xuất sổ (chỉ khóa đã được hàm dms_export_log nhận). */
export function checkLogFilters(c: BookCheck): Record<string, boolean | number> {
  return { complete: c.complete, missing: c.missingCount, last_stt: c.lastStt };
}

/** Khóa thuộc tính của sổ mà hàm đọc đủ dòng được phép trả: đúng các cột của sổ, không gì khác. */
export function bookColumnKeys(spec: BookSpec): string[] {
  return spec.columns.map((c) => c.key);
}

/** Dòng cảnh báo in trên bản xem trước của người không có quyền Xuất sổ nghiệp vụ. */
export const INCOMPLETE_PREVIEW_NOTICE =
  'Sổ này chưa đầy đủ vì bạn không có quyền "Xuất sổ nghiệp vụ"; không dùng để nộp.';
