import { colsToParam, type ColFilters } from './dms-col-filters';
import { API_URL } from './server';
import type { DmsBookRow, DmsBookSpec, DmsCaseRow, DmsEditGrant, DmsFilter } from './dms';
import { filterToParams } from './dms-filter-params';
import { apiFetch } from './api-fetch';

export {
  filterToParams,
  parseExtraView,
  savedParamsToHref,
  viewHref,
  viewToQuery,
  viewToSavedParams,
  type DmsSavedParams,
  type DmsView,
} from './dms-filter-params';

/**
 * Danh sách hồ sơ DMS ở quy mô lớn: lọc, tìm, đếm và phân trang chạy trong cơ sở dữ liệu (`/dms/case-search`,
 * `/dms/case-facet-counts`, xem docs/engineering/dms-scale-search.md). Web chỉ giữ một trang hồ sơ trong bộ nhớ.
 */

export interface DmsSearchCase extends DmsCaseRow {
  readonly creator_name: string | null;
  readonly branch_id: string | null;
  readonly branch_name: string | null;
  readonly doc_kinds: readonly string[];
  readonly pending_count: number;
  readonly attributes: Record<string, unknown>;
  /** Số hồ sơ tự cấp lúc ghi sổ, ví dụ `030/2026/VB-THV`; nháp và hồ sơ cũ chưa có thì null. */
  readonly case_number: string | null;
  /** Ô tích "Đã trả kết quả": chỉ là dấu hiệu nhìn, không đổi trạng thái hồ sơ. */
  readonly returned: boolean;
  /** SĐT khách hàng (thuộc tính `so_dien_thoai`), hiện trong danh sách và chi tiết, không in vào sổ. */
  readonly phone: string | null;
  /** Admin đã hủy hồ sơ đã ghi sổ (vẫn nằm trong sổ, Ghi chú hiện "Đã hủy ..."). */
  readonly voided?: boolean;
  readonly void_note?: string | null;
  readonly void_reason?: string | null;
  /** Yêu cầu sửa tạm thời đang mở: hiện avatar người xin trong cột "Đã trả KQ". */
  readonly edit_grant?: DmsEditGrant | null;
}

export interface DmsCaseSearchParams {
  readonly officeId: string;
  readonly domain: string;
  readonly filter: DmsFilter;
  readonly year: number;
  readonly q?: string;
  readonly creator?: string;
  readonly branch?: string;
  /** Khoảng ngày giờ ghi sổ (ISO): `from` tính cả mốc, `to` không tính mốc. Có một trong hai thì bỏ lọc theo năm. */
  readonly from?: string;
  readonly to?: string;
  /** Thừa hành viên (chọn nhiều), việc còn dở, đã trả kết quả (migration 0119). */
  readonly thv?: readonly string[];
  readonly open?: boolean;
  readonly returned?: boolean;
  /** Quá hạn báo kết quả tống đạt (0128). */
  readonly overdue?: boolean;
  /** Bộ lọc nghiệp vụ (0126): hình thức tống đạt / tỉnh thành / kết quả (fa) và cơ quan giao (fb). */
  readonly fa?: string;
  readonly fb?: string;
  /** Lọc theo cột (0131). */
  readonly cols?: ColFilters;
  /** Bỏ hồ sơ đã hủy khỏi danh sách (0166). */
  readonly hideVoid?: boolean;
  /** Sắp xếp theo khóa cột (`stt`, `-stt` giảm dần); không có thì theo ghi sổ (xem `sort`). */
  readonly order?: string;
  /** Thứ tự ghi sổ khi không sắp theo cột: mặc định mới nhất trước. */
  readonly sort?: 'newest' | 'oldest';
  readonly limit?: number;
  readonly offset?: number;
  readonly total?: boolean;
}

export interface DmsCaseSearchResult {
  readonly rows: readonly DmsSearchCase[];
  readonly total: number | null;
  /** Tổng bị chặn ở 10.000 (đếm tối đa 10.001): giao diện hiện "10.000+". */
  readonly totalCapped: boolean;
}

export const TOTAL_CAP = 10_000;

