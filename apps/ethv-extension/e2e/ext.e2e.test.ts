import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type BrowserContext, type Page } from 'playwright-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ETHV_ORIGIN, LO_ORIGIN, startFakeSites, type FakeSites } from './server';

const EXT = resolve(__dirname, '../dist-e2e');
const CHROME = process.env.CHROME_PATH ?? '/opt/pw-browsers/chromium';

let sites: FakeSites;
let ctx: BrowserContext;
let userDir: string;

beforeAll(async () => {
  sites = await startFakeSites();
  userDir = await mkdtemp(join(tmpdir(), 'ethv-ext-'));
  ctx = await chromium.launchPersistentContext(userDir, {
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  let [sw] = ctx.serviceWorkers();
  sw ??= await ctx.waitForEvent('serviceworker');
  await sw.evaluate((config) => chrome.storage.local.set({ config }), sites.config);
  // Chờ background đăng ký content script cho hai địa chỉ.
  await sw.evaluate(async () => {
    for (let i = 0; i < 50; i += 1) {
      const s = await chrome.scripting.getRegisteredContentScripts();
      if (s.length === 2) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('Chưa đăng ký content script');
  });
});

afterAll(async () => {
  await ctx?.close();
  await sites?.close();
  await rm(userDir, { recursive: true, force: true });
});

beforeEach(async () => {
  for (const p of ctx.pages()) await p.close();
  const [sw] = ctx.serviceWorkers();
  await sw!.evaluate(() => chrome.storage.session.clear());
  sites.stats.begin = 0;
  sites.stats.beginAck = 0;
  sites.stats.complete = 0;
  sites.mode.overdue = false;
});

async function openLo(variant = 'ok'): Promise<{ lo: Page; result: unknown }> {
  const lo = await ctx.newPage();
  await lo.goto(LO_ORIGIN);
  await lo.waitForFunction(() =>
    (window as unknown as { __events: string[] }).__events.includes('READY'),
  );
  await lo.evaluate(
    (v) => (window as unknown as { pushTicket(v: string): Promise<void> }).pushTicket(v),
    variant,
  );
  await lo.waitForFunction(
    () => (window as unknown as { __pushResult?: unknown }).__pushResult !== undefined,
  );
  return {
    lo,
    result: await lo.evaluate(() => (window as unknown as { __pushResult: unknown }).__pushResult),
  };
}

const panelText = (p: Page) =>
  p.evaluate(
    () => document.getElementById('legal-office-ethv-panel')?.shadowRoot?.textContent ?? '',
  );

async function waitPanel(p: Page, text: string) {
  await p.waitForFunction(
    (t) =>
      (document.getElementById('legal-office-ethv-panel')?.shadowRoot?.textContent ?? '').includes(
        t,
      ),
    text,
    { timeout: 15_000 },
  );
}

async function clickPanel(p: Page, label: string) {
  await p.evaluate((l) => {
    const b = Array.from(
      document.getElementById('legal-office-ethv-panel')!.shadowRoot!.querySelectorAll('button'),
    ).find((x) => x.textContent === l);
    b!.click();
  }, label);
}

describe('tiện ích trên trang giả lập', () => {
  it('phiếu đúng: điền đủ 5 ô vào form A, đọc lại khớp; sửa tay thì chặn Gửi, sửa lại thì cho Gửi', async () => {
    const { result } = await openLo();
    expect(result).toMatchObject({ ok: true });
    const ethv = await ctx.newPage();
    await ethv.goto(`${ETHV_ORIGIN}/form-a`);
    await waitPanel(ethv, 'Vi bằng 37/2026/VB-THV');
    await clickPanel(ethv, 'Điền sẵn vào form');
    await waitPanel(ethv, 'Đã điền và đọc lại: khớp');

    expect(await ethv.inputValue('#so')).toBe('37/2026/VB-THV');
    expect(await ethv.inputValue('#ngay')).toBe('31/10/2026');
    expect(await ethv.inputValue('#nd')).toBe('Ghi nhận sự kiện A');
    expect(
      await ethv.evaluate(
        () => (document.getElementById('thv') as HTMLSelectElement).selectedOptions[0]!.textContent,
      ),
    ).toContain('TEST-001');
    expect(sites.stats.begin).toBe(1);
    // Tiện ích không tự bấm Gửi.
    expect(
      await ethv.evaluate(() => (window as unknown as { __submitted: number }).__submitted),
    ).toBe(0);

    // Sửa tay một ô rồi bấm Gửi: bị chặn.
    await ethv.fill('#nd', 'Ghi nhận sự kiện A (đã sửa tay)');
    await waitPanel(ethv, 'LỆCH');
    await ethv.click('#gui');
    await waitPanel(ethv, 'Đã chặn gửi');
    expect(
      await ethv.evaluate(() => (window as unknown as { __submitted: number }).__submitted),
    ).toBe(0);

    // Sửa lại cho đúng: Gửi được.
    await ethv.fill('#nd', 'Ghi nhận sự kiện A');
    await waitPanel(ethv, 'Khớp');
    await ethv.click('#gui');
    expect(
      await ethv.evaluate(() => (window as unknown as { __submitted: number }).__submitted),
    ).toBe(1);
  });

  it('form B (ô chọn Thừa hành viên có tìm kiếm) cũng điền được, chọn đúng TEST-001 chứ không phải TEST-0011', async () => {
    await openLo();
    const ethv = await ctx.newPage();
    await ethv.goto(`${ETHV_ORIGIN}/form-b`);
    await waitPanel(ethv, 'Vi bằng');
    await clickPanel(ethv, 'Điền sẵn vào form');
    await waitPanel(ethv, 'Đã điền và đọc lại: khớp');
    expect(await ethv.inputValue('#search')).toBe('Nguyễn Văn Test - TEST-001');
  });

  it('eTHV đổi nhãn: báo không nhận ra, không điền gì và không "bắt đầu" (không tiêu phiếu)', async () => {
    await openLo();
    const ethv = await ctx.newPage();
    await ethv.goto(`${ETHV_ORIGIN}/form-changed`);
    await waitPanel(ethv, 'Vi bằng');
    await clickPanel(ethv, 'Điền sẵn vào form');
    await waitPanel(ethv, 'Không nhận ra form');
    expect(await ethv.inputValue('#nd')).toBe('');
    expect(await ethv.inputValue('#ngay')).toBe('');
    expect(sites.stats.begin).toBe(0);
  });

  it('quá hạn: phải xác nhận mới điền; server nhận overdueAck', async () => {
    sites.mode.overdue = true;
    await openLo();
    const ethv = await ctx.newPage();
    await ethv.goto(`${ETHV_ORIGIN}/form-a`);
    await waitPanel(ethv, 'Vi bằng');
    await clickPanel(ethv, 'Điền sẵn vào form');
    await waitPanel(ethv, 'quá hạn khai báo 3 ngày làm việc');
    expect(await ethv.inputValue('#so')).toBe('');
    await clickPanel(ethv, 'Xác nhận khai báo muộn');
    await waitPanel(ethv, 'Đã điền và đọc lại: khớp');
    expect(sites.stats.beginAck).toBe(1);
  });

  it('phiếu sai người, sai tenant hoặc hết hạn: không được nhận, trang eTHV không hiện khung', async () => {
    for (const variant of ['wrongactor', 'wrongtenant', 'expired']) {
      await ctx.pages().at(0)?.close();
      const { result } = await openLo(variant);
      expect(result).toMatchObject({ ok: false });
      const ethv = await ctx.newPage();
      await ethv.goto(`${ETHV_ORIGIN}/form-a`);
      await ethv.waitForTimeout(1500);
      expect(await panelText(ethv)).toBe('');
      for (const p of ctx.pages()) await p.close();
    }
  });

  it('không có tab Legal Office thì không bắt đầu được và nói rõ', async () => {
    const { lo } = await openLo();
    const ethv = await ctx.newPage();
    await ethv.goto(`${ETHV_ORIGIN}/form-a`);
    await waitPanel(ethv, 'Vi bằng');
    await lo.close();
    await clickPanel(ethv, 'Điền sẵn vào form');
    await waitPanel(ethv, 'Không liên lạc được trang Legal Office');
    expect(await ethv.inputValue('#so')).toBe('');
  });

  it('sau khi gửi: đọc mã khai báo trên bảng, ghi nhận vào Legal Office kèm giá trị đọc lại', async () => {
    await openLo();
    const ethv = await ctx.newPage();
    await ethv.goto(`${ETHV_ORIGIN}/form-a`);
    await waitPanel(ethv, 'Vi bằng');
    await clickPanel(ethv, 'Điền sẵn vào form');
    await waitPanel(ethv, 'Đã điền và đọc lại: khớp');
    await ethv.click('#gui');
    // Mô phỏng eTHV chuyển sang màn "Dữ liệu đã khai báo".
    await ethv.goto(`${ETHV_ORIGIN}/result`);
    await waitPanel(ethv, 'Đọc mã khai báo trên màn hình');
    await clickPanel(ethv, 'Đọc mã khai báo trên màn hình');
    await waitPanel(ethv, 'Đọc được mã KB-2026-0001');
    await clickPanel(ethv, 'Ghi nhận vào Legal Office');
    await waitPanel(ethv, 'Đã ghi nhận mã KB-2026-0001');
    expect(sites.stats.complete).toBe(1);
    expect(sites.stats.lastComplete).toMatchObject({
      type: 'NEED_COMPLETE',
      ethvCode: 'KB-2026-0001',
      ethvStatus: 'Chờ duyệt',
      observed: {
        soVibang: '37/2026/VB-THV',
        ngayLap: '31/10/2026',
        thvHoTen: 'Nguyễn Văn Test',
        thvSoThe: 'TEST-001',
      },
    });
    // Phiếu dùng một lần: sau khi ghi nhận không còn phiếu.
    const [sw] = ctx.serviceWorkers();
    expect(
      await sw!.evaluate(async () => (await chrome.storage.session.get('ticket')).ticket),
    ).toBeUndefined();
  });

  it('không đọc được thì nhập mã tay: vẫn ghi nhận nhưng các ô chưa đối chiếu', async () => {
    await openLo();
    const ethv = await ctx.newPage();
    await ethv.goto(`${ETHV_ORIGIN}/form-a`);
    await waitPanel(ethv, 'Vi bằng');
    await clickPanel(ethv, 'Điền sẵn vào form');
    await waitPanel(ethv, 'Đã điền và đọc lại: khớp');
    await ethv.goto(`${ETHV_ORIGIN}/form-b`); // màn không có bản khai báo
    await waitPanel(ethv, 'Đọc mã khai báo trên màn hình');
    await clickPanel(ethv, 'Đọc mã khai báo trên màn hình');
    await waitPanel(ethv, 'Không thấy bản khai báo');
    await ethv.evaluate(() => {
      const input = document
        .getElementById('legal-office-ethv-panel')!
        .shadowRoot!.querySelector('input')!;
      input.value = 'KB-TAY-1';
    });
    await clickPanel(ethv, 'Ghi nhận vào Legal Office');
    await waitPanel(ethv, 'Đã ghi nhận mã KB-TAY-1');
    expect(sites.stats.lastComplete).toMatchObject({ ethvCode: 'KB-TAY-1', observed: {} });
  });

  it('danh sách đã khai báo (không có phiếu): đọc các dòng và đối chiếu hai chiều qua Legal Office', async () => {
    const lo = await ctx.newPage();
    await lo.goto(LO_ORIGIN);
    await lo.waitForFunction(() =>
      (window as unknown as { __events: string[] }).__events.includes('READY'),
    );
    const ethv = await ctx.newPage();
    await ethv.goto(`${ETHV_ORIGIN}/result`);
    await waitPanel(ethv, 'đối chiếu 2 dòng đã khai báo');
    await clickPanel(ethv, 'Đối chiếu với Legal Office');
    await waitPanel(ethv, 'Khớp hoàn toàn');
    expect(sites.stats.reconcileItems).toBe(2);
    const text = await panelText(ethv);
    expect(text).toContain('Không có hồ sơ: 38/2026/VB-THV');
    expect(text).toContain('Quá hạn chưa khai báo: 040/2026/VB-THV');
  });

  it('trang eTHV không phải danh sách và không có phiếu thì không hiện khung nào', async () => {
    const ethv = await ctx.newPage();
    await ethv.goto(`${ETHV_ORIGIN}/form-a`);
    await ethv.waitForTimeout(1500);
    expect(await panelText(ethv)).toBe('');
  });
});
