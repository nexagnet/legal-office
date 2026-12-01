import { getJson } from './case-api';

/** Trạng thái lô (khớp `dms_ethv_batch_status` ở DB). */
export type BatchStatus =
  'RUNNING' | 'PAUSED' | 'NEEDS_REVIEW' | 'SWITCHED_OFF' | 'STOPPED' | 'FINISHED';
/** Trạng thái hồ sơ trong lô (khớp `dms_ethv_batch_item_status`). */
export type BatchItemStatus =
  'PENDING' | 'ISSUED' | 'IN_PROGRESS' | 'DONE' | 'NEEDS_REVIEW' | 'REVIEWED';

export interface EthvBatchSummary {
  readonly id: string;
  readonly officeId: string;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly cap: number;
  readonly status: BatchStatus;
  readonly total: number;
  readonly done: number;
  readonly needsReview: number;
  readonly switchOn: boolean;
}
export interface EthvBatchItem {
  readonly seq: number;
  readonly caseId: string;
  readonly caseNumber: string | null;
  readonly status: BatchItemStatus;
  readonly attempts: number;
  readonly visible: boolean;
}
export interface EthvBatchEvent {
  readonly id: number;
  readonly event: string;
  readonly caseId: string | null;
  readonly actorId: string;
  readonly at: string;
  readonly detail: { readonly reason?: string; readonly count?: number } | null;
}
export interface EthvBatchDetail {
  readonly batch: EthvBatchSummary;
  readonly blocker: string | null;
  readonly nextSeq: number | null;
  readonly items: readonly EthvBatchItem[];
  readonly events: readonly EthvBatchEvent[];
}
export interface EthvSwitchState {
  readonly enabled: boolean;
  readonly by: string | null;
  readonly at: string | null;
  readonly reason: string | null;
  readonly limits: { readonly perBatch: number; readonly perDay: number };
}

export const BATCH_STATUS_LABEL: Record<BatchStatus, string> = {
  RUNNING: 'Đang chạy',
  PAUSED: 'Tạm dừng',
  NEEDS_REVIEW: 'Cần xem lại',
  SWITCHED_OFF: 'Đã tắt công tắc',
  STOPPED: 'Đã dừng hẳn',
  FINISHED: 'Hoàn tất',
};
export const ITEM_STATUS_LABEL: Record<BatchItemStatus, string> = {
  PENDING: 'Chờ',
  ISSUED: 'Đã đẩy, chờ điền',
  IN_PROGRESS: 'Đang khai báo',
  DONE: 'Đã khai báo',
  NEEDS_REVIEW: 'Cần xem lại',
  REVIEWED: 'Đã xem, rời lô',
};
export const EVENT_LABEL: Record<string, string> = {
  APPROVED: 'Admin duyệt lô',
  TICKET_ISSUED: 'Phát phiếu',
  BLOCKED: 'Chặn hồ sơ',
  REVIEWED: 'Xác nhận đã xem',
  PAUSED: 'Tạm dừng',
  RESUMED: 'Tiếp tục',
  STOPPED: 'Dừng hẳn',
};
export const BLOCK_REASON_LABEL: Record<string, string> = {
  CONTENT_CHANGED: 'nội dung hồ sơ đã đổi sau khi duyệt',
  SCAN_CHANGED: 'bản scan đã đổi sau khi duyệt',
  NOT_READY: 'hồ sơ không còn đủ điều kiện khai báo',
};

/** Trạng thái cần người xem ngay (hiện màu cảnh báo). */
export const batchNeedsAttention = (s: BatchStatus): boolean =>
  s === 'NEEDS_REVIEW' || s === 'PAUSED' || s === 'SWITCHED_OFF';

export async function loadEthvBatches(cookie: string | null): Promise<readonly EthvBatchSummary[]> {
  const body = await getJson<{ items: EthvBatchSummary[] }>('/dms/ethv/batches', cookie);
  return body === 'error' || body === 404 ? [] : body.items;
}

export async function loadEthvBatch(
  cookie: string | null,
  id: string,
): Promise<EthvBatchDetail | null> {
  const body = await getJson<EthvBatchDetail>(
    `/dms/ethv/batches/${encodeURIComponent(id)}`,
    cookie,
  );
  return body === 'error' || body === 404 ? null : body;
}

export async function loadEthvSwitch(
  cookie: string | null,
  officeId: string,
): Promise<EthvSwitchState | null> {
  const body = await getJson<EthvSwitchState>(
    `/dms/offices/${encodeURIComponent(officeId)}/ethv-switch`,
    cookie,
  );
  return body === 'error' || body === 404 ? null : body;
}
