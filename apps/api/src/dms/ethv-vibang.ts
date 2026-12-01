/**
 * Chuẩn hóa và kiểm tra dữ liệu một hồ sơ Vi bằng (S-02) theo đúng 5 ô bắt buộc của form "Khai báo Vi bằng" trên eTHV Portal.
 * Hàm thuần (không DB, không Nest) để API, giao diện và về sau tiện ích trình duyệt dùng chung một bộ luật.
 *
 * Nguyên tắc: không đoán và không sửa nội dung pháp lý. Thiếu hoặc sai thì trả lỗi cụ thể, người dùng tự xử lý (sửa theo quy trình
 * yêu cầu sửa đổi). Chỉ làm những biến đổi không đổi nghĩa: bỏ số 0 đầu của phần số vi bằng, đưa ngày về DD/MM/YYYY, đưa xuống dòng về
 * một kiểu và bỏ khoảng trắng hai đầu.
 *
 * Các ràng buộc của eTHV lấy từ ảnh form khách gửi 01/12/2026 (chưa thử trên trang thật): số dạng "Số/(năm)/VB-THV" (ví dụ
 * 45/2026/VB-THV), ngày DD/MM/YYYY, nội dung sự kiện tối đa 1000 ký tự.
 */

export const ETHV_NOTE_MAX = 1000;
/** Từ mức này trở lên chỉ cảnh báo "sát giới hạn" (cách đếm của eTHV chưa được xác nhận). */
export const ETHV_NOTE_WARN = 950;

export type EthvIssueCode =
  | 'NOT_RECORDED'
  | 'VOIDED'
  | 'NUMBER_MISSING'
  | 'NUMBER_FORMAT'
  | 'DATE_MISSING'
  | 'DATE_INVALID'
  | 'DATE_AMBIGUOUS'
  | 'DATE_EXTRA_TEXT'
  | 'DATE_FUTURE'
  | 'YEAR_MISMATCH'
  | 'THV_MISSING'
  | 'THV_NOT_ACTIVE'
  | 'THV_OUTSIDE_PERIOD'
  | 'CONTENT_MISSING'
  | 'CONTENT_TOO_LONG'
  | 'CONTENT_NEAR_LIMIT'
  | 'SCAN_MISSING';

export interface EthvIssue {
  readonly code: EthvIssueCode;
  readonly severity: 'error' | 'warning';
  /** Ô eTHV liên quan (khớp tên khóa trong `EthvVibangFields`), nếu có. */
  readonly field: keyof EthvVibangFields | null;
  /** Mô tả tiếng Việt cho người dùng. */
  readonly message: string;
}

/** Năm ô bắt buộc của form Vi bằng trên eTHV (ô "Văn phòng lập vi bằng" do eTHV tự điền nên không có ở đây). */
export interface EthvVibangFields {
  /** Dạng "37/2026/VB-THV" (đã bỏ số 0 đầu). */
  readonly soVibang: string;
  /** DD/MM/YYYY. */
  readonly ngayLap: string;
  readonly thvHoTen: string;
  readonly thvSoThe: string;
  /** Thông tin sự kiện/hành vi yêu cầu lập vi bằng (đã chuẩn hóa xuống dòng). */
  readonly thongTinSuKien: string;
}

export interface EthvThvCard {
  readonly fullName: string;
  readonly cardNo: string;
  /** `ACTIVE` | `SUSPENDED` (bảng `of_thv_cards`). */
  readonly status: string;
  /** ISO yyyy-mm-dd hoặc null. */
  readonly effectiveFrom: string | null;
  readonly effectiveTo: string | null;
}

export interface EthvVibangInput {
  /** Trạng thái hồ sơ: chỉ hồ sơ đã ghi sổ mới xuất được. */
  readonly status: string;
  readonly voided: boolean;
  /** Số hồ sơ tự cấp, ví dụ "037/2026/VB-THV". */
  readonly caseNumber: string | null;
  /** Ô "số, ngày, tháng, năm" người nhập điền (thuộc tính `so_ngay_vi_bang`). */
  readonly dateText: string | null;
  /** Ô "nội dung yêu cầu lập vi bằng" (thuộc tính `noi_dung_yeu_cau`). */
  readonly content: string | null;
  readonly thv: EthvThvCard | null;
  /** Hồ sơ đã có bản scan cuối chưa (chỉ để cảnh báo, eTHV chưa rõ có bắt buộc tệp). */
  readonly hasScan: boolean;
  /** Ngày hiện tại dạng ISO yyyy-mm-dd (truyền vào để kiểm thử được). */
  readonly today: string;
}

