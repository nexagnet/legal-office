import Link from 'next/link';
import { ErrorRetry } from '../../../../components/ErrorRetry';
import { notFound } from 'next/navigation';
import { CaseHistoryTable } from '../../../../components/CaseHistoryTable';
import { DmsDocumentsTab } from '../../../../components/DmsDocumentsTab';
import { DmsAdminEdit } from '../../../../components/DmsAdminEdit';
import { DmsEditGrantPanel, DmsEditGrantRequest } from '../../../../components/DmsEditGrant';
import { DmsAttributesForm } from '../../../../components/DmsAttributesForm';
import { DmsThvPicker } from '../../../../components/DmsThvActions';
import { DmsThvAssigneePanel } from '../../../../components/DmsThvAssigneePanel';
import { bookPersonValue, DmsPersonValue } from '../../../../components/DmsPersonValue';
import {
  DmsDraftActions,
  DmsMultiUpload,
  DmsVoidCase,
} from '../../../../components/DmsCaseActions';
import { OTHER_KIND } from '../../../../lib/dms-other-kind';
import { DmsCaseExtrasForm } from '../../../../components/DmsCaseExtrasForm';
import { AdminBanner } from '../../../../components/admin-banner';
import { Button } from '../../../../components/ui/button';
import { InfoCard, InfoGrid, NoticeBar } from '../../../../components/ui/case-detail';
import { StaffName } from '../../../../components/ui/avatar';
import {
  ADD_FILES_PERMISSION,
  PermissionNotice,
} from '../../../../components/ui/permission-notice';
import { TabNav } from '../../../../components/ui/tab-nav';
import { DmsEthvPanel } from '../../../../components/DmsEthvPanel';
import { loadEthvEvents, loadEthvExport, summarizeEthvEvents } from '../../../../lib/dms-ethv';
import {
  BOOK_OF_DOMAIN,
  canAddDocument,
  canConfirm,
  canDraft,
  domainBySlug,
  isVanThu,
  inputColumns,
  loadDmsBookRows,
  loadDmsBooks,
  loadDmsCase,
  loadDmsDocuments,
  diffRevision,
  loadDmsFiles,
  loadDmsRevisions,
  loadMyDmsPermissions,
  loadRecordProblems,
  type DmsBookColumn,
  loadThvAssignee,
  loadThvOptions,
  canAssignThv,
} from '../../../../lib/dms';
import { personName } from '../../../../lib/avatar';
import { withCaseNumber } from '../../../../lib/dms-number';
import { loadCaseHistory } from '../../../../lib/dms-activity';
import { currentSession, requestCookie } from '../../../../lib/server';

export const dynamic = 'force-dynamic';

const fmt = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Ho_Chi_Minh',
});
/** Dòng sổ của hồ sơ đã xóa hiện ra sao (`book_slot` từ API, migration 0148). */
const VOID_SLOT_TEXT: Record<string, string> = {
  noted: 'Dòng sổ còn trong sổ với chữ hủy, chờ hồ sơ ghi sổ kế tiếp ghi chèn vào.',
  removed: 'Dòng sổ đã được gỡ khỏi sổ, STT dành cho hồ sơ ghi sổ kế tiếp.',
  replaced: 'STT của dòng này đã được hồ sơ khác ghi chèn vào.',
};

/** Chữ ghi vào cột Ghi chú của sổ khi Admin hủy hồ sơ (khớp `dms_void_note` ở migration 0140). */
const VOID_NOTE: Record<string, string> = {
  vibang: 'Đã hủy vi bằng',
  tongdat: 'Đã hủy tống đạt',
  xacminh: 'Đã hủy xác minh',
  tochuc: 'Đã hủy tổ chức thi hành án',
};
const STATUS: Record<string, string> = {
  DRAFT: 'Nháp',
  RECORDED: 'Đã ghi sổ',
  CANCELLED: 'Đã hủy',
};

