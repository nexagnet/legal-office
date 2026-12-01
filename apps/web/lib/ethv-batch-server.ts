import { getJson } from './case-api';
import type { EthvBatchDetail, EthvBatchSummary, EthvSwitchState } from './ethv-batch';

/** Chỉ dùng ở trang máy chủ (đọc cookie phiên qua `getJson`); không import vào thành phần client. */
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
