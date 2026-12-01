import type { ReconcileSummary } from './lib/protocol';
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
  /** Đã "bắt đầu": hiện phần ghi nhận mã khai báo sau khi nhân viên tự bấm Gửi. */
  readonly afterSubmit: boolean;
  /** Bản khai báo đọc được trên màn hình (chờ nhân viên xác nhận ghi nhận). */
  readonly found: { readonly code: string; readonly status: string | null } | null;
}

export interface PanelHandlers {
  onFill(): void;
  onOverdueConfirm(): void;
  onDiscard(): void;
  onRead(): void;
  onRecord(manualCode: string): void;
  onReconcile(): void;
}

export interface ListModel {
  readonly count: number;
  readonly busy: boolean;
  readonly message: { readonly text: string; readonly kind: 'info' | 'error' | 'ok' } | null;
  readonly result: ReconcileSummary | null;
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
input.code { width: 100%; box-sizing: border-box; margin: 6px 0; padding: 5px; font: inherit; }
.after { margin: 8px 0; padding-top: 6px; border-top: 1px solid #ddd; }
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
    if (m.afterSubmit) {
      const sec = el(doc, 'div', undefined, 'after');
      sec.append(
        el(
          doc,
          'div',
          'Sau khi tự bấm Gửi và thấy bản khai báo trên eTHV, ghi nhận lại vào Legal Office:',
          'sub',
        ),
      );
      if (m.found) {
        sec.append(
          el(
            doc,
            'div',
            `Đọc được mã ${m.found.code}${m.found.status ? ` (${m.found.status})` : ''}.`,
            'msg info',
          ),
        );
      } else {
        const read = el(doc, 'button', 'Đọc mã khai báo trên màn hình');
        read.disabled = m.busy;
        read.addEventListener('click', handlers.onRead);
        sec.append(read);
      }
      const input = doc.createElement('input');
      input.type = 'text';
      input.placeholder = m.found ? '' : 'Hoặc nhập mã khai báo';
      input.className = 'code';
      input.hidden = m.found !== null;
      const rec = el(doc, 'button', 'Ghi nhận vào Legal Office', 'primary');
      rec.disabled = m.busy;
      rec.addEventListener('click', () => handlers.onRecord(input.value));
      sec.append(input, rec);
      box.append(sec);
    }
    const d = el(doc, 'button', 'Bỏ phiếu');
    d.disabled = m.busy;
    d.addEventListener('click', handlers.onDiscard);
    box.append(d);
    root.append(style, box);
  }

  function renderList(m: ListModel): void {
    root.replaceChildren();
    const style = el(doc, 'style');
    style.textContent = CSS;
    const box = el(doc, 'div', undefined, 'box');
    box.append(el(doc, 'h2', `Legal Office: đối chiếu ${m.count} dòng đã khai báo`));
    box.append(
      el(
        doc,
        'div',
        'Chỉ đọc chữ trên màn hình, không bấm gì trên eTHV. Kết quả "chưa thấy trên eTHV" chỉ đúng khi danh sách đang hiện đủ (không lọc, không phân trang).',
        'sub',
      ),
    );
    if (m.message) box.append(el(doc, 'div', m.message.text, `msg ${m.message.kind}`));
    const r = m.result;
    if (r) {
      const ul = el(doc, 'ul');
      const row = (label: string, value: string, cls: string) => {
        const li = el(doc, 'li');
        li.append(el(doc, 'span', label), el(doc, 'span', value, cls));
        ul.append(li);
      };
      const nums = (xs: readonly (string | null)[]) =>
        xs.filter(Boolean).slice(0, 5).join(', ') + (xs.length > 5 ? '…' : '');
      row('Khớp hoàn toàn', String(r.matched), 'ok');
      row(
        'Có trên eTHV, không có hồ sơ',
        String(r.notInLegalOffice.length),
        r.notInLegalOffice.length ? 'mismatch' : 'ok',
      );
      row(
        'Có hồ sơ, Legal Office chưa ghi nhận',
        String(r.notRecordedHere.length),
        r.notRecordedHere.length ? 'mismatch' : 'ok',
      );
      row('Lệch ngày hoặc mã', String(r.differs.length), r.differs.length ? 'mismatch' : 'ok');
      const amb = r.ambiguous ?? [];
      if (amb.length) row('Trùng số giữa nhiều hồ sơ (tự kiểm)', String(amb.length), 'mismatch');
      const overdue = r.missingOnEthv.filter((x) => x.overdue);
      row(
        'Chưa thấy trên eTHV (quá hạn)',
        `${r.missingOnEthv.length} (${overdue.length})`,
        overdue.length ? 'mismatch' : 'pending',
      );
      box.append(ul);
      if (r.notInLegalOffice.length)
        box.append(
          el(
            doc,
            'div',
            `Không có hồ sơ: ${nums(r.notInLegalOffice.map((x) => x.soVibang))}`,
            'sub',
          ),
        );
      if (r.notRecordedHere.length)
        box.append(
          el(
            doc,
            'div',
            `Chưa ghi nhận: ${nums(r.notRecordedHere.map((x) => x.caseNumber))}`,
            'sub',
          ),
        );
      if (r.differs.length)
        box.append(el(doc, 'div', `Lệch: ${nums(r.differs.map((x) => x.caseNumber))}`, 'sub'));
      if (overdue.length)
        box.append(
          el(doc, 'div', `Quá hạn chưa khai báo: ${nums(overdue.map((x) => x.caseNumber))}`, 'sub'),
        );
    }
    const b = el(doc, 'button', r ? 'Đối chiếu lại' : 'Đối chiếu với Legal Office', 'primary');
    b.disabled = m.busy;
    b.addEventListener('click', handlers.onReconcile);
    box.append(b);
    root.append(style, box);
  }

  return { render, renderList, remove: () => host.remove(), host };
}
