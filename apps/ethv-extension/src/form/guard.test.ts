// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { installSubmitGuard, isSubmitControl } from './guard';
import type { FormState } from './session';

const uninstall: Array<() => void> = [];
afterEach(() => {
  while (uninstall.length) uninstall.pop()!();
  document.body.innerHTML = '';
});

const ok: FormState = { kind: 'FILLED_OK', cmp: { match: true, mismatch: [], unobserved: [] } };
const bad: FormState = {
  kind: 'MISMATCH',
  cmp: { match: false, mismatch: ['thvSoThe'], unobserved: [] },
  failed: {},
};

function setup(getState: () => FormState) {
  document.body.innerHTML = `<form id="f"><input id="i"/><button id="gui" type="submit"><span>Gửi khai báo</span></button><button id="huy" type="button">Hủy</button></form>`;
  const calls = { clicked: 0, submitted: 0, blocked: [] as string[] };
  document.getElementById('gui')!.addEventListener('click', () => (calls.clicked += 1));
  document.getElementById('f')!.addEventListener('submit', (e) => {
    e.preventDefault();
    calls.submitted += 1;
  });
  uninstall.push(installSubmitGuard(document, getState, (m) => calls.blocked.push(m)));
  return calls;
}

describe('isSubmitControl', () => {
  it('nhận nút gửi theo chữ, kể cả khi bấm vào phần tử con', () => {
    document.body.innerHTML = `<button><span id="s">Gửi khai báo</span></button><button id="h">Hủy</button>`;
    expect(isSubmitControl(document.getElementById('s'))).toBe(true);
    expect(isSubmitControl(document.getElementById('h'))).toBe(false);
  });
});

describe('installSubmitGuard', () => {
  it('lệch thì chặn bấm Gửi và không cho trang xử lý', () => {
    const c = setup(() => bad);
    document.getElementById('gui')!.querySelector('span')!.click();
    expect(c.clicked).toBe(0);
    expect(c.blocked).toHaveLength(1);
  });
  it('lệch thì chặn cả gửi bằng Enter (sự kiện submit)', () => {
    const c = setup(() => bad);
    const f = document.getElementById('f') as HTMLFormElement;
    f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(c.submitted).toBe(0);
    expect(c.blocked).toHaveLength(1);
  });
  it('khớp hoặc chưa điền thì không can thiệp; nút khác không bị chặn', () => {
    const c = setup(() => ok);
    document.getElementById('gui')!.click();
    expect(c.clicked).toBe(1);
    while (uninstall.length) uninstall.pop()!();
    const d = setup(() => bad);
    document.getElementById('huy')!.click();
    expect(d.blocked).toHaveLength(0);
    while (uninstall.length) uninstall.pop()!();
    const e = setup(() => ({ kind: 'READY' }));
    document.getElementById('gui')!.click();
    expect(e.clicked).toBe(1);
  });
});
