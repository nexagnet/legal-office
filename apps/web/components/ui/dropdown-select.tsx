'use client';

import { Check } from 'lucide-react';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type Ref,
  type SelectHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';

/** Một dòng trong danh sách, đọc từ các <option> của ô chọn. */
interface Item {
  readonly index: number;
  readonly label: string;
  /** Dòng phụ nhỏ, xám nhạt (vd. chi nhánh): lấy từ `data-hint` của <option>. */
  readonly hint: string;
  readonly disabled: boolean;
  readonly group: string;
}

/** Số dòng từ đó danh sách có ô gõ để lọc. */
const SEARCH_FROM = 6;

const plain = (s: string): string =>
  s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();

function readItems(select: HTMLSelectElement): Item[] {
  return Array.from(select.options).map((o, index) => ({
    index,
    // `data-label`: chữ trong danh sách khi khác chữ hiện ở ô đóng.
    label: (o.dataset.label ?? o.text).trim(),
    hint: (o.dataset.hint ?? '').trim(),
    disabled: o.disabled,
    group: o.parentElement instanceof HTMLOptGroupElement ? o.parentElement.label : '',
  }));
}

/** Tên của ô chọn cho trình đọc màn hình: chữ của <label> bao quanh, bỏ phần của chính ô chọn (các <option>). */
function labelOf(select: HTMLSelectElement): string | undefined {
  const own = select.getAttribute('aria-label');
  if (own) return own;
  const el = select.labels?.[0];
  if (!el) return undefined;
  const copy = el.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('select, [data-select-popup]').forEach((n) => n.remove());
  return copy.textContent?.replace(/\s+/g, ' ').trim() || undefined;
}

type Props = SelectHTMLAttributes<HTMLSelectElement> & {
  readonly ref?: Ref<HTMLSelectElement>;
};

/**
 * Ô chọn dùng chung. Vẫn là `<select>` thật (giá trị trong biểu mẫu, `required`, nhãn, đọc màn hình, sự kiện `change`
 * không đổi), chỉ thay danh sách xổ xuống của trình duyệt bằng danh sách vẽ theo giao diện chung: gõ để lọc khi nhiều
 * dòng, mũi tên/Enter/Esc, dòng phụ nhỏ cho từng mục (`data-hint` trên <option>). Chỉ chọn trong danh sách, không gõ tự do.
 * Kiểu chữ và khung của ô đóng do `className`/CSS của chỗ dùng quyết định như `<select>` thường.
 */
