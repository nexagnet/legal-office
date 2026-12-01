import { CONTROL_KEYS, LABELS, type ControlKey } from './labels';
import { norm } from './text';

const CONTROL_SELECTOR =
  'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=button]):not([type=submit]):not([type=reset]), textarea, select, [role=combobox]';
const LABEL_SELECTOR = 'label, legend, span, div, p, th, td, strong, b, h3, h4, h5';

export type Located = Readonly<Record<ControlKey, HTMLElement | null>>;

function isMatch(text: string, key: ControlKey): boolean {
  const rule = LABELS[key];
  const t = norm(text);
  return (
    rule.exact.includes(t) || rule.prefix.some((p) => t.startsWith(p) && t.length <= p.length + 60)
  );
}

/** Phần tử "lá" mang chữ nhãn: có chữ khớp và không có phần tử con nào cũng khớp (tránh bắt cả khối bọc ngoài). */
function labelCandidates(root: ParentNode, key: ControlKey): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const el of Array.from(root.querySelectorAll<HTMLElement>(LABEL_SELECTOR))) {
    const own = el.textContent ?? '';
    if (own.length > 120 || !isMatch(own, key)) continue;
    const childMatches = Array.from(el.children).some((c) => isMatch(c.textContent ?? '', key));
    if (!childMatches) out.push(el);
  }
  return out;
}

function visible(el: Element): boolean {
  const h = el as HTMLElement;
  return !h.hidden && h.getAttribute('aria-hidden') !== 'true';
}

function controlFor(label: HTMLElement, doc: Document): HTMLElement | null {
  const forId = label.getAttribute('for');
  if (forId) {
    const c = doc.getElementById(forId);
    return c && c.matches(CONTROL_SELECTOR) ? c : null;
  }
  const inner = label.querySelectorAll<HTMLElement>(CONTROL_SELECTOR);
  if (inner.length === 1) return inner[0]!;
  // Đi lên tối đa 4 tầng: lấy khối nhỏ nhất chứa đúng MỘT điều khiển nằm sau nhãn. Nhiều hơn một thì mơ hồ, không đoán.
  let node: HTMLElement | null = label.parentElement;
  for (let depth = 0; node && depth < 4; depth += 1, node = node.parentElement) {
    const all = Array.from(node.querySelectorAll<HTMLElement>(CONTROL_SELECTOR)).filter(
      (c) => visible(c) && label.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
    // Ô chọn tùy biến thường là khối role=combobox bọc một ô nhập: tính là một điều khiển (lấy khối ngoài cùng).
    const after = all.filter((c) => !all.some((o) => o !== c && o.contains(c)));
    if (after.length === 1) return after[0]!;
    if (after.length > 1) return null;
  }
  return null;
}

/**
 * Nhận diện form: tìm điều khiển của từng ô theo nhãn. Ô nào có nhiều nhãn khớp hoặc nhiều điều khiển có thể là của nó
 * thì coi như KHÔNG tìm thấy (null): thà không điền còn hơn điền nhầm ô.
 */
export function locateFields(doc: Document): Located {
  const out: Partial<Record<ControlKey, HTMLElement | null>> = {};
  for (const key of CONTROL_KEYS) {
    const found = new Set<HTMLElement>();
    for (const label of labelCandidates(doc, key)) {
      const c = controlFor(label, doc);
      if (c) found.add(c);
    }
    out[key] = found.size === 1 ? Array.from(found)[0]! : null;
  }
  // Hai nhãn không được trỏ về cùng một điều khiển.
  const seen = new Map<HTMLElement, ControlKey>();
  for (const key of CONTROL_KEYS) {
    const c = out[key];
    if (!c) continue;
    const other = seen.get(c);
    if (other) {
      out[key] = null;
      out[other] = null;
    } else seen.set(c, key);
  }
  return out as Located;
}

export function missingKeys(l: Located): ControlKey[] {
  return CONTROL_KEYS.filter((k) => l[k] === null);
}
