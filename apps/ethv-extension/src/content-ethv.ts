import { parseConfig } from './lib/config';
import type { InternalMessage, ListedItem, ReconcileSummary } from './lib/protocol';
import type { Reply, StateView } from './lib/core';
import { FIELD_KEYS, type FieldKey } from './lib/types';
import { defaultDeps } from './form/fill';
import { installSubmitGuard } from './form/guard';
import { FormSession, type FormState } from './form/session';
import {
  MAX_LISTED_ROWS,
  readDeclaration,
  readDeclaredList,
  type DeclaredRecord,
} from './form/reader';
import { createPanel, type PanelModel, type RowStatus } from './ui';

/**
 * Chạy trên cổng eTHV (đúng địa chỉ đã cấu hình). Khi có phiếu hợp lệ: hiện khung xem trước, nhận diện form theo nhãn, hỏi
 * server "bắt đầu" rồi điền, đọc lại và so với phiếu. KHÔNG bấm Gửi. Chặn bấm Gửi khi giá trị đã điền bị sửa lệch.
 * Không đọc, không ghi bất kỳ ô nào của màn xác thực (CCCD, số thẻ đăng nhập, ngày sinh).
 */
const send = (msg: InternalMessage): Promise<Reply> =>
  chrome.runtime
    .sendMessage(msg)
    .catch(() => ({ ok: false, reason: 'EXTENSION_ERROR' }) as unknown as Reply);

const SERVER_MESSAGES: Record<string, string> = {
  ETHV_CONTENT_CHANGED: 'Hồ sơ đã bị sửa sau khi tạo phiếu. Hãy đẩy lại từ Legal Office.',
  ETHV_SCAN_CHANGED: 'Tệp scan của hồ sơ đã đổi sau khi tạo phiếu. Hãy đẩy lại từ Legal Office.',
  ETHV_ALREADY_DECLARED: 'Hồ sơ này đã được khai báo. Không điền lần nữa.',
  ETHV_NUMBER_DUPLICATE: 'Số vi bằng này đã dùng cho một hồ sơ khác đã khai báo.',
  ETHV_TICKET_EXPIRED: 'Phiếu đã hết hạn. Hãy đẩy lại từ Legal Office.',
  ETHV_TICKET_NOT_OPEN:
    'Phiếu đã dùng hoặc đã bị thay bằng phiếu mới. Hãy đẩy lại từ Legal Office.',
  CASE_NOT_RECORDED: 'Hồ sơ chưa ghi sổ hoặc đã bị hủy.',
  ETHV_NOT_READY: 'Hồ sơ chưa đủ điều kiện khai báo. Xem lỗi trên Legal Office.',
  ETHV_CODE_DUPLICATE: 'Mã khai báo này đã gắn với một hồ sơ khác. Kiểm tra lại mã.',
  ETHV_TICKET_NOT_BEGUN: 'Phiếu chưa bắt đầu. Bấm "Điền sẵn vào form" trước.',
};

const REASON_MESSAGES: Record<string, string> = {
  NO_LEGAL_OFFICE:
    'Không liên lạc được trang Legal Office. Hãy mở lại trang hồ sơ trên Legal Office (cùng trình duyệt) rồi thử lại.',
  NO_TICKET: 'Không còn phiếu. Hãy đẩy lại từ Legal Office.',
  NOT_CONFIGURED: 'Tiện ích chưa được cấu hình.',
  EXTENSION_ERROR: 'Tiện ích gặp lỗi. Tải lại trang rồi thử lại.',
};

function rowsOf(state: FormState | null): PanelModel['rows'] {
  return FIELD_KEYS.map((key) => {
    let status: RowStatus = 'pending';
    if (state && (state.kind === 'FILLED_OK' || state.kind === 'MISMATCH')) {
      const c = state.cmp;
      status = c.mismatch.includes(key)
        ? 'mismatch'
        : c.unobserved.includes(key)
          ? 'unobserved'
          : 'ok';
    }
    return { key: key as FieldKey, status };
  });
}

