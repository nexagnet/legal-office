import Link from 'next/link';
import { ErrorRetry } from '../../../../components/ErrorRetry';
import { PeriodReportExport } from '../../../../components/PeriodReportExport';
import { DataTable } from '../../../../components/ui/data-table';
import { DMS_DOMAIN_LABELS } from '../../../../lib/dms';
import {
  loadDmsReportByPeriod,
  parsePeriodParams,
  periodLabel,
  periodReportToCsv,
  pivotPeriodRows,
  presetRanges,
} from '../../../../lib/dms-report-period';
import { currentSession, requestCookie } from '../../../../lib/server';
import { DropdownSelect } from '../../../../components/ui/dropdown-select';

export const dynamic = 'force-dynamic';

const fmt = (n: number) => n.toLocaleString('vi-VN');

/** Tổng hợp số liệu theo ngày hoặc tháng ghi sổ trong một khoảng ngày (mục Báo cáo tổng hợp). Số tham khảo, chỉ đọc. */
export default async function DmsReportByPeriodPage({
  searchParams,
}: {
  searchParams: Promise<{
    from?: string;
    to?: string;
    unit?: string;
    nv?: string;
    branch?: string;
  }>;
}) {
  const sp = await searchParams;
  const session = await currentSession();
  if (session.status !== 'authenticated') {
    return (
      <section aria-labelledby="t">
        <h1 id="t">Số liệu theo ngày</h1>
        <div className="state" role="alert">
          <h2>Cần đăng nhập</h2>
          <p>
            <Link href="/login">Đăng nhập</Link> để xem số liệu.
          </p>
        </div>
      </section>
    );
  }
  const officeId = session.branches[0]?.officeId ?? session.memberships[0]?.officeId;
  if (!officeId) {
    return (
      <section aria-labelledby="t">
        <h1 id="t">Số liệu theo ngày</h1>
        <div className="state" role="status">
          <h2>Chưa gắn văn phòng</h2>
        </div>
      </section>
    );
  }
  const p = parsePeriodParams(sp);
  const cookie = await requestCookie();
  const officeBranches = session.branches.filter((b) => b.officeId === officeId);
  const branch = officeBranches.find((b) => b.id === sp.branch)?.id;
  const rows = await loadDmsReportByPeriod(cookie, officeId, p, branch);
  const report = rows === 'error' ? null : pivotPeriodRows(rows, p.domain);
  const href = (o: { from?: string; to?: string; unit?: string; nv?: string | null }) => {
    const q = new URLSearchParams({
      from: o.from ?? p.from,
      to: o.to ?? p.to,
      unit: o.unit ?? p.unit,
    });
    const nv = o.nv === undefined ? p.domain : (o.nv ?? undefined);
    if (nv) q.set('nv', nv);
    if (branch) q.set('branch', branch);
    return `/dms/bao-cao/theo-ngay?${q.toString()}`;
  };
  return (
    <section aria-labelledby="t" className="bao-cao">
      <h1 id="t">Số liệu theo ngày</h1>
      <p className="muted">
        Số hồ sơ ghi sổ, tài liệu và bản scan tính theo ngày ghi sổ (giờ Việt Nam), chỉ gồm hồ sơ
        bạn được quyền xem. <Link href="/dms/bao-cao">Về báo cáo tổng hợp theo năm</Link>
      </p>
      <form method="get" className="bao-cao-tools" aria-label="Chọn khoảng ngày">
        <label>
          Từ ngày <input type="date" name="from" defaultValue={p.from} required />
        </label>
        <label>
          Đến ngày <input type="date" name="to" defaultValue={p.to} required />
        </label>
        <label>
          Nhóm theo{' '}
          <DropdownSelect name="unit" defaultValue={p.unit}>
            <option value="day">Ngày</option>
            <option value="month">Tháng</option>
          </DropdownSelect>
        </label>
        <label>
          Nghiệp vụ{' '}
          <DropdownSelect name="nv" defaultValue={p.domain ?? ''}>
            <option value="">Tất cả</option>
            {Object.entries(DMS_DOMAIN_LABELS).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </DropdownSelect>
        </label>
        {officeBranches.length > 1 ? (
          <label>
            Chi nhánh{' '}
            <DropdownSelect name="branch" defaultValue={branch ?? ''}>
              <option value="">Tất cả</option>
              {officeBranches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </DropdownSelect>
          </label>
        ) : null}
        <button type="submit" className="copy-value">
          Xem
        </button>
      </form>
      <nav className="tabs-soft bao-cao-branches" aria-label="Khoảng ngày nhanh">
        {presetRanges().map((r) => (
          <Link
            key={r.key}
            href={href({ from: r.from, to: r.to, unit: r.unit })}
            aria-current={r.from === p.from && r.to === p.to ? 'page' : undefined}
          >
            {r.label}
          </Link>
        ))}
      </nav>
      {report === null ? (
        <ErrorRetry
          title="Lỗi tải dữ liệu"
          message="Không tải được số liệu. Kiểm tra kết nối và thử lại."
        />
      ) : report.lines.length === 0 ? (
        <div className="state" role="status">
          <h2>Không có hồ sơ ghi sổ</h2>
          <p>
            Không có hồ sơ nào ghi sổ từ {periodLabel(p.from, 'day')} đến {periodLabel(p.to, 'day')}
            .
          </p>
        </div>
      ) : (
        <>
          <DataTable tableKey="dms-bao-cao-theo-ngay">
            <table>
              <caption className="sr-only">
                Số liệu từ {periodLabel(p.from, 'day')} đến {periodLabel(p.to, 'day')}, theo{' '}
                {p.unit === 'month' ? 'tháng' : 'ngày'}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{p.unit === 'month' ? 'Tháng' : 'Ngày'}</th>
                  {report.domains.map((d) => (
                    <th key={d} scope="col" className="num">
                      {DMS_DOMAIN_LABELS[d] ?? d}
                    </th>
                  ))}
                  <th scope="col" className="num">
                    Tổng hồ sơ ghi sổ
                  </th>
                  <th scope="col" className="num">
                    Tài liệu
                  </th>
                  <th scope="col" className="num">
                    Bản scan
                  </th>
                  <th scope="col" className="num">
                    Hồ sơ thiếu scan
                  </th>
                </tr>
              </thead>
              <tbody>
                {report.lines.map((l) => (
                  <tr key={l.period}>
                    <th scope="row">{periodLabel(l.period, p.unit)}</th>
                    {report.domains.map((d) => (
                      <td key={d} className="num">
                        {fmt(l.byDomain[d] ?? 0)}
                      </td>
                    ))}
                    <td className="num">
                      <strong>{fmt(l.recorded_cases)}</strong>
                    </td>
                    <td className="num">{fmt(l.documents)}</td>
                    <td className="num">{fmt(l.scans)}</td>
                    <td className="num" data-trend={l.missing_scan_cases > 0 ? -1 : undefined}>
                      {fmt(l.missing_scan_cases)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Tổng</th>
                  {report.domains.map((d) => (
                    <td key={d} className="num">
                      <strong>{fmt(report.domainTotals[d] ?? 0)}</strong>
                    </td>
                  ))}
                  <td className="num">
                    <strong>{fmt(report.totals.recorded_cases)}</strong>
                  </td>
                  <td className="num">
                    <strong>{fmt(report.totals.documents)}</strong>
                  </td>
                  <td className="num">
                    <strong>{fmt(report.totals.scans)}</strong>
                  </td>
                  <td className="num">
                    <strong>{fmt(report.totals.missing_scan_cases)}</strong>
                  </td>
                </tr>
              </tfoot>
            </table>
          </DataTable>
          <PeriodReportExport
            csv={periodReportToCsv(report, p.unit)}
            fileName={`so-lieu-theo-${p.unit === 'month' ? 'thang' : 'ngay'}-${p.from}-${p.to}.csv`}
          />
        </>
      )}
      <p className="muted bao-cao-note">
        Chỉ tính hồ sơ đã ghi sổ trong khoảng ngày. &ldquo;Hồ sơ thiếu scan&rdquo; gồm cả hồ sơ chưa
        có tài liệu nào. Số tham khảo, hệ thống không lập hay gửi báo cáo.
      </p>
    </section>
  );
}
