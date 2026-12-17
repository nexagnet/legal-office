import { colsToParam } from '../../../lib/dms-col-filters';
import Link from 'next/link';
import { ErrorRetry } from '../../../components/ErrorRetry';
import { notFound } from 'next/navigation';
import { DmsCaseTable } from '../../../components/DmsCaseTable';
import { DmsDomainTable } from '../../../components/DmsDomainTable';
import { DmsFilterNavBusy } from '../../../components/DmsFilterNavBusy';
import { DmsListBusy } from '../../../components/DmsListBusy';
import { DmsSavedFilters } from '../../../components/DmsSavedFilters';
import { DmsActiveChips, DmsFilterFields, DmsWorkChips } from '../../../components/DmsFilterBar';
import { NewDmsCaseButton } from '../../../components/NewDmsCaseButton';
import { PdfPrintButton } from '../../../components/PdfPrintButton';
import { Button } from '../../../components/ui/button';
import { TabNav } from '../../../components/ui/tab-nav';
import { NO_EXPORT_HINT } from '../../../lib/permission-model';
import {
  BOOK_OF_DOMAIN,
  VAN_THU_DOMAINS,
  DMS_FILTER_LABEL,
  DMS_TAB_LABEL,
  activeDmsFilter,
  canAddDocument,
  canExportBook,
  canDraft,
  domainBySlug,
  type DmsBookRow as BookRowT,
  loadDmsReportFull,
  loadMyDmsPermissions,
  tabForFilter,
  type DmsBookRow,
  type DmsFilter,
} from '../../../lib/dms';
import {
  countDmsCases,
  formatTotal,
  loadBookRowsForCases,
  loadDmsFacetCounts,
  colValuesQuery,
  exportCasesHref,
  pageWindow,
  parseExtraView,
  searchDmsCases,
  TOTAL_CAP,
  viewHref,
  viewToSavedParams,
} from '../../../lib/dms-browse';
import type { DmsView } from '../../../lib/dms-filter-params';
import { dmsDateRange } from '../../../lib/dms-date-range';
import { listLayoutFor, vanThuLayout } from '../../../lib/dms-list-layout';
import { currentSession, requestCookie } from '../../../lib/server';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 10;
/** API đếm tối đa 10.001 hồ sơ: không có trang nào sau mốc đó (thu hẹp bộ lọc để thấy tiếp). */
const MAX_PAGE = Math.ceil((TOTAL_CAP + 1) / PAGE_SIZE);
// Ba chip trạng thái. Thiếu/Đủ scan đã chuyển vào ngăn "Bộ lọc khác" (Figma 05/11); chip "Chờ duyệt sửa đổi" đã bỏ từ N4.
const CHIPS: readonly DmsFilter[] = ['chinh-thuc', 'nhap', 'da-huy'];