/**
 * Thông tin cấp hợp đồng/quyết định từng nghiệp vụ (Figma "Tạo hồ sơ ..."); lưu trong thuộc tính hồ sơ, KHÔNG phải cột sổ nên
 * nằm ở mục C (mục A chỉ có đúng các cột sổ S-0x). Tống đạt (từ 13/11/2026) cũng một hồ sơ một dòng Sổ S-01: các cột S-01 nằm ở mục A.
 */
const col = (no: number, heading: string, key: string): DmsBookColumn => ({ no, heading, key });
const CONTRACT_CARDS: Readonly<
  Record<string, readonly { title: string; cols: readonly DmsBookColumn[] }[]>
> = {
  tongdat: [
    {
      title: 'Hợp đồng dịch vụ tống đạt (N-01)',
      cols: [
        col(1, 'Số hợp đồng (nhập theo bản thực tế)', 'so_hop_dong'),
        col(2, 'Ngày ký', 'ngay_ky'),
        col(3, 'Bên yêu cầu (Bên B)', 'ben_yeu_cau'),
        col(4, 'Tên cơ quan', 'ten_co_quan'),
        col(5, 'Người đại diện Bên B', 'nguoi_dai_dien'),
      ],
    },
  ],
  xacminh: [
    {
      title: 'Hợp đồng dịch vụ xác minh điều kiện thi hành án (N-05)',
      cols: [
        col(1, 'Số hợp đồng (nhập theo bản thực tế)', 'so_hop_dong'),
        col(2, 'Ngày ký', 'ngay_ky'),
        col(3, 'Người yêu cầu (Bên B)', 'nguoi_yeu_cau_xm'),
        col(4, 'Đối tượng xác minh', 'doi_tuong_xac_minh'),
        col(5, 'Nội dung yêu cầu xác minh', 'noi_dung_yeu_cau_xm'),
      ],
    },
    {
      title: 'Quyết định xác minh (N-06): có thể bổ sung sau khi lưu hồ sơ',
      cols: [
        col(1, 'Số quyết định (nhập theo bản đã ký)', 'so_quyet_dinh'),
        col(2, 'Ngày quyết định', 'ngay_quyet_dinh'),
        col(3, 'Căn cứ bản án/quyết định', 'can_cu'),
        col(4, 'Hình thức xác minh', 'hinh_thuc_xac_minh'),
      ],
    },
  ],
  tochuc: [
    {
      title: 'Hợp đồng dịch vụ thi hành án (N-07)',
      cols: [
        col(1, 'Số hợp đồng (nhập theo bản thực tế)', 'so_hop_dong'),
        col(2, 'Ngày ký', 'ngay_ky'),
        col(3, 'Bên yêu cầu (Bên B)', 'ben_yeu_cau'),
        col(4, 'Bên phải thi hành', 'ben_phai_thi_hanh'),
        col(5, 'Khoản cần thi hành', 'khoan_can_thi_hanh'),
        col(6, 'Bản án/quyết định', 'ban_an_quyet_dinh'),
        col(7, 'Thời hạn', 'thoi_han'),
      ],
    },
  ],
};

/** Các tab của trang chi tiết (Figma "Vi bằng · Chi tiết hồ sơ"): chọn bằng `?tab=`. */
const TABS = [
  { key: 'chung', label: 'Thông tin chung' },
  { key: 'tai-lieu', label: 'Tài liệu' },
  { key: 'so', label: 'Sổ liên quan' },
  { key: 'ethv', label: 'Khai báo eTHV' },
  { key: 'lich-su', label: 'Lịch sử hồ sơ' },
] as const;
type TabKey = (typeof TABS)[number]['key'];
/** Tab "Tệp đính kèm" (?tab=scan) và "Phiên bản cũ" (?tab=phien-ban) đã gộp vào tab Tài liệu; đường dẫn cũ vẫn mở đúng chỗ. */
const LEGACY_TABS: Record<string, TabKey> = { scan: 'tai-lieu', 'phien-ban': 'tai-lieu' };
const activeTab = (raw: string | undefined): TabKey =>
  TABS.find((t) => t.key === raw)?.key ?? (raw ? LEGACY_TABS[raw] : undefined) ?? 'chung';

