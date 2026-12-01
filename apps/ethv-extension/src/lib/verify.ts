import { base64ToBytes, bytesToHex } from './b64';
import {
  FIELD_KEYS,
  type EthvFields,
  type PublicKeyConfig,
  type ReceiptPayload,
  type TicketPayload,
} from './types';

export type VerifyFailure = 'FORMAT' | 'KEY' | 'SIGNATURE' | 'EXPIRED' | 'NOT_YET_VALID';
export type Verified<T> =
  | { readonly ok: true; readonly payload: T }
  | { readonly ok: false; readonly reason: VerifyFailure };

const SKEW_SECONDS = 60;
const enc = new TextEncoder();

export async function importPublicKeys(
  keys: readonly PublicKeyConfig[],
): Promise<ReadonlyMap<string, CryptoKey>> {
  const map = new Map<string, CryptoKey>();
  for (const k of keys) {
    map.set(
      k.kid,
      await crypto.subtle.importKey('spki', base64ToBytes(k.spki), { name: 'Ed25519' }, false, [
        'verify',
      ]),
    );
  }
  return map;
}

const isStr = (v: unknown): v is string => typeof v === 'string';
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

function isFields(v: unknown): v is EthvFields {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return FIELD_KEYS.every((k) => isStr(o[k]));
}

function isTicketPayload(v: unknown): v is TicketPayload {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  const scan = o.scan as Record<string, unknown> | null | undefined;
  return (
    o.v === 1 &&
    ['kid', 'tid', 'tenant', 'office', 'case', 'actor', 'fh', 'minExt'].every((k) => isStr(o[k])) &&
    isInt(o.iat) &&
    isInt(o.exp) &&
    isFields(o.fields) &&
    (scan === null ||
      (typeof scan === 'object' &&
        isStr(scan.sha256) &&
        isInt(scan.size) &&
        isStr(scan.mime) &&
        isStr(scan.path)))
  );
}

function isReceiptPayload(v: unknown): v is ReceiptPayload {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    o.v === 1 &&
    ['kid', 'tid', 'case', 'actor', 'fh'].every((k) => isStr(o[k])) &&
    isInt(o.at) &&
    isInt(o.exp)
  );
}

async function verifyToken<T extends { kid: string; exp: number }>(
  prefix: 'v1' | 'r1',
  token: string,
  keys: ReadonlyMap<string, CryptoKey>,
  nowSeconds: number,
  guard: (v: unknown) => v is T,
  issuedAt: (p: T) => number,
): Promise<Verified<T>> {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== prefix) return { ok: false, reason: 'FORMAT' };
  let payload: unknown;
  let sig: Uint8Array<ArrayBuffer>;
  try {
    payload = JSON.parse(new TextDecoder().decode(base64ToBytes(parts[1]!)));
    sig = base64ToBytes(parts[2]!);
  } catch {
    return { ok: false, reason: 'FORMAT' };
  }
  if (!guard(payload)) return { ok: false, reason: 'FORMAT' };
  const key = keys.get(payload.kid);
  if (!key) return { ok: false, reason: 'KEY' };
  const good = await crypto.subtle.verify(
    { name: 'Ed25519' },
    key,
    sig,
    enc.encode(`${prefix}.${parts[1]}`),
  );
  if (!good) return { ok: false, reason: 'SIGNATURE' };
  if (nowSeconds > payload.exp + SKEW_SECONDS) return { ok: false, reason: 'EXPIRED' };
  if (nowSeconds < issuedAt(payload) - SKEW_SECONDS) return { ok: false, reason: 'NOT_YET_VALID' };
  return { ok: true, payload };
}

export function verifyTicket(
  token: string,
  keys: ReadonlyMap<string, CryptoKey>,
  nowSeconds: number,
): Promise<Verified<TicketPayload>> {
  return verifyToken('v1', token, keys, nowSeconds, isTicketPayload, (p) => p.iat);
}

export function verifyReceipt(
  token: string,
  keys: ReadonlyMap<string, CryptoKey>,
  nowSeconds: number,
): Promise<Verified<ReceiptPayload>> {
  return verifyToken('r1', token, keys, nowSeconds, isReceiptPayload, (p) => p.at);
}

/** Băm SHA-256 của 5 ô, đúng công thức server (`ethvPayloadHash`): JSON của mảng theo thứ tự cố định. */
export async function fieldsHash(f: EthvFields): Promise<string> {
  const canon = JSON.stringify([f.soVibang, f.ngayLap, f.thvHoTen, f.thvSoThe, f.thongTinSuKien]);
  return bytesToHex(await crypto.subtle.digest('SHA-256', enc.encode(canon)));
}
