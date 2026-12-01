import { parseConfig } from './lib/config';
import {
  EXT_SOURCE,
  readPageMessage,
  type ExtMessage,
  type InternalMessage,
  type PageMessage,
} from './lib/protocol';
import { EXTENSION_VERSION } from './lib/version';
import type { ExtConfig } from './lib/types';

/**
 * Chạy trên trang Legal Office (đúng địa chỉ đã cấu hình). Chuyển phiếu từ trang vào tiện ích và chuyển các lời nhờ gọi API
 * (bắt đầu, hoàn tất) từ tiện ích ra trang. Trang tự gọi API bằng phiên của nhân viên; tiện ích không bao giờ gọi API.
 */
type Pending = (m: PageMessage) => void;
const pending = new Map<string, Pending>();

function toPage(cfg: ExtConfig, m: ExtMessage): void {
  window.postMessage({ source: EXT_SOURCE, v: 1, ...m }, cfg.legalOfficeOrigin);
}

function waitForPage(requestId: string, ms: number): Promise<PageMessage | null> {
  return new Promise((resolve) => {
    const t = setTimeout(() => {
      pending.delete(requestId);
      resolve(null);
    }, ms);
    pending.set(requestId, (m) => {
      clearTimeout(t);
      pending.delete(requestId);
      resolve(m);
    });
  });
}

async function main(): Promise<void> {
  const raw = (await chrome.storage.local.get('config')).config;
  const parsed = parseConfig(raw);
  if (!parsed.ok || window.location.origin !== parsed.config.legalOfficeOrigin) return;
  const cfg = parsed.config;

  window.addEventListener('message', (ev) => {
    const m = readPageMessage(ev, window, cfg.legalOfficeOrigin);
    if (!m) return;
    if (m.type === 'PING') {
      toPage(cfg, { type: 'READY', version: EXTENSION_VERSION });
    } else if (m.type === 'PUSH') {
      const msg: InternalMessage = { kind: 'PUSH', ticket: m.ticket, actorId: m.actorId };
      void chrome.runtime.sendMessage(msg).then(
        (r: { ok: boolean; reason?: string } | undefined) =>
          toPage(cfg, {
            type: 'PUSH_RESULT',
            ok: r?.ok === true,
            ...(r?.reason ? { reason: r.reason } : {}),
          }),
        () => toPage(cfg, { type: 'PUSH_RESULT', ok: false, reason: 'EXTENSION_ERROR' }),
      );
    } else if (
      m.type === 'BEGIN_RESULT' ||
      m.type === 'COMPLETE_RESULT' ||
      m.type === 'RECONCILE_RESULT'
    ) {
      pending.get(m.requestId)?.(m);
    }
  });

  chrome.runtime.onMessage.addListener((msg: ExtMessage, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (msg.type !== 'NEED_BEGIN' && msg.type !== 'NEED_COMPLETE' && msg.type !== 'NEED_RECONCILE')
      return false;
    const wait = waitForPage(msg.requestId, 30_000);
    toPage(cfg, msg);
    void wait.then((r) => sendResponse(r));
    return true;
  });

  toPage(cfg, { type: 'READY', version: EXTENSION_VERSION });
}

void main();
