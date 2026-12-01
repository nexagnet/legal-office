import { getJson } from './case-api';

/** Ô của form "Khai báo Vi bằng" trên eTHV (khớp `EthvVibangFields` của API). */
export interface EthvFields {
  readonly soVibang: string;
  readonly ngayLap: string;
  readonly thvHoTen: string;
  readonly thvSoThe: string;
  readonly thongTinSuKien: string;
}

export interface EthvIssue {
  readonly code: string;
  readonly severity: 'error' | 'warning';
  readonly field: keyof EthvFields | null;
  readonly message: string;
}

export interface EthvScan {
  readonly fileId: string;
  readonly sha256: string;
  readonly mime: string;
  readonly sizeBytes: number;
  readonly downloadPath: string;
}

export interface EthvExport {
  readonly caseId: string;
  readonly ready: boolean;
  readonly fields: EthvFields;
  readonly issues: readonly EthvIssue[];
  readonly contentLength: number;
  readonly noteMax: number;
  readonly scan: EthvScan | null;
}

/** Dữ liệu 5 ô eTHV của hồ sơ vi bằng. Lỗi hoặc không thấy thì null (tab chỉ hiện thông báo, không chặn trang). */
export async function loadEthvExport(
  cookie: string | null,
  caseId: string,
): Promise<EthvExport | null> {
  const body = await getJson<EthvExport>(
    `/dms/cases/${encodeURIComponent(caseId)}/ethv-export`,
    cookie,
  );
  return body === 'error' || body === 404 ? null : body;
}

export interface EthvEventRow {
  readonly id: number | string;
  readonly ticket_id: string;
  readonly event: string;
  readonly actor_id: string;
  readonly at: string;
  readonly ethv_code: string | null;
  readonly ethv_status: string | null;
  readonly detail: {
    readonly mismatch?: readonly string[];
    readonly unobserved?: readonly string[];
    readonly contentChanged?: boolean;
    readonly reason?: string;
  } | null;
}

/** Các sự kiện khai báo eTHV của hồ sơ (mới nhất trước). Lỗi thì rỗng: không chặn trang. */
export async function loadEthvEvents(
  cookie: string | null,
  caseId: string,
): Promise<readonly EthvEventRow[]> {
  const body = await getJson<{ rows: EthvEventRow[] }>(
    `/dms/cases/${encodeURIComponent(caseId)}/ethv-events`,
    cookie,
  );
  return body === 'error' || body === 404 ? [] : body.rows;
}

export interface EthvDeclaration {
  /** Hồ sơ đang ở trạng thái đã khai báo (sự kiện khai báo mới hơn lần mở lại gần nhất). */
  readonly declared: boolean;
  readonly code: string | null;
  readonly status: string | null;
  readonly at: string | null;
  /** null khi chưa khai báo. `false` = đọc lại thấy lệch hoặc có ô không đọc được. */
  readonly match: boolean | null;
  readonly mismatch: readonly string[];
  readonly unobserved: readonly string[];
  readonly contentChanged: boolean;
}

/** Tóm tắt trạng thái khai báo từ danh sách sự kiện (mới nhất trước). Hàm thuần để kiểm thử. */
export function summarizeEthvEvents(rows: readonly EthvEventRow[]): EthvDeclaration {
  const latest = rows.find((r) =>
    ['COMPLETED_MATCH', 'COMPLETED_MISMATCH', 'REOPENED'].includes(r.event),
  );
  if (!latest || latest.event === 'REOPENED') {
    return {
      declared: false,
      code: null,
      status: null,
      at: null,
      match: null,
      mismatch: [],
      unobserved: [],
      contentChanged: false,
    };
  }
  return {
    declared: true,
    code: latest.ethv_code,
    status: latest.ethv_status,
    at: latest.at,
    match: latest.event === 'COMPLETED_MATCH',
    mismatch: latest.detail?.mismatch ?? [],
    unobserved: latest.detail?.unobserved ?? [],
    contentChanged: latest.detail?.contentChanged === true,
  };
}