const yearOfVn = (d: Date): number =>
  Number(
    new Intl.DateTimeFormat('en-CA', { year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh' }).format(d),
  );

/** Năm ghi sổ mặc định theo giờ Việt Nam; `?year=` lạ rơi về năm hiện tại. */
function activeYear(raw: string | undefined): number {
  const y = Number(raw);
  return Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : yearOfVn(new Date());
}

export default async function DmsDomainPage({
  params,
  searchParams,
}: {
  params: Promise<{ domain: string }>;
  searchParams: Promise<{
    tab?: string;
    loc?: string;
    q?: string;
    year?: string;
    p?: string;
    nt?: string;
    lt?: string;
    dv?: string;
    tu?: string;
    den?: string;
    thv?: string | string[];
    mo?: string;
    tra?: string;
    ky?: string;
    hv?: string;
    sx?: string;
  }>;
}) {
  const domain = domainBySlug((await params).domain);
  if (!domain) notFound();
  const sp = await searchParams;
  const session = await currentSession();
  if (session.status !== 'authenticated') {
    return (
      <section aria-labelledby="t">
        <h1 id="t">{domain.label}</h1>
        <div className="state" role="alert">
          <h2>Cần đăng nhập</h2>
          <p>
            Phiên làm việc chưa được xác thực. <Link href="/login">Đăng nhập</Link> để xem hồ sơ.
          </p>
        </div>
      </section>
    );
  }
  const officeId = session.branches[0]?.officeId ?? session.memberships[0]?.officeId;
  if (!officeId) {
    return (
      <section aria-labelledby="t">
        <h1 id="t">{domain.label}</h1>
        <div className="state" role="status">
          <h2>Chưa gắn văn phòng</h2>
          <p>Tài khoản chưa thuộc văn phòng nào.</p>
        </div>
      </section>
    );
  }
  const vanThu = 'book' in domain ? domain : undefined;
  const bookCode = BOOK_OF_DOMAIN[domain.code] ?? vanThu?.book;
  if (!bookCode) notFound();

  const base = `/dms/${domain.slug}`;
  const filter = activeDmsFilter(sp.loc ?? sp.tab);
  const q = (sp.q ?? '').slice(0, 200);
  const year = activeYear(sp.year);
  const cookie = await requestCookie();
  const pageNo = Math.max(1, Math.floor(Number(sp.p)) || 1);
  // Khoảng ngày giờ chính xác (giờ Việt Nam, đến phút); có khoảng thì không lọc theo năm.
  const extra = parseExtraView(sp, domain.code);
  const range = dmsDateRange(sp.tu, sp.den, extra.ky);
  const hasRange = Boolean(range.from || range.to);
  // Thừa hành viên, việc còn dở, đã trả chỉ áp cho bốn nghiệp vụ; hai bộ sau chỉ ở danh sách chính thức (nháp không có).
  const recordedView = filter !== 'nhap' && filter !== 'da-huy';
  // Danh sách chính thức của 4 nghiệp vụ mặc định ẨN hồ sơ đã hủy và sắp theo STT tăng dần như sổ (chủ dự án chốt 17/12/2026);
  // người dùng đổi được ở ô phễu của cột STT (`hv=1` hiện hồ sơ hủy, `sx` đổi cách sắp). Văn thư giữ "mới ghi sổ trước".
  const hasVoidRule = recordedView && !vanThu;
  const sortDefault = hasVoidRule ? 'stt' : 'moi';
  const sortNow = extra.sort ?? sortDefault;
  const hideVoid = hasVoidRule ? !extra.showVoid : undefined;
  const search = {
    hideVoid,
    order: sortNow === 'moi' || sortNow === 'cu' ? undefined : sortNow,
    sort: sortNow === 'cu' ? ('oldest' as const) : undefined,
    from: range.from,
    to: range.to,
    thv: vanThu ? undefined : extra.thv,
    open: recordedView && !vanThu ? extra.open : undefined,
    returned: recordedView && !vanThu ? extra.returned : undefined,
    overdue: recordedView && domain.code === 'tongdat' ? extra.overdue : undefined,
    fa: vanThu ? undefined : extra.fa,
    fb: vanThu ? undefined : extra.fb,
    cols: extra.cols,
    officeId,
    domain: domain.code,
    filter,
    year,
    q,
    creator: sp.nt,
    branch: sp.dv,
  };
  const chipCount = (f: DmsFilter) =>
    countDmsCases(cookie, { officeId, domain: domain.code, filter: f, year });
  const [result, permissions, facets, report, nOfficial, nDraft, nCancelled, nMyDrafts] =
    await Promise.all([
      searchDmsCases(cookie, {
        ...search,
        limit: PAGE_SIZE,
        offset: (Math.min(pageNo, MAX_PAGE) - 1) * PAGE_SIZE,
      }),
      loadMyDmsPermissions(cookie, officeId),
      loadDmsFacetCounts(cookie, search),
      loadDmsReportFull(cookie, officeId, year),
      chipCount('chinh-thuc'),
      chipCount('nhap'),
      chipCount('da-huy'),
      session.userId && (filter === 'nhap' || filter === 'da-huy')
        ? countDmsCases(cookie, {
            officeId,
            domain: domain.code,
            filter: 'nhap',
            year,
            creator: session.userId,
          })
        : Promise.resolve(undefined),
    ]);
  if (result === 'error') {
    return (
      <section aria-labelledby="t">
        <h1 id="t">{domain.label}</h1>
        <ErrorRetry
          title="Lỗi tải dữ liệu"
          message="Không tải được hồ sơ. Kiểm tra kết nối và thử lại."
        />
      </section>
    );
  }
  const isDraftView = filter === 'nhap' || filter === 'da-huy';
  const chipSet = CHIPS;
  // Dòng sổ chỉ lấy cho các hồ sơ đang hiện trên trang này, không tải cả sổ cả năm.
  const bookData = isDraftView
    ? null
    : await loadBookRowsForCases(
        cookie,
        officeId,
        bookCode,
        result.rows.map((r) => r.id),
      );
  const byCase = new Map<string, DmsBookRow>();
  const rowsByCase = new Map<string, BookRowT[]>();
  if (bookData && bookData !== 'error')
    for (const r of bookData.rows) {
      if (!byCase.has(r.case_id)) byCase.set(r.case_id, r);
      rowsByCase.set(r.case_id, [...(rowsByCase.get(r.case_id) ?? []), r]);
    }
  const spec = bookData && bookData !== 'error' ? bookData.book : undefined;
  const total = result.total ?? result.rows.length;
  const pageCount = Math.max(1, Math.min(MAX_PAGE, Math.ceil(total / PAGE_SIZE)));
  const page = Math.min(pageCount, pageNo);
  const pageRows = result.rows;
  const documents =
    report === 'error' ? undefined : report.rows.find((r) => r.domain === domain.code);
  // Bỏ bốn thẻ số đầu trang (rà giao diện 08/12): số đếm nằm ngay trên các chip lọc.
  const counts: Record<DmsFilter, number | undefined> = {
    'chinh-thuc': nOfficial,
    'thieu-scan': undefined,
    'du-scan': undefined,
    nhap: nDraft,
    'da-huy': nCancelled,
  };
  const listLayout = vanThu ? (spec ? vanThuLayout(spec) : undefined) : listLayoutFor(domain.code);
  const draftKind = filter === 'nhap' || filter === 'da-huy' ? filter : undefined;
  const userId = session.userId;
  const myDrafts = draftKind ? nMyDrafts : undefined;
  // Số liệu không bấm lọc được thì ghi ở chân bảng.
  const footNote = draftKind
    ? myDrafts !== undefined && nDraft !== undefined
      ? `Nháp của tôi: ${myDrafts} · được cấp quyền xem: ${nDraft - myDrafts}.`
      : ''
    : documents
      ? `${documents.documents.toLocaleString('vi-VN')} tài liệu hiện hành năm ${year}.`
      : '';
  // Một cách nhìn duy nhất cho mọi liên kết của trang (chip, trang, thẻ số, ×): xem DmsView.
  const view: DmsView = {
    filter,
    year: sp.year ? year : undefined,
    q,
    creator: sp.nt,
    branch: sp.dv,
    thv: search.thv,
    open: search.open,
    returned: search.returned,
    overdue: search.overdue,
    fa: search.fa,
    fb: search.fb,
    cols: search.cols,
    showVoid: hasVoidRule ? extra.showVoid : undefined,
    sort: extra.sort && extra.sort !== sortDefault ? extra.sort : undefined,
    tu: range.tu,
    den: range.den,
    ky: range.ky,
  };
  const href = (f: DmsFilter, keepRange = true) =>
    viewHref(
      base,
      keepRange
        ? { ...view, filter: f }
        : { ...view, filter: f, tu: undefined, den: undefined, ky: undefined },
    );
  const pageHref = (n: number) => viewHref(base, view, { page: n });
  const showScanSelect = !isDraftView;
  const showsTable = !!listLayout && !!(draftKind ? !vanThu : spec) && pageRows.length > 0;
  const sttLabel = domain.code === 'vtden' ? 'Số đến' : 'STT';
  return (
    <section aria-labelledby="t" className="dms-list" data-domain={domain.code}>
      <DmsFilterNavBusy />
      <div className="dms-title-row">
        <h1 id="t">{vanThu ? 'Văn thư' : domain.label}</h1>
        <nav aria-label={`Bộ lọc hồ sơ ${domain.label}`} className="dms-seg">
          {chipSet.map((k) => (
            <Link key={k} href={href(k)} aria-current={k === filter ? 'page' : undefined}>
              {DMS_FILTER_LABEL[k]}
              {counts[k] === undefined ? null : (
                <span className="dms-seg-n">{counts[k]!.toLocaleString('vi-VN')}</span>
              )}
            </Link>
          ))}
        </nav>
        <div className="dms-title-actions">
          {vanThu ? (
            canExportBook(permissions) ? (
              <PdfPrintButton
                variant="secondary"
                url={`/api/dms/books/${bookCode}?officeId=${officeId}&year=${year}&format=pdf`}
              />
            ) : (
              <Button type="button" variant="secondary" disabled title={NO_EXPORT_HINT}>
                Xuất PDF để in
              </Button>
            )
          ) : (
            <Button asChild variant="secondary" className="min-h-10 px-4 font-semibold">
              <Link className="no-underline" href={`/dms/so/${bookCode.toLowerCase()}`}>
                Xuất sổ {bookCode}
              </Link>
            </Button>
          )}
          {domain.code === 'tongdat' && canDraft(permissions, domain.code) ? (
            <Button asChild variant="secondary" className="min-h-10 px-4 font-semibold">
              <Link className="no-underline" href={`${base}/nhap-excel`}>
                Nhập từ Excel
              </Link>
            </Button>
          ) : null}
          {canDraft(permissions, domain.code) ? (
            <NewDmsCaseButton
              officeId={officeId}
              domainCode={domain.code}
              label={domain.label}
              buttonLabel={vanThu ? '+ Thêm bản ghi' : '+ Tạo hồ sơ'}
              redirectBase={base}
            />
          ) : null}
        </div>
      </div>
      {draftKind ? (
        <p className="dms-note">
          {`${draftKind === 'nhap' ? 'Nháp' : 'Nháp đã hủy'} chưa ghi sổ ${bookCode}, chưa có ${sttLabel}. Chỉ hiện nháp của bạn hoặc nháp được cấp quyền xem.`}
        </p>
      ) : null}
      {vanThu ? (
        <div className="dms-vt-tabs">
          <TabNav
            label="Ba sổ Văn thư"
            soft
            active={domain.slug}
            tabs={VAN_THU_DOMAINS.map((d) => ({
              key: d.slug,
              label: d.label,
              href: `/dms/${d.slug}`,
            }))}
          />
        </div>
      ) : null}
      <div className="dms-tb">
        {recordedView ? (
          <div className="dms-tb-row">
            <span className="dms-tb-label">Việc cần làm</span>
            <DmsWorkChips
              base={base}
              view={view}
              facets={facets}
              domain={domain.code}
              userId={userId}
            />
          </div>
        ) : null}
        <div className="dms-tb-row">
          <form method="get" action={base} aria-label="Bộ lọc" className="dms-tb-row dms-tb-form">
            <span className="dms-tb-label">Bộ lọc</span>
            {!showScanSelect ? <input type="hidden" name="loc" value={filter} /> : null}
            {q ? <input type="hidden" name="q" value={q} /> : null}
            {colsToParam(search.cols) ? (
              <input type="hidden" name="cl" value={colsToParam(search.cols)} />
            ) : null}
            {view.showVoid ? <input type="hidden" name="hv" value="1" /> : null}
            {view.sort ? <input type="hidden" name="sx" value={view.sort} /> : null}
            <DmsFilterFields
              view={view}
              range={range}
              facets={facets}
              domain={domain.code}
              year={year}
              years={Array.from({ length: 6 }, (_, i) => yearOfVn(new Date()) - 4 + i)
                .concat(year)
                .filter((y, i, a) => a.indexOf(y) === i)
                .sort((x, y) => y - x)}
              yearChosen={Boolean(sp.year) && year !== yearOfVn(new Date())}
              recordedView={recordedView}
            />
          </form>
          <span className="dms-tb-actions">
            <DmsSavedFilters
              officeId={officeId}
              domain={domain.code}
              basePath={base}
              current={viewToSavedParams(view)}
            />
            {recordedView ? (
              <Button asChild variant="secondary">
                <a
                  className="no-underline"
                  href={exportCasesHref({ ...search, from: range.from, to: range.to })}
                  title="Tải Excel đúng danh sách đang lọc (tối đa 10.000 hồ sơ)"
                >
                  Xuất Excel (đang lọc)
                </a>
              </Button>
            ) : null}
            <details className="dms-pop dms-pop-menu">
              <summary aria-label="Thêm thao tác">
                <span aria-hidden="true">⋯</span>
              </summary>
              <div className="dms-pop-body dms-menu">
                {vanThu ? (
                  canExportBook(permissions) ? (
                    <a
                      href={`/api/dms/books/${bookCode}?officeId=${officeId}&year=${year}&format=csv`}
                    >
                      Xuất sổ {bookCode} (CSV)
                    </a>
                  ) : (
                    <span aria-disabled="true" title={NO_EXPORT_HINT} className="opacity-50">
                      Xuất sổ {bookCode} (CSV): {NO_EXPORT_HINT}
                    </span>
                  )
                ) : (
                  <Link href={`/dms/so/${bookCode.toLowerCase()}`}>Xuất {bookCode}</Link>
                )}
                <Link href="/dms/tim-kiem">Tìm trong nội dung scan</Link>
              </div>
            </details>
          </span>
        </div>
        <DmsActiveChips
          base={base}
          view={view}
          range={range}
          facets={facets}
          domain={domain.code}
          year={year}
          yearChosen={Boolean(sp.year) && year !== yearOfVn(new Date())}
          recordedView={recordedView}
          matchText={formatTotal(total, result.totalCapped)}
        />
      </div>
      {range.inverted ? (
        <p className="dms-range-note" role="alert">
          “Từ” đang muộn hơn “Đến” nên không có hồ sơ nào. Hãy đổi lại hai mốc thời gian.
        </p>
      ) : null}
      <div className="dms-card">
        {showsTable && listLayout ? (
          <DmsListBusy>
            <DmsDomainTable
              rows={pageRows}
              caption={`Danh sách hồ sơ ${domain.label}`}
              basePath={base}
              layout={listLayout}
              spec={spec}
              byCase={rowsByCase}
              sttLabel={sttLabel}
              draft={draftKind ? { kind: draftKind, userId } : undefined}
              canMarkReturned={canAddDocument(permissions, domain.code)}
              filterCtx={
                draftKind
                  ? undefined
                  : {
                      domain: domain.code,
                      officeId,
                      valuesQuery: colValuesQuery(search),
                      view: {
                        sort: sortNow,
                        sortDefault,
                        sortChanged: sortNow !== sortDefault,
                        hideVoid,
                        canHideVoid: hasVoidRule,
                        sttSort: hasVoidRule,
                      },
                    }
              }
              tableKey={`DmsDomainTable-${domain.code}${draftKind ? '-nhap' : ''}`}
            />
          </DmsListBusy>
        ) : (
          <DmsCaseTable
            rows={pageRows}
            caption={`Danh sách hồ sơ ${domain.label}`}
            basePath={base}
            book={!isDraftView && spec ? { spec, byCase } : undefined}
            sttLabel={sttLabel}
            emptyText={
              draftKind === 'nhap'
                ? 'Chưa có nháp nào. Nháp của bạn và nháp được cấp quyền xem sẽ hiện ở đây.'
                : draftKind === 'da-huy'
                  ? 'Chưa có nháp nào bị hủy.'
                  : canDraft(permissions, domain.code)
                    ? `Chưa có hồ sơ nào trong năm ${year}. Bấm "${vanThu ? '+ Thêm bản ghi' : '+ Tạo hồ sơ'}" để bắt đầu.`
                    : `Chưa có hồ sơ nào trong năm ${year}.`
            }
            emptyAction={
              draftKind !== 'da-huy' && canDraft(permissions, domain.code) ? (
                <NewDmsCaseButton
                  officeId={officeId}
                  domainCode={domain.code}
                  label={domain.label}
                  buttonLabel={vanThu ? '+ Thêm bản ghi' : '+ Tạo hồ sơ'}
                  redirectBase={base}
                />
              ) : undefined
            }
          />
        )}
        <div className="dms-foot">
          <p>
            {`Hiển thị ${pageRows.length} / ${formatTotal(total, result.totalCapped)} hồ sơ ${
              isDraftView
                ? DMS_TAB_LABEL[tabForFilter(filter)].toLowerCase()
                : hasRange
                  ? 'chính thức trong khoảng đã chọn'
                  : `chính thức năm ${year}`
            }.`}
            {footNote ? ` ${footNote}` : null}
            {hideVoid ? (
              <>
                {' '}
                Đang ẩn hồ sơ đã hủy.{' '}
                <Link href={viewHref(base, { ...view, showVoid: true })}>Hiện cả hồ sơ đã hủy</Link>
              </>
            ) : null}
          </p>
          {pageCount > 1 ? (
            <nav aria-label="Phân trang" className="dms-pager">
              {page > 1 ? (
                <Link href={pageHref(page - 1)} rel="prev" aria-label="Trang trước">
                  ‹
                </Link>
              ) : null}
              {pageWindow(page, pageCount).map((n, i) =>
                n === '…' ? (
                  <span key={`gap-${i}`} aria-hidden="true">
                    …
                  </span>
                ) : (
                  <Link key={n} href={pageHref(n)} aria-current={n === page ? 'page' : undefined}>
                    {n}
                  </Link>
                ),
              )}
              {page < pageCount ? (
                <Link href={pageHref(page + 1)} rel="next" aria-label="Trang sau">
                  ›
                </Link>
              ) : null}
            </nav>
          ) : null}
        </div>
      </div>
    </section>
  );
}
