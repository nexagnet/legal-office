import { getJson } from './case-api';
import { permissionLabel } from './permission-model';

/** Nhóm lọc của Lịch sử hoạt động; khớp tham số `group` của `GET /dms/activity`. */
export type ActivityGroup =
  | 'case'
  | 'document'
  | 'file'
  | 'submission'
  | 'permission'
  | 'export'
  | 'edit'
  | 'legacy'
  | 'ethv';

export const ACTIVITY_GROUPS: readonly (readonly [ActivityGroup, string])[] = [
  ['case', 'Hồ sơ'],
  ['document', 'Tài liệu'],
  ['file', 'Tệp & scan'],
  ['submission', 'Trình / Duyệt'],
  ['permission', 'Phân quyền'],
  ['export', 'Xuất dữ liệu'],
  ['edit', 'Sửa đổi'],
  ['legacy', 'Tài liệu cũ'],
  ['ethv', 'eTHV'],
];

export const isActivityGroup = (v: string | undefined): v is ActivityGroup =>
  ACTIVITY_GROUPS.some(([k]) => k === v);

export interface ActivityRow {
  readonly id: number | string;
  readonly at: string;
  readonly actor_id: string;
  /** Tên hiển thị của người làm; null với tài khoản hệ thống (dọn scan tự động). */
  readonly actor_label: string | null;
  readonly action: string;
  readonly target_type: string;
  readonly target_id: string;
  readonly detail: Record<string, unknown>;
  readonly case_id: string | null;
  readonly case_number: string | null;
  readonly case_title: string | null;
  readonly domain: string | null;
  readonly submission_id: string | null;
  readonly submission_title: string | null;
  /** Tên đối tượng không phải hồ sơ: tài khoản, nhóm quyền, chi nhánh, yêu cầu đổi quyền, đợt hoặc tệp tài liệu cũ. */
  readonly target_label?: string | null;
}

export interface ActivityList {
  readonly rows: readonly ActivityRow[];
  readonly total: number;
}

/** Một việc đã làm trên một hồ sơ (kể cả tài liệu và tệp của nó). */
export type CaseHistoryRow = Pick<
  ActivityRow,
  'id' | 'at' | 'actor_id' | 'actor_label' | 'action' | 'target_type' | 'target_id' | 'detail'
>;

/** Số dòng mỗi trang của tab Lịch sử hồ sơ. */
export const CASE_HISTORY_PAGE_SIZE = 50;

/** Lịch sử của MỘT hồ sơ (kể cả bản trình của nó), một trang: ai xem được hồ sơ thì xem được. Lỗi thì trả rỗng, không chặn trang. */
export async function loadCaseHistory(
  cookie: string | null,
  caseId: string,
  page = 1,
): Promise<{ readonly rows: readonly CaseHistoryRow[]; readonly total: number }> {
  const q = new URLSearchParams({
    limit: String(CASE_HISTORY_PAGE_SIZE),
    offset: String((Math.max(1, Math.floor(page)) - 1) * CASE_HISTORY_PAGE_SIZE),
  });
  const body = await getJson<{ rows: CaseHistoryRow[]; total?: number }>(
    `/dms/cases/${encodeURIComponent(caseId)}/history?${q}`,
    cookie,
  );
  if (body === 'error' || body === 404) return { rows: [], total: 0 };
  return { rows: body.rows, total: body.total ?? body.rows.length };
}

/** Lịch sử hoạt động của văn phòng. Chỉ Admin có dữ liệu; người khác nhận danh sách rỗng từ máy chủ. */
export function loadActivity(
  cookie: string | null,
  p: {
    readonly officeId: string;
    readonly group?: ActivityGroup;
    readonly q?: string;
    readonly limit?: number;
    readonly offset?: number;
  },
): Promise<ActivityList | 404 | 'error'> {
  const q = new URLSearchParams({
    officeId: p.officeId,
    limit: String(p.limit ?? 50),
    offset: String(p.offset ?? 0),
  });
  if (p.group) q.set('group', p.group);
  if (p.q?.trim()) q.set('q', p.q.trim().slice(0, 200));
  return getJson<ActivityList>(`/dms/activity?${q}`, cookie);
}

