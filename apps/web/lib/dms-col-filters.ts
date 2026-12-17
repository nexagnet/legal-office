/**
 * Lọc theo cột của danh sách 4 nghiệp vụ (migration 0131). Phần thuần: kiểu dữ liệu, đọc/ghi tham số URL `cl`, nhãn chip,
 * và bảng "cột nào của danh sách lọc theo ô sổ nào". Máy chủ đối chiếu lại khóa cột và dựng SQL an toàn.
 */
export interface ColFilter {
  /** Chữ chứa (không phân biệt hoa thường và dấu). */
  readonly c?: string;
  /** Chọn nhiều giá trị gốc. */
  readonly in?: readonly string[];
  /** Khoảng ngày (YYYY-MM-DD), tính cả hai đầu. */
  readonly d?: { readonly from?: string; readonly to?: string };
  /** Có (true) / không (false) giá trị. */
  readonly b?: boolean;
  /** Kèm cả ô TRỐNG khi chọn giá trị (`in`); đứng một mình thì chỉ lấy ô trống. */
  readonly nul?: boolean;
  /** Không chứa / bằng / bắt đầu bằng / kết thúc bằng (không phân biệt hoa thường và dấu). */
  readonly nc?: string;
  readonly eq?: string;
  readonly sw?: string;
  readonly ew?: string;
  /** So sánh số: lớn hơn, nhỏ hơn, từ (>=), đến (<=). */
  readonly n?: {
    readonly gt?: number;
    readonly lt?: number;
    readonly ge?: number;
    readonly le?: number;
  };
  /** Ngày tương đối theo giờ Việt Nam (tính lúc tải danh sách, nên bộ lọc đã lưu luôn mới). */
  readonly dp?: DatePreset;
}
export type DatePreset = 'today' | 'week' | 'month' | 'lastmonth' | 'year';
export const DATE_PRESETS: Readonly<Record<DatePreset, string>> = {
  today: 'Hôm nay',
  week: 'Tuần này',
  month: 'Tháng này',
  lastmonth: 'Tháng trước',
  year: 'Năm nay',
};
export type ColFilters = Readonly<Record<string, ColFilter>>;

export type ColFieldType = 'text' | 'date' | 'choice' | 'num';
export interface ColField {
  /** Khóa thuộc tính sổ (hoặc `stt`) trong chỉ mục. */
  readonly key: string;
  readonly label: string;
  readonly type: ColFieldType;
}

export const MAX_COLS = 12;
const KEY = /^[a-z0-9_]{1,40}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const clean = (raw: unknown): ColFilter | undefined => {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const out: {
    c?: string;
    in?: string[];
    d?: { from?: string; to?: string };
    b?: boolean;
    nul?: boolean;
    nc?: string;
    eq?: string;
    sw?: string;
    ew?: string;
    n?: { gt?: number; lt?: number; ge?: number; le?: number };
    dp?: DatePreset;
  } = {};
  if (typeof r.c === 'string' && r.c.trim()) out.c = r.c.trim().slice(0, 200);
  if (Array.isArray(r.in)) {
    const v = r.in.filter((x): x is string => typeof x === 'string' && x !== '').slice(0, 50);
    if (v.length > 0) out.in = v.map((x) => x.slice(0, 300));
  }
  if (typeof r.d === 'object' && r.d !== null) {
    const d = r.d as Record<string, unknown>;
    const from = typeof d.from === 'string' && DAY.test(d.from) ? d.from : undefined;
    const to = typeof d.to === 'string' && DAY.test(d.to) ? d.to : undefined;
    if (from || to) out.d = { ...(from ? { from } : {}), ...(to ? { to } : {}) };
  }
  if (typeof r.b === 'boolean') out.b = r.b;
  if (r.nul === true) out.nul = true;
  for (const k of ['nc', 'eq', 'sw', 'ew'] as const) {
    const v = r[k];
    if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, 200);
  }
  if (typeof r.n === 'object' && r.n !== null) {
    const n = r.n as Record<string, unknown>;
    const o: { gt?: number; lt?: number; ge?: number; le?: number } = {};
    for (const k of ['gt', 'lt', 'ge', 'le'] as const) {
      const v = n[k];
      if (typeof v === 'number' && Number.isFinite(v)) o[k] = v;
    }
    if (Object.keys(o).length > 0) out.n = o;
  }
  if (typeof r.dp === 'string' && r.dp in DATE_PRESETS) out.dp = r.dp as DatePreset;
  return Object.keys(out).length > 0 ? out : undefined;
};

