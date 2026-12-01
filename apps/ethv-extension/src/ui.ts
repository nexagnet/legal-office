import type { FieldKey } from './lib/types';

export type RowStatus = 'pending' | 'ok' | 'mismatch' | 'unobserved';

export interface PanelModel {
  readonly soVibang: string;
  readonly expiresInSeconds: number;
  readonly rows: readonly { readonly key: FieldKey; readonly status: RowStatus }[];
  readonly message: { readonly text: string; readonly kind: 'info' | 'error' | 'ok' } | null;
  readonly canFill: boolean;
  readonly overdueConfirm: boolean;
  readonly busy: boolean;
}

export interface PanelHandlers {
  onFill(): void;
  onOverdueConfirm(): void;
  onDiscard(): void;
}

const ROW_LABEL: Record<FieldKey, string> = {
  soVibang: 'Số vi bằng',
  ngayLap: 'Ngày lập vi bằng',
  thvHoTen: 'Thừa hành viên',
  thvSoThe: 'Số thẻ',
  thongTinSuKien: 'Thông tin sự kiện',
};

const STATUS_TEXT: Record<RowStatus, string> = {
  pending: 'Chưa điền',
  ok: 'Khớp',
  mismatch: 'LỆCH',
  unobserved: 'Chưa có',
};

const CSS = `
:host { all: initial; }
.box { position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; width: 320px; background: #fff; color: #111;
  font: 13px/1.45 system-ui, sans-serif; border: 2px solid #1a56db; border-radius: 8px; box-shadow: 0 4px 18px rgba(0,0,0,.25); padding: 12px; }
h2 { margin: 0 0 6px; font-size: 14px; }
.sub { color: #555; margin-bottom: 8px; }
ul { list-style: none; margin: 0 0 8px; padding: 0; }
li { display: flex; justify-content: space-between; padding: 2px 0; border-bottom: 1px solid #eee; }
.ok { color: #1b5e20; } .mismatch { color: #b00020; font-weight: 700; } .unobserved, .pending { color: #666; }
.msg { margin: 8px 0; padding: 6px 8px; border-radius: 4px; } .msg.error { background: #fde7e9; color: #8a0014; }
.msg.ok { background: #e6f4ea; color: #14532d; } .msg.info { background: #e8f0fe; color: #1a3d8f; }
button { font: inherit; padding: 6px 10px; margin-right: 6px; cursor: pointer; }
button.primary { background: #1a56db; color: #fff; border: 0; border-radius: 4px; }
button:disabled { opacity: .6; cursor: default; }
`;

const el = <K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  text?: string,
  cls?: string,
): HTMLElementTagNameMap[K] => {
  const e = doc.createElement(tag);
  if (text !== undefined) e.textContent = text; // textContent: dữ liệu hồ sơ không bao giờ vào innerHTML
  if (cls) e.className = cls;
  return e;
};

/** Khung nổi cạnh form (shadow DOM để không lẫn kiểu dáng với trang eTHV). Không điền, không gửi gì. */
export function createPanel(doc: Document, handlers: PanelHandlers) {
  const host = doc.createElement('div');
  host.id = 'legal-office-ethv-panel';
  const root = host.attachShadow({ mode: 'open' });
  doc.documentElement.appendChild(host);

  function render(m: PanelModel): void {
    root.replaceChildren();
    const style = el(doc, 'style');
    style.textContent = CSS;
    const box = el(doc, 'div', undefined, 'box');
    box.append(el(doc, 'h2', `Legal Office: Vi bằng ${m.soVibang}`));
    const mins = Math.max(0, Math.ceil(m.expiresInSeconds / 60));
    box.append(el(doc, 'div', `Phiếu còn khoảng ${mins} phút. Tiện ích không tự bấm Gửi.`, 'sub'));
    const ul = el(doc, 'ul');
    for (const r of m.rows) {
      const li = el(doc, 'li');
      li.append(
        el(doc, 'span', ROW_LABEL[r.key]),
        el(doc, 'span', STATUS_TEXT[r.status], r.status),
      );
      ul.append(li);
    }
    box.append(ul);
    if (m.message) box.append(el(doc, 'div', m.message.text, `msg ${m.message.kind}`));
    if (m.overdueConfirm) {
      const b = el(doc, 'button', 'Xác nhận khai báo muộn', 'primary');
      b.disabled = m.busy;
      b.addEventListener('click', handlers.onOverdueConfirm);
      box.append(b);
    } else if (m.canFill) {
      const b = el(doc, 'button', 'Điền sẵn vào form', 'primary');
      b.disabled = m.busy;
      b.addEventListener('click', handlers.onFill);
      box.append(b);
    }
    const d = el(doc, 'button', 'Bỏ phiếu');
    d.disabled = m.busy;
    d.addEventListener('click', handlers.onDiscard);
    box.append(d);
    root.append(style, box);
  }

  return { render, remove: () => host.remove(), host };
}
