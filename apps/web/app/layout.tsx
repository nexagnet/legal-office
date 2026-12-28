import type { Metadata } from 'next';
import NextTopLoader from 'nextjs-toploader';
import { Suspense, type ReactNode } from 'react';
import { AppShell } from '../components/AppShell';
import { AppToaster } from '../components/AppToaster';
import { FaviconSync } from '../components/FaviconSync';
import { ForcePasswordChange } from '../components/ForcePasswordChange';
import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/500.css';
import '@fontsource/be-vietnam-pro/600.css';
import '@fontsource/be-vietnam-pro/700.css';
import '@fontsource-variable/source-serif-4';
import './globals.css';
import './theme-v2.css';
import './tailwind.css';
import './admin-figma.css';
import { ROLE_LABEL, visibleNav } from './nav';
import { contentSearchLocked, loadMyDmsPermissions } from '../lib/dms';
import { loadPendingSubmissionCount } from '../lib/dms-submissions';
import { loadInboxUnread } from '../lib/inbox';
import { loadOfficeName } from '../lib/office-name';
import { loadPublicBrand } from '../lib/public-brand';
import { currentSession, requestCookie } from '../lib/server';
import { EthvBridge } from '../components/EthvBridge';
import { NavWatchdog } from '../components/NavWatchdog';
import { LeaveGuard } from '../components/LeaveGuard';

export const metadata: Metadata = {
  title: 'Quản lý văn phòng',
  description: 'Quản lý văn phòng thừa hành viên',
};

export const dynamic = 'force-dynamic';

export default async function RootLayout({ children }: { children: ReactNode }) {
  const session = await currentSession();
  const baseItems = session.status === 'authenticated' ? visibleNav(session.roles) : [];
  // Đang phải đổi mật khẩu tạm thì máy chủ từ chối mọi API nghiệp vụ, nên không tải gì theo văn phòng.
  const officeId =
    session.status === 'authenticated' && !session.mustChangePassword
      ? (session.branches[0]?.officeId ?? session.memberships[0]?.officeId)
      : undefined;
  // "Mọi hồ sơ của văn phòng" chỉ hiện với tài khoản có quyền xem toàn bộ (`*.read.all`); lỗi tải quyền thì ẩn mục này.
  // "Tài liệu cũ" chỉ hiện với tài khoản có quyền xem tài liệu cũ (`dms.legacy.read`; Admin có sẵn).
  // "Vật tư văn phòng" hiện thêm cho tài khoản được cấp quyền `dms.stock.write` qua Nhóm quyền dù vai không nằm trong danh sách vai.
  const needsPermissions =
    officeId &&
    session.status === 'authenticated' &&
    (baseItems.some((i) => i.slug === 'dms-van-phong' || i.slug === 'dms-tai-lieu-cu') ||
      !baseItems.some((i) => i.slug === 'vat-tu'));
  const cookie = await requestCookie();
  // Ba lần hỏi API dưới đây không phụ thuộc nhau nên chạy song song (trước đây nối đuôi: mỗi lần tải trang chờ cộng dồn).
  // Huy hiệu "Trình / Duyệt" chỉ có nghĩa với Admin (người duyệt); lỗi tải thì coi như 0, không làm hỏng khung trang.
  // Tên văn phòng lấy từ Cài đặt văn phòng (không dùng biến môi trường), để đổi tên là thấy ngay.
  const [myPermissions, pendingSubmissions, officeName, unreadNotifications] = await Promise.all([
    officeId && needsPermissions
      ? loadMyDmsPermissions(cookie, officeId)
      : Promise.resolve([] as string[]),
    officeId && session.status === 'authenticated' && session.roles.includes('ADMIN')
      ? loadPendingSubmissionCount(cookie, officeId)
      : Promise.resolve(0),
    officeId && session.status === 'authenticated'
      ? loadOfficeName(cookie, officeId)
      : Promise.resolve(null),
    officeId && session.status === 'authenticated'
      ? loadInboxUnread(cookie, officeId)
      : Promise.resolve(0),
  ]);
  // Chưa đăng nhập: lấy tên và logo văn phòng đã cấu hình (công khai) cho trang đăng nhập và biểu tượng tab.
  const authBrand =
    session.status !== 'authenticated' && process.env.TENANT_ID
      ? await loadPublicBrand(process.env.TENANT_ID)
      : null;
  const allItems =
    session.status === 'authenticated'
      ? visibleNav(session.roles, myPermissions.includes('dms.stock.write') ? ['vat-tu'] : [])
      : [];
  const showOfficeCases = myPermissions.some((p) => p.endsWith('.read.all'));
  const showLegacy = myPermissions.includes('dms.legacy.read');
  const items = allItems.filter(
    (i) =>
      (i.slug !== 'dms-van-phong' || showOfficeCases) &&
      (i.slug !== 'dms-tai-lieu-cu' || showLegacy),
  );
  return (
    <html lang="vi">
      <body>
        {session.status === 'authenticated' && session.mustChangePassword ? (
          <ForcePasswordChange />
        ) : null}
        <NextTopLoader
          color="#c9a24a"
          height={2}
          showSpinner={false}
          shadow={false}
          crawlSpeed={300}
        />
        <Suspense fallback={null}>
          <NavWatchdog />
        </Suspense>
        <LeaveGuard />
        <AppShell
          items={items}
          tenantName={
            session.status === 'authenticated' ? (officeName ?? session.tenantName) : null
          }
          officeId={officeId ?? null}
          contentLocked={
            session.status === 'authenticated' ? contentSearchLocked(myPermissions) : undefined
          }
          authBrand={authBrand}
          badges={pendingSubmissions ? { 'dms-trinh-duyet': pendingSubmissions } : undefined}
          unreadNotifications={unreadNotifications}
          logo={session.status === 'authenticated' ? (session.logo ?? null) : null}
          signedIn={session.status === 'authenticated'}
          userName={session.status === 'authenticated' ? (session.displayName ?? null) : null}
          userId={session.status === 'authenticated' ? (session.userId ?? null) : null}
          avatarVersion={
            session.status === 'authenticated' ? (session.avatarVersion ?? null) : null
          }
          roleLabel={
            session.status === 'authenticated' ? (ROLE_LABEL[session.roles[0]!] ?? null) : null
          }
        >
          {children}
        </AppShell>
        {session.status === 'authenticated' ? <EthvBridge /> : null}
        <FaviconSync
          officeId={session.status === 'authenticated' ? (session.logo?.officeId ?? null) : null}
          version={session.status === 'authenticated' ? (session.logo?.version ?? null) : null}
          publicHref={authBrand?.logoHref ?? null}
        />
        <AppToaster />
      </body>
    </html>
  );
}
