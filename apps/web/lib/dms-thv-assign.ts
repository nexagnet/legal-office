import { apiFetch } from './api-fetch';
import { API_URL } from './server';
import type {
  ThvAssignMode,
  ThvPendingRow,
  ThvStaleRow,
  ThvUnassignedRow,
} from './thv-assign-view';

async function getJson<T>(path: string, cookie: string | null): Promise<T | 'error'> {
  try {
    const res = await apiFetch(`${API_URL}${path}`, {
      headers: cookie ? { cookie } : {},
      cache: 'no-store',
    });
    return res.ok ? ((await res.json()) as T) : 'error';
  } catch {
    return 'error';
  }
}

const q = (officeId: string) => `officeId=${encodeURIComponent(officeId)}`;

export async function loadThvPendingQueue(cookie: string | null, officeId: string) {
  const b = await getJson<{ rows: ThvPendingRow[] }>(
    `/dms/thv/assign-queue?${q(officeId)}&status=PENDING`,
    cookie,
  );
  return b === 'error' ? ([] as ThvPendingRow[]) : b.rows;
}

export async function loadThvStale(cookie: string | null, officeId: string) {
  const b = await getJson<{ rows: ThvStaleRow[] }>(`/dms/thv/assign-stale?${q(officeId)}`, cookie);
  return b === 'error' ? ([] as ThvStaleRow[]) : b.rows;
}

export async function loadThvUnassigned(cookie: string | null, officeId: string) {
  const b = await getJson<{ rows: ThvUnassignedRow[] }>(
    `/dms/thv/assign-unassigned?${q(officeId)}`,
    cookie,
  );
  return b === 'error' ? ([] as ThvUnassignedRow[]) : b.rows;
}

export async function loadThvAssignModeInfo(
  cookie: string | null,
  officeId: string,
): Promise<ThvAssignMode> {
  const b = await getJson<ThvAssignMode>(`/dms/thv/assign-mode?${q(officeId)}`, cookie);
  return b === 'error'
    ? { mode: 'MANUAL', changedAt: null, changedByLabel: null, reason: null }
    : b;
}
