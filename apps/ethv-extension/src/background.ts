import { Core, type Sender } from './lib/core';
import { parseConfig } from './lib/config';
import { TicketKeeper, type ActiveTicket } from './lib/state';
import type { ExtConfig } from './lib/types';
import type { InternalMessage } from './lib/protocol';

const CONFIG_KEY = 'config';
const TICKET_KEY = 'ticket';
const SCRIPTS_LO = 'ethv-lo';
const SCRIPTS_ETHV = 'ethv-form';

async function getConfig(): Promise<ExtConfig | null> {
  const raw = (await chrome.storage.local.get(CONFIG_KEY))[CONFIG_KEY];
  const r = parseConfig(raw);
  return r.ok ? r.config : null;
}

/** Phiếu chỉ ở `storage.session` (bộ nhớ phiên, không ghi đĩa, mất khi đóng trình duyệt). */
const keeper = new TicketKeeper({
  async get() {
    return (
      ((await chrome.storage.session.get(TICKET_KEY))[TICKET_KEY] as ActiveTicket | undefined) ??
      null
    );
  },
  async set(v) {
    if (v === null) await chrome.storage.session.remove(TICKET_KEY);
    else await chrome.storage.session.set({ [TICKET_KEY]: v });
  },
});

const core = new Core({
  getConfig,
  keeper,
  nowSeconds: () => Math.floor(Date.now() / 1000),
  newRequestId: () => crypto.randomUUID(),
  async findLegalOfficeTab() {
    const cfg = await getConfig();
    if (!cfg) return null;
    const tabs = await chrome.tabs.query({ url: `${cfg.legalOfficeOrigin}/*` });
    return tabs.find((t) => t.id !== undefined)?.id ?? null;
  },
  async askReconcile(tabId, msg) {
    try {
      return (await chrome.tabs.sendMessage(tabId, msg)) ?? null;
    } catch {
      return null;
    }
  },
  async askLegalOffice(tabId, msg) {
    try {
      return (await chrome.tabs.sendMessage(tabId, msg)) ?? null;
    } catch {
      return null;
    }
  },
});

function senderOf(s: chrome.runtime.MessageSender): Sender {
  let origin: string | null = null;
  try {
    origin = s.url ? new URL(s.url).origin : null;
  } catch {
    origin = null;
  }
  return { origin, tabId: s.tab?.id ?? null };
}

chrome.runtime.onMessage.addListener((msg: InternalMessage, sender, sendResponse) => {
  // Chỉ nhận từ chính tiện ích này (content script của tiện ích), không nhận từ tiện ích khác.
  if (sender.id !== chrome.runtime.id) return false;
  void core.handle(msg, senderOf(sender)).then(sendResponse);
  return true;
});

/**
 * Đăng ký content script cho đúng hai địa chỉ đã cấu hình (không đăng ký cứng trong manifest vì mỗi khách một địa chỉ).
 * Chỉ chạy khi nhân viên IT đã cấp quyền cho từng địa chỉ ở trang tùy chọn.
 */
export async function registerScripts(): Promise<void> {
  const cfg = await getConfig();
  await chrome.scripting
    .unregisterContentScripts({ ids: [SCRIPTS_LO, SCRIPTS_ETHV] })
    .catch(() => undefined);
  if (!cfg) return;
  await chrome.scripting.registerContentScripts([
    {
      id: SCRIPTS_LO,
      matches: [`${cfg.legalOfficeOrigin}/*`],
      js: ['content-lo.js'],
      runAt: 'document_idle',
    },
    {
      id: SCRIPTS_ETHV,
      matches: [`${cfg.ethvOrigin}/*`],
      js: ['content-ethv.js'],
      runAt: 'document_idle',
    },
  ]);
}

chrome.runtime.onInstalled.addListener(() => void registerScripts());
chrome.runtime.onStartup.addListener(() => void registerScripts());
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && CONFIG_KEY in changes) void registerScripts();
});
