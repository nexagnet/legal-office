import { cache } from 'react';
import { API_URL } from './server';

/** Bốn nghiệp vụ DMS. `slug` là đường dẫn web, `code` là mã miền ở API/DB. */
export const DMS_DOMAINS = [
  { slug: 'vi-bang', code: 'vibang', label: 'Vi bằng' },
  { slug: 'tong-dat', code: 'tongdat', label: 'Tống đạt' },
  { slug: 'xac-minh', code: 'xacminh', label: 'Xác minh điều kiện THA' },
  { slug: 'to-chuc-tha', code: 'tochuc', label: 'Tổ chức thi hành án' },
] as const;

/** Ba sổ Văn thư: dùng chung lõi hồ sơ/nháp/scan với bốn nghiệp vụ; `book` là mã sổ xuất. */
export const VAN_THU_DOMAINS = [
  { slug: 'van-ban-den', code: 'vtden', label: 'Văn bản đến', book: 'VT-DEN', bookSlug: 'vt-den' },
  { slug: 'van-ban-di', code: 'vtdi', label: 'Văn bản đi', book: 'VT-DI', bookSlug: 'vt-di' },
  {
    slug: 'van-ban-noi-bo',
    code: 'vtnb',
    label: 'Văn bản nội bộ',
    book: 'VT-NB',
    bookSlug: 'vt-nb',
  },
] as const;

export type DmsDomain = (typeof DMS_DOMAINS)[number] | (typeof VAN_THU_DOMAINS)[number];

export const domainBySlug = (slug: string): DmsDomain | undefined =>
  [...DMS_DOMAINS, ...VAN_THU_DOMAINS].find((d) => d.slug === slug);

export const isVanThu = (code: string): boolean => VAN_THU_DOMAINS.some((d) => d.code === code);

export interface DmsCaseRow {
  readonly id: string;
  readonly domain: string;
  readonly title: string;
  readonly status: 'DRAFT' | 'RECORDED' | 'CANCELLED';
  readonly created_by: string;
  readonly created_at: string;
  readonly recorded_at: string | null;
  /** Số tài liệu logic còn hiệu lực (không tính đã hủy). */
  readonly document_count: number;
  /** Số tệp scan của các tài liệu đó. Phiên bản cũ không tính ở đây. */
  readonly scan_count: number;
}

export type DmsTab = 'chinh-thuc' | 'nhap' | 'da-huy';

const TAB_STATUS: Record<DmsTab, DmsCaseRow['status']> = {
  'chinh-thuc': 'RECORDED',
  nhap: 'DRAFT',
  'da-huy': 'CANCELLED',
};

/** `?tab=` lạ rơi về "Chính thức" để không ai thấy nhầm bản nháp của người khác (DB vẫn lọc theo quyền). */
export function activeDmsTab(raw: string | undefined): DmsTab {
  return raw === 'nhap' || raw === 'da-huy' ? raw : 'chinh-thuc';
}
export const statusForTab = (tab: DmsTab) => TAB_STATUS[tab];

/** Sổ nghiệp vụ của từng miền (Văn thư có sổ riêng, không nằm ở đây). */
export const BOOK_OF_DOMAIN: Readonly<Record<string, string>> = {
  tongdat: 'S-01',
  vibang: 'S-02',
  xacminh: 'S-04',
  tochuc: 'S-05',
};

/** Bộ lọc danh sách (chip): chính thức, thiếu/đủ scan (trong số chính thức), nháp, đã hủy. */
export type DmsFilter = 'chinh-thuc' | 'thieu-scan' | 'du-scan' | 'nhap' | 'da-huy';

export const DMS_FILTER_LABEL: Record<DmsFilter, string> = {
  'chinh-thuc': 'Chính thức',
  'thieu-scan': 'Thiếu scan',
  'du-scan': 'Đủ scan',
  nhap: 'Nháp',
  'da-huy': 'Đã hủy',
};

