import Link from 'next/link';
import { ThvAssignAdmin } from '../../../components/ThvAssignAdmin';
import { loadThvOptions } from '../../../lib/dms';
import {
  loadThvAssignModeInfo,
  loadThvPendingQueue,
  loadThvStale,
  loadThvUnassigned,
} from '../../../lib/dms-thv-assign';
import { currentSession, requestCookie } from '../../../lib/server';

export const dynamic = 'force-dynamic';

/** Quản trị > Gắn THV: công tắc Tự động/Cấp tay, duyệt yêu cầu, chuyển THV khi thẻ hết hạn hoặc nghỉ việc, gán THV hàng loạt. */
export default async function ThvAssignPage() {
  const session = await currentSession();
  if (session.status !== 'authenticated') {
    return (
      <section aria-labelledby="t">
        <h1 id="t">Gắn THV</h1>
        <div className="state" role="alert">
          <h2>Cần đăng nhập</h2>
          <p>
            <Link href="/login">Đăng nhập</Link> để xem.
          </p>
        </div>
      </section>
    );
  }
  const officeId = session.memberships[0]?.officeId ?? session.branches[0]?.officeId;
  if (!officeId || !session.roles.includes('ADMIN')) {
    return (
      <section aria-labelledby="t">
        <h1 id="t">Gắn THV</h1>
        <div className="state" role="alert">
          <h2>Không có quyền</h2>
          <p>Chỉ Admin được duyệt và chuyển THV phụ trách hồ sơ.</p>
        </div>
      </section>
    );
  }
  const cookie = await requestCookie();
  const [mode, pending, stale, unassigned, options] = await Promise.all([
    loadThvAssignModeInfo(cookie, officeId),
    loadThvPendingQueue(cookie, officeId),
    loadThvStale(cookie, officeId),
    loadThvUnassigned(cookie, officeId),
    loadThvOptions(cookie),
  ]);
  return (
    <section aria-labelledby="t">
      <h1 id="t">Gắn THV</h1>
      <p className="mt-0 text-sm text-muted">
        Văn thư tạo hồ sơ hộ thừa hành viên (THV) và gắn THV phụ trách. THV chỉ thấy hồ sơ được gắn,
        tải tệp và tải bản scan lên; không ghi sổ, không hủy.
      </p>
      <ThvAssignAdmin
        officeId={officeId}
        mode={mode}
        pending={pending}
        stale={stale}
        unassigned={unassigned}
        options={options.filter((o) => !o.officeId || o.officeId === officeId)}
      />
    </section>
  );
}
