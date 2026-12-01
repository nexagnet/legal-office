import type { ReceiptPayload, TicketPayload } from './types';

/** Phiếu đang giữ (một phiếu tại một thời điểm). Chỉ giữ ở bộ nhớ phiên của trình duyệt, không ghi đĩa. */
export interface ActiveTicket {
  readonly ticket: TicketPayload;
  readonly token: string;
  /** Tab Legal Office đã đẩy phiếu; mọi lời gọi API đi qua tab này (tiện ích không tự gọi API). */
  readonly loTabId: number;
  readonly receipt: { readonly token: string; readonly payload: ReceiptPayload } | null;
}

export interface TicketStore {
  get(): Promise<ActiveTicket | null>;
  set(v: ActiveTicket | null): Promise<void>;
}

/** Dữ liệu tạm hết hạn cùng phiếu (10 phút) hoặc cùng biên nhận (30 phút sau khi bắt đầu), cái nào áp dụng sau. */
export function expiryOf(a: ActiveTicket): number {
  return a.receipt ? a.receipt.payload.exp : a.ticket.exp;
}

export class TicketKeeper {
  constructor(private readonly store: TicketStore) {}

  put(a: ActiveTicket): Promise<void> {
    return this.store.set(a);
  }

  /** Phiếu còn dùng được tại `nowSeconds`; hết hạn thì xóa luôn. */
  async current(nowSeconds: number): Promise<ActiveTicket | null> {
    const a = await this.store.get();
    if (!a) return null;
    if (nowSeconds > expiryOf(a)) {
      await this.store.set(null);
      return null;
    }
    return a;
  }

  async attachReceipt(token: string, payload: ReceiptPayload): Promise<boolean> {
    const a = await this.store.get();
    if (!a || a.ticket.tid !== payload.tid) return false;
    await this.store.set({ ...a, receipt: { token, payload } });
    return true;
  }

  clear(): Promise<void> {
    return this.store.set(null);
  }
}
