import Link from 'next/link';
import { AdminBanner } from '../../components/admin-banner';
import { InboxList } from '../../components/InboxList';
import { NotificationList } from '../../components/NotificationList';
import { TabNav } from '../../components/ui/tab-nav';
import {
  NOTIFICATION_TABS,
  filterNotifications,
  loadNotifications,
  parseTab,
} from '../../lib/notifications';
import { loadInbox, loadMailPrefs } from '../../lib/inbox';
import { currentSession, requestCookie } from '../../lib/server';

export const dynamic = 'force-dynamic';

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const session = await currentSession();
  if (session.status !== 'authenticated') {
    return (
      <section aria-labelledby="t">
        <h1 id="t">Thông báo</h1>
        <div className="state" role="alert">
          <h2>Cần đăng nhập</h2>
          <p>
            <Link href="/login">Đăng nhập</Link> để xem thông báo.
          </p>
        </div>
      </section>
    );
  }
  const tab = parseTab((await searchParams).tab);
  const officeId = session.branches[0]?.officeId ?? session.memberships[0]?.officeId;
  const cookie = await requestCookie();
  const [all, inbox, prefs] = await Promise.all([
    officeId ? loadNotifications(cookie, officeId) : Promise.resolve([] as const),
    officeId ? loadInbox(cookie, officeId) : Promise.resolve('error' as const),
    officeId ? loadMailPrefs(cookie, officeId) : Promise.resolve(null),
  ]);
  return (
    <section aria-labelledby="t">
      <AdminBanner title="Thông báo" sub="Việc được giao, duyệt, thay đổi tài khoản và nhắc hạn." />
      <h1 id="t" className="sr-only">
        Thông báo
      </h1>
      {officeId ? (
        inbox === 'error' ? (
          <div className="state" role="alert">
            <h2>Không tải được thông báo</h2>
            <p>Vui lòng thử lại sau.</p>
          </div>
        ) : (
          <InboxList items={inbox.items} officeId={officeId} prefs={prefs} />
        )
      ) : null}
      <h2 className="mt-6">Nhắc hạn</h2>
      {all === 'error' || !officeId ? (
        <div className="state" role="alert">
          <h2>Không tải được thông báo</h2>
          <p>Vui lòng thử lại sau.</p>
        </div>
      ) : (
        <>
          <TabNav
            soft
            label="Lọc thông báo"
            active={tab}
            tabs={NOTIFICATION_TABS.map((t) => ({
              key: t.key,
              label: t.label,
              href: t.key === 'tat-ca' ? '/thong-bao' : `/thong-bao?tab=${t.key}`,
              count: filterNotifications(all, t.key).length,
            }))}
          />
          <NotificationList items={filterNotifications(all, tab)} officeId={officeId} />
        </>
      )}
    </section>
  );
}
