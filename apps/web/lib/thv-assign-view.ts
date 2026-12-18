// Kiểu dữ liệu và hàm thuần của trang Gắn THV; dùng được ở cả component client (không kéo theo mã chỉ chạy trên máy chủ).
export interface ThvStaleRow {
  readonly id: string;
  readonly case_id: string;
  readonly domain: string;
  readonly case_number: string | null;
  readonly case_status: string;
  readonly thv_user_id?: string | null;
  readonly thv_label: string | null;
  readonly status: string;
}

export interface ThvUnassignedRow {
  readonly case_id: string;
  readonly domain: string;
  readonly title: string;
  readonly created_by?: string | null;
  readonly created_by_label: string | null;
  readonly created_at: string;
  readonly ledger_text: string | null;
  readonly suggested_thv: string | null;
  readonly suggested_label: string | null;
  /** DRAFT = bản nháp, RECORDED = đã ghi sổ (chính thức). */
  readonly case_status: string;
  readonly case_number: string | null;
}

const SLUG_OF: Readonly<Record<string, string>> = {
  vibang: 'vi-bang',
  tongdat: 'tong-dat',
  xacminh: 'xac-minh',
  tochuc: 'to-chuc-tha',
};

/** Đường dẫn tới hồ sơ từ mã nghiệp vụ và mã hồ sơ. */
export function caseHref(domain: string, caseId: string): string {
  const slug = SLUG_OF[domain];
  return slug ? `/dms/${slug}/${caseId}` : '/dms';
}