export function activeDmsFilter(raw: string | undefined): DmsFilter {
  return raw === 'thieu-scan' || raw === 'du-scan' || raw === 'nhap' || raw === 'da-huy'
    ? raw
    : 'chinh-thuc';
}

/** Hồ sơ nào cần tải về từ API cho bộ lọc này (thiếu/đủ scan lọc trong nhóm chính thức). */
export const tabForFilter = (f: DmsFilter): DmsTab =>
  f === 'nhap' ? 'nhap' : f === 'da-huy' ? 'da-huy' : 'chinh-thuc';

/** Lọc theo chip và ô tìm (tên hồ sơ hoặc bất kỳ ô nào của dòng sổ; không phân biệt hoa thường). */
export function filterDmsCases(
  rows: readonly DmsCaseRow[],
  filter: DmsFilter,
  q: string,
  cellsOf: (caseId: string) => readonly string[] = () => [],
): DmsCaseRow[] {
  const needle = q.trim().toLowerCase();
  return rows.filter((r) => {
    // Hồ sơ chưa có tài liệu nào cũng chưa có scan nên tính là thiếu scan (khớp bộ lọc DB).
    if (filter === 'thieu-scan' && r.scan_count !== 0) return false;
    if (filter === 'du-scan' && r.scan_count <= 0) return false;
    if (!needle) return true;
    return [r.title, ...cellsOf(r.id)].some((s) => s.toLowerCase().includes(needle));
  });
}

export const DMS_TAB_LABEL: Record<DmsTab, string> = {
  'chinh-thuc': 'Chính thức',
  nhap: 'Nháp',
  'da-huy': 'Đã hủy',
};

/** Tình trạng scan của một hồ sơ: chưa có tài liệu, thiếu scan, hay đủ. Chỉ là gợi ý hiển thị. */
export function scanState(row: Pick<DmsCaseRow, 'document_count' | 'scan_count'>) {
  if (row.document_count === 0) return 'no-documents' as const;
  return row.scan_count === 0 ? ('missing' as const) : ('ok' as const);
}

/** Có quyền tạo nháp ở miền này (own hoặc all) theo danh sách quyền hiệu lực của chính mình. */
export function canDraft(permissions: readonly string[], domainCode: string): boolean {
  return (
    permissions.includes(`${domainCode}.draft.own`) ||
    permissions.includes(`${domainCode}.draft.all`)
  );
}

async function getJson<T>(path: string, cookie: string | null): Promise<T | 'error'> {
  try {
    const res = await apiFetch(`${API_URL}${path}`, {
      headers: cookie ? { cookie } : {},
      cache: 'no-store',
    });
    if (!res.ok) return 'error';
    return (await res.json()) as T;
  } catch {
    return 'error';
  }
}

export async function loadDmsCases(
  cookie: string | null,
  officeId: string,
  domainCode: string,
  tab: DmsTab,
): Promise<DmsCaseRow[] | 'error'> {
  const q = new URLSearchParams({
    officeId,
    domain: domainCode,
    status: statusForTab(tab),
    limit: '100',
  });
  const body = await getJson<{ rows: DmsCaseRow[] }>(`/dms/cases?${q}`, cookie);
  return body === 'error' ? 'error' : body.rows;
}

/** Cột bắt buộc còn thiếu / ngày không có thật của bản nháp (máy chủ cũng chặn ghi sổ theo cùng luật). Lỗi đọc thì coi như không có. */
export async function loadRecordProblems(
  cookie: string | null,
  caseId: string,
): Promise<{ key: string; problem: 'missing' | 'bad_date' }[]> {
  const body = await getJson<{ problems: { key: string; problem: 'missing' | 'bad_date' }[] }>(
    `/dms/cases/${encodeURIComponent(caseId)}/record-check`,
    cookie,
  );
  return body === 'error' ? [] : body.problems;
}

