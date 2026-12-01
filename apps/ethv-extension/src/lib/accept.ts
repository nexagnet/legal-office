import { compareVersions, EXTENSION_VERSION } from './version';
import type { ExtConfig, ReceiptPayload, TicketPayload } from './types';
import { fieldsHash, verifyReceipt, verifyTicket, type VerifyFailure } from './verify';

export type RejectReason =
  | VerifyFailure
  | 'HASH_MISMATCH'
  | 'TENANT_MISMATCH'
  | 'ACTOR_MISMATCH'
  | 'EXTENSION_TOO_OLD'
  | 'RECEIPT_MISMATCH';

export type Accepted<T> =
  | { readonly ok: true; readonly payload: T }
  | { readonly ok: false; readonly reason: RejectReason };

export interface AcceptContext {
  readonly config: ExtConfig;
  readonly keys: ReadonlyMap<string, CryptoKey>;
  readonly nowSeconds: number;
  /** Người đang đăng nhập Legal Office theo trang (do trang Legal Office báo). */
  readonly sessionActorId: string;
}

/**
 * Nhận phiếu chỉ khi: chữ ký đúng, còn hạn, đúng tenant đã cấu hình, đúng người đang dùng, tiện ích đủ mới và các ô khớp băm
 * trong phiếu. Luật nghiệp vụ không nằm ở đây (server quyết định); đây chỉ là kiểm phòng thủ.
 */
export async function acceptTicket(
  token: string,
  ctx: AcceptContext,
): Promise<Accepted<TicketPayload>> {
  const v = await verifyTicket(token, ctx.keys, ctx.nowSeconds);
  if (!v.ok) return v;
  const p = v.payload;
  if (p.tenant.toLowerCase() !== ctx.config.tenantId)
    return { ok: false, reason: 'TENANT_MISMATCH' };
  if (p.actor !== ctx.sessionActorId) return { ok: false, reason: 'ACTOR_MISMATCH' };
  const cmp = compareVersions(EXTENSION_VERSION, p.minExt);
  if (Number.isNaN(cmp) || cmp < 0) return { ok: false, reason: 'EXTENSION_TOO_OLD' };
  if ((await fieldsHash(p.fields)) !== p.fh) return { ok: false, reason: 'HASH_MISMATCH' };
  return { ok: true, payload: p };
}

/** Biên nhận hợp lệ chỉ khi chữ ký đúng, còn hạn và đúng phiếu (cùng mã phiếu, hồ sơ, người, băm). */
export async function acceptReceipt(
  token: string,
  ticket: TicketPayload,
  ctx: Pick<AcceptContext, 'keys' | 'nowSeconds'>,
): Promise<Accepted<ReceiptPayload>> {
  const v = await verifyReceipt(token, ctx.keys, ctx.nowSeconds);
  if (!v.ok) return v;
  const r = v.payload;
  if (
    r.tid !== ticket.tid ||
    r.case !== ticket.case ||
    r.actor !== ticket.actor ||
    r.fh !== ticket.fh
  )
    return { ok: false, reason: 'RECEIPT_MISMATCH' };
  return { ok: true, payload: r };
}