const ACTION_LABEL: Readonly<Record<string, string>> = {
  'dms.case.create_draft': 'Tạo nháp hồ sơ',
  'dms.case.update_draft': 'Sửa nháp hồ sơ',
  'dms.case.cancel_draft': 'Hủy nháp hồ sơ',
  'dms.case.void': 'Admin xóa hồ sơ đã ghi sổ',
  'dms.edit_grant.request': 'Xin quyền sửa tạm thời',
  'dms.edit_grant.decide': 'Admin duyệt hoặc từ chối quyền sửa tạm thời',
  'dms.edit_grant.end': 'Kết thúc hoặc thu hồi quyền sửa tạm thời',
  'dms.case.record': 'Xác nhận lưu chính thức (cấp số hồ sơ)',
  'dms.case.set_returned': 'Đổi ô "Đã trả kết quả"',
  'dms.case.set_branch': 'Gán chi nhánh cho hồ sơ',
  'dms.case.set_thv': 'Ghi tên thừa hành viên',
  'dms.case.admin_edit': 'Admin sửa hồ sơ đã ghi sổ',
  'dms.thv.confirm': 'Thừa hành viên xác nhận',
  'dms.thv.assign': 'Gắn hoặc đổi THV phụ trách hồ sơ',
  'dms.thv.assign_decide': 'Admin duyệt hoặc từ chối cấp quyền THV phụ trách',
  'dms.thv.assign_bulk': 'Admin gán THV phụ trách hàng loạt',
  'dms.thv.assign_mode': 'Đổi công tắc cấp quyền THV (Tự động / Cấp tay)',
  'dms.document.add': 'Thêm tài liệu',
  'dms.document.update_draft': 'Sửa nháp tài liệu',
  'dms.document.admin_edit': 'Admin sửa tài liệu đã ghi sổ',
  'dms.file.attach': 'Tải tệp lên',
  'dms.file.download': 'Tải tệp về',
  'dms.ocr.retry': 'Thử lại OCR tệp',
  'dms.book.export': 'Xuất sổ (CSV/PDF/Word)',
  'dms.case.export': 'Xuất Excel danh sách hồ sơ',
  'dms.legacy.register': 'Tải tài liệu cũ lên',
  'dms.audit.export': 'Xuất nhật ký hoạt động',
  'dms.number.import': 'Nhập số từ sổ cũ',
  'dms.amendment.approve': 'Duyệt yêu cầu sửa đổi',
  'dms.scan.delete': 'Xóa file scan',
  'dms.scan.download_deleted': 'Tải scan đã xóa',
  'dms.scan.purge': 'Dọn scan hết hạn 30 ngày (tự động)',
  'dms.submission.create': 'Gửi bản trình',
  'dms.submission.add_files': 'Thêm scan vào bản trình',
  'dms.submission.decide': 'Duyệt / từ chối bản trình',
  'dms.submission.download': 'Tải scan của bản trình',
  'dms.permission.propose': 'Đề xuất đổi quyền',
  'dms.permission.review': 'Duyệt đề xuất đổi quyền',
  'dms.permission.apply': 'Áp dụng đổi quyền',
  'dms.permission.override': 'Đặt quyền riêng cho tài khoản',
  'dms.group.create': 'Tạo nhóm quyền',
  'dms.group.delete': 'Xóa nhóm quyền',
  'ad.member.create': 'Tạo tài khoản',
  'ad.member.add': 'Thêm thành viên vào văn phòng',
  'ad.member.rename': 'Đổi tên thành viên',
  'ad.member.suspend': 'Tạm khóa tài khoản',
  'ad.member.reactivate': 'Mở lại tài khoản',
  'ad.member.offboard': 'Xóa tài khoản (nghỉ việc)',
  'ad.member.restore': 'Khôi phục tài khoản',
  'ad.branch.create': 'Tạo chi nhánh',
  'ad.branch.rename': 'Đổi tên chi nhánh',
  'ad.branch.deactivate': 'Ngưng chi nhánh',
  'ad.branch.reopen': 'Mở lại chi nhánh',
  'ad.case.assign_branch': 'Gán chi nhánh cho hồ sơ',
  'ad.thv_card.save': 'Lưu thẻ thừa hành viên',
  'ad.thv_card.suspend': 'Tạm đình chỉ thẻ thừa hành viên',
  'ad.login_link.set': 'Bật/tắt đăng nhập bằng link email',
  'auth.set_cccd': 'Đặt số CCCD cho tài khoản',
  'auth.set_password': 'Đặt lại mật khẩu cho tài khoản',
  'of.settings.set': 'Sửa cài đặt văn phòng',
  'of.mail_settings.set': 'Sửa email gửi thư',
  'of.calendar.holiday.add': 'Thêm ngày nghỉ',
  'of.calendar.holiday.remove': 'Bỏ ngày nghỉ',
  'of.calendar.weekdays': 'Sửa ngày làm việc trong tuần',
  'of.personnel.save': 'Lưu hồ sơ lao động',
  'dms.group.copy': 'Sao chép nhóm quyền',
  'dms.group.set_status': 'Đổi trạng thái nhóm quyền',
  'dms.amendment.propose': 'Gửi yêu cầu sửa đổi (luồng cũ)',
  'dms.amendment.review': 'Duyệt yêu cầu sửa đổi (luồng cũ)',
  'dms.amendment.apply': 'Áp dụng yêu cầu sửa đổi (luồng cũ)',
  'dms.amendment.evidence': 'Đính kèm văn bản cho yêu cầu sửa đổi',
  'dms.amendment.window': 'Đặt thời hạn của quyền sửa tạm thời',
  'dms.admin.bootstrap': 'Tạo nhóm Admin đầu tiên của văn phòng',
  'dms.legacy.batch_open': 'Mở đợt tải tài liệu cũ',
  'dms.legacy.batch_close': 'Đóng đợt tải tài liệu cũ',
  'dms.legacy.open': 'Mở xem tài liệu cũ',
  'dms.ethv.ticket_issue': 'Cấp phiếu khai báo eTHV',
  'dms.ethv.begin': 'Bắt đầu khai báo eTHV',
  'dms.ethv.complete': 'Hoàn tất khai báo eTHV',
  'dms.ethv.reopen': 'Mở lại khai báo eTHV',
  'dms.ethv.batch_create': 'Tạo lô khai báo eTHV',
  'dms.ethv.batch_control': 'Điều khiển lô khai báo eTHV',
  'dms.ethv.batch_switch': 'Bật/tắt khai báo eTHV theo lô',
  'ad.branch_access.grant': 'Cấp quyền theo chi nhánh cho tài khoản',
  'ad.branch_access.revoke': 'Thu hồi quyền theo chi nhánh của tài khoản',
};

