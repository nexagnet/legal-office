import { parseConfig } from './lib/config';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const say = (text: string, ok: boolean): void => {
  const el = $('msg');
  el.textContent = text;
  el.className = ok ? 'ok' : 'err';
};

function readKeys(text: string): unknown {
  try {
    const j = JSON.parse(text) as { keys?: unknown };
    return Array.isArray(j) ? j : j.keys;
  } catch {
    return null;
  }
}

async function load(): Promise<void> {
  const c = (await chrome.storage.local.get('config')).config as
    | { legalOfficeOrigin?: string; ethvOrigin?: string; tenantId?: string; keys?: unknown }
    | undefined;
  if (!c) return;
  $<HTMLInputElement>('lo').value = c.legalOfficeOrigin ?? '';
  $<HTMLInputElement>('ethv').value = c.ethvOrigin ?? '';
  $<HTMLInputElement>('tenant').value = c.tenantId ?? '';
  $<HTMLTextAreaElement>('keys').value = JSON.stringify({ keys: c.keys ?? [] }, null, 2);
}

$('f').addEventListener('submit', (e) => {
  e.preventDefault();
  const r = parseConfig({
    legalOfficeOrigin: $<HTMLInputElement>('lo').value,
    ethvOrigin: $<HTMLInputElement>('ethv').value,
    tenantId: $<HTMLInputElement>('tenant').value,
    keys: readKeys($<HTMLTextAreaElement>('keys').value),
  });
  if (!r.ok) return say(r.error, false);
  // Xin quyền đúng hai địa chỉ (phải gọi ngay trong thao tác bấm nút).
  chrome.permissions
    .request({ origins: [`${r.config.legalOfficeOrigin}/*`, `${r.config.ethvOrigin}/*`] })
    .then(async (granted) => {
      if (!granted) return say('Chưa được cấp quyền truy cập hai địa chỉ nên chưa lưu.', false);
      await chrome.storage.local.set({ config: r.config });
      say('Đã lưu. Tiện ích sẽ chỉ hoạt động trên hai địa chỉ này.', true);
    })
    .catch(() => say('Không xin được quyền truy cập. Kiểm tra lại địa chỉ.', false));
});

void load();
