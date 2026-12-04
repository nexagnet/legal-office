import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AdminBanner } from '../../../../components/admin-banner';
import { DmsExcelImport } from '../../../../components/DmsExcelImport';
import { canDraft, domainBySlug, loadMyDmsPermissions } from '../../../../lib/dms';
import { currentSession, requestCookie } from '../../../../lib/server';

export const dynamic = 'force-dynamic';

/** Nhập hồ sơ từ Excel. Hiện chỉ có cho Tống đạt (các nghiệp vụ khác có biểu mẫu cột khác nên chưa mở). */
export default async function ExcelImportRoute({
  params,
}: {
  params: Promise<{ domain: string }>;
}) {
  const domain = domainBySlug((await params).domain);
  if (!domain || domain.code !== 'tongdat') notFound();
  const base = `/dms/${domain.slug}`;
  const session = await currentSession();
  if (session.status !== 'authenticated') {
    return (
      <section aria-labelledby="t">
        <h1 id="t">Nhập {domain.label} từ Excel</h1>
        <div className="state" role="alert">
          <h2>Cần đăng nhập</h2>
          <p>
            Phiên làm việc chưa được xác thực. <Link href="/login">Đăng nhập</Link> để nhập hồ sơ.
          </p>
        </div>
      </section>
    );
  }
  const officeId = session.branches[0]?.officeId ?? session.memberships[0]?.officeId;
  if (!officeId) {
    return (
      <section aria-labelledby="t">
        <h1 id="t">Nhập {domain.label} từ Excel</h1>
        <div className="state" role="status">
          <h2>Chưa gắn văn phòng</h2>
          <p>Tài khoản chưa thuộc văn phòng nào.</p>
        </div>
      </section>
    );
  }
  const permissions = await loadMyDmsPermissions(await requestCookie(), officeId);
  return (
    <section aria-labelledby="t" className="dms-create">
      <AdminBanner
        crumb={[
          [domain.label, base],
          ['Nhập từ Excel', undefined],
        ]}
        title={`Nhập ${domain.label} từ Excel`}
        sub="Mỗi dòng Excel tạo một hồ sơ nháp. Xem trước từng dòng trước khi nhập; dòng lỗi được bỏ qua."
      />
      <h1 id="t" className="sr-only">
        Nhập {domain.label} từ Excel
      </h1>
      {canDraft(permissions, domain.code) ? (
        <DmsExcelImport officeId={officeId} base={base} />
      ) : (
        <div className="state" role="alert">
          <h2>Bạn chưa có quyền tạo hồ sơ {domain.label}</h2>
          <p>
            Liên hệ quản trị viên để được cấp quyền. <Link href={base}>Quay lại danh sách</Link>.
          </p>
        </div>
      )}
    </section>
  );
}