function searchQuery(p: DmsCaseSearchParams): URLSearchParams {
  const q = new URLSearchParams({ officeId: p.officeId, domain: p.domain });
  for (const [k, v] of Object.entries(filterToParams(p.filter, p.year)))
    if (v !== undefined) q.set(k, String(v));
  const text = (p.q ?? '').trim();
  if (text) q.set('q', text);
  if (p.creator) q.set('creator', p.creator);
  if (p.branch) q.set('branch', p.branch);
  if (p.thv && p.thv.length > 0) q.set('thv', p.thv.join(','));
  if (p.open !== undefined) q.set('open', String(p.open));
  if (p.returned !== undefined) q.set('returned', String(p.returned));
  if (p.overdue !== undefined) q.set('overdue', String(p.overdue));
  if (p.fa) q.set('fa', p.fa);
  if (p.fb) q.set('fb', p.fb);
  const cols = colsToParam(p.cols);
  if (cols) q.set('cols', cols);
  if (p.hideVoid !== undefined) q.set('hideVoid', String(p.hideVoid));
  if (p.order) q.set('order', p.order);
  if (p.from || p.to) {
    // Khoảng ngày giờ có thể trải qua nhiều năm nên thay cho ô "Năm", không chồng lên nhau.
    q.delete('year');
    if (p.from) q.set('from', p.from);
    if (p.to) q.set('to', p.to);
  }
  return q;
}

/**
 * Liên kết tải Excel đúng tập đang lọc (không có phân trang). Đi qua proxy `/api` của web nên trình duyệt tải trực tiếp,
 * cùng phiên đăng nhập và cùng quyền xem như danh sách.
 */
export function exportCasesHref(p: DmsCaseSearchParams): string {
  const q = searchQuery(p);
  q.set('status', 'RECORDED');
  return `/api/dms/case-search/export?${q}`;
}

/** Chuỗi truy vấn của danh sách đang xem, cho số đếm trong ô lọc theo giá trị của cột (cùng bộ lọc khác, năm, hồ sơ hủy). */
export const colValuesQuery = (p: DmsCaseSearchParams): string => {
  const q = searchQuery(p);
  q.set('status', 'RECORDED');
  return q.toString();
};

async function getJson<T>(path: string, cookie: string | null): Promise<T | 'error'> {
  try {
    const res = await apiFetch(`${API_URL}${path}`, {
      headers: cookie ? { cookie } : {},
      cache: 'no-store',
    });
    return res.ok ? ((await res.json()) as T) : 'error';
  } catch {
    return 'error';
  }
}

export async function searchDmsCases(
  cookie: string | null,
  p: DmsCaseSearchParams,
): Promise<DmsCaseSearchResult | 'error'> {
  const q = searchQuery(p);
  q.set('limit', String(p.limit ?? 10));
  q.set('offset', String(p.offset ?? 0));
  q.set('total', String(p.total ?? true));
  if (p.sort) q.set('sort', p.sort);
  const body = await getJson<{
    rows: DmsSearchCase[];
    total: number | null;
    totalCapped: boolean;
  }>(`/dms/case-search?${q}`, cookie);
  return body === 'error'
    ? 'error'
    : { rows: body.rows, total: body.total, totalCapped: body.totalCapped };
}

/**
 * Hồ sơ xuyên mọi nghiệp vụ và mọi trạng thái (trừ đã hủy), mới nhất trước: dùng cho "Hồ sơ do tôi tạo" (có `creator`)
 * và "Mọi hồ sơ của văn phòng". Phạm vi nhìn thấy do DB quyết định.
 */
export async function searchAllDmsCases(
  cookie: string | null,
  p: {
    readonly officeId: string;
    readonly creator?: string;
    readonly q?: string;
    readonly limit: number;
    readonly offset: number;
  },
): Promise<DmsCaseSearchResult | 'error'> {
  const q = new URLSearchParams({
    officeId: p.officeId,
    limit: String(p.limit),
    offset: String(p.offset),
    total: 'true',
  });
  if (p.creator) q.set('creator', p.creator);
  const text = (p.q ?? '').trim();
  if (text) q.set('q', text);
  const body = await getJson<{
    rows: DmsSearchCase[];
    total: number | null;
    totalCapped: boolean;
  }>(`/dms/case-search?${q}`, cookie);
  return body === 'error'
    ? 'error'
    : { rows: body.rows, total: body.total, totalCapped: body.totalCapped };
}

/** Chỉ cần số đếm của một chip (không tải dòng nào). */
export async function countDmsCases(
  cookie: string | null,
  p: Pick<DmsCaseSearchParams, 'officeId' | 'domain' | 'filter' | 'year' | 'creator'>,
): Promise<number | undefined> {
  const r = await searchDmsCases(cookie, { ...p, limit: 1, total: true });
  return r === 'error' || r.total === null ? undefined : r.total;
}

const NO_FACETS: DmsFacetCounts = {
  creator: [],
  branch: [],
  thv: [],
  fa: [],
  fb: [],
  open: [],
  returned: [],
  overdue: [],
  scan: [],
};