export interface EthvVibangResult {
  readonly fields: EthvVibangFields;
  readonly issues: readonly EthvIssue[];
  /** Không có lỗi (cảnh báo thì vẫn sẵn sàng). */
  readonly ready: boolean;
  /** Số ký tự của nội dung theo cách đếm của ô nhập trình duyệt (đơn vị UTF-16, xuống dòng = 1). */
  readonly contentLength: number;
}

const CASE_NUMBER_RE = /^(\d{1,})\/(\d{4})\/VB-THV$/;

/** "037/2026/VB-THV" -> "37/2026/VB-THV". Trả null nếu không đúng dạng. */
export function ethvVibangNumber(
  caseNumber: string | null | undefined,
): { value: string; year: number } | null {
  const m = CASE_NUMBER_RE.exec((caseNumber ?? '').trim());
  if (!m) return null;
  const seq = Number(m[1]);
  if (!Number.isSafeInteger(seq) || seq < 1) return null;
  return { value: `${seq}/${m[2]}/VB-THV`, year: Number(m[2]) };
}

const DATE_TOKEN =
  /(?<!\d)(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{4})(?!\d)|(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)|(?<!\d)ng[àa]y\s+(\d{1,2})\s+th[áa]ng\s+(\d{1,2})\s+n[ăa]m\s+(\d{4})(?!\d)/giu;

const pad = (n: number, w: number) => String(n).padStart(w, '0');

