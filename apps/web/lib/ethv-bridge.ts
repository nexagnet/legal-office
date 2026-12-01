/**
 * Cầu nối giữa trang Legal Office và tiện ích eTHV (window.postMessage cùng origin). Trang gọi API bằng phiên của nhân viên;
 * tiện ích không bao giờ gọi API. Khớp `apps/ethv-extension/src/lib/protocol.ts`.
 */
export const PAGE_SOURCE = 'legal-office-web';
export const EXT_SOURCE = 'legal-office-ethv-ext';

export type ExtRequest =
  | { type: 'NEED_BEGIN'; requestId: string; ticketId: string; overdueAck: boolean }
  | {
      type: 'NEED_COMPLETE';
      requestId: string;
      ticketId: string;
      ethvCode: string;
      ethvStatus: string | null;
      observed: Record<string, string | null | undefined>;
    }
  | { type: 'NEED_RECONCILE'; requestId: string; items: unknown[] };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** Chỉ nhận thông điệp từ chính cửa sổ này (nội dung do tiện ích chèn vào), đúng nguồn và đúng dạng. */
export function readExtMessage(
  ev: {
    source: unknown;
    origin: string;
    data: unknown;
  },
  win: unknown,
  origin: string,
): Record<string, unknown> | null {
  if (ev.source !== win || ev.origin !== origin) return null;
  const d = ev.data;
  return isObj(d) && d.source === EXT_SOURCE && d.v === 1 && typeof d.type === 'string' ? d : null;
}

export function asExtRequest(d: Record<string, unknown>): ExtRequest | null {
  if (typeof d.requestId !== 'string') return null;
  if (d.type === 'NEED_RECONCILE')
    return Array.isArray(d.items) && d.items.length <= 500
      ? { type: 'NEED_RECONCILE', requestId: d.requestId, items: d.items }
      : null;
  if (typeof d.ticketId !== 'string') return null;
  if (d.type === 'NEED_BEGIN')
    return {
      type: 'NEED_BEGIN',
      requestId: d.requestId,
      ticketId: d.ticketId,
      overdueAck: d.overdueAck === true,
    };
  if (d.type === 'NEED_COMPLETE' && typeof d.ethvCode === 'string' && isObj(d.observed))
    return {
      type: 'NEED_COMPLETE',
      requestId: d.requestId,
      ticketId: d.ticketId,
      ethvCode: d.ethvCode,
      ethvStatus: typeof d.ethvStatus === 'string' ? d.ethvStatus : null,
      observed: d.observed as Record<string, string | null | undefined>,
    };
  return null;
}

export type Fetcher = (
  path: string,
  body: unknown,
) => Promise<{ ok: boolean; json: Record<string, unknown> }>;

/** Thực hiện lời nhờ của tiện ích bằng API Legal Office và trả thông điệp kết quả gửi lại tiện ích. */
export async function answerExtRequest(
  req: ExtRequest,
  post: Fetcher,
): Promise<Record<string, unknown>> {
  const base = { source: PAGE_SOURCE, v: 1, requestId: req.requestId };
  try {
    if (req.type === 'NEED_BEGIN') {
      const r = await post(`/dms/ethv-tickets/${encodeURIComponent(req.ticketId)}/begin`, {
        overdueAck: req.overdueAck,
      });
      return {
        ...base,
        type: 'BEGIN_RESULT',
        ok: r.ok,
        ...(r.ok && typeof r.json.receipt === 'string' ? { receipt: r.json.receipt } : {}),
        ...(typeof r.json.overdue === 'boolean' ? { overdue: r.json.overdue } : {}),
        ...(typeof r.json.code === 'string' ? { code: r.json.code } : {}),
      };
    }
    if (req.type === 'NEED_RECONCILE') {
      const r = await post('/dms/ethv/reconcile', { items: req.items });
      return {
        ...base,
        type: 'RECONCILE_RESULT',
        ok: r.ok,
        ...(r.ok ? { result: r.json } : {}),
        ...(typeof r.json.code === 'string' ? { code: r.json.code } : {}),
      };
    }
    const r = await post(`/dms/ethv-tickets/${encodeURIComponent(req.ticketId)}/complete`, {
      ethvCode: req.ethvCode,
      ethvStatus: req.ethvStatus,
      observed: req.observed,
    });
    return {
      ...base,
      type: 'COMPLETE_RESULT',
      ok: r.ok,
      ...(typeof r.json.match === 'boolean' ? { match: r.json.match } : {}),
      ...(typeof r.json.code === 'string' ? { code: r.json.code } : {}),
    };
  } catch {
    return {
      ...base,
      type:
        req.type === 'NEED_BEGIN'
          ? 'BEGIN_RESULT'
          : req.type === 'NEED_RECONCILE'
            ? 'RECONCILE_RESULT'
            : 'COMPLETE_RESULT',
      ok: false,
      code: 'NETWORK',
    };
  }
}

export const postApi: Fetcher = async (path, body) => {
  const res = await fetch(`/api${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, json };
};

export function sendToExtension(message: Record<string, unknown>): void {
  window.postMessage({ source: PAGE_SOURCE, v: 1, ...message }, window.location.origin);
}
