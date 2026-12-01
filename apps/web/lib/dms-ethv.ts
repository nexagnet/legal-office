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