function isRealDate(y: number, mo: number, d: number): boolean {
  if (y < 1900 || y > 2200 || mo < 1 || mo > 12 || d < 1) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export type EthvDateParse =
  | {
      readonly kind: 'ok';
      readonly ddmmyyyy: string;
      readonly iso: string;
      readonly extraText: boolean;
    }
  | { readonly kind: 'missing' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'ambiguous' };

/**
 * Rút MỘT ngày hợp lệ từ chữ người nhập (có thể kèm chữ "ngày", số hồ sơ nhập tay kiểu cũ...). Không có ngày: `missing`; có ngày
 * không hợp lệ (ví dụ 31/02): `invalid`; nhiều ngày: `ambiguous`. Không bao giờ đoán.
 */
export function parseEthvDate(text: string | null | undefined): EthvDateParse {
  const s = (text ?? '').trim();
  if (s === '') return { kind: 'missing' };
  const hits: Array<{ y: number; mo: number; d: number; raw: string }> = [];
  for (const m of s.matchAll(DATE_TOKEN)) {
    if (m[1] !== undefined) hits.push({ d: +m[1], mo: +m[2]!, y: +m[3]!, raw: m[0] });
    else if (m[4] !== undefined) hits.push({ y: +m[4], mo: +m[5]!, d: +m[6]!, raw: m[0] });
    else hits.push({ d: +m[7]!, mo: +m[8]!, y: +m[9]!, raw: m[0] });
  }
  if (hits.length === 0) return { kind: 'missing' };
  if (hits.length > 1) return { kind: 'ambiguous' };
  const h = hits[0]!;
  if (!isRealDate(h.y, h.mo, h.d)) return { kind: 'invalid' };
  const rest = s
    .replace(h.raw, '')
    .replace(/ng[àa]y/giu, '')
    .replace(/[\s,.;:()-]/g, '');
  return {
    kind: 'ok',
    ddmmyyyy: `${pad(h.d, 2)}/${pad(h.mo, 2)}/${h.y}`,
    iso: `${h.y}-${pad(h.mo, 2)}-${pad(h.d, 2)}`,
    extraText: rest !== '',
  };
}

/** Xuống dòng về LF, NFC, bỏ khoảng trắng hai đầu. Không đổi nội dung chữ. */
export function normalizeEthvContent(text: string | null | undefined): string {
  return (text ?? '').replace(/\r\n?/g, '\n').normalize('NFC').trim();
}

const issue = (
  code: EthvIssueCode,
  severity: EthvIssue['severity'],
  field: EthvIssue['field'],
  message: string,
): EthvIssue => ({ code, severity, field, message });

export function buildEthvVibang(input: EthvVibangInput): EthvVibangResult {
  const issues: EthvIssue[] = [];

  if (input.status !== 'RECORDED')
    issues.push(
      issue('NOT_RECORDED', 'error', null, 'Hồ sơ chưa ghi sổ nên chưa đẩy sang eTHV được.'),
    );
  if (input.voided)
    issues.push(issue('VOIDED', 'error', null, 'Hồ sơ đã bị hủy, không đẩy sang eTHV.'));

  // Số vi bằng
  const num = ethvVibangNumber(input.caseNumber);
  let soVibang = '';
  if (!(input.caseNumber ?? '').trim())
    issues.push(issue('NUMBER_MISSING', 'error', 'soVibang', 'Hồ sơ chưa có số vi bằng.'));
  else if (!num)
    issues.push(
      issue(
        'NUMBER_FORMAT',
        'error',
        'soVibang',
        `Số "${(input.caseNumber ?? '').trim()}" không đúng dạng Số/năm/VB-THV của eTHV.`,
      ),
    );
  else soVibang = num.value;

  // Ngày lập
  const date = parseEthvDate(input.dateText);
  let ngayLap = '';
  if (date.kind === 'missing')
    issues.push(issue('DATE_MISSING', 'error', 'ngayLap', 'Hồ sơ chưa có ngày lập vi bằng.'));
  else if (date.kind === 'invalid')
    issues.push(
      issue('DATE_INVALID', 'error', 'ngayLap', 'Ngày lập vi bằng không phải ngày hợp lệ.'),
    );
  else if (date.kind === 'ambiguous')
    issues.push(
      issue(
        'DATE_AMBIGUOUS',
        'error',
        'ngayLap',
        'Ô ngày có nhiều hơn một ngày, không biết ngày nào là ngày lập vi bằng.',
      ),
    );
  else {
    ngayLap = date.ddmmyyyy;
    if (date.extraText)
      issues.push(
        issue(
          'DATE_EXTRA_TEXT',
          'warning',
          'ngayLap',
          'Ô ngày có thêm chữ ngoài ngày; đã lấy ngày ' + ngayLap + ', hãy kiểm tra.',
        ),
      );
    if (date.iso > input.today)
      issues.push(
        issue('DATE_FUTURE', 'warning', 'ngayLap', 'Ngày lập vi bằng nằm sau ngày hôm nay.'),
      );
    if (num && Number(date.iso.slice(0, 4)) !== num.year)
      issues.push(
        issue(
          'YEAR_MISMATCH',
          'warning',
          'soVibang',
          `Năm trong số vi bằng (${num.year}) khác năm của ngày lập (${date.iso.slice(0, 4)}).`,
        ),
      );
  }

  // Thừa hành viên
  let thvHoTen = '';
  let thvSoThe = '';
  if (!input.thv)
    issues.push(
      issue(
        'THV_MISSING',
        'error',
        'thvHoTen',
        'Hồ sơ chưa ghi Thừa hành viên (họ tên, số thẻ) trong danh sách thẻ của văn phòng.',
      ),
    );
  else {
    thvHoTen = input.thv.fullName.trim();
    thvSoThe = input.thv.cardNo.trim();
    if (input.thv.status !== 'ACTIVE')
      issues.push(
        issue('THV_NOT_ACTIVE', 'warning', 'thvHoTen', 'Thẻ Thừa hành viên đang ngừng hiệu lực.'),
      );
    if (date.kind === 'ok') {
      const { effectiveFrom: from, effectiveTo: to } = input.thv;
      if ((from && date.iso < from) || (to && date.iso > to))
        issues.push(
          issue(
            'THV_OUTSIDE_PERIOD',
            'warning',
            'thvHoTen',
            'Ngày lập vi bằng nằm ngoài thời gian hiệu lực của thẻ Thừa hành viên.',
          ),
        );
    }
  }

  // Nội dung sự kiện
  const thongTinSuKien = normalizeEthvContent(input.content);
  const contentLength = thongTinSuKien.length;
  if (thongTinSuKien === '')
    issues.push(
      issue(
        'CONTENT_MISSING',
        'error',
        'thongTinSuKien',
        'Hồ sơ chưa có nội dung yêu cầu lập vi bằng.',
      ),
    );
  else if (contentLength > ETHV_NOTE_MAX)
    issues.push(
      issue(
        'CONTENT_TOO_LONG',
        'error',
        'thongTinSuKien',
        `Nội dung dài ${contentLength} ký tự, eTHV chỉ nhận tối đa ${ETHV_NOTE_MAX} (thừa ${contentLength - ETHV_NOTE_MAX}). Không tự cắt; cần rút gọn theo quy trình sửa đổi.`,
      ),
    );
  else if (contentLength >= ETHV_NOTE_WARN)
    issues.push(
      issue(
        'CONTENT_NEAR_LIMIT',
        'warning',
        'thongTinSuKien',
        `Nội dung dài ${contentLength}/${ETHV_NOTE_MAX} ký tự, sát giới hạn của eTHV.`,
      ),
    );

  if (!input.hasScan)
    issues.push(
      issue('SCAN_MISSING', 'warning', null, 'Hồ sơ chưa có bản scan để đính kèm trên eTHV.'),
    );

  return {
    fields: { soVibang, ngayLap, thvHoTen, thvSoThe, thongTinSuKien },
    issues,
    ready: !issues.some((i) => i.severity === 'error'),
    contentLength,
  };
}
