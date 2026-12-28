import Link from 'next/link';
import { ErrorRetry } from '../../../components/ErrorRetry';
import { StaffName } from '../../../components/ui/avatar';
import { DataTable } from '../../../components/ui/data-table';
import { TabNav } from '../../../components/ui/tab-nav';
import {
  ACCESS_KINDS,
  accessEventLabel,
  accessReasonLabel,
  isAccessKind,
  loadAccessLog,
} from '../../../lib/dms-access-log';
import { shortActor } from '../../../lib/dms-activity';
import { currentSession, requestCookie } from '../../../lib/server';
import { DropdownSelect } from '../../../components/ui/dropdown-select';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 50;
const fmt = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  timeZone: 'Asia/Ho_Chi_Minh',
});
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Nhật ký truy cập: ai đăng nhập, đăng nhập sai, bị khóa, đổi hoặc đặt lại mật khẩu. Chỉ Admin xem; chỉ đọc, từ nhật ký không
 * sửa được. Không có mật khẩu, mã đặt lại hay CCCD. Giờ theo múi Việt Nam.
 */
export default async function AccessLogPage({
  searchParams,
}: {
  searchParams: Promise<{
    kind?: string;
    outcome?: string;
    from?: string;
    to?: string;
    q?: string;
    p?: string;
  }>;
}) {
  const sp = await searchParams;
  const session = await currentSession();
  if (session.status !== 'authenticated') {
    return (
      <section aria-labelledby="t">
        <h1 id="t">Nhật ký truy cập</h1>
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
        <h1 id="t">Nhật ký truy cập</h1>
        <div className="state" role="status">
          <h2>Bạn chưa có quyền xem mục này</h2>
          <p>Nhật ký truy cập chỉ dành cho Admin.</p>
        </div>
      </section>
    );
  }
  const cookie = await requestCookie();
  const kind = isAccessKind(sp.kind) ? sp.kind : undefined;
  const outcome = sp.outcome === 'allow' || sp.outcome === 'deny' ? sp.outcome : undefined;
  const from = sp.from && DAY.test(sp.from) ? sp.from : undefined;
  const to = sp.to && DAY.test(sp.to) ? sp.to : undefined;
  const q = (sp.q ?? '').slice(0, 200);
  const page = Math.max(1, Math.floor(Number(sp.p)) || 1);
  const list = await loadAccessLog(cookie, {
    officeId,
    kind,
    outcome,
    from,
    to,
    q,
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  });
  if (list === 'error' || list === 404) {
    return (
      <section aria-labelledby="t">
        <h1 id="t">Nhật ký truy cập</h1>
        <ErrorRetry
          title="Lỗi tải dữ liệu"
          message="Không tải được nhật ký truy cập. Kiểm tra kết nối và thử lại."
        />
      </section>
    );
  }
  const href = (k: string | undefined, n = 1) => {
    const p = new URLSearchParams();
    if (k) p.set('kind', k);
    if (outcome) p.set('outcome', outcome);
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    if (q) p.set('q', q);
    if (n > 1) p.set('p', String(n));
    const s = p.toString();
    return s ? `/quan-tri/nhat-ky-truy-cap?${s}` : '/quan-tri/nhat-ky-truy-cap';
  };
  const pageCount = Math.max(1, Math.ceil(list.total / PAGE_SIZE));
  return (
    <section aria-labelledby="t">
      {/* Tiêu đề đã có ở đầu khu Quản trị; giữ h1 cho trình đọc màn hình. */}
      <h1 id="t" className="sr-only">
        Nhật ký truy cập
      </h1>
      <p className="muted">
        Đăng nhập, đăng nhập sai, khóa tài khoản, đổi và đặt lại mật khẩu. Mới nhất ở trên, giờ Việt
        Nam.
      </p>
      <TabNav
        label="Loại sự kiện"
        soft
        active={kind ?? 'all'}
        tabs={[
          { key: 'all', label: 'Tất cả', href: href(undefined) },
          ...ACCESS_KINDS.map(([k, label]) => ({ key: k, label, href: href(k) })),
        ]}
      />
      <form method="get" action="/quan-tri/nhat-ky-truy-cap" role="search" className="dms-filters">
        {kind ? <input type="hidden" name="kind" value={kind} /> : null}
        <div>
          <label>
            <span className="sr-only">Tìm theo tên hoặc email</span>
            <input
              type="search"
              name="q"
              defaultValue={q}
              placeholder="Tìm theo tên hoặc email"
              maxLength={200}
            />
          </label>
        </div>
        <div>
          <label>
            Kết quả{' '}
            <DropdownSelect name="outcome" defaultValue={outcome ?? ''}>
              <option value="">Tất cả</option>
              <option value="allow">Thành công</option>
              <option value="deny">Bị từ chối</option>
            </DropdownSelect>
          </label>
        </div>
        <div>
          <label>
            Từ ngày <input type="date" name="from" defaultValue={from ?? ''} />
          </label>
        </div>
        <div>
          <label>
            Đến ngày <input type="date" name="to" defaultValue={to ?? ''} />
          </label>
        </div>
        <button type="submit">Lọc</button>
      </form>
      {list.rows.length === 0 ? (
        <div className="state" role="status">
          <h2>Chưa có sự kiện</h2>
          <p>
            {q || kind || outcome || from || to
              ? 'Không có sự kiện nào khớp bộ lọc.'
              : 'Đăng nhập và đổi mật khẩu sẽ hiện ở đây.'}
          </p>
        </div>
      ) : (
        <DataTable tableKey="dms-nhat-ky-truy-cap">
          <table>
            <caption className="sr-only">Nhật ký truy cập</caption>
            <thead>
              <tr>
                <th scope="col">Thời gian</th>
                <th scope="col">Người</th>
                <th scope="col">Sự kiện</th>
                <th scope="col">Kết quả</th>
                <th scope="col">Chi tiết</th>
                <th scope="col">Địa chỉ mạng</th>
              </tr>
            </thead>
            <tbody>
              {list.rows.map((r) => {
                const outcomeText = r.outcome === 'allow' ? 'Thành công' : 'Bị từ chối';
                const reason = accessReasonLabel(r.reason);
                const target =
                  r.target_id && r.target_id !== r.subject_id && r.target_label ? (
                    <Link href={`/quan-tri/phan-quyen/nguoi-dung/${r.target_id}`}>
                      <StaffName name={shortActor(r.target_label)} id={r.target_id} />
                    </Link>
                  ) : null;
                // Chi tiết chỉ nói thêm điều cột Kết quả chưa nói.
                const extra = reason === outcomeText ? null : reason;
                return (
                  <tr key={String(r.id)}>
                    <td>{fmt.format(new Date(r.at))}</td>
                    <td title={r.subject_label ?? undefined}>
                      {r.subject_id && r.subject_label ? (
                        <StaffName name={shortActor(r.subject_label)} id={r.subject_id} />
                      ) : (
                        'Không rõ (tài khoản không tồn tại)'
                      )}
                    </td>
                    <th scope="row">{accessEventLabel(r)}</th>
                    <td>{outcomeText}</td>
                    <td>
                      {extra}
                      {extra && target ? ' · ' : null}
                      {target}
                      {extra || target ? null : '—'}
                    </td>
                    <td>{r.ip ?? '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </DataTable>
      )}
      <div className="dms-foot">
        <p>
          Hiển thị {list.rows.length} / {list.total} sự kiện.
        </p>
        {pageCount > 1 ? (
          <nav aria-label="Phân trang" className="dms-pager">
            {page > 1 ? (
              <Link href={href(kind, page - 1)} rel="prev" aria-label="Trang trước">
                ‹
              </Link>
            ) : null}
            <span aria-current="page">
              {page} / {pageCount}
            </span>
            {page < pageCount ? (
              <Link href={href(kind, page + 1)} rel="next" aria-label="Trang sau">
                ›
              </Link>
            ) : null}
          </nav>
        ) : null}
      </div>
    </section>
  );
}
