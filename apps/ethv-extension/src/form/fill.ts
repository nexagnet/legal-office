import type { ControlKey } from './labels';
import { ddmmyyyyToIso, norm, normValue, stripDiacritics } from './text';
import type { EthvFields, FieldKey } from '../lib/types';

export type FillOutcome = { readonly ok: true } | { readonly ok: false; readonly why: string };
export type Observed = Partial<Record<FieldKey, string | null>>;

const OPTION_SELECTOR =
  '[role=option], .ng-option, .mat-option, mat-option, .ant-select-item-option, .p-dropdown-item, li[data-value], .dropdown-item, .select2-results__option';

const THV_NOT_FOUND =
  'Không thấy Thừa hành viên trong danh sách eTHV (kiểm tra đã khai báo Thừa hành viên trên eTHV chưa).';
const THV_AMBIGUOUS = 'Nhiều Thừa hành viên khớp, không tự chọn.';

/** Đặt giá trị theo cách khung giao diện (React, Angular, Vue) nhận ra: dùng hàm đặt gốc rồi bắn sự kiện. */
export function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  el.focus();
  if (setter) setter.call(el, value);
  else el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new Event('blur', { bubbles: false }));
}

const isTextLike = (el: HTMLElement): el is HTMLInputElement | HTMLTextAreaElement =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type !== 'file');

export interface FillDeps {
  /** Chờ (ms); bản thử thay bằng hàm không chờ. */
  readonly sleep: (ms: number) => Promise<void>;
  readonly doc: Document;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const defaultDeps = (doc: Document): FillDeps => ({ sleep: realSleep, doc });

function displayedText(el: HTMLElement): string {
  if (el instanceof HTMLSelectElement) return el.selectedOptions[0]?.textContent ?? '';
  if (isTextLike(el)) return el.value;
  // Ô chọn tùy biến: chữ đang hiển thị nằm trong ô nhập bên trong hoặc trong chính phần tử.
  const inner = el.querySelector<HTMLInputElement>('input');
  return inner && inner.value ? inner.value : (el.textContent ?? '');
}

/** Số thẻ phải xuất hiện nguyên vẹn (không là một phần của số dài hơn) trong chữ hiển thị. */
function hasCardNo(text: string, cardNo: string): boolean {
  const esc = cardNo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}-])${esc}($|[^\\p{L}\\p{N}-])`, 'iu').test(
    text.normalize('NFC'),
  );
}

function hasName(text: string, name: string): boolean {
  return stripDiacritics(norm(text)).includes(stripDiacritics(norm(name)));
}

export const matchesThv = (text: string, f: EthvFields): boolean =>
  hasCardNo(text, f.thvSoThe) && hasName(text, f.thvHoTen);

async function fillThv(el: HTMLElement, f: EthvFields, deps: FillDeps): Promise<FillOutcome> {
  if (el instanceof HTMLSelectElement) {
    const hits = Array.from(el.options).filter((o) => matchesThv(o.textContent ?? '', f));
    if (hits.length !== 1)
      return { ok: false, why: hits.length === 0 ? THV_NOT_FOUND : THV_AMBIGUOUS };
    el.value = hits[0]!.value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true };
  }
  // Ô chọn có tìm kiếm: gõ số thẻ, chờ danh sách, chọn đúng một dòng khớp cả số thẻ và họ tên.
  const input = isTextLike(el) ? el : el.querySelector<HTMLInputElement>('input');
  if (!input || input.disabled || input.readOnly)
    return { ok: false, why: 'Ô Thừa hành viên không cho gõ tìm kiếm.' };
  setNativeValue(input, f.thvSoThe);
  let hits: HTMLElement[] = [];
  for (let i = 0; i < 15; i += 1) {
    await deps.sleep(200);
    hits = Array.from(deps.doc.querySelectorAll<HTMLElement>(OPTION_SELECTOR)).filter((o) =>
      matchesThv(o.textContent ?? '', f),
    );
    if (hits.length > 0) break;
  }
  if (hits.length !== 1)
    return { ok: false, why: hits.length === 0 ? THV_NOT_FOUND : THV_AMBIGUOUS };
  for (const type of ['mousedown', 'mouseup', 'click'])
    hits[0]!.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
  await deps.sleep(100);
  return { ok: true };
}

/** Điền một ô. Không bao giờ bấm nút Gửi. Trả lý do khi không điền được (để hiện cho nhân viên). */
export async function fillControl(
  key: ControlKey,
  el: HTMLElement,
  f: EthvFields,
  deps: FillDeps,
): Promise<FillOutcome> {
  if (key === 'thvHoTen') return fillThv(el, f, deps);
  if (!isTextLike(el)) return { ok: false, why: 'Loại ô không hỗ trợ điền tự động.' };
  if (el.disabled || el.readOnly)
    return { ok: false, why: 'Ô đang khóa hoặc chỉ cho chọn từ lịch; hãy nhập tay.' };
  if (key === 'ngayLap') {
    const isDateInput = el instanceof HTMLInputElement && el.type === 'date';
    const iso = ddmmyyyyToIso(f.ngayLap);
    if (isDateInput && !iso) return { ok: false, why: 'Ngày không đúng dạng DD/MM/YYYY.' };
    setNativeValue(el, isDateInput ? iso! : f.ngayLap);
    return { ok: true };
  }
  setNativeValue(el, key === 'soVibang' ? f.soVibang : f.thongTinSuKien);
  return { ok: true };
}

/**
 * Đọc lại giá trị đang có trong form để so với phiếu. Ô Thừa hành viên: nếu chữ hiển thị chứa đúng số thẻ và họ tên thì báo
 * đúng hai giá trị của phiếu, ngược lại báo chính chữ đang hiển thị (sẽ bị tính là lệch); ô trống là null (chưa quan sát).
 */
export function readControl(key: ControlKey, el: HTMLElement, f: EthvFields): Observed {
  if (key === 'thvHoTen') {
    const t = displayedText(el);
    if (normValue(t) === '' || (el instanceof HTMLSelectElement && el.value === ''))
      return { thvHoTen: null, thvSoThe: null };
    return matchesThv(t, f)
      ? { thvHoTen: f.thvHoTen, thvSoThe: f.thvSoThe }
      : { thvHoTen: t, thvSoThe: t };
  }
  const raw = displayedText(el);
  if (key === 'ngayLap' && el instanceof HTMLInputElement && el.type === 'date') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    return { ngayLap: m ? `${m[3]}/${m[2]}/${m[1]}` : raw === '' ? null : raw };
  }
  return { [key]: raw === '' ? null : raw } as Observed;
}