export default async function DmsCasePage({
  params,
  searchParams,
}: {
  params: Promise<{ domain: string; id: string }>;
  searchParams: Promise<{
    tab?: string;
    file?: string;
    q?: string;
    hp?: string;
    loi?: string | string[];
  }>;
}) {
  const { domain: slug, id } = await params;
  const sp = await searchParams;
  const tab = activeTab(sp.tab);
  // Tệp lỗi khi vừa tạo hồ sơ (NewDmsCasePage): chỉ hiện chữ, không tin nội dung.
  const uploadErrors = (Array.isArray(sp.loi) ? sp.loi : sp.loi ? [sp.loi] : [])
    .slice(0, 10)
    .map((m) => m.slice(0, 200));
  const domain = domainBySlug(slug);
  if (!domain) notFound();
  const session = await currentSession();
  if (session.status !== 'authenticated') {
    return (
      <section aria-labelledby="t">
        <h1 id="t">{domain.label}</h1>
        <div className="state" role="alert">
          <h2>Cần đăng nhập</h2>
          <p>
            <Link href="/login">Đăng nhập</Link> để xem hồ sơ.
          </p>
        </div>
      </section>
    );
  }
  const cookie = await requestCookie();
  const c = await loadDmsCase(cookie, id);
  if (c === 'not-found' || (c !== 'error' && c.domain !== domain.code)) notFound();
  if (c === 'error') {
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
  const isDraft = c.status === 'DRAFT';
  const [documents, permissions, books, thvOptions, assignee, recordProblems] = await Promise.all([
    loadDmsDocuments(cookie, id),
    loadMyDmsPermissions(cookie, c.office_id),
    loadDmsBooks(cookie, true),
    loadThvOptions(cookie),
    isVanThu(domain.code) ? Promise.resolve(null) : loadThvAssignee(cookie, id),
    isDraft && !isVanThu(domain.code) ? loadRecordProblems(cookie, id) : Promise.resolve([]),
  ]);
  // Sau khi ghi sổ chỉ Admin sửa nội dung (N5); nhân viên chỉ tải thêm scan. Máy chủ vẫn kiểm lại (ADMIN_ONLY).
  const isAdmin = permissions.includes('dms.permission.approve');
  const isVoided = c.voided === true;
  // THV phụ trách đang có quyền: xem, tải, thêm bản scan, sửa nháp hồ sơ được gắn (máy chủ vẫn kiểm lại).
  const isAssignee = assignee?.status === 'ACTIVE' && assignee.thvUserId === session.userId;
  const canEditDraft = canDraft(permissions, domain.code) || (isAssignee && isDraft);
  /** Tab "Khai báo eTHV": chỉ hồ sơ vi bằng đã ghi sổ và chưa hủy (mục 12 kế hoạch eTHV). */
  const showEthv = domain.code === 'vibang' && c.status === 'RECORDED' && !isVoided;
  /** Quyền sửa tạm thời: yêu cầu đang mở của hồ sơ này (nếu có), và có phải của chính người đang xem không. */
  const grant = c.status === 'RECORDED' && !isVoided ? (c.edit_grant ?? null) : null;
  const myGrant = grant !== null && grant.requested_by === session.userId;
  const tempEdit = myGrant && grant.status === 'APPROVED';
  const canAdminEdit = c.status === 'RECORDED' && (isAdmin || tempEdit) && !isVoided;
  const editLabel = isAdmin ? '(Admin)' : '(tạm thời)';
  const canRequestGrant =
    c.status === 'RECORDED' &&
    !isVoided &&
    !isAdmin &&
    grant === null &&
    canAddDocument(permissions, domain.code);
  const canVoid = c.status === 'RECORDED' && isAdmin && !isVoided && !isVanThu(domain.code);
  // Xóa scan (N6) là quyền riêng, không phải quyền của vai trò: chỉ hiện nút với người được cấp.
  const canDeleteScan = c.status !== 'CANCELLED' && permissions.includes('dms.scan.delete');
  const hasPhone = !isVanThu(domain.code);
  const book = books === 'error' ? undefined : books.find((b) => b.domain === domain.code);
  const docs = documents === 'error' ? [] : documents;
  // Cột THV của sổ (cả 4 sổ đều có): chữ ghi ở thuộc tính hồ sơ.
  const THV_KEY = 'thua_hanh_vien';
  const hasThvColumn = Boolean(book?.columns.some((col) => col.key === THV_KEY));
  // Tải lên không phân loại, không giới hạn số tệp (4 nghiệp vụ và 3 sổ Văn thư): mọi tệp vào tài liệu chung "Tài liệu khác"
  // của hồ sơ (tạo ở lần tải đầu tiên), tài liệu này không vào Sổ S-01. Dùng được cả khi hồ sơ đã ghi sổ.
  const takesFiles = documents !== 'error' && c.status !== 'CANCELLED';
  // Quyền "của mình" chỉ dùng được cho hồ sơ tự lập (máy chủ kiểm y như vậy).
  const mayAddFiles =
    permissions.includes(`${domain.code}.add_document.all`) ||
    (canAddDocument(permissions, domain.code) && c.created_by === session.userId) ||
    isAssignee;
  const canUpload = takesFiles && mayAddFiles;
  const uploadLocked = takesFiles && !mayAddFiles;
  // Máy chủ chỉ trả tệp người xem được mở ("Tải tệp, in", THV phụ trách, hoặc tệp tự tải lên); số lượng thì ai xem được
  // hồ sơ cũng thấy (đếm ở tài liệu).
  const filesByDoc = await Promise.all(docs.map((d) => loadDmsFiles(cookie, d.id)));
  const fileCount = docs.reduce((n, d) => n + d.file_count, 0);
  const visibleCount = new Set(filesByDoc.flat().map((f) => f.id)).size;
  const docsWithoutScan = docs.filter((d) => d.scan_count === 0).length;

  // STT của hồ sơ trong sổ (chỉ hồ sơ đã ghi sổ): lấy từ dữ liệu sổ của năm ghi sổ.
  const bookCode = BOOK_OF_DOMAIN[domain.code];
  const recordedYear = c.recorded_at
    ? Number(
        new Intl.DateTimeFormat('en-CA', { year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh' }).format(
          new Date(c.recorded_at),
        ),
      )
    : null;
  const bookRows =
    tab === 'so' && bookCode && recordedYear
      ? await loadDmsBookRows(cookie, c.office_id, bookCode, recordedYear)
      : null;
  const stt =
    bookRows && bookRows !== 'error'
      ? bookRows.rows.filter((r) => r.case_id === c.id).map((r) => r.stt)
      : [];

  const creatorName = c.created_by_name;
  const ethv = tab === 'ethv' && showEthv ? await loadEthvExport(cookie, c.id) : null;
  const ethvDeclaration =
    tab === 'ethv' && showEthv
      ? summarizeEthvEvents(await loadEthvEvents(cookie, c.id))
      : undefined;
  const historyPage = Math.max(1, Number.parseInt(sp.hp ?? '1', 10) || 1);
  const history =
    tab === 'lich-su' ? await loadCaseHistory(cookie, c.id, historyPage) : { rows: [], total: 0 };
  const revisions = tab === 'lich-su' ? await loadDmsRevisions(cookie, c.id) : [];
  const headingOf = new Map<string, string>(
    (book?.columns ?? []).map((col) => [col.key, col.heading]),
  );
  const base = `/dms/${domain.slug}/${c.id}`;
  const listKey = isVanThu(domain.code) ? 'tab' : 'loc';
  const backQuery = isDraft
    ? `?${listKey}=nhap`
    : c.status === 'CANCELLED'
      ? `?${listKey}=da-huy`
      : '';
  // Tiêu đề: "Vi bằng số 031/2026/VB-THV" (không in ngày ghi nhận của hệ thống: ít giá trị, chữ rất to).
  const heading = c.case_number ? `${domain.label} số ${c.case_number}` : c.title;
  const listHref = `/dms/${domain.slug}${backQuery}`;
  return (
    <section aria-labelledby="t" className="dms-case">
      {/* Điện thoại dùng dải đầu trang (có nút Menu); máy tính ẩn dải đó và dùng khối tiêu đề bên dưới. */}
      <AdminBanner
        crumb={[
          [domain.label, listHref],
          ['Chi tiết hồ sơ', undefined],
        ]}
        title={heading}
      />
      <div className="dms-case-head">
        <div className="min-w-0 flex-1">
          <Link className="dms-case-back" href={listHref}>
            ‹ {domain.label}
          </Link>
          <h1 id="t">{heading}</h1>
          <p className="dms-case-meta">
            <span
              className="dms-badge"
              data-tone={isDraft ? 'warn' : c.status === 'CANCELLED' || isVoided ? 'danger' : 'ok'}
            >
              {isVoided ? (c.void_note ?? 'Đã hủy') : STATUS[c.status]}
            </span>
            {c.case_number ? <span className="dms-case-name">{c.title}</span> : null}
            <span>{c.document_count} tài liệu</span>
            <span className="dms-badge" data-tone={c.scan_count > 0 ? undefined : 'danger'}>
              {c.scan_count} scan
            </span>
            {docsWithoutScan > 0 && docs.length > 0 ? (
              <span className="dms-badge" data-tone="warn">
                {docsWithoutScan} tài liệu chưa có bản scan
              </span>
            ) : null}
          </p>
        </div>
        {canVoid ? (
          <DmsVoidCase
            caseId={c.id}
            noteText={VOID_NOTE[domain.code] ?? 'Đã hủy'}
            slot={c.book_slot}
          />
        ) : null}
      </div>
      <TabNav
        underline
        label={`Chi tiết hồ sơ ${c.title}`}
        active={tab}
        tabs={[
          ...TABS.filter((t) => t.key !== 'ethv' || showEthv).map((t) => ({
            key: t.key,
            label: t.label,
            href: t.key === 'chung' ? base : `${base}?tab=${t.key}`,
            count: t.key === 'tai-lieu' ? fileCount : undefined,
          })),
        ]}
      />
      {uploadErrors.length > 0 ? (
        <NoticeBar>
          Hồ sơ nháp đã được tạo, nhưng {uploadErrors.length} tệp chưa tải lên được. Hãy tải lại ở
          tab Tài liệu:
          <ul className="m-0 mt-1 list-disc pl-5">
            {uploadErrors.map((m, i) => (
              <li key={`${i}-${m}`}>{m}</li>
            ))}
          </ul>
        </NoticeBar>
      ) : null}
      {isVoided ? (
        <NoticeBar tone="info">
          {c.void_note ?? 'Đã hủy'}. Lý do: {c.void_reason ?? '—'}.{' '}
          {VOID_SLOT_TEXT[c.book_slot ?? ''] ?? VOID_SLOT_TEXT.noted} Hồ sơ không sửa thêm được.
        </NoticeBar>
      ) : null}
      {grant ? <DmsEditGrantPanel grant={grant} isAdmin={isAdmin} mine={myGrant} /> : null}
      {c.status === 'RECORDED' && !canAdminEdit && !isVoided ? (
        <NoticeBar
          lock
          action={
            canRequestGrant ? (
              <DmsEditGrantRequest caseId={c.id} />
            ) : (
              <Link href={`${base}?tab=lich-su`}>Xem lịch sử</Link>
            )
          }
        >
          Hồ sơ đã ghi sổ: nhân viên chỉ tải thêm scan. Cần sửa hồ sơ: xin Admin cho sửa tạm thời.
          Cần xóa scan: liên hệ Admin.
        </NoticeBar>
      ) : null}
      {c.status === 'CANCELLED' ? (
        <NoticeBar tone="info">Bản nháp đã hủy. Lý do: {c.cancel_reason ?? '—'}.</NoticeBar>
      ) : null}
      {tab === 'chung' && isDraft ? (
        <div className="grid gap-4">
          <p className="rounded-xl bg-[#fdf0d5] px-4 py-2 text-sm text-[#5a3d00]">
            <strong>Bản nháp</strong> · Chưa ghi {book?.code ?? 'sổ'}; sửa tự do cho đến khi bấm
            "Xác nhận lưu chính thức".
          </p>
          <section aria-labelledby="sec-a" className="rounded-2xl bg-surface p-5 shadow-sm">
            <h2 id="sec-a">
              A. Thông tin {domain.label}
              {book ? ` — phục vụ Sổ ${book.code}` : ''}
            </h2>
            {canDraft(permissions, domain.code) &&
            !isVanThu(domain.code) &&
            !(book && book.source === 'case' && hasThvColumn) ? (
              <DmsThvPicker
                caseId={c.id}
                options={thvOptions}
                currentId={c.thv_user_id}
                confirmed={c.thv_confirmed}
              />
            ) : null}
            {assignee ? (
              <DmsThvAssigneePanel
                caseId={c.id}
                assignee={assignee}
                recorded={false}
                isAdmin={isAdmin}
                isMe={isAssignee}
                options={thvOptions}
              />
            ) : null}
            {book && book.source === 'case' && canEditDraft ? (
              <DmsAttributesForm
                url={`/api/dms/cases/${c.id}/draft`}
                columns={inputColumns(book)}
                current={c.attributes}
                fixed={{ title: c.title }}
                legend={`Nội dung vào sổ ${book.code}`}
                domain={domain.code}
                caseNumber={c.case_number}
                thvOptions={
                  hasThvColumn && !isVanThu(domain.code)
                    ? thvOptions.filter((o) => !o.officeId || o.officeId === c.office_id)
                    : undefined
                }
                canAssignThv={canAssignThv(permissions) && c.created_by === session.userId}
                assigneeUserId={assignee?.thvUserId ?? ''}
                caseId={c.id}
              />
            ) : null}
          </section>
          <section aria-labelledby="sec-b" className="rounded-2xl bg-surface p-5 shadow-sm">
            <h2 id="sec-b">B. Tài liệu đính kèm</h2>
            {canUpload ? <DmsMultiUpload caseId={c.id} /> : null}
            {uploadLocked ? (
              <PermissionNotice
                className="mb-3"
                title="Bạn chưa có quyền tải tệp lên"
                needs={[{ permission: ADD_FILES_PERMISSION, to: 'để tải tệp mới lên' }]}
              />
            ) : null}
            {docs.length === 0 ? (
              <p className="muted">Chưa có tài liệu.</p>
            ) : (
              <ul className="m-0 grid list-none gap-2 p-0">
                {docs.map((d) => (
                  <li
                    key={d.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-head px-4 py-3 text-sm"
                  >
                    <span>
                      <strong>{d.title}</strong>
                      <br />
                      <span className="muted">
                        {d.file_count === 0 ? 'Chưa chọn file' : `${d.file_count} tệp · đã chọn`}
                      </span>
                    </span>
                    <Button asChild variant="secondary">
                      <Link className="no-underline" href={`${base}?tab=tai-lieu`}>
                        {canUpload ? 'Tải lên' : 'Xem tệp'}
                      </Link>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {canDraft(permissions, domain.code) ? (
            <section aria-labelledby="sec-c" className="rounded-2xl bg-surface p-5 shadow-sm">
              <h2 id="sec-c">C. Thông tin khác — không vào sổ</h2>
              <p className="mt-2 text-[13px]" data-testid="case-branch">
                <span className="font-semibold">Chi nhánh:</span>{' '}
                {c.branch_name ?? 'Chưa gắn chi nhánh'}
              </p>
              <DmsCaseExtrasForm
                caseId={c.id}
                title={c.title}
                current={c.attributes}
                withPhone={hasPhone}
              />
              {(CONTRACT_CARDS[domain.code] ?? []).map((card) => (
                <DmsAttributesForm
                  key={card.title}
                  url={`/api/dms/cases/${c.id}/draft`}
                  columns={card.cols}
                  current={c.attributes}
                  fixed={{ title: c.title }}
                  legend={card.title}
                />
              ))}
            </section>
          ) : null}
          <DmsDraftActions
            caseId={c.id}
            canRecord={canConfirm(permissions, domain.code)}
            canCancel={canDraft(permissions, domain.code)}
            domain={domain.code}
            problems={recordProblems.map((p) => {
              const col = book?.columns.find((x) => x.key === p.key);
              const name = col ? `Cột ${col.no}: ${col.heading}` : p.key;
              return p.problem === 'bad_date'
                ? `${name}: ngày không có thật (nhập dd/mm/yyyy)`
                : `${name}: còn để trống`;
            })}
          />
        </div>
      ) : null}

      {tab === 'chung' && !isDraft ? (
        <>
          {c.status === 'RECORDED' && !isVoided && !isVanThu(domain.code) ? (
            <DmsThvAssigneePanel
              caseId={c.id}
              assignee={assignee}
              recorded
              isAdmin={isAdmin}
              isMe={isAssignee}
              options={thvOptions.filter((o) => !o.officeId || o.officeId === c.office_id)}
            />
          ) : null}
          <InfoCard title="Thông tin chung" id="info-chung">
            <InfoGrid
              items={[
                ['Số hồ sơ', c.case_number ?? '—'],
                ['Tên hồ sơ', c.title],
                ...(hasPhone ? ([['SĐT khách hàng', c.phone ?? '—']] as const) : []),
                [
                  'Trạng thái',
                  isVoided ? (c.void_note ?? 'Đã hủy') : (STATUS[c.status] ?? c.status),
                ],
                [
                  'Người tạo',
                  creatorName ? (
                    <DmsPersonValue
                      text={creatorName}
                      name={personName(creatorName)}
                      id={c.created_by}
                    />
                  ) : (
                    '—'
                  ),
                ],
                ['Ngày tạo', fmt.format(new Date(c.created_at))],
                ['Ghi sổ', c.recorded_at ? fmt.format(new Date(c.recorded_at)) : '—'],
                ...(c.status === 'CANCELLED'
                  ? ([['Lý do hủy nháp', c.cancel_reason ?? '—']] as const)
                  : []),
              ]}
            />
            {canAdminEdit && (hasPhone || (book && book.source === 'case')) ? (
              <div className="mt-4 flex justify-end">
                <DmsAdminEdit
                  target="case"
                  id={c.id}
                  buttonLabel={`Sửa hồ sơ ${editLabel}`}
                  columns={book && book.source === 'case' ? inputColumns(book) : []}
                  current={c.attributes}
                  currentTitle={c.title}
                  withPhone={hasPhone}
                  domain={domain.code}
                  caseNumber={c.case_number}
                />
              </div>
            ) : null}
          </InfoCard>
          {!isDraft && book && book.source === 'case' ? (
            <InfoCard title={`Nội dung sổ ${book.code}`} id="info-so">
              <InfoGrid
                bookFont
                items={inputColumns(book).map((col) => {
                  const v = String(c.attributes[col.key] ?? '');
                  return [
                    col.heading,
                    col.autoNumber
                      ? withCaseNumber(c.case_number, v)
                      : bookPersonValue(
                          col.key,
                          v,
                          thvOptions.filter((o) => !o.officeId || o.officeId === c.office_id),
                        ),
                  ] as const;
                })}
              />
            </InfoCard>
          ) : null}
        </>
      ) : null}

      {tab === 'ethv' && showEthv ? (
        ethv ? (
          <DmsEthvPanel
            data={ethv}
            declaration={ethvDeclaration}
            userId={session.userId ?? null}
            isAdmin={session.roles.includes('ADMIN')}
          />
        ) : (
          <div className="state" role="alert">
            <h2>Không đọc được dữ liệu khai báo eTHV</h2>
            <p>Tải lại trang sau ít phút. Nếu vẫn lỗi, báo quản trị.</p>
          </div>
        )
      ) : null}

      {tab === 'tai-lieu' ? (
        <DmsDocumentsTab
          caseId={c.id}
          base={base}
          previewId={sp.file}
          highlightQuery={(sp.q ?? '').trim().slice(0, 200) || undefined}
          canUpload={canUpload}
          hiddenFileCount={Math.max(0, fileCount - visibleCount)}
          uploadLocked={uploadLocked}
          canDeleteScan={canDeleteScan}
          groups={docs.map((d, i) => ({
            id: d.id,
            title: d.title,
            kind: d.kind,
            isOfficial: d.is_official,
            files: filesByDoc[i]!,
            adminEdit:
              canAdminEdit && book && book.source === 'document' && d.kind !== OTHER_KIND ? (
                <DmsAdminEdit
                  target="document"
                  id={d.id}
                  columns={inputColumns(book)}
                  current={d.attributes}
                  buttonLabel={`Sửa thông tin ${editLabel}`}
                  domain={domain.code}
                  caseNumber={c.case_number}
                />
              ) : undefined,
          }))}
        />
      ) : null}

      {tab === 'lich-su' ? (
        <>
          <section aria-labelledby="rev-title" className="grid gap-3">
            <h2
              id="rev-title"
              className="m-0 font-[family-name:var(--font)] text-base font-semibold"
            >
              Thay đổi nội dung
            </h2>
            {revisions.length <= 1 ? (
              <p className="muted">Hồ sơ chưa có bản sửa nào.</p>
            ) : (
              revisions.slice(1).map((r, i) => {
                const prev = revisions[i]!;
                const changes = diffRevision(prev, r);
                return (
                  <article key={r.rev} className="rounded-2xl bg-surface p-5 shadow-sm">
                    <h3>
                      So sánh phiên bản v{prev.rev + 1} → v{r.rev + 1}
                    </h3>
                    <p className="muted text-sm">
                      {fmt.format(new Date(r.created_at))} ·{' '}
                      {r.created_by_name ? (
                        <StaffName name={r.created_by_name} id={r.created_by} />
                      ) : (
                        '—'
                      )}{' '}
                      · Lý do: {r.reason ?? '—'}
                    </p>
                    {changes.length === 0 ? (
                      <p className="muted">
                        Không có trường dữ liệu nào thay đổi (chỉ thêm bản scan).
                      </p>
                    ) : (
                      changes.map((ch) => {
                        const label =
                          ch.key === 'title'
                            ? 'Tiêu đề'
                            : (headingOf.get(ch.key)?.replace(/\s*\(.*?\)/g, '') ?? ch.key);
                        return (
                          <div key={ch.key} className="mt-2 grid gap-2 sm:grid-cols-2">
                            <p className="rounded-lg bg-[#fde8e5] px-3 py-2 text-sm">
                              Trước (v{prev.rev + 1}): {label}: {ch.before || '—'}
                            </p>
                            <p className="rounded-lg bg-[#dff3e6] px-3 py-2 text-sm">
                              Sau (v{r.rev + 1}): {label}: {ch.after || '—'}
                            </p>
                          </div>
                        );
                      })
                    )}
                  </article>
                );
              })
            )}
          </section>
          <section aria-labelledby="hist-title" className="mt-6 mb-5 grid gap-3">
            <h2
              id="hist-title"
              className="m-0 font-[family-name:var(--font)] text-base font-semibold"
            >
              Lịch sử hồ sơ
            </h2>
            <CaseHistoryTable
              rows={history.rows}
              total={history.total}
              page={historyPage}
              creatorName={creatorName}
              creatorId={c.created_by}
              pageHref={(n) => `${base}?tab=lich-su${n > 1 ? `&hp=${n}` : ''}`}
            />
          </section>
        </>
      ) : null}

      {tab === 'so' ? (
        <p>
          {bookCode ? (
            <>
              Sổ {bookCode} năm {recordedYear ?? '—'}:{' '}
              {stt.length > 0 ? `STT ${stt.join(', ')}` : 'chưa có STT (hồ sơ chưa ghi sổ)'}.{' '}
              <Link href={`/dms/so/${bookCode.toLowerCase()}`}>Xem trước và xuất {bookCode}</Link>
            </>
          ) : 'bookSlug' in domain ? (
            <Link href={`/dms/so/${domain.bookSlug}`}>Xem trước và xuất sổ {domain.label}</Link>
          ) : null}
        </p>
      ) : null}
    </section>
  );
}
