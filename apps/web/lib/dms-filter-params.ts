import type { DmsFilter } from './dms';
import { colsToParam, parseCols, sortKeyKnown, type ColFilters } from './dms-col-filters';

/** Phần thuần (không đụng máy chủ) của bộ lọc danh sách DMS: dùng được cả ở thành phần chạy trên trình duyệt. */

/** Chip lọc -> bộ lọc của API. Nháp và đã hủy không có năm ghi sổ nên không lọc theo năm. */
export function filterToParams(
  filter: DmsFilter,
  year: number,
): { status: 'RECORDED' | 'DRAFT' | 'CANCELLED'; year?: number; scan?: string } {
  switch (filter) {
    case 'nhap':
      return { status: 'DRAFT' };
    case 'da-huy':
      return { status: 'CANCELLED' };
    case 'thieu-scan':
      return { status: 'RECORDED', year, scan: 'missing' };
    case 'du-scan':
      return { status: 'RECORDED', year, scan: 'complete' };
    default:
      return { status: 'RECORDED', year };
  }
}

/**
 * Cách nhìn hiện tại của trang danh sách (đúng như trên thanh địa chỉ). Đây là NGUỒN SỰ THẬT DUY NHẤT của bộ lọc:
 * trang, chip "Đang lọc", bộ lọc đã lưu và (sau này) nút Xuất Excel đều dựng từ cùng một `DmsView`.
 */
export interface DmsView {
  readonly filter: DmsFilter;
  readonly year?: number;
  readonly q?: string;
  readonly creator?: string;
  readonly branch?: string;
  /** Thừa hành viên (chọn nhiều). */
  readonly thv?: readonly string[];
  /** Việc còn dở: true = còn dở, false = đã xong, không có = không lọc. */
  readonly open?: boolean;
  /** Đã trả kết quả: true / false / không lọc. */
  readonly returned?: boolean;
  /** Quá hạn báo kết quả tống đạt (chỉ Tống đạt): true = quá hạn. */
  readonly overdue?: boolean;
  /** Bộ lọc nghiệp vụ (0126): giá trị thô facet_a (hình thức tống đạt, tỉnh/thành, kết quả...) và facet_b (cơ quan giao). */
  readonly fa?: string;
  readonly fb?: string;
  /** Lọc theo cột (migration 0131): khóa ô sổ -> bộ lọc; trên URL là `cl` (JSON). */
  readonly cols?: ColFilters;
  /**
   * Hiện cả hồ sơ đã hủy (migration 0166). Mặc định (không có) là ẨN hồ sơ đã hủy ở danh sách chính thức; trên URL là `hv=1`.
   */
  readonly showVoid?: boolean;
  /**
   * Cách sắp xếp người dùng đã chọn (URL `sx`): khóa cột, thêm `-` phía trước để giảm dần (`stt`, `-stt`), hoặc `moi` / `cu`
   * (ghi sổ mới / cũ nhất). Không có = mặc định của danh sách (4 nghiệp vụ: theo STT tăng dần như sổ; Văn thư: mới ghi sổ trước).
   */
  readonly sort?: string;
  /** Khoảng ngày giờ tự chọn (`YYYY-MM-DDTHH:mm`, giờ Việt Nam). */
  readonly tu?: string;
  readonly den?: string;
  /** Mốc nhanh (tương đối); có thì thay cho `tu`/`den`. */
  readonly ky?: string;
}

/** Tham số lưu trong DB cho bộ lọc đã lưu: cùng tên với bộ lọc của `/dms/case-search`, thêm `tu`/`den`/`ky`. */
export type DmsSavedParams = Readonly<
  Record<string, string | number | boolean | readonly string[]>
>;

const triState = (v: string | string[] | undefined): boolean | undefined => {
  const x = Array.isArray(v) ? v[0] : v;
  return x === '1' ? true : x === '0' ? false : undefined;
};

