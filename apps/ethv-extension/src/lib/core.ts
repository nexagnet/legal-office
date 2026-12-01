import { acceptReceipt, acceptTicket, type RejectReason } from './accept';
import { importPublicKeys } from './verify';
import type { InternalMessage, ListedItem, ReconcileSummary } from './protocol';
import type { TicketKeeper } from './state';
import type { ExtConfig, FieldKey, TicketPayload } from './types';

/** Phần phụ thuộc môi trường trình duyệt, tách ra để kiểm thử bằng bản giả. */
export interface CoreDeps {
  getConfig(): Promise<ExtConfig | null>;
  keeper: TicketKeeper;
  nowSeconds(): number;
  /** Nhờ tab Legal Office gọi API bằng phiên của nhân viên và trả kết quả. */
  askLegalOffice(
    tabId: number,
    msg:
      | { type: 'NEED_BEGIN'; requestId: string; ticketId: string; overdueAck: boolean }
      | {
          type: 'NEED_COMPLETE';
          requestId: string;
          ticketId: string;
          ethvCode: string;
          ethvStatus: string | null;
          observed: Partial<Record<FieldKey, string | null>>;
        },
  ): Promise<{
    ok: boolean;
    receipt?: string;
    overdue?: boolean;
    match?: boolean;
    code?: string;
  } | null>;
  newRequestId(): string;
  /** Tab Legal Office đang mở (khi chưa có phiếu); null nếu không có. */
  findLegalOfficeTab(): Promise<number | null>;
  askReconcile(
    tabId: number,
    msg: { type: 'NEED_RECONCILE'; requestId: string; items: ListedItem[] },
  ): Promise<{ ok: boolean; result?: ReconcileSummary; code?: string } | null>;
}

/** Nguồn của thông điệp: origin của trang gửi (do trình duyệt cung cấp, không phải do trang tự khai) và tab. */
export interface Sender {
  readonly origin: string | null;
  readonly tabId: number | null;
}

export interface StateView {
  readonly ticket: TicketPayload;
  readonly receiptValid: boolean;
}

export type Reply =
  | {
      ok: true;
      state?: StateView | null;
      overdue?: boolean;
      match?: boolean;
      reconcile?: ReconcileSummary;
    }
  | {
      ok: false;
      reason:
        | RejectReason
        | 'NOT_CONFIGURED'
        | 'FORBIDDEN'
        | 'NO_TICKET'
        | 'NO_RECEIPT'
        | 'NO_LEGAL_OFFICE'
        | 'SERVER';
      code?: string;
    };

export class Core {
  constructor(private readonly d: CoreDeps) {}

  async handle(msg: InternalMessage, from: Sender): Promise<Reply> {
    const config = await this.d.getConfig();
    if (!config) return { ok: false, reason: 'NOT_CONFIGURED' };
    const now = this.d.nowSeconds();
    switch (msg.kind) {
      case 'PUSH': {
        if (from.origin !== config.legalOfficeOrigin || from.tabId === null)
          return { ok: false, reason: 'FORBIDDEN' };
        const keys = await importPublicKeys(config.keys);
        const r = await acceptTicket(msg.ticket, {
          config,
          keys,
          nowSeconds: now,
          sessionActorId: msg.actorId,
        });
        if (!r.ok) return { ok: false, reason: r.reason };
        await this.d.keeper.put({
          ticket: r.payload,
          token: msg.ticket,
          loTabId: from.tabId,
          receipt: null,
        });
        return { ok: true };
      }
      case 'GET_STATE': {
        if (from.origin !== config.ethvOrigin) return { ok: false, reason: 'FORBIDDEN' };
        const a = await this.d.keeper.current(now);
        return {
          ok: true,
          state: a ? { ticket: a.ticket, receiptValid: a.receipt !== null } : null,
        };
      }
      case 'BEGIN': {
        if (from.origin !== config.ethvOrigin) return { ok: false, reason: 'FORBIDDEN' };
        const a = await this.d.keeper.current(now);
        if (!a) return { ok: false, reason: 'NO_TICKET' };
        const res = await this.d.askLegalOffice(a.loTabId, {
          type: 'NEED_BEGIN',
          requestId: this.d.newRequestId(),
          ticketId: a.ticket.tid,
          overdueAck: msg.overdueAck,
        });
        if (!res) return { ok: false, reason: 'NO_LEGAL_OFFICE' };
        if (!res.ok || !res.receipt)
          return { ok: false, reason: 'SERVER', ...(res.code ? { code: res.code } : {}) };
        const keys = await importPublicKeys(config.keys);
        const rc = await acceptReceipt(res.receipt, a.ticket, { keys, nowSeconds: now });
        if (!rc.ok) return { ok: false, reason: rc.reason };
        await this.d.keeper.attachReceipt(res.receipt, rc.payload);
        return { ok: true, overdue: res.overdue === true };
      }
      case 'COMPLETE': {
        if (from.origin !== config.ethvOrigin) return { ok: false, reason: 'FORBIDDEN' };
        const a = await this.d.keeper.current(now);
        if (!a) return { ok: false, reason: 'NO_TICKET' };
        if (!a.receipt) return { ok: false, reason: 'NO_RECEIPT' };
        const res = await this.d.askLegalOffice(a.loTabId, {
          type: 'NEED_COMPLETE',
          requestId: this.d.newRequestId(),
          ticketId: a.ticket.tid,
          ethvCode: msg.ethvCode,
          ethvStatus: msg.ethvStatus,
          observed: msg.observed,
        });
        if (!res) return { ok: false, reason: 'NO_LEGAL_OFFICE' };
        if (!res.ok)
          return { ok: false, reason: 'SERVER', ...(res.code ? { code: res.code } : {}) };
        await this.d.keeper.clear();
        return { ok: true, match: res.match === true };
      }
      case 'RECONCILE': {
        if (from.origin !== config.ethvOrigin) return { ok: false, reason: 'FORBIDDEN' };
        if (msg.items.length === 0 || msg.items.length > 500)
          return { ok: false, reason: 'SERVER', code: 'INVALID_INPUT' };
        const active = await this.d.keeper.current(now);
        const tab = active?.loTabId ?? (await this.d.findLegalOfficeTab());
        if (tab === null) return { ok: false, reason: 'NO_LEGAL_OFFICE' };
        const res = await this.d.askReconcile(tab, {
          type: 'NEED_RECONCILE',
          requestId: this.d.newRequestId(),
          items: msg.items,
        });
        if (!res) return { ok: false, reason: 'NO_LEGAL_OFFICE' };
        if (!res.ok || !res.result)
          return { ok: false, reason: 'SERVER', ...(res.code ? { code: res.code } : {}) };
        return { ok: true, reconcile: res.result };
      }
      case 'CLEAR': {
        if (from.origin !== config.ethvOrigin && from.origin !== config.legalOfficeOrigin)
          return { ok: false, reason: 'FORBIDDEN' };
        await this.d.keeper.clear();
        return { ok: true };
      }
    }
  }
}