async function main(): Promise<void> {
  const parsed = parseConfig((await chrome.storage.local.get('config')).config);
  if (!parsed.ok || window.location.origin !== parsed.config.ethvOrigin) return;

  let view: StateView | null = null;
  let session: FormSession | null = null;
  let formState: FormState | null = null;
  let message: PanelModel['message'] = null;
  let overdueConfirm = false;
  let busy = false;
  let hasReceipt = false;
  let completed = false;
  let listItems: ListedItem[] = [];
  let reconcile: ReconcileSummary | null = null;
  let listMessage: PanelModel['message'] = null;
  let found: DeclaredRecord | null = null;
  let uninstallGuard: (() => void) | null = null;

  const panel = createPanel(document, {
    onFill: () => void fill(false),
    onOverdueConfirm: () => void fill(true),
    onDiscard: () => void discard(),
    onRead: () => readCode(),
    onRecord: (code) => void record(code),
    onReconcile: () => void runReconcile(),
  });

  function draw(): void {
    if (!view) {
      // Không có phiếu: chỉ hiện khung đối chiếu khi màn hình đang là danh sách đã khai báo.
      if (listItems.length === 0) {
        panel.host.style.display = 'none';
        return;
      }
      panel.host.style.display = '';
      panel.renderList({ count: listItems.length, busy, message: listMessage, result: reconcile });
      return;
    }
    panel.host.style.display = '';
    panel.render({
      soVibang: view.ticket.fields.soVibang,
      expiresInSeconds: view.ticket.exp - Math.floor(Date.now() / 1000),
      rows: rowsOf(formState),
      message,
      canFill: !completed && !(formState && formState.kind === 'FILLED_OK'),
      overdueConfirm,
      busy,
      afterSubmit: hasReceipt && !completed,
      found: found ? { code: found.code, status: found.status } : null,
    });
  }

  function say(text: string, kind: 'info' | 'error' | 'ok'): void {
    message = { text, kind };
    draw();
  }

  async function fill(overdueAck: boolean): Promise<void> {
    if (!view || busy) return;
    busy = true;
    overdueConfirm = false;
    draw();
    try {
      session = new FormSession(document, view.ticket.fields, defaultDeps(document));
      // Nhận diện trước, hỏi server sau: form không nhận ra thì không "bắt đầu" và không tiêu phiếu.
      const rec = session.recognize();
      if (rec.kind === 'UNRECOGNIZED') {
        formState = rec;
        return say(
          'Không nhận ra form (eTHV có thể đã đổi giao diện). Không điền gì. Hãy dùng nút sao chép từng ô trên Legal Office.',
          'error',
        );
      }
      const begun = await send({ kind: 'BEGIN', overdueAck });
      if (!begun.ok) {
        if (begun.code === 'ETHV_OVERDUE_ACK_REQUIRED') {
          overdueConfirm = true;
          return say(
            'Hồ sơ đã quá hạn khai báo 3 ngày làm việc. Khai báo muộn vẫn được, nhưng cần xác nhận và sẽ được ghi lại.',
            'info',
          );
        }
        return say(
          SERVER_MESSAGES[begun.code ?? ''] ??
            REASON_MESSAGES[begun.reason] ??
            `Không bắt đầu được (${begun.code ?? begun.reason}).`,
          'error',
        );
      }
      hasReceipt = true;
      const after = await session.fill();
      formState = after;
      uninstallGuard?.();
      uninstallGuard = installSubmitGuard(
        document,
        () => formState ?? { kind: 'READY' },
        (m) => say(m, 'error'),
      );
      if (after.kind === 'FILLED_OK')
        say('Đã điền và đọc lại: khớp. Hãy kiểm tra bằng mắt rồi tự bấm Gửi trên eTHV.', 'ok');
      else if (after.kind === 'MISMATCH') {
        const why = Object.values(after.failed).join(' ');
        say(`Có ô chưa khớp. ${why}`.trim(), 'error');
      }
    } finally {
      busy = false;
      draw();
    }
  }

  function readCode(): void {
    if (!view) return;
    found = readDeclaration(document, view.ticket.fields);
    if (found)
      say(
        `Đọc được bản khai báo mã ${found.code}. Kiểm tra rồi bấm "Ghi nhận vào Legal Office".`,
        'info',
      );
    else
      say(
        'Không thấy bản khai báo của hồ sơ này trên màn hình hiện tại. Mở danh sách hoặc chi tiết khai báo rồi bấm lại, hoặc nhập mã tay.',
        'error',
      );
  }

  async function record(manualCode: string): Promise<void> {
    if (!view || busy) return;
    const code = found?.code ?? manualCode.trim();
    if (!code) return say('Chưa có mã khai báo. Đọc từ màn hình hoặc nhập tay.', 'error');
    busy = true;
    draw();
    try {
      const r = await send({
        kind: 'COMPLETE',
        ethvCode: code,
        ethvStatus: found?.status ?? null,
        observed: found?.observed ?? {},
      });
      if (!r.ok) {
        return say(
          SERVER_MESSAGES[r.code ?? ''] ??
            REASON_MESSAGES[r.reason] ??
            `Không ghi nhận được (${r.code ?? r.reason}).`,
          'error',
        );
      }
      uninstallGuard?.();
      uninstallGuard = null;
      const done =
        r.match === true
          ? `Đã ghi nhận mã ${code} vào Legal Office. Nội dung đọc lại khớp hồ sơ.`
          : `Đã ghi nhận mã ${code} vào Legal Office nhưng CHƯA đối chiếu khớp hết (có ô lệch hoặc không đọc được). Xem trạng thái trên hồ sơ.`;
      session = null;
      completed = true;
      found = null;
      say(done, r.match === true ? 'ok' : 'error');
    } finally {
      busy = false;
      draw();
    }
  }

  async function runReconcile(): Promise<void> {
    if (busy) return;
    busy = true;
    listMessage = null;
    if (listItems.length > MAX_LISTED_ROWS) {
      // Danh sách bị cắt thì chiều "thiếu trên eTHV" sẽ báo oan; không đối chiếu.
      listMessage = {
        text: `Danh sách có hơn ${MAX_LISTED_ROWS} dòng nên chưa đối chiếu. Lọc theo khoảng ngày rồi thử lại.`,
        kind: 'error',
      };
      draw();
      return;
    }
    draw();
    try {
      const r = await send({ kind: 'RECONCILE', items: listItems });
      if (r.ok && r.reconcile) {
        reconcile = r.reconcile;
      } else {
        listMessage = {
          text:
            REASON_MESSAGES[r.ok ? '' : r.reason] ??
            `Không đối chiếu được (${r.ok ? '' : (r.code ?? r.reason)}).`,
          kind: 'error',
        };
      }
    } finally {
      busy = false;
      draw();
    }
  }

  async function discard(): Promise<void> {
    await send({ kind: 'CLEAR' });
    uninstallGuard?.();
    uninstallGuard = null;
    view = null;
    session = null;
    formState = null;
    message = null;
    hasReceipt = false;
    completed = false;
    found = null;
    draw();
  }

  async function refresh(): Promise<void> {
    listItems = readDeclaredList(document);
    const r = await send({ kind: 'GET_STATE' });
    const next = r.ok && r.state ? r.state : null;
    if (completed) return draw();
    if (!next && view) {
      view = null;
      formState = null;
      session = null;
    } else if (next && (!view || view.ticket.tid !== next.ticket.tid)) {
      view = next;
      formState = null;
      session = null;
      message = null;
      hasReceipt = next.receiptValid;
      found = null;
    }
    draw();
  }

  // Theo dõi sửa tay sau khi điền: đọc lại định kỳ và khi có sự kiện nhập.
  const recheck = (): void => {
    if (session?.isFilled && !busy) {
      formState = session.check();
      draw();
    }
  };
  document.addEventListener('input', recheck, true);
  document.addEventListener('change', recheck, true);
  setInterval(recheck, 1000);
  setInterval(() => void refresh(), 5000);
  await refresh();
}

void main();
