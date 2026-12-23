import Link from 'next/link';
import { StaffName } from '../../../components/ui/avatar';
import { ErrorRetry } from '../../../components/ErrorRetry';
import { MailRetryButton } from '../../../components/MailRetryButton';
import { DataTable } from '../../../components/ui/data-table';
import { TabNav } from '../../../components/ui/tab-nav';
import { loadMailLog } from '../../../lib/mail-log';
import { MAIL_STATUS_LABEL, mailErrorText, type MailStatus } from '../../../lib/mail-log-view';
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
const STATUSES = Object.keys(MAIL_STATUS_LABEL) as MailStatus[];

/**
 * Quản trị > Nhật ký thư: thư hệ thống đã gửi, đang chờ, lỗi hay bị bỏ qua (kèm lý do), và danh sách người chưa có email.
 * Chỉ Admin xem. Không hiện nội dung thư, chỉ tiêu đề và trạng thái; địa chỉ email không bao giờ hiện trong lý do lỗi.
 */
export default async function MailLogPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const sp = await searchParams;
  const session = await currentSession();
  if (session.status !== 'authenticated') {
    return (
      <section aria-labelledby="t">
        <h1 id="t">Nhật ký thư</h1>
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
        <h1 id="t">Nhật ký thư</h1>
        <div className="state" role="status">
          <h2>Bạn chưa có quyền xem mục này</h2>
          <p>Nhật ký thư chỉ dành cho Admin.</p>
        </div>
      </section>
    );
  }
  const status = STATUSES.find((s) => s === sp.status);
  const log = await loadMailLog(await requestCookie(), officeId, status);
  if (log === 'error') {
    return (
      <section aria-labelledby="t">
        <h1 id="t">Nhật ký thư</h1>
        <ErrorRetry
          title="Lỗi tải dữ liệu"
          message="Không tải được nhật ký thư. Kiểm tra kết nối và thử lại."
        />
      </section>
    );
  }
  const count = (s: MailStatus) => log.stats.find((x) => x.status === s)?.count ?? 0;
  const href = (s?: MailStatus) =>
    s ? `/quan-tri/nhat-ky-thu?status=${s}` : '/quan-tri/nhat-ky-thu';
  return (
    <section aria-labelledby="t">
      <h1 id="t">Nhật ký thư</h1>
      <p className="muted">
        Thư hệ thống 7 ngày gần nhất (giờ Việt Nam). Thư lỗi tự thử lại tối đa 5 lần rồi dừng; bấm
        "Gửi lại" để xếp lại. Khi một người nhận quá nhiều thư, các thư chờ được gộp thành một thư
        tóm tắt.
      </p>
      <TabNav
        label="Trạng thái thư"
        soft
        active={status ?? 'all'}
        tabs={[
          { key: 'all', label: 'Tất cả', href: href() },
          ...STATUSES.map((s) => ({
            key: s,
            label: MAIL_STATUS_LABEL[s],
            href: href(s),
            count: count(s),
          })),
        ]}
      />
      {log.missingEmail.length > 0 ? (
        <div className="state" role="status">
          <h2>Chưa có email ({log.missingEmail.length})</h2>
          <p>
            Những người này chỉ nhận được thông báo trong ứng dụng, không nhận thư:{' '}
            {log.missingEmail.map((m, i) => (
              <span key={m.userId}>
                {i > 0 ? ', ' : ''}
                <Link href={`/quan-tri/phan-quyen/nguoi-dung/${m.userId}`}>
                  <StaffName name={m.label} id={m.userId} />
                </Link>
              </span>
            ))}
            .
          </p>
        </div>
      ) : null}
      {log.items.length === 0 ? (
        <div className="state" role="status">
          <h2>Chưa có thư</h2>
          <p>{status ? 'Không có thư nào ở trạng thái này.' : 'Thư hệ thống sẽ hiện ở đây.'}</p>
        </div>
      ) : (
        <DataTable tableKey="quan-tri-nhat-ky-thu">
          <table>
            <caption className="sr-only">Nhật ký thư</caption>
            <thead>
              <tr>
                <th scope="col">Lúc</th>
                <th scope="col">Người nhận</th>
                <th scope="col">Tiêu đề</th>
                <th scope="col">Loại</th>
                <th scope="col">Trạng thái</th>
                <th scope="col">Số lần thử</th>
                <th scope="col">Ghi chú</th>
                <th scope="col">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {log.items.map((m) => (
                <tr key={m.id}>
                  <td>{fmt.format(new Date(m.sentAt ?? m.createdAt))}</td>
                  <td>
                    <StaffName name={m.userLabel} id={m.userId} />
                    {m.otherAddress ? ' (địa chỉ khác)' : ''}
                  </td>
                  <td>{m.subject}</td>
                  <td>{m.mailClass === 'security' ? 'Bảo mật' : 'Công việc'}</td>
                  <th scope="row">{MAIL_STATUS_LABEL[m.status]}</th>
                  <td>{m.attempts}</td>
                  <td>{mailErrorText(m.status, m.lastError)}</td>
                  <td>
                    {(m.status === 'FAILED' || m.status === 'SKIPPED') &&
                    m.lastError !== 'DIGESTED' ? (
                      <MailRetryButton officeId={officeId} id={m.id} />
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataTable>
      )}
    </section>
  );
}
