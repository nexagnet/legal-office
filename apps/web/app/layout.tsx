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
import { loadMyDmsPermissions } from '../lib/dms';
import { loadPendingSubmissionCount } from '../lib/dms-submissions';
import { loadOfficeName } from '../lib/office-name';
import { currentSession, requestCookie } from '../lib/server';
import { EthvBridge } from '../components/EthvBridge';
import { NavWatchdog } from '../components/NavWatchdog';

export const metadata: Metadata = {
  title: 'Quản lý văn phòng',
  description: 'Quản lý văn phòng thừa hành viên',
};

export const dynamic = 'force-dynamic';

export default async function RootLayout({ children }: { children: ReactNode }) {
  const session = await currentSession();
  const baseItems = session.status === 'authenticated' ? visibleNav(session.roles) : [];
  const officeId =
    session.status === 'authenticated'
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
  const myPermissions = needsPermissions
    ? await loadMyDmsPermissions(await requestCookie(), officeId)
    : [];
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
  // Huy hiệu "Trình / Duyệt" chỉ có nghĩa với Admin (người duyệt); lỗi tải thì coi như 0, không làm hỏng khung trang.
  const pendingSubmissions =
    officeId && session.status === 'authenticated' && session.roles.includes('ADMIN')
      ? await loadPendingSubmissionCount(await requestCookie(), officeId)
      : 0;
  // Tên văn phòng lấy từ Cài đặt văn phòng (không dùng biến môi trường), để đổi tên là thấy ngay.
  const officeName =
    officeId && session.status === 'authenticated'
      ? await loadOfficeName(await requestCookie(), officeId)
      : null;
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
        <AppShell
          items={items}
          tenantName={
            session.status === 'authenticated' ? (officeName ?? session.tenantName) : null
          }
          officeId={officeId ?? null}
          badges={pendingSubmissions ? { 'dms-trinh-duyet': pendingSubmissions } : undefined}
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
        />
        <AppToaster />
      </body>
    </html>
  );
}