/** Các tham số lọc "mới" trên thanh địa chỉ: `thv` (lặp lại nhiều lần), `mo` (việc còn dở), `tra` (đã trả), `ky` (mốc nhanh). */
export function parseExtraView(
  sp: Readonly<Record<string, string | string[] | undefined>>,
  domain?: string,
): {
  thv: string[];
  open?: boolean;
  returned?: boolean;
  overdue?: boolean;
  ky?: string;
  fa?: string;
  fb?: string;
  cols: ColFilters;
  showVoid?: boolean;
  sort?: string;
} {
  const raw = sp.thv === undefined ? [] : Array.isArray(sp.thv) ? sp.thv : sp.thv.split(',');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const thv = [...new Set(raw.map((x) => x.trim()).filter((x) => uuid.test(x)))].slice(0, 20);
  const ky = Array.isArray(sp.ky) ? sp.ky[0] : sp.ky;
  const text = (v: string | string[] | undefined): string | undefined => {
    const x = (Array.isArray(v) ? v[0] : v)?.trim().slice(0, 200);
    return x || undefined;
  };
  return {
    thv,
    open: triState(sp.mo),
    returned: triState(sp.tra),
    overdue: triState(sp.qh),
    ky: ky || undefined,
    fa: text(sp.fa),
    fb: text(sp.fb),
    cols: parseCols(sp.cl),
    showVoid: sp.hv === '1' ? true : undefined,
    sort: parseSort(sp.sx, domain),
  };
}

/**
 * Cách sắp xếp hợp lệ: `stt`, `-stt`, `moi`, `cu`, hoặc khóa của một ô sổ lọc được (`khóa`, `-khóa`, `khóa.d` ngày, `khóa.n` số);
 * lạ thì bỏ (về mặc định), để chip không báo sai thứ tự đang dùng. Biết `domain` thì chỉ nhận ô của nghiệp vụ đó.
 */
export function parseSort(raw: string | string[] | undefined, domain?: string): string | undefined {
  const x = Array.isArray(raw) ? raw[0] : raw;
  return x && sortKeyKnown(x, domain) ? x : undefined;
}

/** Cách nhìn -> chuỗi truy vấn của trang (mọi bộ lọc, kể cả trang `p`). `drop` bỏ một vài khóa (chip ×). */
export function viewToQuery(
  v: DmsView,
  opts: { page?: number; drop?: readonly string[] } = {},
): URLSearchParams {
  const drop = new Set(opts.drop ?? []);
  const qs = new URLSearchParams();
  const put = (k: string, val: string | undefined) => {
    if (val !== undefined && val !== '' && !drop.has(k)) qs.set(k, val);
  };
  if (v.filter !== 'chinh-thuc') put('loc', v.filter);
  put('q', v.q);
  if (v.year !== undefined && !drop.has('year')) qs.set('year', String(v.year));
  put('nt', v.creator);
  put('dv', v.branch);
  if (!drop.has('thv')) for (const t of v.thv ?? []) qs.append('thv', t);
  if (v.open !== undefined) put('mo', v.open ? '1' : '0');
  if (v.returned !== undefined) put('tra', v.returned ? '1' : '0');
  if (v.overdue !== undefined) put('qh', v.overdue ? '1' : '0');
  put('fa', v.fa);
  put('fb', v.fb);
  if (!drop.has('cl')) put('cl', colsToParam(v.cols));
  if (v.showVoid && !drop.has('hv')) qs.set('hv', '1');
  if (!drop.has('sx')) put('sx', v.sort);
  if (v.ky) put('ky', v.ky);
  else {
    put('tu', v.tu);
    put('den', v.den);
  }
  if (opts.page && opts.page > 1) qs.set('p', String(opts.page));
  return qs;
}

export const viewHref = (
  base: string,
  v: DmsView,
  opts: { page?: number; drop?: readonly string[] } = {},
): string => {
  const s = viewToQuery(v, opts).toString();
  return s ? `${base}?${s}` : base;
};

