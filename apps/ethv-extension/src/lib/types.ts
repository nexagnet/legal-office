/** Các ô điền trên form "Khai báo Vi bằng" (đã chuẩn hóa ở server; tiện ích không tự sửa). */
export interface EthvFields {
  readonly soVibang: string;
  readonly ngayLap: string;
  readonly thvHoTen: string;
  readonly thvSoThe: string;
  readonly thongTinSuKien: string;
}

export const FIELD_KEYS = [
  'soVibang',
  'ngayLap',
  'thvHoTen',
  'thvSoThe',
  'thongTinSuKien',
] as const satisfies readonly (keyof EthvFields)[];
export type FieldKey = (typeof FIELD_KEYS)[number];

/** Phiếu đẩy do server ký (khớp `EthvTicketPayload` ở API). */
export interface TicketPayload {
  readonly v: 1;
  readonly kid: string;
  readonly tid: string;
  readonly tenant: string;
  readonly office: string;
  readonly case: string;
  readonly actor: string;
  readonly iat: number;
  readonly exp: number;
  readonly fields: EthvFields;
  readonly fh: string;
  readonly scan: {
    readonly sha256: string;
    readonly size: number;
    readonly mime: string;
    readonly path: string;
  } | null;
  readonly minExt: string;
}

/** Biên nhận "bắt đầu" do server ký (khớp `EthvReceiptPayload` ở API). */
export interface ReceiptPayload {
  readonly v: 1;
  readonly kid: string;
  readonly tid: string;
  readonly case: string;
  readonly actor: string;
  readonly fh: string;
  readonly at: number;
  readonly exp: number;
}

export interface PublicKeyConfig {
  readonly kid: string;
  /** SPKI DER, base64 chuẩn (đúng như `GET /dms/ethv/public-keys`). */
  readonly spki: string;
}

export interface ExtConfig {
  /** Gốc (origin) của Legal Office, ví dụ https://ten-mien. Chỉ trang này được đẩy phiếu. */
  readonly legalOfficeOrigin: string;
  /** Gốc của cổng eTHV, nơi tiện ích được phép điền. */
  readonly ethvOrigin: string;
  readonly tenantId: string;
  readonly keys: readonly PublicKeyConfig[];
}
