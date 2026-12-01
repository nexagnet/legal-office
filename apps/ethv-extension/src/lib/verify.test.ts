import { describe, expect, it } from 'vitest';
import { canonHash, fields, makeSigner, NOW, receiptPayload, ticketPayload } from '../test-helpers';
import { fieldsHash, importPublicKeys, verifyReceipt, verifyTicket } from './verify';

describe('verifyTicket', () => {
  it('nhận phiếu do bộ ký của API phát', async () => {
    const { signer, config } = makeSigner();
    const keys = await importPublicKeys(config.keys);
    const r = await verifyTicket(signer.sign(ticketPayload(signer.kid)), keys, NOW + 5);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.payload.fields).toEqual(fields);
  });

  it('sửa một ký tự trong nội dung thì chữ ký sai', async () => {
    const { signer, config } = makeSigner();
    const keys = await importPublicKeys(config.keys);
    const [h, body, sig] = signer.sign(ticketPayload(signer.kid)).split('.');
    const json = Buffer.from(body!, 'base64url').toString('utf8').replace('TEST-001', 'TEST-002');
    const forged = `${h}.${Buffer.from(json).toString('base64url')}.${sig}`;
    expect(await verifyTicket(forged, keys, NOW + 5)).toEqual({ ok: false, reason: 'SIGNATURE' });
  });

  it('khóa lạ, khóa khác, định dạng sai, hết hạn, chưa tới giờ', async () => {
    const a = makeSigner();
    const b = makeSigner();
    const keysA = await importPublicKeys(a.config.keys);
    const tok = a.signer.sign(ticketPayload(a.signer.kid));
    // Cùng kid "k1" nhưng khóa công khai khác.
    expect(await verifyTicket(tok, await importPublicKeys(b.config.keys), NOW)).toEqual({
      ok: false,
      reason: 'SIGNATURE',
    });
    expect(await verifyTicket(a.signer.sign(ticketPayload('k9')), keysA, NOW)).toEqual({
      ok: false,
      reason: 'KEY',
    });
    expect(await verifyTicket('khong-phai-phieu', keysA, NOW)).toEqual({
      ok: false,
      reason: 'FORMAT',
    });
    expect(await verifyTicket(tok.replace(/^v1/, 'r1'), keysA, NOW)).toEqual({
      ok: false,
      reason: 'FORMAT',
    });
    expect(await verifyTicket(tok, keysA, NOW + 600 + 61)).toEqual({
      ok: false,
      reason: 'EXPIRED',
    });
    expect(await verifyTicket(tok, keysA, NOW + 600 + 59)).toMatchObject({ ok: true });
    expect(await verifyTicket(tok, keysA, NOW - 61)).toEqual({
      ok: false,
      reason: 'NOT_YET_VALID',
    });
  });

  it('từ chối phiếu thiếu ô hoặc sai kiểu dù chữ ký đúng', async () => {
    const { signer, config } = makeSigner();
    const keys = await importPublicKeys(config.keys);
    const bad = ticketPayload(signer.kid, {
      fields: { ...fields, thvSoThe: 5 as unknown as string },
    });
    expect(await verifyTicket(signer.sign(bad), keys, NOW)).toEqual({
      ok: false,
      reason: 'FORMAT',
    });
  });
});

describe('verifyReceipt', () => {
  it('nhận biên nhận do API ký; không lẫn với phiếu', async () => {
    const { signer, config } = makeSigner();
    const keys = await importPublicKeys(config.keys);
    const t = ticketPayload(signer.kid);
    const rc = signer.signReceipt(receiptPayload(signer.kid, t));
    expect(await verifyReceipt(rc, keys, NOW + 60)).toMatchObject({ ok: true });
    expect(await verifyTicket(rc, keys, NOW + 60)).toEqual({ ok: false, reason: 'FORMAT' });
    expect(await verifyReceipt(signer.sign(t), keys, NOW + 60)).toEqual({
      ok: false,
      reason: 'FORMAT',
    });
  });
});

describe('fieldsHash', () => {
  it('trùng công thức băm của server (JSON mảng 5 ô, UTF-8)', async () => {
    expect(await fieldsHash(fields)).toBe(canonHash(fields));
  });
});