/** Một yêu cầu chỉ hỏi quyền một lần: khung chung và trang con (và các lần tải khác trong cùng yêu cầu) dùng chung kết quả. */
export const loadMyDmsPermissions = cache(
  async (cookie: string | null, officeId: string): Promise<string[]> => {
    const body = await getJson<{ permissions: string[] }>(
      `/dms/me/permissions?officeId=${encodeURIComponent(officeId)}`,
      cookie,
    );
    return body === 'error' ? [] : (body.permissions ?? []);
  },
);

/** Yêu cầu sửa tạm thời đang mở của một hồ sơ đã ghi sổ: chờ Admin duyệt, hoặc đã duyệt và còn hạn (`expires_at`). */
export interface DmsEditGrant {
  readonly grant_id: string;
  readonly status: 'PENDING' | 'APPROVED';
  /** Mã người xin, để hiện avatar. */
  readonly requested_by: string;
  readonly requested_by_name: string | null;
  readonly requested_at: string;
  readonly reason: string;
  readonly expires_at: string | null;
}

export interface DmsCaseDetail extends DmsCaseRow {
  readonly office_id: string;
  readonly attributes: Record<string, unknown>;
  readonly cancelled_at: string | null;
  readonly cancel_reason: string | null;
  readonly thv_user_id: string | null;
  /** null = chưa ghi tên THV; true/false = THV đã xác nhận đúng nội dung hiện tại hay chưa. */
  readonly thv_confirmed: boolean | null;
  /** Số hồ sơ tự cấp lúc ghi sổ; nháp và hồ sơ cũ chưa có thì null. */
  readonly case_number: string | null;
  readonly returned: boolean;
  /** SĐT khách hàng (thuộc tính hiện hành), null nếu chưa nhập. */
  readonly phone: string | null;
  /** Tên người tạo hồ sơ (mọi trạng thái); null nếu không xác định. */
  readonly created_by_name: string | null;
  /** Admin đã hủy hồ sơ đã ghi sổ; `void_note` là chữ ghi ở cột Ghi chú của sổ. */
  readonly voided?: boolean;
  readonly void_note?: string | null;
  readonly void_reason?: string | null;
  /** Yêu cầu sửa tạm thời đang mở (null: không có). */
  readonly edit_grant?: DmsEditGrant | null;
  /** Vị trí dòng sổ khi xem chi tiết: `newest` | `middle` (chưa xóa), `noted` | `removed` | `replaced` (đã xóa). */
  readonly book_slot?: string | null;
  /** Chi nhánh của hồ sơ (null: chưa gắn, chỉ còn ở dữ liệu cũ). */
  readonly branch_name?: string | null;
}

export interface DmsDocumentRow {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly is_official: boolean;
  readonly status: 'DRAFT' | 'RECORDED' | 'CANCELLED';
  readonly file_count: number;
  readonly scan_count: number;
  readonly attributes: Record<string, unknown>;
}

import type { OcrStatus } from './ocr-progress';

export interface DmsFileRow {
  readonly id: string;
  readonly label: string;
  readonly is_scan: boolean;
  readonly version: number;
  readonly mime: string;
  readonly size_bytes: number | string;
  readonly created_at: string;
  /** Trạng thái OCR của phiên bản này (null: chưa vào hàng đợi). */
  readonly ocr_status?: OcrStatus | null;
  readonly ocr_pages_done?: number | null;
  readonly ocr_pages_total?: number | null;
}

/** Quyền xác nhận lưu chính thức ở miền này (own hoặc all). Chỉ để ẩn/hiện nút; máy chủ vẫn kiểm. */
export function canConfirm(permissions: readonly string[], domainCode: string): boolean {
  return (
    permissions.includes(`${domainCode}.confirm.own`) ||
    permissions.includes(`${domainCode}.confirm.all`)
  );
}

