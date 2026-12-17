import { DATE_PRESETS, type ColFilter, type DatePreset } from './dms-col-filters';

/**
 * Điều kiện lọc của một ô trong ô phễu cột (kiểu "Lọc theo điều kiện" của Google Bảng tính). Phần thuần: đổi giữa dạng chọn trong
 * danh sách (điều kiện + giá trị) và bộ lọc lưu trên URL (`ColFilter`). Một ô chỉ có MỘT điều kiện tại một thời điểm; chọn giá trị
 * trong danh sách (`in`, `nul`) đi riêng và kết hợp AND với điều kiện.
 */

export type TextOp = 'c' | 'nc' | 'eq' | 'sw' | 'ew' | 'blank' | 'nonblank';
export const TEXT_OPS: readonly { readonly op: TextOp; readonly label: string }[] = [
  { op: 'c', label: 'Chứa' },
  { op: 'nc', label: 'Không chứa' },
  { op: 'eq', label: 'Bằng' },
  { op: 'sw', label: 'Bắt đầu bằng' },
  { op: 'ew', label: 'Kết thúc bằng' },
  { op: 'blank', label: 'Trống' },
  { op: 'nonblank', label: 'Không trống' },
];
const TEXT_KEYS = ['c', 'nc', 'eq', 'sw', 'ew'] as const;

export const textOpOf = (d: ColFilter | undefined): TextOp => {
  for (const k of TEXT_KEYS) if (d?.[k] !== undefined && k !== 'c') return k;
  if (d?.b === false) return 'blank';
  if (d?.b === true) return 'nonblank';
  return 'c';
};

/** Chữ đang nhập của điều kiện chữ (rỗng khi điều kiện là Trống/Không trống). */
export const textValueOf = (d: ColFilter | undefined): string =>
  d?.nc ?? d?.eq ?? d?.sw ?? d?.ew ?? d?.c ?? '';

/** Đặt điều kiện chữ (giữ nguyên phần chọn giá trị, ngày, số của ô). `value` giữ nguyên chữ đang gõ (kể cả dấu cách cuối). */
export function applyTextOp(d: ColFilter | undefined, op: TextOp, value: string): ColFilter {
  const { c: _c, nc: _nc, eq: _eq, sw: _sw, ew: _ew, b: _b, ...rest } = d ?? {};
  void [_c, _nc, _eq, _sw, _ew, _b];
  if (op === 'blank') return { ...rest, b: false };
  if (op === 'nonblank') return { ...rest, b: true };
  return { ...rest, [op]: value };
}

export type DateOp = 'range' | 'from' | 'to' | 'on' | DatePreset | 'blank' | 'nonblank';
export const DATE_OPS: readonly { readonly op: DateOp; readonly label: string }[] = [
  { op: 'range', label: 'Trong khoảng' },
  { op: 'from', label: 'Từ ngày' },
  { op: 'to', label: 'Đến ngày' },
  { op: 'on', label: 'Đúng ngày' },
  ...(Object.entries(DATE_PRESETS) as [DatePreset, string][]).map(([op, label]) => ({ op, label })),
  { op: 'blank', label: 'Trống' },
  { op: 'nonblank', label: 'Không trống' },
];

export function dateOpOf(d: ColFilter | undefined): DateOp {
  if (d?.dp) return d.dp;
  if (d?.d?.from && d.d.to) return d.d.from === d.d.to ? 'on' : 'range';
  if (d?.d?.from) return 'from';
  if (d?.d?.to) return 'to';
  if (d?.b === false) return 'blank';
  if (d?.b === true) return 'nonblank';
  return 'range';
}

/** Đặt điều kiện ngày; `from`/`to` là ngày YYYY-MM-DD đang chọn (rỗng thì bỏ). */
export function applyDateOp(
  d: ColFilter | undefined,
  op: DateOp,
  from: string,
  to: string,
): ColFilter {
  const { d: _d, dp: _dp, b: _b, ...rest } = d ?? {};
  void [_d, _dp, _b];
  if (op === 'blank') return { ...rest, b: false };
  if (op === 'nonblank') return { ...rest, b: true };
  if (op === 'today' || op === 'week' || op === 'month' || op === 'lastmonth' || op === 'year')
    return { ...rest, dp: op };
  const f = from || undefined;
  const t = to || undefined;
  if (op === 'from') return f ? { ...rest, d: { from: f } } : rest;
  if (op === 'to') return t ? { ...rest, d: { to: t } } : rest;
  if (op === 'on') return f ? { ...rest, d: { from: f, to: f } } : rest;
  return f || t ? { ...rest, d: { ...(f ? { from: f } : {}), ...(t ? { to: t } : {}) } } : rest;
}

export type NumOp = 'gt' | 'lt' | 'range' | 'eq' | 'blank' | 'nonblank';
export const NUM_OPS: readonly { readonly op: NumOp; readonly label: string }[] = [
  { op: 'gt', label: 'Lớn hơn' },
  { op: 'lt', label: 'Nhỏ hơn' },
  { op: 'range', label: 'Trong khoảng' },
  { op: 'eq', label: 'Bằng' },
  { op: 'blank', label: 'Trống' },
  { op: 'nonblank', label: 'Không trống' },
];

export function numOpOf(d: ColFilter | undefined): NumOp {
  const n = d?.n;
  if (n?.ge !== undefined && n.le !== undefined) return n.ge === n.le ? 'eq' : 'range';
  if (n?.gt !== undefined) return 'gt';
  if (n?.lt !== undefined) return 'lt';
  if (n?.ge !== undefined || n?.le !== undefined) return 'range';
  if (d?.b === false) return 'blank';
  if (d?.b === true) return 'nonblank';
  return 'gt';
}

/** Số gõ theo kiểu Việt Nam (dấu phẩy thập phân) hoặc dấu chấm; rỗng hoặc không phải số thì undefined. */
export function parseNum(text: string): number | undefined {
  const t = text.trim().replace(',', '.');
  if (!/^-?\d{1,15}(\.\d{1,6})?$/.test(t)) return undefined;
  return Number(t);
}

/** Đặt điều kiện số từ hai ô đang gõ (`a` là ô thứ nhất, `b` là ô "đến"). */
export function applyNumOp(d: ColFilter | undefined, op: NumOp, a: string, b: string): ColFilter {
  const { n: _n, b: _b, ...rest } = d ?? {};
  void [_n, _b];
  if (op === 'blank') return { ...rest, b: false };
  if (op === 'nonblank') return { ...rest, b: true };
  const x = parseNum(a);
  const y = parseNum(b);
  if (op === 'gt') return x === undefined ? rest : { ...rest, n: { gt: x } };
  if (op === 'lt') return x === undefined ? rest : { ...rest, n: { lt: x } };
  if (op === 'eq') return x === undefined ? rest : { ...rest, n: { ge: x, le: x } };
  if (x === undefined && y === undefined) return rest;
  return {
    ...rest,
    n: { ...(x !== undefined ? { ge: x } : {}), ...(y !== undefined ? { le: y } : {}) },
  };
}

/** Chữ hiện trong hai ô số từ bộ lọc đã có (để sửa lại). */
export function numTextsOf(d: ColFilter | undefined): [string, string] {
  const n = d?.n;
  const s = (v: number | undefined) => (v === undefined ? '' : String(v).replace('.', ','));
  const op = numOpOf(d);
  if (op === 'gt') return [s(n?.gt), ''];
  if (op === 'lt') return [s(n?.lt), ''];
  if (op === 'eq') return [s(n?.ge), ''];
  return [s(n?.ge), s(n?.le)];
}
