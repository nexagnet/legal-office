import Link from 'next/link';
import { ErrorRetry } from '../../../components/ErrorRetry';
import { EthvBatchCreate } from '../../../components/EthvBatchCreate';
import { EthvBatchSwitch } from '../../../components/EthvBatchSwitch';
import { BATCH_STATUS_LABEL, batchNeedsAttention } from '../../../lib/ethv-batch';
import { loadEthvBatches, loadEthvSwitch } from '../../../lib/ethv-batch-server';
import { currentSession, requestCookie } from '../../../lib/server';

export const dynamic = 'force-dynamic';

const fmt = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Ho_Chi_Minh',
});

/**
 * Khai báo eTHV theo lô (mức 3, giai đoạn 1): Admin bật công tắc, chọn tối đa vài hồ sơ vi bằng, duyệt MỘT LẦN; nhân viên chạy
 * từng hồ sơ (điền sẵn, tự kiểm, tự bấm Gửi). Có hạn mức, tự dừng khi lệch/không rõ, nút dừng khẩn cấp và nhật ký.
 */
export default async function EthvBatchesPage() {
  const session = await currentSession();
  if (session.status !== 'authenticated') {
    return (
      <section aria-labelledby="t">
        <h1 id="t">Khai báo eTHV theo lô</h1>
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
  const cookie = await requestCookie();
  const isAdmin = session.roles.includes('ADMIN');
  const [batches, sw] = await Promise.all([
    loadEthvBatches(cookie),
    officeId ? loadEthvSwitch(cookie, officeId) : Promise.resolve(null),
  ]);
  return (
    <section aria-labelledby="t">
      <h1 id="t">Khai báo eTHV theo lô</h1>
      <p className="mt-0 text-sm text-muted">
        Chế độ thử: người vẫn điền sẵn, tự kiểm và tự bấm Gửi trên eTHV. Lô được Admin duyệt một
        lần, có hạn mức, tự dừng khi lệch hoặc không rõ kết quả.
      </p>
      {isAdmin && officeId && sw ? (
        <>
          <div className="mb-4 rounded-2xl bg-surface p-5 shadow-sm">
            <EthvBatchSwitch officeId={officeId} enabled={sw.enabled} />
          </div>
          <div className="mb-6 rounded-2xl bg-surface p-5 shadow-sm">
            <h2 className="mt-0 text-base">Tạo lô mới</h2>
            <EthvBatchCreate officeId={officeId} cap={sw.limits.perBatch} switchOn={sw.enabled} />
          </div>
        </>
      ) : null}
      <h2 className="text-base">Các lô</h2>
      {batches.length === 0 ? (
        <p className="m-0 text-sm text-muted">Chưa có lô nào.</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted">
              <th className="py-1">Tạo lúc</th>
              <th>Trạng thái</th>
              <th>Tiến độ</th>
              <th>Cần xem lại</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {batches.map((b) => (
              <tr key={b.id} className="border-t border-line">
                <td className="py-1">{fmt.format(new Date(b.createdAt))}</td>
                <td className={batchNeedsAttention(b.status) ? 'text-[#7a1f1f]' : undefined}>
                  {BATCH_STATUS_LABEL[b.status]}
                </td>
                <td>
                  {b.done}/{b.total}
                </td>
                <td>{b.needsReview}</td>
                <td>
                  <Link href={`/quan-tri/ethv-lo/${b.id}`}>Mở</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!sw && isAdmin ? (
        <ErrorRetry title="Không tải được công tắc" message="Tải lại trang để thử lại." />
      ) : null}
    </section>
  );
}