/**
 * Nghiệp vụ mà người này xem được hồ sơ nhưng chưa tìm được chữ trong tệp (thiếu "Tải tệp, in"): trang tìm kiếm phải nói ra,
 * nếu không "không có kết quả" bị hiểu là không có tài liệu. Cùng luật với `dms_ci_file_sql` ở máy chủ.
 */
export function contentSearchLocked(permissions: readonly string[]): string[] {
  const has = (p: string) => permissions.includes(p);
  return [...DMS_DOMAINS, ...VAN_THU_DOMAINS]
    .filter(({ code }) => {
      if (has(`${code}.download.all`)) return false;
      if (has(`${code}.read.all`)) return true;
      return has(`${code}.read.own`) && !has(`${code}.download.own`);
    })
    .map((d) => d.label);
}

export function canAddDocument(permissions: readonly string[], domainCode: string): boolean {
  return (
    permissions.includes(`${domainCode}.add_document.own`) ||
    permissions.includes(`${domainCode}.add_document.all`)
  );
}

export async function loadDmsCase(
  cookie: string | null,
  id: string,
): Promise<DmsCaseDetail | 'error' | 'not-found'> {
  try {
    const res = await apiFetch(`${API_URL}/dms/cases/${encodeURIComponent(id)}`, {
      headers: cookie ? { cookie } : {},
      cache: 'no-store',
    });
    if (res.status === 404) return 'not-found';
    return res.ok ? ((await res.json()) as DmsCaseDetail) : 'error';
  } catch {
    return 'error';
  }
}

export async function loadDmsDocuments(
  cookie: string | null,
  caseId: string,
): Promise<DmsDocumentRow[] | 'error'> {
  const body = await getJson<{ rows: DmsDocumentRow[] }>(
    `/dms/cases/${encodeURIComponent(caseId)}/documents`,
    cookie,
  );
  return body === 'error' ? 'error' : body.rows;
}

export async function loadDmsFiles(
  cookie: string | null,
  documentId: string,
): Promise<DmsFileRow[]> {
  const body = await getJson<{ rows: DmsFileRow[] }>(
    `/dms/documents/${encodeURIComponent(documentId)}/files`,
    cookie,
  );
  return body === 'error' ? [] : body.rows;
}

export interface DmsBookColumn {
  readonly no: number;
  readonly heading: string;
  readonly key: string;
  readonly group?: string;
  readonly tick?: boolean;
  /** Cột "số, ngày": số là số hồ sơ tự cấp, người nhập chỉ điền ngày tháng năm. */
  readonly autoNumber?: boolean;
}

import { withCaseNumber } from './dms-number';
import { apiFetch } from './api-fetch';

export interface DmsBookSpec {
  readonly code: string;
  readonly domain: string;
  readonly form: string;
  readonly title: string;
  /** Cả 4 sổ: mỗi hồ sơ một dòng (S-01 trước 13/11/2026 là mỗi giấy tờ một dòng, `document`). */
  readonly source: 'case' | 'document';
  readonly columns: readonly DmsBookColumn[];
}

export interface DmsBookRow {
  readonly stt: number;
  readonly case_id: string;
  readonly document_id: string | null;
  readonly case_title: string;
  readonly case_attributes: Record<string, unknown>;
  readonly doc_kind: string | null;
  readonly doc_attributes: Record<string, unknown> | null;
  /** Số hồ sơ tự cấp (API gắn vào); thiếu thì cột `autoNumber` chỉ hiện phần ngày. */
  readonly case_number?: string | null;
  /** Hồ sơ đã hủy: chữ "Đã hủy ..." nối vào cột Ghi chú. */
  readonly void_note?: string | null;
}

/** Sổ nghiệp vụ; `withVanThu` thêm ba sổ Văn thư (để dựng form nhập ở trang chi tiết). */
export async function loadDmsBooks(
  cookie: string | null,
  withVanThu = false,
): Promise<DmsBookSpec[] | 'error'> {
  const body = await getJson<{ books: DmsBookSpec[]; vanthu?: DmsBookSpec[] }>(
    '/dms/books',
    cookie,
  );
  if (body === 'error') return 'error';
  return withVanThu ? [...body.books, ...(body.vanthu ?? [])] : body.books;
}