/** Đọc tham số `cl` (JSON) từ URL; bỏ mọi thứ sai dạng, tối đa 12 cột. */
export function parseCols(raw: string | string[] | undefined): ColFilters {
  const text = Array.isArray(raw) ? raw[0] : raw;
  if (!text || text.length > 4000) return {};
  try {
    const obj = JSON.parse(text) as unknown;
    if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return {};
    const out: Record<string, ColFilter> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (Object.keys(out).length >= MAX_COLS) break;
      const f = KEY.test(k) ? clean(v) : undefined;
      if (f) out[k] = f;
    }
    return out;
  } catch {
    return {};
  }
}

/** Ghi thành chuỗi tham số (URL `cl`, bộ lọc đã lưu `cols`, API `cols`); không có cột nào thì undefined. */
export const colsToParam = (cols: ColFilters | undefined): string | undefined =>
  cols && Object.keys(cols).length > 0 ? JSON.stringify(cols) : undefined;

/** Đặt (hoặc bỏ, khi `f` rỗng) bộ lọc của một cột. */
export function withCol(
  cols: ColFilters | undefined,
  key: string,
  f: ColFilter | undefined,
): ColFilters {
  const { [key]: _old, ...rest } = cols ?? {};
  void _old;
  const next = f ? clean(f) : undefined;
  return next ? { ...rest, [key]: next } : rest;
}

const vnDay = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** Nội dung chip "Đang lọc" của một ô sổ, ví dụ `Người yêu cầu: chứa "Ánh"`. */
export function colChipText(label: string, f: ColFilter): string {
  const parts: string[] = [];
  if (f.c) parts.push(`chứa "${f.c}"`);
  if (f.nc) parts.push(`không chứa "${f.nc}"`);
  if (f.eq) parts.push(`bằng "${f.eq}"`);
  if (f.sw) parts.push(`bắt đầu bằng "${f.sw}"`);
  if (f.ew) parts.push(`kết thúc bằng "${f.ew}"`);
  if (f.n) {
    const { gt, lt, ge, le } = f.n;
    if (ge !== undefined && le !== undefined)
      parts.push(ge === le ? `= ${ge}` : `từ ${ge} đến ${le}`);
    else {
      if (gt !== undefined) parts.push(`> ${gt}`);
      if (lt !== undefined) parts.push(`< ${lt}`);
      if (ge !== undefined) parts.push(`≥ ${ge}`);
      if (le !== undefined) parts.push(`≤ ${le}`);
    }
  }
  if (f.dp) parts.push(DATE_PRESETS[f.dp].toLowerCase());
  if (f.in || f.nul) {
    const n = (f.in?.length ?? 0) + (f.nul ? 1 : 0);
    parts.push(n === 1 ? (f.in ? f.in[0]! : '(Trống)') : `${n} giá trị`);
  }
  if (f.d)
    parts.push(
      f.d.from && f.d.to
        ? `${vnDay(f.d.from)} – ${vnDay(f.d.to)}`
        : f.d.from
          ? `từ ${vnDay(f.d.from)}`
          : `đến ${vnDay(f.d.to!)}`,
    );
  if (f.b !== undefined) parts.push(f.b ? 'có' : 'không có');
  return `${label}: ${parts.join(', ')}`;
}

const t = (key: string, label: string): ColField => ({ key, label, type: 'text' });
const choice = (key: string, label: string): ColField => ({ key, label, type: 'choice' });
const date = (key: string, label: string): ColField => ({ key, label, type: 'date' });
const num = (key: string, label: string): ColField => ({ key, label, type: 'num' });

/**
 * Cột của danh sách (theo `id` trong `listLayoutFor`) -> các ô sổ lọc được. Cột ghép hai ô (người yêu cầu / người phải THA...)
 * có hai ô lọc trong cùng một popover. Cột không có ở đây (Tài liệu · Scan, Đã trả KQ, thao tác) đã có bộ lọc riêng
 * hoặc không lọc theo cột.
 */