export const actionLabel = (action: string): string => ACTION_LABEL[action] ?? action;

const STATUS: Readonly<Record<string, string>> = {
  APPROVED: 'Đã duyệt',
  REJECTED: 'Từ chối',
};

const FILTER_LABEL: Readonly<Record<string, string>> = {
  keyword: 'từ khóa',
  fa: 'lọc nghiệp vụ 1',
  fb: 'lọc nghiệp vụ 2',
  cols: 'lọc theo cột',
  thv: 'thừa hành viên',
  branch: 'chi nhánh',
  creator: 'người tạo',
  scan: 'tình trạng scan',
  status: 'trạng thái',
};
const FLAG_LABEL: Readonly<Record<string, readonly [string, string]>> = {
  open: ['việc còn dở', 'đã xong'],
  returned: ['đã trả kết quả', 'chưa trả kết quả'],
  overdue: ['quá hạn', 'chưa quá hạn'],
};

const WEEKDAY_SHORT = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'CN'] as const;

function weekdaysText(v: unknown): string {
  if (!Array.isArray(v) || v.length === 0) return 'chưa đặt';
  return v.map((n) => WEEKDAY_SHORT[Number(n) - 1] ?? String(n)).join(', ');
}

/** "A → B"; thiếu giá trị cũ thì chỉ "→ B" được viết là "đặt thành B". */
function fromTo(from: unknown, to: unknown): string {
  const t = typeof to === 'string' ? to : '';
  const f = typeof from === 'string' ? from : '';
  if (!t) return '';
  return f ? `${f} → ${t}` : `đặt thành ${t}`;
}

const SETTING_LABEL: Readonly<Record<string, string>> = {
  legal_name: 'Tên pháp lý',
  display_name: 'Tên hiển thị',
};

function settingsNote(changes: unknown): string {
  if (!changes || typeof changes !== 'object') return '';
  return Object.entries(changes as Record<string, { from?: unknown; to?: unknown }>)
    .map(([k, v]) => `${SETTING_LABEL[k] ?? k}: ${fromTo(v?.from, v?.to)}`)
    .join('; ');
}