export interface DmsFacetOption {
  readonly value: string;
  readonly label: string;
  readonly n: number;
}
export interface DmsFacetCounts {
  readonly creator: readonly DmsFacetOption[];
  readonly branch: readonly DmsFacetOption[];
  /** Thừa hành viên có hồ sơ trong phạm vi xem; `value` rỗng = chưa chọn (không lọc được). */
  readonly thv: readonly DmsFacetOption[];
  /** Giá trị bộ lọc nghiệp vụ (0126) kèm số hồ sơ. */
  readonly fa: readonly DmsFacetOption[];
  readonly fb: readonly DmsFacetOption[];
  /** `value` 'true'/'false': số hồ sơ còn dở / đã xong, chưa trả / đã trả kết quả; scan: missing, complete, empty. */
  readonly open: readonly DmsFacetOption[];
  readonly returned: readonly DmsFacetOption[];
  /** `value` 'true': số hồ sơ Tống đạt quá hạn báo kết quả (không có nhóm khi bằng 0). */
  readonly overdue: readonly DmsFacetOption[];
  readonly scan: readonly DmsFacetOption[];
}

/** Lựa chọn của ba ô lọc kèm số hồ sơ, đếm theo các bộ lọc khác đang chọn; lỗi thì bỏ qua, không chặn trang. */
export async function loadDmsFacetCounts(
  cookie: string | null,
  p: DmsCaseSearchParams,
): Promise<DmsFacetCounts> {
  const body = await getJson<Partial<Record<keyof DmsFacetCounts, DmsFacetOption[]>>>(
    `/dms/case-facet-counts?${searchQuery(p)}`,
    cookie,
  );
  const empty: DmsFacetCounts = {
    creator: [],
    branch: [],
    thv: [],
    fa: [],
    fb: [],
    open: [],
    returned: [],
    overdue: [],
    scan: [],
  };
  return body === 'error'
    ? empty
    : {
        creator: body.creator ?? [],
        branch: body.branch ?? [],
        thv: body.thv ?? [],
        fa: body.fa ?? [],
        fb: body.fb ?? [],
        open: body.open ?? [],
        returned: body.returned ?? [],
        overdue: body.overdue ?? [],
        scan: body.scan ?? [],
      };
}

/** Dòng sổ (STT + các ô) của đúng các hồ sơ đang hiện trên trang. */
export async function loadBookRowsForCases(
  cookie: string | null,
  officeId: string,
  book: string,
  caseIds: readonly string[],
): Promise<{ book: DmsBookSpec; rows: DmsBookRow[] } | 'error' | null> {
  if (caseIds.length === 0) return null;
  const q = new URLSearchParams({ officeId, book, cases: caseIds.join(',') });
  const body = await getJson<{ book: DmsBookSpec | null; rows: DmsBookRow[] }>(
    `/dms/book-rows-for-cases?${q}`,
    cookie,
  );
  if (body === 'error') return 'error';
  return body.book ? { book: body.book, rows: body.rows } : null;
}

/** Số trang cần hiện: trang đầu, cuối (nếu biết), và hai trang mỗi bên trang hiện tại, chen "…". */
export function pageWindow(page: number, pageCount: number): (number | '…')[] {
  const want = new Set([1, pageCount, page - 2, page - 1, page, page + 1, page + 2]);
  const nums = [...want].filter((n) => n >= 1 && n <= pageCount).sort((a, b) => a - b);
  const out: (number | '…')[] = [];
  nums.forEach((n, i) => {
    const prev = nums[i - 1];
    if (prev !== undefined && n - prev > 1) out.push('…');
    out.push(n);
  });
  return out;
}

export const formatTotal = (total: number, capped: boolean): string =>
  capped ? `${TOTAL_CAP.toLocaleString('vi-VN')}+` : total.toLocaleString('vi-VN');

export interface DmsOcrFacets extends DmsFacetCounts {
  readonly year: readonly DmsFacetOption[];
}

/** Lựa chọn lọc cho trang tìm nội dung scan: toàn văn phòng, chỉ hồ sơ đã ghi sổ (bản nháp không có OCR được tìm). */
export async function loadDmsOcrFacets(
  cookie: string | null,
  officeId: string,
  domain?: string,
): Promise<DmsOcrFacets> {
  const q = new URLSearchParams({ officeId, status: 'RECORDED' });
  if (domain) q.set('domain', domain);
  const body = await getJson<Partial<Record<keyof DmsOcrFacets, DmsFacetOption[]>>>(
    `/dms/case-facet-counts?${q}`,
    cookie,
  );
  return body === 'error'
    ? { ...NO_FACETS, year: [] }
    : {
        creator: body.creator ?? [],
        branch: body.branch ?? [],
        thv: body.thv ?? [],
        fa: body.fa ?? [],
        fb: body.fb ?? [],
        open: body.open ?? [],
        returned: body.returned ?? [],
        overdue: body.overdue ?? [],
        scan: body.scan ?? [],
        year: body.year ?? [],
      };
}