/** Cách nhìn -> tham số lưu. Năm chỉ lưu khi người dùng đã chọn năm cụ thể (không ghim năm mặc định). */
export function viewToSavedParams(v: DmsView): DmsSavedParams {
  const base = filterToParams(v.filter, v.year ?? 0);
  const out: Record<string, string | number | boolean | readonly string[]> = {
    status: base.status,
  };
  if (base.scan) out.scan = base.scan;
  if (v.year && base.year !== undefined && !v.ky && !v.tu && !v.den) out.year = v.year;
  if (v.q?.trim()) out.q = v.q.trim();
  if (v.creator) out.creator = v.creator;
  if (v.branch) out.branch = v.branch;
  // API nhận thv là chuỗi cách nhau dấu phẩy và boolean dạng chữ ('true'/'false'), nên lưu đúng dạng đó.
  if (v.thv && v.thv.length > 0) out.thv = v.thv.join(',');
  if (v.open !== undefined) out.open = String(v.open);
  if (v.returned !== undefined) out.returned = String(v.returned);
  if (v.overdue !== undefined) out.overdue = String(v.overdue);
  if (v.fa) out.fa = v.fa;
  if (v.fb) out.fb = v.fb;
  const cols = colsToParam(v.cols);
  if (cols) out.cols = cols;
  // Mặc định là ẩn hồ sơ đã hủy: chỉ lưu khi người dùng chọn hiện (bộ lọc đã lưu từ trước không có khóa này vẫn ẩn).
  if (v.showVoid) out.hideVoid = 'false';
  if (v.sort) out.order = v.sort;
  if (v.ky) out.ky = v.ky;
  else {
    if (v.tu) out.tu = v.tu;
    if (v.den) out.den = v.den;
  }
  return out;
}

const asText = (x: unknown): string | undefined =>
  typeof x === 'string' ? x : Array.isArray(x) ? x.join(',') : undefined;
const asBool = (x: unknown): boolean | undefined =>
  x === true || x === 'true' || x === '1'
    ? true
    : x === false || x === 'false' || x === '0'
      ? false
      : undefined;

/** `cols` lưu dạng chuỗi JSON; bản cũ của máy chủ lưu thành đối tượng (do lược đồ biến chuỗi thành đối tượng trước khi ghi DB). */
const asCols = (x: unknown): ColFilters | undefined =>
  typeof x === 'string'
    ? parseCols(x)
    : typeof x === 'object' && x !== null && !Array.isArray(x)
      ? parseCols(JSON.stringify(x))
      : undefined;

/** Tham số lưu -> đường dẫn trang danh sách (`base` + chuỗi truy vấn). Hiểu cả giá trị cũ (chưa có thv/open/returned/ky). */
export function savedParamsToHref(base: string, p: DmsSavedParams): string {
  let loc: DmsFilter = 'chinh-thuc';
  if (p.status === 'DRAFT') loc = 'nhap';
  else if (p.status === 'CANCELLED') loc = 'da-huy';
  else if (p.scan === 'missing') loc = 'thieu-scan';
  else if (p.scan === 'complete') loc = 'du-scan';
  const year = typeof p.year === 'number' ? p.year : Number(p.year);
  return viewHref(base, {
    filter: loc,
    q: typeof p.q === 'string' ? p.q : undefined,
    year: p.year !== undefined && Number.isFinite(year) ? year : undefined,
    creator: typeof p.creator === 'string' ? p.creator : undefined,
    branch: typeof p.branch === 'string' ? p.branch : undefined,
    thv: asText(p.thv)?.split(',').filter(Boolean),
    open: asBool(p.open),
    returned: asBool(p.returned),
    overdue: asBool(p.overdue),
    fa: typeof p.fa === 'string' ? p.fa : undefined,
    fb: typeof p.fb === 'string' ? p.fb : undefined,
    cols: asCols(p.cols),
    showVoid: asBool(p.hideVoid) === false ? true : undefined,
    sort: parseSort(asText(p.order)),
    ky: asText(p.ky),
    tu: asText(p.tu),
    den: asText(p.den),
  });
}