const REQUEST_KIND: Readonly<Record<string, string>> = {
  GRANT: 'Cấp quyền cho nhóm',
  REVOKE: 'Thu quyền của nhóm',
  ADD_MEMBER: 'Thêm thành viên vào nhóm',
  REMOVE_MEMBER: 'Bỏ thành viên khỏi nhóm',
};
const STATUS_GROUP: Readonly<Record<string, string>> = {
  ACTIVE: 'Dùng lại',
  RETIRED: 'Ngừng dùng',
};
const BATCH_ACTION: Readonly<Record<string, string>> = {
  PAUSE: 'Tạm dừng',
  RESUME: 'Tiếp tục',
  STOP: 'Dừng hẳn',
  REVIEW: 'Chuyển sang rà soát',
};

/** Một dòng chi tiết; `items` là danh sách dài (quyền...) để giao diện rút gọn kèm nút "xem thêm". */
export interface NoteLine {
  readonly text: string;
  readonly items?: readonly string[];
}

/** "GRANT:vibang.read.all" -> { effect: 'GRANT', label: tên tiếng Việt của quyền }; không có tiền tố thì coi là cấp. */
function effectOf(v: unknown): { effect: 'GRANT' | 'REVOKE'; label: string } | null {
  if (typeof v !== 'string' || !v) return null;
  const m = /^(GRANT|REVOKE):(.+)$/.exec(v);
  return m
    ? { effect: m[1] as 'GRANT' | 'REVOKE', label: permissionLabel(m[2]!) }
    : { effect: 'GRANT', label: permissionLabel(v) };
}

function overrideLines(d: Record<string, unknown>): NoteLine[] {
  const pick = (v: unknown, effect: 'GRANT' | 'REVOKE') =>
    (Array.isArray(v) ? v : []).flatMap((x) => {
      const e = effectOf(x);
      return e && e.effect === effect ? [e.label] : [];
    });
  const lines: NoteLine[] = [];
  const add = (label: string, items: readonly string[]) => {
    if (items.length > 0) lines.push({ text: `${label} (${items.length})`, items });
  };
  add('Cấp thêm quyền riêng', pick(d.added, 'GRANT'));
  add('Thu bớt quyền', pick(d.added, 'REVOKE'));
  add('Bỏ quyền đã cấp riêng', pick(d.ended, 'GRANT'));
  add('Bỏ quyền đã thu riêng', pick(d.ended, 'REVOKE'));
  if (typeof d.reason === 'string' && d.reason) lines.push({ text: `Lý do: ${d.reason}` });
  return lines;
}

const flatten = (lines: readonly NoteLine[]): string =>
  lines.map((l) => (l.items ? `${l.text}: ${l.items.join(', ')}` : l.text)).join(' · ');

/** Chi tiết của một dòng dưới dạng các dòng ngắn (danh sách dài tách ra thành `items`). Rỗng nếu không có gì để nói. */
export function activityDetail(row: Pick<ActivityRow, 'action' | 'detail'>): NoteLine[] {
  if (row.action === 'dms.permission.override') return overrideLines(row.detail);
  const note = activityNote(row);
  return note ? [{ text: note }] : [];
}

/** "S-02 · 42 dòng · lọc: năm 2026, từ khóa". Chỉ ghi tên bộ lọc đã dùng; nhật ký không lưu từ khóa. */
function exportNote(d: Record<string, unknown>): string {
  const parts: string[] = [];
  if (typeof d.book === 'string') parts.push(d.book);
  if (typeof d.year === 'number') parts.push(`năm ${d.year}`);
  if (typeof d.format === 'string' && d.format !== 'xlsx')
    parts.push(d.format === 'docx' ? 'Word' : d.format.toUpperCase());
  if (typeof d.rows === 'number') parts.push(`${d.rows} dòng`);
  const f = d.filters;
  if (f && typeof f === 'object') {
    const used: string[] = [];
    for (const [k, v] of Object.entries(f as Record<string, unknown>)) {
      if (k === 'year') used.push(`năm ${String(v)}`);
      else if (k === 'from' || k === 'to') continue;
      else if (FLAG_LABEL[k] && typeof v === 'boolean') used.push(FLAG_LABEL[k]![v ? 0 : 1]);
      else if (FILTER_LABEL[k]) used.push(FILTER_LABEL[k]!);
    }
    const flt = f as { from?: unknown; to?: unknown };
    if (typeof flt.from === 'string' || typeof flt.to === 'string')
      used.push(`ngày ${String(flt.from ?? '…')} → ${String(flt.to ?? '…')}`);
    if (used.length > 0) parts.push(`lọc: ${used.join(', ')}`);
  }
  return parts.join(' · ');
}