export const COLUMN_FILTERS: Readonly<
  Record<string, Readonly<Record<string, readonly ColField[]>>>
> = {
  vibang: {
    stt: [t('stt', 'Mã hồ sơ')],
    phone: [t('so_dien_thoai', 'SĐT khách hàng')],
    nguoi_yeu_cau: [t('nguoi_yeu_cau', 'Người yêu cầu')],
    noi_dung: [t('noi_dung_yeu_cau', 'Nội dung')],
    so_ngay: [t('so_ngay_vi_bang', 'Số, ngày vi bằng'), date('so_ngay_vi_bang', 'Ngày vi bằng')],
    dia_chi: [t('dia_chi_noi_lap', 'Địa chỉ')],
    thv: [t('thua_hanh_vien', 'Thừa hành viên')],
    ghi_chu: [t('ghi_chu', 'Ghi chú')],
  },
  tongdat: {
    stt: [t('stt', 'Mã hồ sơ')],
    phone: [t('so_dien_thoai', 'SĐT khách hàng')],
    loai: [choice('loai_van_ban', 'Loại văn bản')],
    so_ngay: [t('so_ngay_van_ban', 'Số, ngày văn bản'), date('so_ngay_van_ban', 'Ngày văn bản')],
    toa_an: [t('co_quan_toa_an', 'Tòa án')],
    thads: [t('co_quan_thads', 'Cơ quan THADS')],
    ksat: [t('co_quan_kiem_sat', 'Cơ quan kiểm sát')],
    ngay: [date('ngay_tong_dat', 'Ngày tống đạt')],
    hinh_thuc: [choice('hinh_thuc_tong_dat', 'Hình thức')],
    thv: [t('thua_hanh_vien', 'Thừa hành viên')],
    ghi_chu: [t('ghi_chu', 'Ghi chú')],
  },
  xacminh: {
    stt: [t('stt', 'Mã hồ sơ')],
    phone: [t('so_dien_thoai', 'SĐT khách hàng')],
    nguoi: [
      t('nguoi_yeu_cau_thi_hanh_an', 'Người yêu cầu THA'),
      t('nguoi_phai_thi_hanh_an', 'Người phải THA'),
    ],
    noi_dung: [t('noi_dung_xac_minh', 'Nội dung xác minh')],
    hd_qd: [t('hop_dong_dich_vu', 'Hợp đồng dịch vụ'), t('quyet_dinh_xac_minh', 'QĐ xác minh')],
    ket_qua: [choice('ket_qua_xac_minh', 'Kết quả xác minh')],
    thv: [t('thua_hanh_vien', 'Thừa hành viên')],
  },
  tochuc: {
    stt: [t('stt', 'Mã hồ sơ')],
    phone: [t('so_dien_thoai', 'SĐT khách hàng')],
    ben: [t('ben_phai_thi_hanh_an', 'Bên phải THA'), t('ben_duoc_thi_hanh_an', 'Bên được THA')],
    khoan: [t('cac_khoan_phai_thi_hanh_an', 'Các khoản')],
    hd_qd: [
      t('hop_dong_dich_vu', 'Hợp đồng dịch vụ'),
      t('quyet_dinh_thi_hanh_an', 'QĐ thi hành án'),
    ],
    ket_qua: [choice('ket_qua_thi_hanh_an', 'Kết quả THA')],
    thv: [t('thua_hanh_vien', 'Thừa hành viên')],
  },
  vtden: {
    ngay_den: [date('ngay_den', 'Ngày đến')],
    stt: [t('stt', 'Số đến')],
    co_quan_ban_hanh: [t('co_quan_ban_hanh', 'Cơ quan ban hành')],
    so_ky_hieu: [t('so_ky_hieu', 'Số, ký hiệu văn bản')],
    ngay_van_ban: [t('ngay_van_ban', 'Ngày, tháng văn bản'), date('ngay_van_ban', 'Ngày văn bản')],
    don_vi_nguoi_nhan: [t('don_vi_nguoi_nhan', 'Đơn vị, người nhận')],
    ky_nhan: [t('ky_nhan', 'Ký nhận')],
    ghi_chu: [t('ghi_chu', 'Ghi chú')],
  },
  vtdi: {
    stt: [t('stt', 'STT')],
    so_ky_hieu: [t('so_ky_hieu', 'Số, ký hiệu văn bản')],
    ngay_van_ban: [t('ngay_van_ban', 'Ngày, tháng văn bản'), date('ngay_van_ban', 'Ngày văn bản')],
    nguoi_ky: [t('nguoi_ky', 'Người ký')],
    noi_nhan: [t('noi_nhan', 'Nơi nhận văn bản')],
    so_luong_ban: [num('so_luong_ban', 'Số lượng bản')],
    ngay_chuyen_giao: [date('ngay_chuyen_giao', 'Ngày chuyển giao')],
    ghi_chu: [t('ghi_chu', 'Ghi chú')],
  },
  vtnb: {
    stt: [t('stt', 'STT')],
    so_ky_hieu: [t('so_ky_hieu', 'Số, ký hiệu văn bản')],
    ngay_van_ban: [t('ngay_van_ban', 'Ngày, tháng văn bản'), date('ngay_van_ban', 'Ngày văn bản')],
    nguoi_ky: [t('nguoi_ky', 'Người ký')],
    noi_nhan: [t('noi_nhan', 'Nơi nhận văn bản')],
    so_luong_ban: [num('so_luong_ban', 'Số lượng bản')],
    ghi_chu: [t('ghi_chu', 'Ghi chú')],
  },
};