export async function loadDmsBookRows(
  cookie: string | null,
  officeId: string,
  book: string,
  year: number,
): Promise<{ book: DmsBookSpec; rows: DmsBookRow[] } | 'error'> {
  const q = new URLSearchParams({ officeId, year: String(year), limit: '2000' });
  const body = await getJson<{ book: DmsBookSpec; rows: DmsBookRow[] }>(
    `/dms/books/${encodeURIComponent(book)}?${q}`,
    cookie,
  );
  return body === 'error' ? 'error' : body;
}

/** Các cột nhập tay của một sổ (bỏ STT). Dùng dựng form nhập thuộc tính ở bản nháp. */
export const inputColumns = (spec: Pick<DmsBookSpec, 'columns'>): DmsBookColumn[] =>
  spec.columns.filter((c) => c.key !== 'stt' && c.key !== 'title');

const strOf = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim());

/** Ô của một dòng sổ, như API xuất CSV: ô thiếu để trống, cột đánh dấu hiện ✓. */
export function bookCell(spec: DmsBookSpec, col: DmsBookColumn, row: DmsBookRow): string {
  if (col.key === 'stt') return String(row.stt);
  if (col.key === 'title') return strOf(row.case_title);
  const attrs = spec.source === 'document' ? (row.doc_attributes ?? {}) : row.case_attributes;
  // Dòng S-01 cũ (một dòng cho mỗi giấy tờ): thiếu ở hồ sơ thì lấy ở giấy tờ để vẫn đọc được.
  const legacy = spec.source === 'case' ? (row.doc_attributes ?? {}) : {};
  const raw =
    strOf(attrs[col.key]) ||
    strOf(legacy[col.key]) ||
    (col.key === 'loai_van_ban' && row.doc_attributes ? strOf(row.doc_kind) : '');
  let v = col.autoNumber ? withCaseNumber(row.case_number, raw) : raw;
  if (col.key === 'ghi_chu' && row.void_note)
    v = v === '' ? row.void_note : `${v}. ${row.void_note}`;
  return col.tick ? (v === '' ? '' : '✓') : v;
}

/** Nhóm cột liên tiếp cùng `group` thành một ô tiêu đề gộp. */
export function headerGroups(
  columns: readonly DmsBookColumn[],
): { label: string | null; span: number; cols: DmsBookColumn[] }[] {
  const out: { label: string | null; span: number; cols: DmsBookColumn[] }[] = [];
  for (const c of columns) {
    const last = out[out.length - 1];
    if (c.group && last && last.label === c.group) {
      last.span += 1;
      last.cols.push(c);
    } else out.push({ label: c.group ?? null, span: 1, cols: [c] });
  }
  return out;
}

export interface DmsThvOption {
  readonly userId: string;
  readonly officeId?: string;
  readonly label: string;
  /** Chữ ghi vào cột THV của sổ: "Họ tên (số thẻ: N)". */
  readonly ledgerText?: string;
  /** Chi nhánh của THV (cách nhau dấu phẩy); chỉ để hiện thêm khi văn phòng có từ 2 chi nhánh trở lên. */
  readonly branchNames?: string;
  readonly officeBranchCount?: number;
}

/** Quyền "Xuất sổ nghiệp vụ" (Admin mặc nhiên có): xem trước và tải ĐỦ dòng sổ. Máy chủ vẫn kiểm lại ở mọi lần tải. */
export function canExportBook(permissions: readonly string[]): boolean {
  return permissions.includes('dms.book.export');
}

/** Kết quả tự kiểm tra một bản xuất sổ (API `books/:book/check`). Người không có quyền xuất nhận `allowed: false`. */
export interface DmsBookCheck {
  readonly complete: boolean;
  readonly rows: number;
  readonly expectedRows: number;
  readonly lastStt: number;
  readonly firstStt: number | null;
  readonly missingCount: number;
  readonly missing: number[];
}

