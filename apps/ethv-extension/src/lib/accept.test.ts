import { describe, expect, it } from 'vitest';
import { fields, makeSigner, NOW, receiptPayload, ticketPayload } from '../test-helpers';
import { acceptReceipt, acceptTicket } from './accept';
import { importPublicKeys } from './verify';

async function ctx(over: { sessionActorId?: string; tenantId?: string } = {}) {
  const { signer, config } = makeSigner();
  const keys = await importPublicKeys(config.keys);
  return {
    signer,
    ctx: {
      config: { ...config, tenantId: over.tenantId ?? config.tenantId },
      keys,
      nowSeconds: NOW + 10,
      sessionActorId: over.sessionActorId ?? 'u1',
    },
  };
}

describe('acceptTicket', () => {
  it('phiếu đúng thì nhận', async () => {
    const { signer, ctx: c } = await ctx();
    const r = await acceptTicket(signer.sign(ticketPayload(signer.kid)), c);
    expect(r.ok).toBe(true);
  });
  it('sai tenant: từ chối', async () => {
    const { signer, ctx: c } = await ctx({ tenantId: '99999999-9999-4999-8999-999999999999' });
    expect(await acceptTicket(signer.sign(ticketPayload(signer.kid)), c)).toEqual({
      ok: false,
      reason: 'TENANT_MISMATCH',
    });
  });
  it('người đang dùng khác người trong phiếu: từ chối', async () => {
    const { signer, ctx: c } = await ctx({ sessionActorId: 'u2' });
    expect(await acceptTicket(signer.sign(ticketPayload(signer.kid)), c)).toEqual({
      ok: false,
      reason: 'ACTOR_MISMATCH',
    });
  });
  it('tiện ích cũ hơn phiên bản tối thiểu của phiếu: từ chối', async () => {
    const { signer, ctx: c } = await ctx();
    const t = signer.sign(ticketPayload(signer.kid, { minExt: '9.0.0' }));
    expect(await acceptTicket(t, c)).toEqual({ ok: false, reason: 'EXTENSION_TOO_OLD' });
  });
  it('các ô không khớp băm (kể cả khi chữ ký đúng): từ chối', async () => {
    const { signer, ctx: c } = await ctx();
    const t = signer.sign(
      ticketPayload(signer.kid, { fields: { ...fields, ngayLap: '01/01/2026' } }),
    );
    expect(await acceptTicket(t, c)).toEqual({ ok: false, reason: 'HASH_MISMATCH' });
  });
});

describe('acceptReceipt', () => {
  it('chỉ nhận biên nhận đúng phiếu', async () => {
    const { signer, ctx: c } = await ctx();
    const tp = ticketPayload(signer.kid);
    const keys = c.keys;
    const ok = await acceptReceipt(signer.signReceipt(receiptPayload(signer.kid, tp)), tp, {
      keys,
      nowSeconds: c.nowSeconds,
    });
    expect(ok.ok).toBe(true);
    for (const over of [
      { tid: 'khac' },
      { case: 'khac' },
      { actor: 'u2' },
      { fh: 'a'.repeat(64) },
    ]) {
      const r = await acceptReceipt(signer.signReceipt(receiptPayload(signer.kid, tp, over)), tp, {
        keys,
        nowSeconds: c.nowSeconds,
      });
      expect(r).toEqual({ ok: false, reason: 'RECEIPT_MISMATCH' });
    }
  });
  it('biên nhận hết hạn bị từ chối', async () => {
    const { signer, ctx: c } = await ctx();
    const tp = ticketPayload(signer.kid);
    const r = await acceptReceipt(signer.signReceipt(receiptPayload(signer.kid, tp)), tp, {
      keys: c.keys,
      nowSeconds: NOW + 30 + 1800 + 61,
    });
    expect(r).toEqual({ ok: false, reason: 'EXPIRED' });
  });
});
