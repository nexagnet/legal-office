import Link from 'next/link';
import {
  activityNote,
  actionLabel,
  CASE_HISTORY_PAGE_SIZE,
  collapseHistory,
  shortActor,
  type CaseHistoryRow,
} from '../lib/dms-activity';
import { StaffName } from './ui/avatar';
import { DataTable } from './ui/data-table';

const fmt = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  timeZone: 'Asia/Ho_Chi_Minh',
});

/** Bảng "Lịch sử hồ sơ" (mới nhất trước, gộp các dòng liền nhau giống nhau trong một trang) và phân trang. */
export function CaseHistoryTable({
  rows,
  total,
  page,
  creatorName,
  creatorId,
  pageHref,
}: {
  readonly rows: readonly CaseHistoryRow[];
  readonly total: number;
  readonly page: number;
  readonly creatorName: string | null;
  readonly creatorId?: string | null;
  readonly pageHref: (page: number) => string;
}) {
  const groups = collapseHistory(rows);
  const hasNote = groups.some((g) => activityNote(g.first) !== '');
  const pageCount = Math.max(1, Math.ceil(total / CASE_HISTORY_PAGE_SIZE));
  return (
    <>
      <p className="muted text-sm">
        Mới nhất trước. Người tạo hồ sơ:{' '}
        {creatorName ? <StaffName name={creatorName} id={creatorId} /> : '—'}.
      </p>
      {rows.length === 0 ? (
        <p className="muted">Chưa có hoạt động nào được ghi.</p>
      ) : (
        <DataTable tableKey="dms-case-history">
          <table>
            <caption className="sr-only">Lịch sử hồ sơ</caption>
            <thead>
              <tr>
                <th scope="col">Thời gian</th>
                <th scope="col">Người làm</th>
                <th scope="col">Việc đã làm</th>
                {hasNote ? <th scope="col">Ghi chú</th> : null}
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <tr key={g.first.id}>
                  <td className="whitespace-nowrap">
                    {/* Dòng gộp: hiện từ lần ĐẦU (cũ nhất) đến lần CUỐI (mới nhất); danh sách xếp mới nhất trước nên `last` là cũ nhất. */}
                    {fmt.format(new Date(g.count > 1 ? g.last.at : g.first.at))}
                    {g.count > 1 ? (
                      <span className="block text-xs text-muted">
                        đến {fmt.format(new Date(g.first.at))}
                      </span>
                    ) : null}
                  </td>
                  <td title={g.first.actor_label ?? undefined}>
                    <StaffName
                      name={shortActor(g.first.actor_label)}
                      id={g.first.actor_label ? g.first.actor_id : null}
                    />
                  </td>
                  <td>
                    {actionLabel(g.first.action)}
                    {g.count > 1 ? (
                      <span className="ml-2 rounded-full bg-head px-2 py-0.5 text-[11px] font-semibold text-muted">
                        × {g.count} lần
                      </span>
                    ) : null}
                  </td>
                  {hasNote ? <td>{activityNote(g.first) || '—'}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </DataTable>
      )}
      <div className="dms-foot">
        <p>
          Hiển thị {rows.length} / {total} hoạt động.
        </p>
        {pageCount > 1 ? (
          <nav aria-label="Phân trang lịch sử hồ sơ" className="dms-pager">
            {page > 1 ? (
              <Link href={pageHref(page - 1)} rel="prev" aria-label="Trang trước">
                ‹
              </Link>
            ) : null}
            <span aria-current="page">
              {page} / {pageCount}
            </span>
            {page < pageCount ? (
              <Link href={pageHref(page + 1)} rel="next" aria-label="Trang sau">
                ›
              </Link>
            ) : null}
          </nav>
        ) : null}
      </div>
    </>
  );
}
