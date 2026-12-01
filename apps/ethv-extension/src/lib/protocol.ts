import type { FieldKey } from './types';

/** Một dòng đọc từ danh sách đã khai báo trên eTHV. */
export interface ListedItem {
  soVibang: string;
  ngayLap: string | null;
  code: string | null;
  status: string | null;
}

/** Kết quả đối chiếu do server trả (khớp `ReconcileResult` ở API); tiện ích chỉ hiển thị. */
export interface ReconcileSummary {
  checked: number;
  matched: number;
  notInLegalOffice: { soVibang: string; code: string | null }[];
  notRecordedHere: { caseNumber: string | null; code: string | null }[];
  differs: { caseNumber: string | null; issues: string[] }[];
  ambiguous?: { soVibang: string; caseNumbers: (string | null)[] }[];
  missingOnEthv: { caseNumber: string | null; dueDate: string | null; overdue: boolean }[];
}

/**
 * Giao thức giữa trang Legal Office (window.postMessage) và tiện ích. Mọi thông điệp có `source` và `v`.
 * Trang Legal Office tự gọi API bằng phiên của nhân viên; tiện ích không bao giờ gọi API.
 */
export const PAGE_SOURCE = 'legal-office-web';
export const EXT_SOURCE = 'legal-office-ethv-ext';

/** Trang -> tiện ích. */
export type PageMessage =
  | { type: 'PUSH'; ticket: string; actorId: string }
  | { type: 'PING' }
  | {
      type: 'BEGIN_RESULT';
      requestId: string;
      ok: boolean;
      receipt?: string;
      overdue?: boolean;
      code?: string;
    }
  | {
      type: 'COMPLETE_RESULT';
      requestId: string;
      ok: boolean;
      match?: boolean;
      code?: string;
    }
  | {
      type: 'RECONCILE_RESULT';
      requestId: string;
      ok: boolean;
      result?: ReconcileSummary;
      code?: string;
    };

/** Tiện ích -> trang. */
export type ExtMessage =
  | { type: 'READY'; version: string }
  | { type: 'PUSH_RESULT'; ok: boolean; reason?: string }
  | { type: 'NEED_BEGIN'; requestId: string; ticketId: string; overdueAck: boolean }
  | {
      type: 'NEED_COMPLETE';
      requestId: string;
      ticketId: string;
      ethvCode: string;
      ethvStatus: string | null;
      observed: Partial<Record<FieldKey, string | null>>;
    }
  | { type: 'NEED_RECONCILE'; requestId: string; items: ListedItem[] };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/**
 * Chấp nhận thông điệp từ trang chỉ khi cùng cửa sổ, đúng origin Legal Office đã cấu hình và đúng dạng. Trả null nếu không.
 */
export function readPageMessage(
  ev: { source: unknown; origin: string; data: unknown },
  win: unknown,
  legalOfficeOrigin: string,
): PageMessage | null {
  if (ev.source !== win || ev.origin !== legalOfficeOrigin) return null;
  const d = ev.data;
  if (!isObj(d) || d.source !== PAGE_SOURCE || d.v !== 1 || typeof d.type !== 'string') return null;
  switch (d.type) {
    case 'PING':
      return { type: 'PING' };
    case 'PUSH':
      return typeof d.ticket === 'string' &&
        d.ticket.length < 20000 &&
        typeof d.actorId === 'string'
        ? { type: 'PUSH', ticket: d.ticket, actorId: d.actorId }
        : null;
    case 'BEGIN_RESULT':
      return typeof d.requestId === 'string' && typeof d.ok === 'boolean'
        ? {
            type: 'BEGIN_RESULT',
            requestId: d.requestId,
            ok: d.ok,
            ...(typeof d.receipt === 'string' ? { receipt: d.receipt } : {}),
            ...(typeof d.overdue === 'boolean' ? { overdue: d.overdue } : {}),
            ...(typeof d.code === 'string' ? { code: d.code } : {}),
          }
        : null;
    case 'COMPLETE_RESULT':
      return typeof d.requestId === 'string' && typeof d.ok === 'boolean'
        ? {
            type: 'COMPLETE_RESULT',
            requestId: d.requestId,
            ok: d.ok,
            ...(typeof d.match === 'boolean' ? { match: d.match } : {}),
            ...(typeof d.code === 'string' ? { code: d.code } : {}),
          }
        : null;
    case 'RECONCILE_RESULT':
      return typeof d.requestId === 'string' && typeof d.ok === 'boolean'
        ? {
            type: 'RECONCILE_RESULT',
            requestId: d.requestId,
            ok: d.ok,
            ...(isObj(d.result) ? { result: d.result as unknown as ReconcileSummary } : {}),
            ...(typeof d.code === 'string' ? { code: d.code } : {}),
          }
        : null;
    default:
      return null;
  }
}

/** Thông điệp nội bộ giữa các phần của tiện ích (runtime.sendMessage). */
export type InternalMessage =
  | { kind: 'PUSH'; ticket: string; actorId: string }
  | { kind: 'GET_STATE' }
  | { kind: 'BEGIN'; overdueAck: boolean }
  | {
      kind: 'COMPLETE';
      ethvCode: string;
      ethvStatus: string | null;
      observed: Partial<Record<FieldKey, string | null>>;
    }
  | { kind: 'RECONCILE'; items: ListedItem[] }
  | { kind: 'CLEAR' };