function sizeNote(size: unknown): string {
  if (typeof size !== 'number') return '';
  if (size >= 1024 * 1024) return ` (${(size / 1024 / 1024).toFixed(1)} MB)`;
  return ` (${Math.max(1, Math.round(size / 1024))} KB)`;
}

/** Chi tiết ngắn của một dòng, chỉ từ các trường đã biết của nhật ký (không in nguyên văn jsonb). */
export function activityNote(row: Pick<ActivityRow, 'action' | 'detail'>): string {
  const d = row.detail;
  const str = (k: string) => (typeof d[k] === 'string' ? (d[k] as string) : '');
  switch (row.action) {
    case 'dms.scan.delete':
      return str('label');
    case 'dms.case.set_returned':
      return d.returned === true ? 'Đã trả kết quả' : d.returned === false ? 'Bỏ đánh dấu' : '';
    case 'dms.submission.decide':
      return STATUS[str('status')] ?? '';
    case 'dms.case.record':
      return str('case_number');
    case 'dms.edit_grant.decide':
      return d.approved === true
        ? `Đã duyệt${typeof d.hours === 'number' ? ` ${d.hours} giờ` : ''}`
        : d.approved === false
          ? 'Từ chối'
          : '';
    case 'dms.case.export':
    case 'dms.book.export':
      return exportNote(d);
    case 'ad.member.rename':
    case 'ad.branch.rename':
      return fromTo(d.from, d.to);
    case 'ad.branch.create':
      return str('to') ? `Tên: ${str('to')}` : '';
    case 'ad.branch.deactivate':
    case 'ad.branch.reopen':
      return [str('branch_name'), str('reason')].filter(Boolean).join(' · ');
    case 'ad.member.create': {
      const extra = [
        typeof d.groups === 'number' ? `${d.groups} nhóm quyền` : '',
        typeof d.branches === 'number' && d.branches > 0 ? `${d.branches} chi nhánh` : '',
      ].filter(Boolean);
      return [str('name'), ...extra].filter(Boolean).join(' · ');
    }
    case 'ad.case.assign_branch':
      return `${typeof d.count === 'number' ? d.count : '?'} hồ sơ → ${str('branch_name') || 'chi nhánh'}`;
    case 'dms.case.set_branch':
      return str('branch_name') ? `Chi nhánh: ${str('branch_name')}` : '';
    case 'dms.thv.assign':
    case 'dms.thv.assign_bulk':
    case 'dms.thv.assign_decide':
      return str('reason') || str('note') ? `Lý do: ${str('reason') || str('note')}` : '';
    case 'dms.thv.assign_mode':
      return [d.mode === 'AUTO' ? 'Tự động' : 'Cấp tay', str('reason')].filter(Boolean).join(' · ');
    case 'dms.case.set_thv':
      return d.thv_user_id === null
        ? `Bỏ tên THV${str('from_thv_name') ? ` (trước đó: ${str('from_thv_name')})` : ''}`
        : fromTo(d.from_thv_name, d.thv_name);
    case 'of.settings.set':
      return settingsNote(d.changes);
    case 'of.calendar.weekdays':
      return `Ngày làm việc: ${weekdaysText(d.from)} → ${weekdaysText(d.to)}`;
    case 'of.calendar.holiday.add':
    case 'of.calendar.holiday.remove':
      return [str('day'), str('label')].filter(Boolean).join(' · ');
    case 'dms.legacy.register':
      return str('file_name') ? `${str('file_name')}${sizeNote(d.size)}` : '';
    case 'dms.permission.override':
      return flatten(overrideLines(d));
    case 'dms.permission.propose':
    case 'dms.permission.apply':
      return [
        REQUEST_KIND[str('kind')],
        str('permission') ? permissionLabel(str('permission')) : '',
      ]
        .filter(Boolean)
        .join(' · ');
    case 'dms.permission.review':
      return [
        d.approved === true ? 'Đã duyệt' : d.approved === false ? 'Từ chối' : '',
        REQUEST_KIND[str('kind')],
      ]
        .filter(Boolean)
        .join(' · ');
    case 'ad.member.suspend':
    case 'ad.member.reactivate':
    case 'ad.member.offboard':
    case 'ad.member.restore':
    case 'ad.branch_access.grant':
    case 'ad.branch_access.revoke':
    case 'auth.set_password':
      return str('reason') ? `Lý do: ${str('reason')}` : '';
    case 'dms.group.set_status':
      return [
        STATUS_GROUP[str('status')] ?? str('status'),
        str('reason') ? `Lý do: ${str('reason')}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
    case 'dms.group.create':
    case 'dms.group.delete':
      return str('name');
    case 'dms.ethv.ticket_issue':
    case 'dms.ethv.begin':
      return [
        str('ticket') ? `Phiếu ${str('ticket').slice(0, 8)}` : '',
        d.overdue === true ? 'quá hạn' : '',
      ]
        .filter(Boolean)
        .join(' · ');
    case 'dms.ethv.complete':
      return [str('ethv_code') ? `Mã eTHV ${str('ethv_code')}` : '', str('event')]
        .filter(Boolean)
        .join(' · ');
    case 'dms.ethv.reopen':
      return str('reason') ? `Lý do: ${str('reason')}` : '';
    case 'dms.ethv.batch_create':
      return typeof d.count === 'number' ? `${d.count} hồ sơ` : '';
    case 'dms.ethv.batch_control':
      return [
        BATCH_ACTION[str('action')] ?? str('action'),
        typeof d.items === 'number' ? `${d.items} mục` : '',
        str('reason'),
      ]
        .filter(Boolean)
        .join(' · ');
    case 'dms.ethv.batch_switch':
      return [d.enabled === true ? 'Bật' : d.enabled === false ? 'Tắt' : '', str('reason')]
        .filter(Boolean)
        .join(' · ');
    case 'dms.legacy.batch_open':
      return d.ocr === true ? 'Có đọc chữ (OCR)' : d.ocr === false ? 'Không đọc chữ (OCR)' : '';
    case 'dms.legacy.batch_close':
      return typeof d.files === 'number' ? `${d.files} tệp` : '';
    case 'dms.amendment.window':
      return typeof d.hours === 'number' ? `${d.hours} giờ` : '';
    case 'ad.login_link.set':
      return d.enabled === true ? 'Bật' : d.enabled === false ? 'Tắt' : '';
    case 'ad.thv_card.save':
      return [
        str('decision_no') ? `Quyết định ${str('decision_no')}` : '',
        d.new_scan === true ? 'kèm bản scan mới' : '',
      ]
        .filter(Boolean)
        .join(' · ');
    case 'dms.case.admin_edit':
    case 'dms.document.admin_edit':
      return d.via_edit_grant === true ? 'Sửa bằng quyền sửa tạm thời' : '';
    default:
      return '';
  }
}

/** "phungviet (phungviet@gmail.com)" -> "phungviet"; chỉ có email -> phần trước @. Đầy đủ nằm ở `title` của ô. */
export function shortActor(label: string | null): string {
  if (!label) return 'Hệ thống';
  const name = label.replace(/\s*\([^)]*@[^)]*\)\s*$/, '').trim();
  if (name && !name.includes('@')) return name;
  const at = label.indexOf('@');
  return at > 0 ? label.slice(0, at) : label;
}

export interface HistoryGroup<R> {
  readonly first: R;
  readonly last: R;
  readonly count: number;
}

/** Gộp các dòng LIỀN NHAU (mới nhất trước) cùng người, cùng việc, cùng ghi chú thành một dòng "× n" để khỏi lặp. */
export function collapseHistory<
  R extends {
    readonly action: string;
    readonly actor_label: string | null;
    readonly detail: unknown;
  },
>(rows: readonly R[]): HistoryGroup<R>[] {
  const out: { first: R; last: R; count: number }[] = [];
  for (const r of rows) {
    const g = out[out.length - 1];
    if (
      g &&
      g.last.action === r.action &&
      g.last.actor_label === r.actor_label &&
      activityNote(g.last as never) === activityNote(r as never)
    ) {
      g.last = r;
      g.count += 1;
    } else out.push({ first: r, last: r, count: 1 });
  }
  return out;
}