export async function loadDmsBookCheck(
  cookie: string | null,
  officeId: string,
  book: string,
  year: number,
): Promise<{ allowed: boolean; check: DmsBookCheck | null } | 'error'> {
  const q = new URLSearchParams({ officeId, year: String(year) });
  return getJson<{ allowed: boolean; check: DmsBookCheck | null }>(
    `/dms/books/${encodeURIComponent(book)}/check?${q}`,
    cookie,
  );
}

/** Quyền gắn THV phụ trách: nhóm có quyền riêng, hoặc Admin (duyệt phân quyền). Máy chủ vẫn kiểm lại. */
export function canAssignThv(permissions: readonly string[]): boolean {
  return permissions.includes('dms.thv.assign') || permissions.includes('dms.permission.approve');
}

export interface DmsThvAssignee {
  readonly assignId: string;
  /** Luôn ACTIVE: gắn xong THV có quyền ngay (không còn bước duyệt). */
  readonly status: 'ACTIVE';
  readonly thvUserId: string;
  readonly thvLabel: string | null;
  readonly assignedByLabel: string | null;
  readonly assignedAt: string;
  /** false: Thẻ THV hết hạn/ngừng, nghỉ việc hoặc tài khoản bị khóa: Admin cần chuyển THV khác. */
  readonly valid: boolean;
}

/** THV phụ trách hiện tại của hồ sơ (null nếu chưa gắn hoặc không đọc được). */
export async function loadThvAssignee(
  cookie: string | null,
  caseId: string,
): Promise<DmsThvAssignee | null> {
  const body = await getJson<{ assignee: DmsThvAssignee | null }>(
    `/dms/cases/${encodeURIComponent(caseId)}/thv-assignee`,
    cookie,
  );
  return body === 'error' ? null : body.assignee;
}

/** Danh sách thừa hành viên để chọn ghi tên trên bản nháp (vai THV hoặc có Thẻ THV còn hiệu lực). */
export async function loadThvOptions(cookie: string | null): Promise<DmsThvOption[]> {
  const body = await getJson<{ items: DmsThvOption[] }>('/dms/thv/options', cookie);
  return body === 'error' ? [] : body.items;
}

export interface DmsThvPendingRow {
  readonly case_id: string;
  readonly domain: string;
  readonly title: string;
  readonly created_at: string;
  /** Đã từng xác nhận nhưng nội dung đã đổi sau đó nên phải xác nhận lại. */
  readonly stale: boolean;
}

export async function loadThvPending(cookie: string | null): Promise<DmsThvPendingRow[] | 'error'> {
  const body = await getJson<{ rows: DmsThvPendingRow[] }>('/dms/thv/pending', cookie);
  return body === 'error' ? 'error' : body.rows;
}

export interface DmsThvReview {
  readonly case_id: string;
  readonly domain: string;
  readonly title: string;
  readonly attributes: Record<string, unknown>;
  readonly documents: readonly {
    readonly id: string;
    readonly kind: string;
    readonly title: string;
    readonly is_official: boolean;
    readonly attributes: Record<string, unknown>;
  }[];
  readonly confirmed: boolean;
}

export async function loadThvReview(
  cookie: string | null,
  id: string,
): Promise<DmsThvReview | 'error' | 'not-found'> {
  try {
    const res = await apiFetch(`${API_URL}/dms/thv/cases/${encodeURIComponent(id)}`, {
      headers: cookie ? { cookie } : {},
      cache: 'no-store',
    });
    if (res.status === 404) return 'not-found';
    return res.ok ? ((await res.json()) as DmsThvReview) : 'error';
  } catch {
    return 'error';
  }
}

export interface DmsReportRow {
  readonly domain: string;
  readonly recorded_cases: number;
  readonly documents: number;
  readonly scans: number;
  readonly amendments: number;
  readonly last_stt: number | null;
}

