import { createHash, generateKeyPairSync } from 'node:crypto';
import {
  loadEthvSigner,
  type EthvReceiptPayload,
  type EthvTicketPayload,
} from '../../api/src/dms/ethv-ticket';
import type { ExtConfig, EthvFields } from './lib/types';

export const TENANT = '11111111-1111-4111-8111-111111111111';
export const LO = 'https://lo.example.test';
export const ETHV = 'https://ethv.example.test';
export const NOW = 1_800_000_000;

export const fields: EthvFields = {
  soVibang: '37/2026/VB-THV',
  ngayLap: '31/10/2026',
  thvHoTen: 'Nguyễn Văn Test',
  thvSoThe: 'TEST-001',
  thongTinSuKien: 'Ghi nhận sự kiện A',
};

export const canonHash = (f: EthvFields): string =>
  createHash('sha256')
    .update(
      JSON.stringify([f.soVibang, f.ngayLap, f.thvHoTen, f.thvSoThe, f.thongTinSuKien]),
      'utf8',
    )
    .digest('hex');

/** Dùng chính bộ ký của API để chắc định dạng hai phía luôn khớp. */
export function makeSigner() {
  const keys = generateKeyPairSync('ed25519');
  const signer = loadEthvSigner({
    ETHV_SIGNING_KEY: keys.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
  })!;
  const config: ExtConfig = {
    legalOfficeOrigin: LO,
    ethvOrigin: ETHV,
    tenantId: TENANT,
    keys: [{ kid: signer.kid, spki: signer.publicKeyBase64 }],
  };
  return { signer, config };
}

export function ticketPayload(
  kid: string,
  over: Partial<EthvTicketPayload> = {},
): EthvTicketPayload {
  return {
    v: 1,
    kid,
    tid: '22222222-2222-4222-8222-222222222222',
    tenant: TENANT,
    office: '33333333-3333-4333-8333-333333333333',
    case: '44444444-4444-4444-8444-444444444444',
    actor: 'u1',
    iat: NOW,
    exp: NOW + 600,
    fields,
    fh: canonHash(fields),
    scan: null,
    minExt: '0.1.0',
    ...over,
  };
}

export function receiptPayload(
  kid: string,
  t: EthvTicketPayload,
  over: Partial<EthvReceiptPayload> = {},
): EthvReceiptPayload {
  return {
    v: 1,
    kid,
    tid: t.tid,
    case: t.case,
    actor: t.actor,
    fh: t.fh,
    at: NOW + 30,
    exp: NOW + 30 + 1800,
    ...over,
  };
}
