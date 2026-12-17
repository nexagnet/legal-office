import type { ReactNode } from 'react';
import Link from 'next/link';
import { AdminNav, type AdminSection } from '../../components/AdminNav';
import { loadRequests } from '../../lib/admin-api';
import { loadMyDmsPermissions } from '../../lib/dms';
import { loadPermissionRequests } from '../../lib/dms-admin';
import { loadThvPendingQueue } from '../../lib/dms-thv-assign';
import { currentSession, requestCookie } from '../../lib/server';

export const dynamic = 'force-dynamic';

export default async function AdminLayout({ children }: { readonly children: ReactNode }) {
  const session = await currentSession();
  if (session.status !== 'authenticated') {
    return (
      <section aria-labelledby="t">
        <h1 id="t">Quản trị</h1>
        <div className="state" role="alert">
          <h2>Cần đăng nhập</h2>
          <p>
            <Link href="/login">Đăng nhập</Link> để xem quản trị.
          </p>
        </div>
      </section>
    );
  }
  const isAdmin = session.roles.includes('ADMIN');
  const isHead = session.roles.includes('TRUONG_VP');
  const officeId = session.memberships[0]?.officeId ?? session.branches[0]?.officeId;
  const cookie = await requestCookie();
  // Phân quyền theo nhóm quyền DMS: người được cấp quyền quản trị phân quyền cũng vào được mục Phân quyền.
  const perms = officeId ? await loadMyDmsPermissions(cookie, officeId) : [];
  const canPermissions =
    perms.includes('dms.permission.propose') || perms.includes('dms.permission.approve');
  if (!isAdmin && !isHead && !canPermissions) {
    return (
      <section aria-labelledby="t">
        <h1 id="t">Quản trị</h1>
        <div className="state" role="alert">
          <h2>Không có quyền</h2>
          <p>Mục Quản trị chỉ dành cho Admin và người được cấp quyền quản trị phân quyền.</p>
        </div>
      </section>
    );
  }
  const [groupRequests, legacyRequests, thvPending] = await Promise.all([
    officeId && canPermissions
      ? loadPermissionRequests(cookie, officeId)
      : Promise.resolve('error' as const),
    officeId && (isAdmin || isHead)
      ? loadRequests(cookie, officeId)
      : Promise.resolve('error' as const),
    officeId && isAdmin ? loadThvPendingQueue(cookie, officeId) : Promise.resolve([]),
  ]);
  const pending =
    (groupRequests === 'error' ? 0 : groupRequests.filter((r) => r.status === 'PENDING').length) +
    (legacyRequests === 'error' ? 0 : legacyRequests.filter((r) => r.status === 'PENDING').length);
  const sections: AdminSection[] = [
    ...(isAdmin ? [{ href: '/quan-tri/nhan-su', label: 'Tài khoản' }] : []),
    { href: '/quan-tri/phan-quyen', label: 'Nhóm quyền', badge: pending },
    ...(isAdmin ? [{ href: '/quan-tri/chi-nhanh', label: 'Chi nhánh' }] : []),
    ...(isAdmin ? [{ href: '/quan-tri/gan-thv', label: 'Gắn THV', badge: thvPending.length }] : []),
    ...(isAdmin || isHead ? [{ href: '/quan-tri/cai-dat', label: 'Cài đặt văn phòng' }] : []),
    // Chuyển từ menu Công việc; vẫn chỉ Admin.
    ...(isAdmin
      ? [
          { href: '/quan-tri/lich-su', label: 'Lịch sử hoạt động' },
          { href: '/quan-tri/nhat-ky-truy-cap', label: 'Nhật ký truy cập' },
          { href: '/quan-tri/nhat-ky-thu', label: 'Nhật ký thư' },
          { href: '/quan-tri/scan-da-xoa', label: 'Scan đã xóa' },
          { href: '/quan-tri/ethv-lo', label: 'Khai báo eTHV theo lô' },
        ]
      : []),
  ];
  return (
    <div className="admin-layout">
      <AdminNav sections={sections} />
      <div className="admin-main">{children}</div>
    </div>
  );
}
