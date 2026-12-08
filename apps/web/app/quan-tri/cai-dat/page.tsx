import Link from 'next/link';
import { DmsNumberImport, type NumberRow } from '../../../components/DmsNumberImport';
import { OfficeSettingsForm } from '../../../components/OfficeSettingsForm';
import { TabNav } from '../../../components/ui/tab-nav';
import { API_URL, currentSession, requestCookie } from '../../../lib/server';
import { apiFetch } from '../../../lib/api-fetch';

export const dynamic = 'force-dynamic';

interface Settings {
  readonly legalName: string | null;
  readonly displayName: string | null;
  readonly officeName: string;
  readonly branches: readonly { readonly id: string; readonly name: string }[];
}

async function load(officeId: string, cookie: string | null): Promise<Settings | 'error'> {
  try {
    const res = await apiFetch(
      `${API_URL}/office/settings?officeId=${encodeURIComponent(officeId)}`,
      {
        headers: cookie ? { cookie } : {},
        cache: 'no-store',
      },
    );
    if (!res.ok) return 'error';
    return (await res.json()) as Settings;
  } catch {
    return 'error';
  }
}

interface NumberStatus {
  readonly year: number;
  readonly rows: readonly NumberRow[];
}

/** Số cuối đang dùng của 4 sổ DMS và số hồ sơ Tống đạt. Lỗi hoặc không phải Admin thì ẩn khối này. */
async function loadNumberStatus(
  officeId: string,
  cookie: string | null,
): Promise<NumberStatus | 'error'> {
  try {
    const res = await apiFetch(
      `${API_URL}/dms/number-status?officeId=${encodeURIComponent(officeId)}`,
      { headers: cookie ? { cookie } : {}, cache: 'no-store' },
    );
    if (!res.ok) return 'error';
    return (await res.json()) as NumberStatus;
  } catch {
    return 'error';
  }
}

export default async function Page({
  searchParams,
}: {
  readonly searchParams: Promise<{ nhom?: string }>;
}) {
  const session = await currentSession();
  if (session.status !== 'authenticated') {
    return (
      <section aria-labelledby="t">
        <h1 id="t">Cấu hình văn phòng</h1>
        <div className="state" role="alert">
          <h2>Cần đăng nhập</h2>
          <p>
            <Link href="/login">Đăng nhập</Link> để xem cấu hình văn phòng.
          </p>
        </div>
      </section>
    );
  }
  const officeId = session.branches[0]?.officeId ?? session.memberships[0]?.officeId;
  const s = officeId ? await load(officeId, await requestCookie()) : 'error';
  if (!officeId || s === 'error') {
    return (
      <section aria-labelledby="t">
        <h1 id="t">Cấu hình văn phòng</h1>
        <div className="state" role="alert">
          <h2>Không tải được cấu hình</h2>
          <p>Vui lòng thử lại sau.</p>
        </div>
      </section>
    );
  }
  const status = await loadNumberStatus(officeId, await requestCookie());
  const isAdmin = session.roles.includes('ADMIN');
  const tabs = [
    { key: 'thong-tin', label: 'Thông tin', href: '/quan-tri/cai-dat' },
    ...(status !== 'error'
      ? [{ key: 'so-so', label: 'Số sổ', href: '/quan-tri/cai-dat?nhom=so-so' }]
      : []),
    { key: 'dia-diem', label: 'Địa điểm', href: '/quan-tri/cai-dat?nhom=dia-diem' },
  ];
  const { nhom } = await searchParams;
  const active = tabs.find((t) => t.key === nhom)?.key ?? 'thong-tin';
  return (
    <section aria-labelledby="t">
      <h1 className="sr-only" id="t">
        Cấu hình văn phòng
      </h1>
      <TabNav underline label="Nhóm cài đặt" tabs={tabs} active={active} />
      <div className="max-w-[760px]">
        {active === 'thong-tin' ? (
          <>
            <OfficeSettingsForm
              officeId={officeId}
              legalName={s.legalName ?? s.officeName}
              displayName={s.displayName ?? s.officeName}
              logoVersion={session.logo?.officeId === officeId ? session.logo.version : null}
              canEdit={isAdmin}
            />
            <p className="muted mt-3 text-sm">
              Cài đặt khác: <Link href="/quan-tri/email">Email gửi thư</Link> ·{' '}
              <Link href="/quan-tri/lich">Lịch làm việc</Link>
            </p>
          </>
        ) : null}
        {active === 'so-so' && status !== 'error' ? (
          <section className="panel" aria-labelledby="num-t">
            <h2 id="num-t">Số cuối sổ giấy · {status.year}</h2>
            <p className="muted">Một dãy số Vi bằng chung toàn văn phòng.</p>
            <DmsNumberImport officeId={officeId} year={status.year} rows={status.rows} />
          </section>
        ) : null}
        {active === 'dia-diem' ? (
          <section className="panel" aria-labelledby="loc-t">
            <h2 id="loc-t">Địa điểm hoạt động</h2>
            <ul className="m-0 grid list-none gap-2 p-0">
              {s.branches.map((b) => (
                <li key={b.id} className="rounded-lg border border-line px-4 py-3 font-semibold">
                  {b.name}
                </li>
              ))}
            </ul>
            {isAdmin ? (
              <p className="mt-3 mb-0">
                <Link href="/quan-tri/chi-nhanh">Quản lý chi nhánh ›</Link>
              </p>
            ) : null}
          </section>
        ) : null}
      </div>
    </section>
  );
}
