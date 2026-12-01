import { describe, expect, it } from 'vitest';
import { ETHV, fields, LO, makeSigner, NOW, receiptPayload, ticketPayload } from '../test-helpers';
import { Core, type CoreDeps } from './core';
import { TicketKeeper, type ActiveTicket } from './state';

type Ask = CoreDeps['askLegalOffice'];

function setup(opts: { ask?: Ask; now?: () => number; noConfig?: boolean } = {}) {
  const { signer, config } = makeSigner();
  let held: ActiveTicket | null = null;
  const keeper = new TicketKeeper({
    get: async () => held,
    set: async (v) => {
      held = v;
    },
  });
  const asked: unknown[] = [];
  let n = 0;
  const core = new Core({
    getConfig: async () => (opts.noConfig ? null : config),
    keeper,
    nowSeconds: opts.now ?? (() => NOW + 10),
    newRequestId: () => `req-${++n}`,
    findLegalOfficeTab: async () => 5,
    askReconcile: async () => ({
      ok: true,
      result: {
        checked: 1,
        matched: 1,
        notInLegalOffice: [],
        notRecordedHere: [],
        differs: [],
        missingOnEthv: [],
      },
    }),
    askLegalOffice:
      opts.ask ??
      (async (_tab, msg) => {
        asked.push(msg);
        if (msg.type === 'NEED_BEGIN')
          return {
            ok: true,
            overdue: false,
            receipt: signer.signReceipt(receiptPayload(signer.kid, ticketPayload(signer.kid))),
          };
        return { ok: true, match: true };
      }),
  });
  const push = (over = {}) =>
    core.handle(
      { kind: 'PUSH', ticket: signer.sign(ticketPayload(signer.kid, over)), actorId: 'u1' },
      { origin: LO, tabId: 7 },
    );
  return { core, signer, asked, push, held: () => held };
}

const fromEthv = { origin: ETHV, tabId: 9 };

