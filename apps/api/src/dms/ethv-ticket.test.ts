import { generateKeyPairSync, createPublicKey } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  ETHV_MIN_EXTENSION,
  loadEthvSigner,
  signEthvTicket,
  verifyEthvTicket,
  type EthvTicketPayload,
} from './ethv-ticket';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const other = generateKeyPairSync('ed25519');

const payload = (over: Partial<EthvTicketPayload> = {}): EthvTicketPayload => ({
  v: 1,
  kid: 'k1',
  tid: '00000000-0000-4000-8000-000000000001',
  tenant: 't',
  office: 'o',
  case: 'c',
  actor: 'u',
  iat: 1000,
  exp: 1600,
  fields: {
    soVibang: '37/2026/VB-THV',
    ngayLap: '05/11/2026',
    thvHoTen: 'Nguyễn Văn Thử',
    thvSoThe: 'THU-001',
    thongTinSuKien: 'Nội dung',
  },
  fh: 'a'.repeat(64),
  scan: null,
  minExt: ETHV_MIN_EXTENSION,
  ...over,
});

describe('phiếu đẩy eTHV', () => {
  it('ký rồi kiểm lại đúng khóa công khai: đọc ra đúng nội dung', () => {
    const token = signEthvTicket(payload(), privateKey);
    expect(token.startsWith('v1.')).toBe(true);
    const r = verifyEthvTicket(token, { k1: publicKey }, 1100);
    expect(r).toMatchObject({ ok: true });
    if (r.ok) expect(r.payload.fields.soVibang).toBe('37/2026/VB-THV');
  });

  it('sửa một ký tự của nội dung thì chữ ký hỏng', () => {
    const token = signEthvTicket(payload(), privateKey);
    const [v, body, sig] = token.split('.');
    const forged = JSON.parse(Buffer.from(body!, 'base64url').toString('utf8'));
    forged.fields.soVibang = '38/2026/VB-THV';
    const tampered = `${v}.${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${sig}`;
    expect(verifyEthvTicket(tampered, { k1: publicKey }, 1100)).toEqual({
      ok: false,
      reason: 'SIGNATURE',
    });
  });

  it('khóa lạ, mã khóa lạ, hết hạn, chưa tới hạn, sai dạng đều bị từ chối', () => {
    const token = signEthvTicket(payload(), privateKey);
    expect(verifyEthvTicket(token, { k1: other.publicKey }, 1100)).toEqual({
      ok: false,
      reason: 'SIGNATURE',
    });
    expect(verifyEthvTicket(token, { k2: publicKey }, 1100)).toEqual({ ok: false, reason: 'KEY' });
    expect(verifyEthvTicket(token, { k1: publicKey }, 1600 + 61)).toEqual({
      ok: false,
      reason: 'EXPIRED',
    });
    expect(verifyEthvTicket(token, { k1: publicKey }, 1600 + 60)).toMatchObject({ ok: true });
    expect(verifyEthvTicket(token, { k1: publicKey }, 1000 - 61)).toEqual({
      ok: false,
      reason: 'NOT_YET_VALID',
    });
    expect(verifyEthvTicket('abc', { k1: publicKey }, 1100)).toEqual({
      ok: false,
      reason: 'FORMAT',
    });
    expect(verifyEthvTicket('v2.a.b', { k1: publicKey }, 1100)).toEqual({
      ok: false,
      reason: 'FORMAT',
    });
  });
});

describe('loadEthvSigner', () => {
  it('thiếu khóa thì null (tính năng tắt)', () => {
    expect(loadEthvSigner({})).toBeNull();
    expect(loadEthvSigner({ ETHV_SIGNING_KEY: '  ' })).toBeNull();
  });

  it('nạp khóa PKCS8 base64 và PEM; chữ ký kiểm được bằng khóa công khai xuất ra', () => {
    const der = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    for (const raw of [der, pem, pem.replaceAll('\n', '\\n')]) {
      const s = loadEthvSigner({ ETHV_SIGNING_KEY: raw, ETHV_SIGNING_KID: 'k9' })!;
      expect(s.kid).toBe('k9');
      const pub = createPublicKey({
        key: Buffer.from(s.publicKeyBase64, 'base64'),
        format: 'der',
        type: 'spki',
      });
      const token = s.sign(payload({ kid: 'k9' }));
      expect(verifyEthvTicket(token, { k9: pub }, 1100)).toMatchObject({ ok: true });
    }
  });

  it('khóa không phải Ed25519 bị từ chối', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    expect(() =>
      loadEthvSigner({
        ETHV_SIGNING_KEY: rsa.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
      }),
    ).toThrow(/Ed25519/);
  });
});