export const DMS_DOMAIN_LABELS: Record<string, string> = {
  vibang: 'Vi bằng',
  tongdat: 'Tống đạt',
  xacminh: 'Xác minh điều kiện THA',
  tochuc: 'Tổ chức thi hành án',
  vtden: 'Văn thư · Văn bản đến',
  vtdi: 'Văn thư · Văn bản đi',
  vtnb: 'Văn thư · Văn bản nội bộ',
};

export interface DmsReportFull {
  readonly rows: DmsReportRow[];
  /** Số việc còn dở theo miền (thẻ số của Tống đạt, Xác minh, Tổ chức); miền khác không có. */
  readonly pending: Readonly<Record<string, number>>;
  /** Số hồ sơ đã tích "Đã trả kết quả" theo miền (thẻ số thứ tư của Vi bằng). */
  readonly returned: Readonly<Record<string, number>>;
}

export async function loadDmsReportFull(
  cookie: string | null,
  officeId: string,
  year: number,
  branchId?: string,
  firstHalf = false,
): Promise<DmsReportFull | 'error'> {
  const body = await getJson<{
    rows: DmsReportRow[];
    pending?: { domain: string; pending: number }[];
    returned?: { domain: string; returned: number }[];
  }>(
    `/dms/report?officeId=${encodeURIComponent(officeId)}&year=${year}${branchId ? `&branchId=${encodeURIComponent(branchId)}` : ''}${firstHalf ? '&half=1' : ''}`,
    cookie,
  );
  if (body === 'error') return 'error';
  return {
    rows: body.rows,
    pending: Object.fromEntries((body.pending ?? []).map((p) => [p.domain, p.pending])),
    returned: Object.fromEntries((body.returned ?? []).map((p) => [p.domain, p.returned])),
  };
}

export async function loadDmsReport(
  cookie: string | null,
  officeId: string,
  year: number,
  branchId?: string,
  firstHalf = false,
): Promise<DmsReportRow[] | 'error'> {
  const body = await loadDmsReportFull(cookie, officeId, year, branchId, firstHalf);
  return body === 'error' ? 'error' : body.rows;
}

export interface DmsSearchRow {
  readonly case_id: string;
  readonly case_title: string;
  readonly domain: string;
  readonly document_title: string;
  readonly file_id: string;
  readonly file_label: string;
  readonly snippet: string;
}

export interface DmsOcrFilters {
  readonly domain?: string;
  readonly year?: number;
  readonly creator?: string;
  readonly kind?: string;
  readonly branch?: string;
  readonly offset?: number;
}

export const OCR_PAGE_SIZE = 20;

/** Tìm toàn văn trong chữ OCR của tệp scan; chỉ trả hồ sơ người xem được quyền thấy. Lấy thêm 1 dòng để biết còn trang sau. */
export async function searchDmsOcr(
  cookie: string | null,
  officeId: string,
  q: string,
  f: DmsOcrFilters = {},
): Promise<{ rows: DmsSearchRow[]; hasMore: boolean } | 'error'> {
  const params = new URLSearchParams({ officeId, q, limit: String(OCR_PAGE_SIZE + 1) });
  if (f.domain) params.set('domain', f.domain);
  if (f.year) params.set('year', String(f.year));
  if (f.creator) params.set('creator', f.creator);
  if (f.kind) params.set('kind', f.kind);
  if (f.branch) params.set('branch', f.branch);
  if (f.offset) params.set('offset', String(f.offset));
  const body = await getJson<{ rows: DmsSearchRow[] }>(`/dms/search?${params}`, cookie);
  if (body === 'error') return 'error';
  return { rows: body.rows.slice(0, OCR_PAGE_SIZE), hasMore: body.rows.length > OCR_PAGE_SIZE };
}

export interface DmsCaseHit {
  readonly id: string;
  readonly domain: string;
  readonly title: string;
  readonly case_number: string | null;
}

