import {
  createPrivateKey,
  createPublicKey,
  sign as edSign,
  verify as edVerify,
  type KeyObject,
} from 'node:crypto';
import type { EthvVibangFields } from './ethv-vibang';

/**
 * Phiếu đẩy sang eTHV: gói dữ liệu 5 ô đã kiểm, do server ký bằng Ed25519 (khóa riêng chỉ ở server) để tiện ích trình duyệt kiểm
 * bằng khóa công khai mà không thể tự phát phiếu. Dạng chuỗi: `v1.<payload base64url>.<chữ ký base64url>`; chữ ký tính trên
 * đúng chuỗi `v1.<payload base64url>`.
 *
 * Chữ ký chỉ chứng minh "server đã kiểm và phát". Dùng-một-lần, hạn dùng và kiểm lại điều kiện nghiệp vụ do server thực thi lúc
 * "bắt đầu" (bảng `dms_ethv_events`), không dựa vào tiện ích.
 */
export interface EthvTicketPayload {
  readonly v: 1;
  /** Mã khóa ký (để đổi khóa về sau). */
  readonly kid: string;
  /** Mã phiếu (uuid). */
  readonly tid: string;
  readonly tenant: string;
  readonly office: string;
  readonly case: string;
  /** Nhân viên đã bấm "Đẩy sang eTHV". */
  readonly actor: string;
  /** Giây kể từ epoch. */
  readonly iat: number;
  readonly exp: number;
  readonly fields: EthvVibangFields;
  /** Băm SHA-256 nội dung 5 ô (xem `ethvPayloadHash`). */
  readonly fh: string;
  readonly scan: {
    readonly sha256: string;
    readonly size: number;
    readonly mime: string;
    readonly path: string;
  } | null;
  /** Phiên bản tiện ích tối thiểu được phép dùng phiếu này. */
  readonly minExt: string;
}

/**
 * Biên nhận "bắt đầu": server xác nhận đã kiểm lại điều kiện nghiệp vụ ngay trước khi điền form. Tiện ích chỉ điền khi có
 * biên nhận hợp lệ cho đúng phiếu. Dạng `r1.<payload base64url>.<chữ ký base64url>`.
 */
export interface EthvReceiptPayload {
  readonly v: 1;
  readonly kid: string;
  readonly tid: string;
  readonly case: string;
  readonly actor: string;
  /** Băm 5 ô đã kiểm lúc bắt đầu (bằng `fh` của phiếu). */
  readonly fh: string;
  readonly at: number;
  readonly exp: number;
}

export const ETHV_TICKET_TTL_SECONDS = 10 * 60;
/** Sau khi bắt đầu, nhân viên có từng này giây để điền, xem lại và bấm Gửi. */
export const ETHV_RECEIPT_TTL_SECONDS = 30 * 60;
export const ETHV_MIN_EXTENSION = '0.1.0';

const b64u = (b: Buffer): string => b.toString('base64url');

export interface EthvSigner {
  readonly kid: string;
  /** SPKI DER, base64 (chuẩn), để dán vào cấu hình tiện ích. */
  readonly publicKeyBase64: string;
  sign(payload: EthvTicketPayload): string;
  signReceipt(payload: EthvReceiptPayload): string;
}

/** Nạp khóa từ biến môi trường. Thiếu khóa thì null: tính năng tắt (mặc định an toàn, kể cả production). */
export function loadEthvSigner(env: NodeJS.ProcessEnv): EthvSigner | null {
  const raw = env.ETHV_SIGNING_KEY?.trim();
  if (!raw) return null;
  const kid = env.ETHV_SIGNING_KID?.trim() || 'k1';
  const key = parsePrivateKey(raw);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('ETHV_SIGNING_KEY phải là khóa Ed25519');
  const publicKeyBase64 = createPublicKey(key)
    .export({ type: 'spki', format: 'der' })
    .toString('base64');
  return {
    kid,
    publicKeyBase64,
    sign: (payload) => signEthvTicket(payload, key),
    signReceipt: (payload) => signEthvReceipt(payload, key),
  };
}

/** Chấp nhận PEM (PKCS#8) hoặc PKCS#8 DER dạng base64. */
function parsePrivateKey(raw: string): KeyObject {
  if (raw.includes('BEGIN')) return createPrivateKey(raw.replaceAll('\\n', '\n'));
  return createPrivateKey({ key: Buffer.from(raw, 'base64'), format: 'der', type: 'pkcs8' });
}

export function signEthvTicket(payload: EthvTicketPayload, key: KeyObject): string {
  const head = `v1.${b64u(Buffer.from(JSON.stringify(payload), 'utf8'))}`;
  return `${head}.${b64u(edSign(null, Buffer.from(head, 'utf8'), key))}`;
}

export function signEthvReceipt(payload: EthvReceiptPayload, key: KeyObject): string {
  const head = `r1.${b64u(Buffer.from(JSON.stringify(payload), 'utf8'))}`;
  return `${head}.${b64u(edSign(null, Buffer.from(head, 'utf8'), key))}`;
}

export type EthvTicketCheck =
  | { readonly ok: true; readonly payload: EthvTicketPayload }
  | {
      readonly ok: false;
      readonly reason: 'FORMAT' | 'KEY' | 'SIGNATURE' | 'EXPIRED' | 'NOT_YET_VALID';
    };

/** Kiểm chữ ký và hạn (dùng ở kiểm thử; tiện ích có bản kiểm riêng bằng WebCrypto). `skewSeconds` cho lệch đồng hồ. */
export function verifyEthvTicket(
  token: string,
  publicKeys: Readonly<Record<string, KeyObject>>,
  nowSeconds: number,
  skewSeconds = 60,
): EthvTicketCheck {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return { ok: false, reason: 'FORMAT' };
  let payload: EthvTicketPayload;
  try {
    payload = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as EthvTicketPayload;
  } catch {
    return { ok: false, reason: 'FORMAT' };
  }
  if (payload.v !== 1 || typeof payload.kid !== 'string') return { ok: false, reason: 'FORMAT' };
  const key = publicKeys[payload.kid];
  if (!key) return { ok: false, reason: 'KEY' };
  const good = edVerify(
    null,
    Buffer.from(`v1.${parts[1]}`, 'utf8'),
    key,
    Buffer.from(parts[2]!, 'base64url'),
  );
  if (!good) return { ok: false, reason: 'SIGNATURE' };
  if (nowSeconds > payload.exp + skewSeconds) return { ok: false, reason: 'EXPIRED' };
  if (nowSeconds < payload.iat - skewSeconds) return { ok: false, reason: 'NOT_YET_VALID' };
  return { ok: true, payload };
}
