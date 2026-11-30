import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/dms/van-ban-den/c1',
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error('notFound');
  },
}));
vi.mock('../lib/server', () => ({
  API_URL: 'http://api',
  requestCookie: async () => 'sid=1',
  currentSession: async () => ({
    status: 'authenticated',
    roles: ['ADMIN'],
    tenantName: 'T',
    memberships: [{ officeId: 'o1' }],
    branches: [],
  }),
}));

import DmsCasePage from './dms/[domain]/[id]/page';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const json = (b: unknown) => ({ ok: true, status: 200, json: async () => b }) as Response;

function stubApi(permissions: string[]) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes('/dms/me/permissions')) return json({ permissions });
    if (/\/dms\/cases\/c1\/documents/.test(url)) return json({ rows: [] });
    if (/\/dms\/cases\/c1(\?|$)/.test(url))
      return json({
        id: 'c1',
        office_id: 'o1',
        domain: 'vtden',
        title: 'Quyết định thử',
        status: 'DRAFT',
        created_by: 'u1',
        created_at: '2026-11-30T00:00:00Z',
        recorded_at: null,
        case_number: null,
        attributes: {},
      });
    return json({ rows: [], books: [], vanthu: [], items: [] });
  });
}

describe('Văn thư: tab Tài liệu cho tải tệp lên', () => {
  it('có nút Tải lên khi có quyền thêm tài liệu của sổ Văn thư', async () => {
    stubApi(['vtden.add_document.all', 'vtden.read.all']);
    render(
      await DmsCasePage({
        params: Promise.resolve({ domain: 'van-ban-den', id: 'c1' }),
        searchParams: Promise.resolve({ tab: 'tai-lieu' }),
      }),
    );
    expect(screen.getAllByRole('button', { name: /tải lên/i }).length).toBeGreaterThan(0);
  });

  it('không có nút Tải lên khi thiếu quyền', async () => {
    stubApi(['vtden.read.all']);
    render(
      await DmsCasePage({
        params: Promise.resolve({ domain: 'van-ban-den', id: 'c1' }),
        searchParams: Promise.resolve({ tab: 'tai-lieu' }),
      }),
    );
    expect(screen.queryByRole('button', { name: /tải lên/i })).toBeNull();
  });
});