export function DropdownSelect({ ref, onMouseDown, onKeyDown, onClick, ...props }: Props) {
  const own = useRef<HTMLSelectElement | null>(null);
  const [open, setOpen] = useState(false);

  const setRef = (el: HTMLSelectElement | null) => {
    own.current = el;
    if (typeof ref === 'function') ref(el);
    else if (ref) ref.current = el;
  };

  const handleMouseDown = (e: MouseEvent<HTMLSelectElement>) => {
    onMouseDown?.(e);
    if (e.defaultPrevented || props.disabled || e.button !== 0) return;
    e.preventDefault(); // không mở danh sách gốc của trình duyệt
    e.currentTarget.focus();
    setOpen((o) => !o);
  };
  const handleClick = (e: MouseEvent<HTMLSelectElement>) => {
    onClick?.(e);
    if (!props.disabled) e.preventDefault();
  };
  const handleKeyDown = (e: ReactKeyboardEvent<HTMLSelectElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented || props.disabled) return;
    if (
      e.key === ' ' ||
      e.key === 'Enter' ||
      e.key === 'F4' ||
      (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp'))
    ) {
      e.preventDefault();
      setOpen(true);
    }
  };

  return (
    <>
      <select
        {...props}
        ref={setRef}
        aria-expanded={open}
        onMouseDown={handleMouseDown}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
      />
      {open && own.current ? <Listbox select={own.current} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function Listbox({
  select,
  onClose,
}: {
  readonly select: HTMLSelectElement;
  readonly onClose: () => void;
}) {
  const items = useMemo(() => readItems(select), [select]);
  const searchable = items.length >= SEARCH_FROM;
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const q = plain(query.trim());
    return q ? items.filter((i) => plain(`${i.label} ${i.hint}`).includes(q)) : items;
  }, [items, query]);
  const [active, setActive] = useState(() =>
    Math.max(
      0,
      items.findIndex((i) => i.index === select.selectedIndex && !i.disabled),
    ),
  );
  const root = useRef<HTMLDivElement | null>(null);
  const search = useRef<HTMLInputElement | null>(null);
  const listEl = useRef<HTMLDivElement | null>(null);
  const openedAt = useRef(Date.now());
  const [ready, setReady] = useState(false);
  const id = useId();
  const buffer = useRef({ text: '', at: 0 });

  // Chọn một dòng: đổi giá trị của <select> thật rồi phát `change` như khi người dùng chọn bằng ô gốc.
  const choose = (item: Item | undefined) => {
    if (!item || item.disabled) return;
    if (select.selectedIndex !== item.index) {
      select.selectedIndex = item.index;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
    select.focus();
    onClose();
  };

  const move = (from: number, step: 1 | -1): number => {
    for (let n = 1; n <= shown.length; n += 1) {
      const i = (from + step * n + shown.length * 2) % shown.length;
      if (!shown[i]?.disabled) return i;
    }
    return from;
  };

  // Phím điều khiển bắt ở `window` (giai đoạn bắt) để Esc chỉ đóng danh sách, không đóng hộp thoại hay ngăn lọc bên dưới.
  const onKeys = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      select.focus();
      onClose();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => move(a, e.key === 'ArrowDown' ? 1 : -1));
    } else if ((e.key === 'Home' || e.key === 'End') && !searchable) {
      e.preventDefault();
      setActive(e.key === 'Home' ? move(-1, 1) : move(0, -1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      choose(shown[active]);
    } else if (e.key === 'Tab') {
      select.focus();
      onClose();
    } else if (!searchable && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now();
      const b = buffer.current;
      b.text = now - b.at > 700 ? e.key : b.text + e.key;
      b.at = now;
      const needle = plain(b.text);
      const hit = shown.findIndex((i) => !i.disabled && plain(i.label).startsWith(needle));
      if (hit >= 0) setActive(hit);
    }
  };
  useEffect(() => {
    window.addEventListener('keydown', onKeys, true);
    return () => window.removeEventListener('keydown', onKeys, true);
  });

  // Bấm ra ngoài thì đóng; cuộn hoặc đổi cỡ cửa sổ cũng đóng vì danh sách đang gắn theo vị trí lúc mở.
  useEffect(() => {
    const out = (e: Event) => {
      const t = e.target as Node | null;
      if (t && (root.current?.contains(t) || select.contains(t))) return;
      onClose();
    };
    const scroll = (e: Event) => {
      if (e.target instanceof Node && root.current?.contains(e.target)) return;
      // Tiêu điểm vừa chuyển có thể cuộn trang một nhịp ngay sau khi mở: bỏ qua.
      if (Date.now() - openedAt.current < 250) return;
      onClose();
    };
    document.addEventListener('pointerdown', out, true);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('pointerdown', out, true);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', onClose);
    };
  }, [select]);

  // Đặt danh sách ngay dưới ô (hoặc phía trên nếu dưới hết chỗ). Nếu tổ tiên có transform thì `fixed` lệch: đo lại và bù.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const r = select.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(Math.max(r.width, 220), Math.max(vw - 16, 0));
    const left = Math.min(Math.max(8, r.left), Math.max(vw - width - 8, 8));
    const below = vh - r.bottom - 12;
    const above = r.top - 12;
    const flip = below < 200 && above > below;
    el.style.width = `${width}px`;
    el.style.maxHeight = `${Math.max(120, Math.min(340, flip ? above : below))}px`;
    el.style.left = `${left}px`;
    el.style.top = '0px';
    const h = el.offsetHeight;
    const top = flip ? r.top - 4 - h : r.bottom + 4;
    el.style.top = `${top}px`;
    const a = el.getBoundingClientRect();
    if (a.width > 0 || a.height > 0) {
      el.style.left = `${left + (left - a.left)}px`;
      el.style.top = `${top + (top - a.top)}px`;
    }
    setReady(true);
  }, [select, shown.length]);

  // Phần tử `visibility: hidden` không nhận tiêu điểm được: đợi đến khi đã đặt xong vị trí.
  useEffect(() => {
    if (ready) (search.current ?? listEl.current)?.focus({ preventScroll: true });
  }, [ready]);

  useEffect(() => {
    root.current
      ?.querySelector<HTMLElement>('[data-active="true"]')
      ?.scrollIntoView?.({ block: 'nearest' });
  }, [active, shown]);

  const container = select.closest<HTMLElement>('dialog, [role="dialog"]') ?? document.body;
  const label = labelOf(select);
  let lastGroup = '';

  return createPortal(
    <div
      ref={root}
      data-select-popup=""
      className="fixed z-[2000] flex flex-col overflow-hidden rounded-xl border border-line-strong bg-surface text-ink shadow-lg outline-none"
      style={{ visibility: ready ? 'visible' : 'hidden' }}
      onMouseDown={(e) => {
        // Giữ tiêu điểm ở ô lọc khi bấm vào danh sách.
        if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
      }}
    >
      {searchable ? (
        <div className="border-b border-line p-2">
          <input
            ref={search}
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            placeholder="Gõ để lọc…"
            aria-label={label ? `Lọc: ${label}` : 'Lọc danh sách'}
            aria-controls={`${id}-list`}
            aria-activedescendant={shown[active] ? `${id}-${shown[active].index}` : undefined}
            autoComplete="off"
            className="block min-h-9 w-full rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-faint focus-visible:border-accent focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent/20"
          />
        </div>
      ) : null}
      <div
        id={`${id}-list`}
        ref={listEl}
        tabIndex={-1}
        role="listbox"
        aria-label={label}
        aria-activedescendant={
          !searchable && shown[active] ? `${id}-${shown[active].index}` : undefined
        }
        className="min-h-0 overflow-y-auto py-1 outline-none"
      >
        {shown.length === 0 ? (
          <p className="m-0 px-3 py-2 text-sm text-muted">Không có kết quả</p>
        ) : null}
        {shown.map((item, i) => {
          const heading = item.group && item.group !== lastGroup ? item.group : '';
          lastGroup = item.group;
          const selected = item.index === select.selectedIndex;
          return (
            <div key={item.index} role="presentation">
              {heading ? (
                <div className="px-3 pt-2 pb-1 text-xs font-semibold text-muted">{heading}</div>
              ) : null}
              <div
                id={`${id}-${item.index}`}
                role="option"
                aria-selected={selected}
                aria-disabled={item.disabled || undefined}
                data-active={i === active ? 'true' : undefined}
                onMouseMove={() => {
                  if (i !== active && !item.disabled) setActive(i);
                }}
                onClick={() => choose(item)}
                className={
                  'flex cursor-pointer items-start gap-2 px-3 py-2 text-sm ' +
                  (item.disabled
                    ? 'cursor-not-allowed text-faint '
                    : i === active
                      ? 'bg-accent/10 '
                      : '') +
                  (selected ? 'font-semibold' : '')
                }
              >
                <span className="min-w-0 flex-1">
                  <span className="block break-words">{item.label}</span>
                  {item.hint ? (
                    <span className="block text-xs font-normal text-faint">{item.hint}</span>
                  ) : null}
                </span>
                {selected ? (
                  <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>,
    container,
  );
}
