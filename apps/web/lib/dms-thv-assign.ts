import { apiFetch } from './api-fetch';
import { API_URL } from './server';
import type { ThvStaleRow, ThvUnassignedRow } from './thv-assign-view';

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