describe('Core', () => {
  it('chưa cấu hình thì từ chối mọi việc', async () => {
    const s = setup({ noConfig: true });
    expect(await s.push()).toEqual({ ok: false, reason: 'NOT_CONFIGURED' });
  });

  it('chỉ trang Legal Office đã cấu hình được đẩy phiếu', async () => {
    const s = setup();
    const t = s.signer.sign(ticketPayload(s.signer.kid));
    expect(
      await s.core.handle(
        { kind: 'PUSH', ticket: t, actorId: 'u1' },
        { origin: 'https://evil.test', tabId: 1 },
      ),
    ).toEqual({ ok: false, reason: 'FORBIDDEN' });
    expect(await s.core.handle({ kind: 'PUSH', ticket: t, actorId: 'u1' }, fromEthv)).toEqual({
      ok: false,
      reason: 'FORBIDDEN',
    });
    expect(s.held()).toBeNull();
    expect(await s.push()).toEqual({ ok: true });
    expect(s.held()?.loTabId).toBe(7);
  });

  it('phiếu sai (chữ ký, người, hết hạn) không được giữ', async () => {
    const s = setup();
    const r = await s.core.handle(
      { kind: 'PUSH', ticket: 'v1.x.y', actorId: 'u1' },
      { origin: LO, tabId: 7 },
    );
    expect(r).toEqual({ ok: false, reason: 'FORMAT' });
    const wrongActor = await s.core.handle(
      { kind: 'PUSH', ticket: s.signer.sign(ticketPayload(s.signer.kid)), actorId: 'u2' },
      { origin: LO, tabId: 7 },
    );
    expect(wrongActor).toEqual({ ok: false, reason: 'ACTOR_MISMATCH' });
    expect(s.held()).toBeNull();
  });

  it('trang eTHV đọc được trạng thái; trang khác thì không', async () => {
    const s = setup();
    await s.push();
    const ok = await s.core.handle({ kind: 'GET_STATE' }, fromEthv);
    expect(ok).toMatchObject({ ok: true, state: { receiptValid: false, ticket: { fields } } });
    expect(await s.core.handle({ kind: 'GET_STATE' }, { origin: LO, tabId: 1 })).toEqual({
      ok: false,
      reason: 'FORBIDDEN',
    });
    expect(await s.core.handle({ kind: 'GET_STATE' }, { origin: null, tabId: null })).toEqual({
      ok: false,
      reason: 'FORBIDDEN',
    });
  });

  it('bắt đầu: hỏi trang Legal Office, nhận biên nhận hợp lệ rồi giữ', async () => {
    const s = setup();
    await s.push();
    const r = await s.core.handle({ kind: 'BEGIN', overdueAck: false }, fromEthv);
    expect(r).toEqual({ ok: true, overdue: false });
    expect(s.asked[0]).toMatchObject({
      type: 'NEED_BEGIN',
      ticketId: ticketPayload('k1').tid,
      overdueAck: false,
    });
    expect(s.held()?.receipt).not.toBeNull();
  });

  it('bắt đầu: server từ chối thì giữ mã lỗi và không có biên nhận', async () => {
    const s = setup({ ask: async () => ({ ok: false, code: 'ETHV_OVERDUE_ACK_REQUIRED' }) });
    await s.push();
    expect(await s.core.handle({ kind: 'BEGIN', overdueAck: false }, fromEthv)).toEqual({
      ok: false,
      reason: 'SERVER',
      code: 'ETHV_OVERDUE_ACK_REQUIRED',
    });
    expect(s.held()?.receipt).toBeNull();
  });

  it('bắt đầu: biên nhận giả hoặc của phiếu khác bị bỏ', async () => {
    const forged = setup({ ask: async () => ({ ok: true, receipt: 'r1.abc.def' }) });
    await forged.push();
    expect(await forged.core.handle({ kind: 'BEGIN', overdueAck: true }, fromEthv)).toMatchObject({
      ok: false,
      reason: 'FORMAT',
    });

    // Biên nhận ký bằng khóa khác (không phải khóa đã cấu hình) cũng bị từ chối.
    const stranger = makeSigner();
    const other = stranger.signer.signReceipt(
      receiptPayload(stranger.signer.kid, ticketPayload(stranger.signer.kid)),
    );
    const s2 = setup({ ask: async () => ({ ok: true, receipt: other }) });
    await s2.push();
    expect((await s2.core.handle({ kind: 'BEGIN', overdueAck: true }, fromEthv)).ok).toBe(false);
  });

  it('tab Legal Office đã đóng thì báo NO_LEGAL_OFFICE', async () => {
    const s = setup({ ask: async () => null });
    await s.push();
    expect(await s.core.handle({ kind: 'BEGIN', overdueAck: false }, fromEthv)).toEqual({
      ok: false,
      reason: 'NO_LEGAL_OFFICE',
    });
  });

  it('hoàn tất cần biên nhận; xong thì xóa phiếu (dùng một lần)', async () => {
    const s = setup();
    await s.push();
    const done = {
      kind: 'COMPLETE',
      ethvCode: 'MA-1',
      ethvStatus: null,
      observed: { ...fields },
    } as const;
    expect(await s.core.handle(done, fromEthv)).toEqual({ ok: false, reason: 'NO_RECEIPT' });
    await s.core.handle({ kind: 'BEGIN', overdueAck: false }, fromEthv);
    expect(await s.core.handle(done, fromEthv)).toEqual({ ok: true, match: true });
    expect(s.held()).toBeNull();
    expect(await s.core.handle(done, fromEthv)).toEqual({ ok: false, reason: 'NO_TICKET' });
  });

  it('hết hạn thì xóa và coi như không có phiếu', async () => {
    let now = NOW + 10;
    const s = setup({ now: () => now });
    await s.push();
    now = NOW + 600 + 1;
    expect(await s.core.handle({ kind: 'GET_STATE' }, fromEthv)).toEqual({ ok: true, state: null });
    expect(s.held()).toBeNull();
  });

  it('hủy từ hai địa chỉ đã cấu hình, không từ nơi khác', async () => {
    const s = setup();
    await s.push();
    expect(
      await s.core.handle({ kind: 'CLEAR' }, { origin: 'https://evil.test', tabId: 1 }),
    ).toEqual({ ok: false, reason: 'FORBIDDEN' });
    expect(await s.core.handle({ kind: 'CLEAR' }, fromEthv)).toEqual({ ok: true });
    expect(s.held()).toBeNull();
  });
});
