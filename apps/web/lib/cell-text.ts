/**
 * Đọc nội dung đầy đủ của một ô bảng bị cắt chữ (bấm vào ô để xem hết). Thuần DOM, không phụ thuộc React.
 */

/** Phần tử giao diện có tác dụng riêng: bấm vào đó thì làm việc của nó, không mở khung xem ô. */
const INTERACTIVE =
  'a, button, input, select, textarea, label, summary, [role="button"], [role="link"]';

export function isInteractiveTarget(target: EventTarget | null, cell: Element): boolean {
  if (!(target instanceof Element)) return false;
  const hit = target.closest(INTERACTIVE);
  return hit !== null && cell.contains(hit);
}

/** Ô có chữ bị cắt không: chính ô hoặc phần tử con bị che (cắt dòng "…", nowrap, line-clamp). */
export function isCellCut(cell: HTMLElement): boolean {
  const cut = (el: HTMLElement) =>
    el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
  const hides = (el: HTMLElement) => {
    const s = getComputedStyle(el);
    return s.overflowX !== 'visible' || s.overflowY !== 'visible';
  };
  if (hides(cell) && cut(cell)) return true;
  for (const el of cell.querySelectorAll<HTMLElement>('*')) if (hides(el) && cut(el)) return true;
  return false;
}

/** Chữ của ô: khối (div, p, dòng clamp...) xuống dòng; chữ cùng dòng (đánh dấu tìm kiếm, in đậm) nối liền. */
export function cellText(cell: HTMLElement): string {
  let out = '';
  const walk = (node: Node, keepSpaces: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node.textContent ?? '';
      out += keepSpaces ? t : t.replace(/\s+/g, ' ');
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.hidden || node.getAttribute('aria-hidden') === 'true') return;
    if (node.tagName === 'BR') {
      out += '\n';
      return;
    }
    const style = getComputedStyle(node);
    if (style.display === 'none') return;
    const block = style.display !== 'inline' && style.display !== 'contents';
    if (block) out += '\n';
    const pre = style.whiteSpace.startsWith('pre');
    for (const child of node.childNodes) walk(child, pre);
    if (block) out += '\n';
  };
  walk(cell, false);
  return out
    .split('\n')
    .map((l) => l.trim())
    .filter((l, i, a) => l !== '' || (i > 0 && a[i - 1] !== ''))
    .join('\n')
    .trim();
}

/** Tên cột của ô: nhãn bảng khai sẵn (data-label), không thì ô tiêu đề cùng cột. */
export function cellColumnLabel(cell: HTMLTableCellElement): string {
  const declared = cell.getAttribute('data-label');
  if (declared) return declared;
  const table = cell.closest('table');
  const head = table?.tHead;
  if (!head) return '';
  const i = cell.cellIndex;
  const th =
    head.querySelector<HTMLElement>(`[data-leaf="${i}"]`) ??
    head.rows[head.rows.length - 1]?.cells[i];
  return (th?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** Mã hồ sơ / tên dòng (liên kết đầu tiên trong ô tiêu đề dòng), ghi dưới tiêu đề khung xem. */
export function cellRowLabel(cell: HTMLTableCellElement): string {
  const row = cell.parentElement;
  const link = row?.querySelector('th[scope="row"] a');
  return (link?.textContent ?? '').replace(/\s+/g, ' ').trim();
}