/** Tìm hồ sơ theo số hồ sơ, tiêu đề, thuộc tính (chỉ mục ở DB, đã lọc quyền xem). Dùng cho trang tìm kiếm toàn cục. */
export async function searchDmsCases(
  cookie: string | null,
  officeId: string,
  q: string,
  f: DmsOcrFilters = {},
): Promise<DmsCaseHit[] | 'error'> {
  const params = new URLSearchParams({ officeId, q, limit: '20', total: 'false' });
  if (f.domain) params.set('domain', f.domain);
  if (f.year) params.set('year', String(f.year));
  if (f.creator) params.set('creator', f.creator);
  if (f.kind) params.set('kind', f.kind);
  if (f.branch) params.set('branch', f.branch);
  const body = await getJson<{ rows: DmsCaseHit[] }>(`/dms/case-search?${params}`, cookie);
  return body === 'error' ? 'error' : body.rows;
}

export interface DmsFacet {
  readonly case_id: string;
  readonly creator_name: string | null;
  readonly branch_id: string | null;
  readonly branch_name: string | null;
  readonly doc_kinds: readonly string[];
}

/** Người tạo, chi nhánh, loại tài liệu của từng hồ sơ để lọc danh sách; lỗi thì bỏ qua bộ lọc phụ, không chặn trang. */
export async function loadDmsFacets(
  cookie: string | null,
  officeId: string,
  domainCode: string,
): Promise<DmsFacet[]> {
  const q = new URLSearchParams({ officeId, domain: domainCode });
  const body = await getJson<{ rows: DmsFacet[] }>(`/dms/case-facets?${q}`, cookie);
  return body === 'error' ? [] : body.rows;
}

export interface DmsFacetFilter {
  readonly creator?: string;
  readonly kind?: string;
  readonly branch?: string;
}

/** Khớp bộ lọc phụ: đã chọn mục nào thì hồ sơ phải có đúng giá trị đó; chưa có dữ liệu phụ thì không khớp. */
export function matchFacet(f: DmsFacet | undefined, want: DmsFacetFilter): boolean {
  if (want.creator && f?.creator_name !== want.creator) return false;
  if (want.kind && !f?.doc_kinds.includes(want.kind)) return false;
  if (want.branch && f?.branch_id !== want.branch) return false;
  return true;
}

export interface DmsRevision {
  readonly rev: number;
  readonly title: string;
  readonly attributes: Record<string, unknown>;
  readonly created_at: string;
  readonly created_by_name: string | null;
  readonly reason: string | null;
  readonly created_by?: string | null;
}

/** Phiên bản hồ sơ: rev 0 là bản gốc, rev >= 1 là các bản sửa đổi đã duyệt. Lỗi thì trả rỗng, không chặn trang. */
export async function loadDmsRevisions(
  cookie: string | null,
  caseId: string,
): Promise<DmsRevision[]> {
  const body = await getJson<{ rows: DmsRevision[] }>(
    `/dms/cases/${encodeURIComponent(caseId)}/revisions`,
    cookie,
  );
  return body === 'error' ? [] : body.rows;
}

export interface DmsFieldChange {
  readonly key: string;
  readonly before: string;
  readonly after: string;
}

/** Trường nào khác giữa hai phiên bản liên tiếp (gồm tiêu đề dưới khóa "title"); trống hiện là "—" ở giao diện. */
export function diffRevision(prev: DmsRevision, next: DmsRevision): DmsFieldChange[] {
  const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
  const out: DmsFieldChange[] = [];
  if (prev.title !== next.title) out.push({ key: 'title', before: prev.title, after: next.title });
  for (const k of new Set([...Object.keys(prev.attributes), ...Object.keys(next.attributes)])) {
    const b = str(prev.attributes[k]);
    const a = str(next.attributes[k]);
    if (a !== b) out.push({ key: k, before: b, after: a });
  }
  return out;
}