/** Khóa sắp xếp có hợp lệ không: cố định (`stt`, `moi`...) hoặc ô sổ lọc được đúng kiểu (`.d` ngày, `.n` số, không hậu tố = chữ). */
export function sortKeyKnown(sort: string, domain?: string): boolean {
  if (['moi', 'cu', 'stt', '-stt'].includes(sort)) return true;
  const m = /^-?([a-z0-9_]+)(?:\.([dn]))?$/.exec(sort);
  if (!m) return false;
  const want = m[2] === 'd' ? 'date' : m[2] === 'n' ? 'num' : 'text';
  const lists = domain ? [COLUMN_FILTERS[domain]] : Object.values(COLUMN_FILTERS);
  for (const cols of lists)
    for (const fields of Object.values(cols ?? {}))
      for (const f of fields) {
        const ft = f.type === 'choice' ? 'text' : f.type;
        if (f.key === m[1] && ft === want) return true;
      }
  return false;
}

/** Chữ cho chip "Sắp xếp: ..." của một khóa sắp xếp theo cột (`-khóa`, `khóa.d`, `khóa.n`). */
export function sortChipText(domain: string, sort: string): string {
  const fixed: Record<string, string> = {
    stt: 'STT tăng dần',
    '-stt': 'STT giảm dần',
    moi: 'mới ghi sổ nhất',
    cu: 'cũ nhất',
  };
  if (fixed[sort]) return fixed[sort]!;
  const desc = sort.startsWith('-');
  const m = /^-?([a-z0-9_]+)(?:\.([dn]))?$/.exec(sort);
  if (!m) return sort;
  const type: ColFieldType = m[2] === 'd' ? 'date' : m[2] === 'n' ? 'num' : 'text';
  const words = {
    text: ['A → Z', 'Z → A'],
    date: ['cũ → mới', 'mới → cũ'],
    num: ['nhỏ → lớn', 'lớn → nhỏ'],
  }[type];
  return `${colLabel(domain, m[1]!, type)} (${words[desc ? 1 : 0]})`;
}

/** Nhãn của một ô sổ lọc được (dùng cho chip), theo nghiệp vụ. */
export function colLabel(domain: string, key: string, type?: ColFieldType): string {
  for (const fields of Object.values(COLUMN_FILTERS[domain] ?? {}))
    for (const f of fields) if (f.key === key && (!type || f.type === type)) return f.label;
  if (type) return colLabel(domain, key);
  return key === 'stt'
    ? domain === 'vtden'
      ? 'Số đến'
      : domain.startsWith('vt')
        ? 'STT'
        : 'Mã hồ sơ'
    : key;
}
