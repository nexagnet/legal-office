import { matchesThv } from './fill';
import { norm, normValue } from './text';
import type { EthvFields, FieldKey } from '../lib/types';
import type { Observed } from './fill';
import type { ListedItem } from '../lib/protocol';

/**
 * Đọc bản khai báo đã gửi ngay trên màn eTHV (chỉ đọc chữ hiển thị, không bấm gì): mã khai báo, trạng thái và các ô đọc được.
 * Hai dạng màn được nhận diện theo chữ tiêu đề cột/nhãn: bảng (có dòng chứa đúng số vi bằng) và cặp nhãn-giá trị (chi tiết).
 * Không tìm thấy thì trả null; nhân viên nhập mã tay (khi đó các ô chưa đối chiếu được sẽ được ghi nhận là "chưa quan sát").
 */
export interface DeclaredRecord {
  readonly code: string;
  readonly status: string | null;
  readonly observed: Observed;
}

const CODE_HEADERS = ['mã khai báo', 'mã số khai báo', 'mã hồ sơ', 'mã'];
const STATUS_HEADERS = ['trạng thái', 'trạng thái khai báo'];
const HEADERS: Record<FieldKey, readonly string[]> = {
  soVibang: ['số vi bằng'],
  ngayLap: ['ngày lập vi bằng', 'ngày lập'],
  thvHoTen: ['thừa hành viên lập vi bằng', 'thừa hành viên'],
  thvSoThe: [],
  thongTinSuKien: ['thông tin sự kiện', 'nội dung'],
};

const text = (e: Element | null | undefined) => normValue(e?.textContent ?? '');

function colIndex(headers: string[], names: readonly string[], prefix = false): number {
  return headers.findIndex(
    (h) => names.includes(h) || (prefix && names.some((n) => h.startsWith(n))),
  );
}

function observedFrom(get: (key: FieldKey) => string | null, f: EthvFields): Observed {
  const out: Observed = {};
  out.soVibang = get('soVibang');
  out.ngayLap = get('ngayLap');
  out.thongTinSuKien = get('thongTinSuKien');
  const thv = get('thvHoTen');
  if (thv === null) {
    out.thvHoTen = null;
    out.thvSoThe = null;
  } else if (matchesThv(thv, f)) {
    out.thvHoTen = f.thvHoTen;
    out.thvSoThe = f.thvSoThe;
  } else {
    out.thvHoTen = thv;
    out.thvSoThe = thv;
  }
  return out;
}

function fromTables(doc: Document, f: EthvFields): DeclaredRecord | null {
  const found: DeclaredRecord[] = [];
  for (const table of Array.from(doc.querySelectorAll('table'))) {
    const headRow = table.querySelector('thead tr') ?? table.querySelector('tr');
    if (!headRow) continue;
    const headers = Array.from(headRow.children).map((c) => norm(c.textContent ?? ''));
    const iNo = colIndex(headers, HEADERS.soVibang);
    const iCode = colIndex(headers, CODE_HEADERS);
    if (iNo < 0 || iCode < 0) continue;
    for (const row of Array.from(table.querySelectorAll('tbody tr, tr')).filter(
      (r) => r !== headRow,
    )) {
      const cells = Array.from(row.children);
      if (norm(cells[iNo]?.textContent ?? '') !== norm(f.soVibang)) continue;
      const cell = (names: readonly string[], prefix = false) => {
        const i = colIndex(headers, names, prefix);
        return i < 0 ? null : text(cells[i]) || null;
      };
      const code = text(cells[iCode]);
      if (!code) continue;
      found.push({
        code,
        status: cell(STATUS_HEADERS),
        observed: observedFrom(
          (k) => (k === 'thvSoThe' ? null : cell(HEADERS[k], k === 'thongTinSuKien')),
          f,
        ),
      });
    }
  }
  // Hai dòng cùng số vi bằng thì mơ hồ: không đoán.
  return found.length === 1 ? found[0]! : null;
}

function valueNextTo(label: Element): string | null {
  const sib = label.nextElementSibling;
  if (sib) return text(sib) || null;
  const parent = label.parentElement;
  const others = parent ? Array.from(parent.children).filter((c) => c !== label) : [];
  return others.length === 1 ? text(others[0]) || null : null;
}

function fromPairs(doc: Document, f: EthvFields): DeclaredRecord | null {
  const labels = new Map<string, Element>();
  for (const el of Array.from(doc.querySelectorAll('dt, th, label, span, div, strong, b, td'))) {
    if ((el.textContent ?? '').length > 80 || el.children.length > 0) continue;
    const key = norm(el.textContent ?? '');
    if (key && !labels.has(key)) labels.set(key, el);
  }
  const get = (names: readonly string[], prefix = false): string | null => {
    for (const [k, el] of labels) {
      if (names.includes(k) || (prefix && names.some((n) => k.startsWith(n)))) {
        const v = valueNextTo(el);
        if (v) return v;
      }
    }
    return null;
  };
  const code = get(CODE_HEADERS.filter((c) => c !== 'mã'));
  const no = get(HEADERS.soVibang);
  if (!code || !no || norm(no) !== norm(f.soVibang)) return null;
  return {
    code,
    status: get(STATUS_HEADERS),
    observed: observedFrom(
      (k) => (k === 'thvSoThe' ? null : get(HEADERS[k], k === 'thongTinSuKien')),
      f,
    ),
  };
}

export function readDeclaration(doc: Document, f: EthvFields): DeclaredRecord | null {
  return fromTables(doc, f) ?? fromPairs(doc, f);
}

/**
 * Đọc danh sách "Dữ liệu đã khai báo" (bảng có cột mã khai báo và số vi bằng) để đối chiếu hai chiều. Chỉ đọc chữ hiển thị;
 * đọc tối đa `MAX_LISTED_ROWS + 1` dòng để người gọi biết danh sách bị cắt (khi đó không được đối chiếu chiều "thiếu").
 * Không có bảng như vậy thì mảng rỗng.
 */
export const MAX_LISTED_ROWS = 500;

export function readDeclaredList(doc: Document): ListedItem[] {
  const out: ListedItem[] = [];
  for (const table of Array.from(doc.querySelectorAll('table'))) {
    const headRow = table.querySelector('thead tr') ?? table.querySelector('tr');
    if (!headRow) continue;
    const headers = Array.from(headRow.children).map((c) => norm(c.textContent ?? ''));
    const iNo = colIndex(headers, HEADERS.soVibang);
    const iCode = colIndex(headers, CODE_HEADERS);
    if (iNo < 0 || iCode < 0) continue;
    const iDate = colIndex(headers, HEADERS.ngayLap);
    const iStatus = colIndex(headers, STATUS_HEADERS);
    for (const row of Array.from(table.querySelectorAll('tr')).filter((r) => r !== headRow)) {
      const cells = Array.from(row.children);
      const no = text(cells[iNo]);
      if (!no) continue;
      out.push({
        soVibang: no,
        ngayLap: iDate < 0 ? null : text(cells[iDate]) || null,
        code: text(cells[iCode]) || null,
        status: iStatus < 0 ? null : text(cells[iStatus]) || null,
      });
      if (out.length > MAX_LISTED_ROWS) return out;
    }
  }
  return out;
}
