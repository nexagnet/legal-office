import { inflateRawSync } from 'node:zlib';
import ExcelJS from 'exceljs';
import { BOOKS } from './books';
import { PHONE_KEY, isValidPhone } from './dms-phone';

/**
 * Nhập hồ sơ Tống đạt từ Excel (phần thuần, không đụng DB). Mỗi dòng Excel = một hồ sơ NHÁP = một dòng sổ S-01 tương lai;
 * STT và số hồ sơ chỉ cấp khi người dùng bấm "Xác nhận lưu chính thức" như hồ sơ tạo tay (hệ thống không tự ghi sổ hộ).
 * Máy chủ đọc tệp (xem trước) rồi kiểm lại toàn bộ lần nữa lúc nhập: dữ liệu client gửi lên không được tin.
 */

/** Trần số dòng một tệp và dung lượng tệp .xlsx (tệp nhập chỉ có chữ, 5 MB là rất rộng). */
export const MAX_IMPORT_ROWS = 1000;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
/** Tổng dung lượng sau khi giải nén tối đa (chặn tệp zip nén bom). */
const MAX_UNZIPPED_BYTES = 30 * 1024 * 1024;
/** Số dòng đầu tìm hàng tiêu đề. */
const HEADER_SCAN_ROWS = 20;
/** Máy chủ nhận tối đa bấy nhiêu dòng cho mỗi lần nhập (giao diện nhập từng lô nhỏ hơn). */
export const MAX_COMMIT_ROWS = 100;

export const TITLE_KEY = '@title';
export const NOTE_KEY = 'note';

export class ImportError extends Error {
  constructor(
    readonly code:
      | 'IMPORT_NOT_XLSX'
      | 'IMPORT_NO_HEADER'
      | 'IMPORT_TOO_MANY_ROWS'
      | 'IMPORT_EMPTY'
      | 'IMPORT_UNZIP_TOO_LARGE',
  ) {
    super(code);
  }
}

interface ImportField {
  /** Khóa thuộc tính (hoặc `@title` cho tên hồ sơ). */
  readonly key: string;
  /** Tiêu đề cột trong tệp mẫu. */
  readonly header: string;
  /** Giải thích ở trang "Hướng dẫn" của tệp mẫu. */
  readonly hint: string;
  /** Có vào sổ S-01 không (mục A) hay chỉ là thông tin khác (mục C, không vào sổ). */
  readonly inBook: boolean;
  readonly maxLength: number;
}

const MAX_TEXT = 2000;

/**
 * Cột của tệp mẫu. Chín cột đầu là cột sổ S-01 (mục A, bỏ STT do hệ thống cấp); ba cột cuối là mục C, không vào sổ.
 * Test đối chiếu danh sách này với `BOOKS['S-01']` để thêm cột sổ mới thì không bị sót.
 */
export const TONGDAT_IMPORT_FIELDS: readonly ImportField[] = [
  {
    key: 'loai_van_ban',
    header: 'Loại văn bản',
    hint: 'Ví dụ: Bản án, Quyết định, Giấy triệu tập.',
    inBook: true,
    maxLength: MAX_TEXT,
  },
  {
    key: 'so_ngay_van_ban',
    header: 'Số, ngày, tháng, năm văn bản cần tống đạt',
    hint: 'Gõ cả số và ngày như trên văn bản, ví dụ: 12A/2026/QĐ-TA ngày 10/10/2026. Không bắt buộc để nhập nháp, nhưng bắt buộc để xác nhận lưu chính thức.',
    inBook: true,
    maxLength: MAX_TEXT,
  },
  {
    key: 'co_quan_toa_an',
    header: 'Cơ quan giao: Tòa án',
    hint: 'Gõ TÊN Tòa án giao văn bản (không đánh dấu ✓). Cần ít nhất một trong ba cột cơ quan để xác nhận lưu chính thức.',
    inBook: true,
    maxLength: MAX_TEXT,
  },
  {
    key: 'co_quan_thads',
    header: 'Cơ quan giao: Cơ quan THADS',
    hint: 'Gõ TÊN cơ quan thi hành án dân sự giao văn bản.',
    inBook: true,
    maxLength: MAX_TEXT,
  },
  {
    key: 'co_quan_kiem_sat',
    header: 'Cơ quan giao: Cơ quan kiểm sát',
    hint: 'Gõ TÊN cơ quan kiểm sát giao văn bản.',
    inBook: true,
    maxLength: MAX_TEXT,
  },
  {
    key: 'ngay_tong_dat',
    header: 'Ngày tống đạt',
    hint: 'Ngày/tháng/năm, ví dụ 15/10/2026. Để trống nếu chưa tống đạt.',
    inBook: true,
    maxLength: MAX_TEXT,
  },
  {
    key: 'hinh_thuc_tong_dat',
    header: 'Hình thức tống đạt đã thực hiện',
    hint: 'Nên dùng: Trực tiếp, Niêm yết, Qua bưu chính, Qua phương tiện điện tử (để bộ lọc gom đúng).',
    inBook: true,
    maxLength: MAX_TEXT,
  },
  {
    key: 'thua_hanh_vien',
    header: 'Thừa hành viên thực hiện (họ tên, số thẻ)',
    hint: 'Họ tên và số thẻ Thừa hành viên.',
    inBook: true,
    maxLength: MAX_TEXT,
  },
  {
    key: 'ghi_chu',
    header: 'Ghi chú',
    hint: 'Ghi chú in trong sổ S-01.',
    inBook: true,
    maxLength: MAX_TEXT,
  },
  {
    key: TITLE_KEY,
    header: 'Tên hồ sơ (không vào sổ)',
    hint: 'Bỏ trống: hệ thống tự đặt tên từ loại văn bản.',
    inBook: false,
    maxLength: 500,
  },
  {
    key: PHONE_KEY,
    header: 'SĐT khách hàng (không vào sổ)',
    hint: 'Số điện thoại 8-15 chữ số.',
    inBook: false,
    maxLength: 40,
  },
  {
    key: NOTE_KEY,
    header: 'Ghi chú khác (không vào sổ)',
    hint: 'Thông tin nội bộ, không in trong sổ.',
    inBook: false,
    maxLength: 1000,
  },
];

const FIELD_BY_KEY = new Map(TONGDAT_IMPORT_FIELDS.map((f) => [f.key, f]));

/** Chữ đã bỏ dấu, thường, gộp khoảng trắng/dấu câu: để nhận ra tiêu đề cột dù gõ khác chút. */
export function normalizeHeader(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Tiêu đề (đã chuẩn hóa) -> khóa. Nhận cả tiêu đề mẫu, tiêu đề cột trong sổ S-01 và chính khóa. */
const HEADER_LOOKUP: ReadonlyMap<string, string> = (() => {
  const m = new Map<string, string>();
  const book = BOOKS['S-01'].columns;
  for (const f of TONGDAT_IMPORT_FIELDS) {
    m.set(normalizeHeader(f.header), f.key);
    m.set(normalizeHeader(f.key.replace(/^@/, '')), f.key);
    const col = book.find((c) => c.key === f.key);
    if (col && !m.has(normalizeHeader(col.heading))) m.set(normalizeHeader(col.heading), f.key);
  }
  return m;
})();

/** Hình thức tống đạt chuẩn (cùng danh sách gợi ý ở form) để bộ lọc gom đúng: "niem yet" -> "Niêm yết". */
const CANONICAL_FORMS = ['Trực tiếp', 'Niêm yết', 'Qua bưu chính', 'Qua phương tiện điện tử'];
const FORM_LOOKUP = new Map(CANONICAL_FORMS.map((v) => [normalizeHeader(v), v]));

const pad = (n: number): string => String(n).padStart(2, '0');

/** dd/mm/yyyy theo UTC (Excel lưu ngày không kèm múi giờ; exceljs trả về nửa đêm UTC). */
function formatDate(d: Date): string {
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}

/** Chữ của một ô, kể cả ô công thức, văn bản định dạng, liên kết, ngày. Ô lỗi (#REF!...) coi như trống. */
export function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : formatDate(v);
  if (typeof v === 'object') {
    if ('richText' in v)
      return v.richText
        .map((r) => r.text)
        .join('')
        .trim();
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
    if ('text' in v) return cellText(v.text as ExcelJS.CellValue);
    return '';
  }
  return String(v).trim();
}

/** Ngày đúng dd/mm/yyyy và có thật (cùng luật `dms_parse_vn_date`); chấp nhận gạch ngang/chấm và trả về dạng chuẩn. */
export function normalizeDate(raw: string): string | null {
  const m = /^\s*(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{4})\s*$/.exec(raw);
  if (!m) return null;
  const d = Number(m[1]);
  const mo = Number(m[2]);
  const y = Number(m[3]);
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d)
    return null;
  return `${pad(d)}/${pad(mo)}/${y}`;
}

export interface ImportRow {
  /** Số dòng trong tệp Excel (để người dùng tìm lại). */
  readonly line: number;
  /** Tên hồ sơ; null thì hệ thống tự đặt. */
  readonly title: string | null;
  readonly attributes: Readonly<Record<string, string>>;
  /** Có lỗi thì dòng này không được nhập. */
  readonly errors: readonly string[];
  /** Cảnh báo: vẫn nhập được bản nháp nhưng phải bổ sung trước khi xác nhận lưu chính thức. */
  readonly warnings: readonly string[];
}

export interface RawImportRow {
  readonly line: number;
  readonly title?: string | null;
  readonly attributes: Readonly<Record<string, string>>;
}

/** Tên hồ sơ tự đặt, cùng cách với form tạo tay: loại văn bản đầu tiên có chữ, không có thì ghi số dòng. */
export function autoTitle(attrs: Readonly<Record<string, string>>, line: number): string {
  const first = [
    'loai_van_ban',
    'so_ngay_van_ban',
    'co_quan_toa_an',
    'co_quan_thads',
    'co_quan_kiem_sat',
  ]
    .map((k) => attrs[k] ?? '')
    .find((v) => v !== '');
  return `Tống đạt · ${first ?? `nhập Excel dòng ${line}`}`.slice(0, 500);
}

/**
 * Kiểm một dòng (dùng cho cả xem trước lẫn lúc nhập thật). Chỉ giữ khóa đã biết; bỏ ô trống; chuẩn hóa ngày và hình thức.
 * Dòng không có ô nào có chữ trả về null (dòng trống, bỏ qua).
 */
export function checkRow(raw: RawImportRow): ImportRow | null {
  const errors: string[] = [];
  const warnings: string[] = [];
  const attributes: Record<string, string> = {};
  let title: string | null = null;
  for (const f of TONGDAT_IMPORT_FIELDS) {
    const v = (f.key === TITLE_KEY ? (raw.title ?? '') : (raw.attributes[f.key] ?? '')).trim();
    if (v === '') continue;
    if (v.length > f.maxLength) {
      errors.push(`${f.header}: quá dài (tối đa ${f.maxLength} ký tự).`);
      continue;
    }
    if (f.key === TITLE_KEY) title = v;
    else attributes[f.key] = v;
  }
  if (title === null && Object.keys(attributes).length === 0) return null;
  if (attributes.ngay_tong_dat) {
    const d = normalizeDate(attributes.ngay_tong_dat);
    if (d) attributes.ngay_tong_dat = d;
    else
      errors.push(
        'Ngày tống đạt phải đúng dạng ngày/tháng/năm và là ngày có thật (ví dụ 15/10/2026).',
      );
  }
  if (attributes.hinh_thuc_tong_dat) {
    const canon = FORM_LOOKUP.get(normalizeHeader(attributes.hinh_thuc_tong_dat));
    if (canon) attributes.hinh_thuc_tong_dat = canon;
  }
  if (attributes[PHONE_KEY] && !isValidPhone(attributes[PHONE_KEY]))
    errors.push('SĐT khách hàng không hợp lệ (8-15 chữ số).');
  const missing: string[] = [];
  if (!attributes.loai_van_ban) missing.push('loại văn bản');
  if (!attributes.so_ngay_van_ban) missing.push('số, ngày văn bản');
  if (!attributes.co_quan_toa_an && !attributes.co_quan_thads && !attributes.co_quan_kiem_sat)
    missing.push('tên cơ quan giao văn bản');
  if (missing.length > 0)
    warnings.push(`Thiếu ${missing.join(', ')}: bổ sung trước khi xác nhận lưu chính thức.`);
  return { line: raw.line, title, attributes, errors, warnings };
}

export interface ParsedImport {
  readonly rows: readonly ImportRow[];
  /** Tiêu đề cột trong tệp được nhận ra (theo thứ tự trong tệp). */
  readonly recognized: readonly string[];
  /** Tiêu đề cột trong tệp không nhận ra: bị bỏ qua. */
  readonly ignored: readonly string[];
}

/** Số mục tối đa trong tệp zip (một sổ Excel bình thường chỉ vài chục). */
const MAX_ZIP_ENTRIES = 300;

/**
 * Chặn "zip bomb" bằng cách GIẢI NÉN THẬT từng mục với trần tổng dung lượng (zlib dừng ngay khi vượt trần, không đợi giải nén xong).
 * Không tin kích thước giải nén do chính tệp khai báo: kẻ gửi tệp có thể khai nhỏ rồi nhét dữ liệu nén rất lớn. Kích thước nén
 * và vị trí mục lấy từ danh bạ trung tâm, cùng nguồn mà thư viện đọc xlsx dùng. Tệp hỏng hoặc khai sai bị từ chối.
 */
export function assertSafeXlsx(buf: Buffer): void {
  const minEocd = 22;
  let eocd = -1;
  for (let i = buf.length - minEocd; i >= Math.max(0, buf.length - minEocd - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ImportError('IMPORT_NOT_XLSX');
  const count = buf.readUInt16LE(eocd + 10);
  if (count > MAX_ZIP_ENTRIES) throw new ImportError('IMPORT_UNZIP_TOO_LARGE');
  let p = buf.readUInt32LE(eocd + 16);
  let budget = MAX_UNZIPPED_BYTES;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50)
      throw new ImportError('IMPORT_NOT_XLSX');
    const method = buf.readUInt16LE(p + 10);
    const compressed = buf.readUInt32LE(p + 20);
    const local = buf.readUInt32LE(p + 42);
    p += 46 + buf.readUInt16LE(p + 28) + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50)
      throw new ImportError('IMPORT_NOT_XLSX');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    if (start + compressed > buf.length) throw new ImportError('IMPORT_NOT_XLSX');
    const data = buf.subarray(start, start + compressed);
    if (method === 0) {
      budget -= data.length;
    } else if (method === 8) {
      try {
        budget -= inflateRawSync(data, { maxOutputLength: Math.max(budget, 1) }).length;
      } catch (e) {
        // Vượt trần giải nén (ERR_BUFFER_TOO_LARGE) khác với dữ liệu nén hỏng.
        throw new ImportError(
          (e as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE'
            ? 'IMPORT_UNZIP_TOO_LARGE'
            : 'IMPORT_NOT_XLSX',
        );
      }
    } else {
      throw new ImportError('IMPORT_NOT_XLSX');
    }
    if (budget < 0) throw new ImportError('IMPORT_UNZIP_TOO_LARGE');
  }
}

/** Đọc tệp .xlsx: tìm hàng tiêu đề (trong 20 dòng đầu), đọc các dòng dưới nó, kiểm từng dòng. Trần 1000 dòng có chữ. */
export async function parseTongDatWorkbook(bytes: Buffer): Promise<ParsedImport> {
  assertSafeXlsx(bytes);
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  } catch {
    throw new ImportError('IMPORT_NOT_XLSX');
  }
  for (const ws of wb.worksheets) {
    let headerRow = 0;
    let columns = new Map<number, string>();
    let ignored: string[] = [];
    for (let r = 1; r <= Math.min(ws.rowCount, HEADER_SCAN_ROWS) && headerRow === 0; r++) {
      const found = new Map<number, string>();
      const unknown: string[] = [];
      ws.getRow(r).eachCell({ includeEmpty: false }, (cell, col) => {
        const text = cellText(cell.value);
        if (text === '') return;
        const key = HEADER_LOOKUP.get(normalizeHeader(text));
        if (key && ![...found.values()].includes(key)) found.set(col, key);
        else unknown.push(text);
      });
      // Hàng tiêu đề phải khớp ít nhất 2 cột để không nhầm với dòng tiêu đề/lưu ý phía trên.
      if (found.size >= 2) {
        headerRow = r;
        columns = found;
        ignored = unknown;
      }
    }
    if (headerRow === 0) continue;
    const rows: ImportRow[] = [];
    // eachRow chỉ đi qua các dòng có dữ liệu thật: tệp nhỏ có một ô ở dòng 1.000.000 không làm vòng quét chạy cả triệu lần.
    ws.eachRow({ includeEmpty: false }, (row, r) => {
      if (r <= headerRow) return;
      const attributes: Record<string, string> = {};
      let title = '';
      for (const [col, key] of columns) {
        const v = cellText(row.getCell(col).value);
        if (key === TITLE_KEY) title = v;
        else attributes[key] = v;
      }
      const checked = checkRow({ line: r, title, attributes });
      if (!checked) return;
      if (rows.length >= MAX_IMPORT_ROWS) throw new ImportError('IMPORT_TOO_MANY_ROWS');
      rows.push(checked);
    });
    if (rows.length === 0) throw new ImportError('IMPORT_EMPTY');
    // Trùng số văn bản trong cùng tệp: chỉ cảnh báo (cùng một văn bản có thể tống đạt cho nhiều người).
    const seen = new Map<string, number>();
    const withDup = rows.map((row) => {
      const num = row.attributes.so_ngay_van_ban;
      if (!num) return row;
      const k = normalizeHeader(num);
      const first = seen.get(k);
      if (first === undefined) {
        seen.set(k, row.line);
        return row;
      }
      return {
        ...row,
        warnings: [
          ...row.warnings,
          `Trùng số văn bản với dòng ${first} của tệp: kiểm tra có nhập lặp không.`,
        ],
      };
    });
    return {
      rows: withDup,
      recognized: [...columns.values()].map((k) => FIELD_BY_KEY.get(k)!.header),
      ignored,
    };
  }
  throw new ImportError('IMPORT_NO_HEADER');
}

/** Tệp mẫu: trang "Tống đạt" chỉ có hàng tiêu đề (không dòng mẫu, tránh nhập nhầm) và trang "Hướng dẫn". */
export async function buildTongDatTemplate(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Legal Office';
  const ws = wb.addWorksheet('Tống đạt');
  const head = ws.addRow(TONGDAT_IMPORT_FIELDS.map((f) => f.header));
  head.font = { bold: true };
  head.alignment = { wrapText: true, vertical: 'middle' };
  head.height = 48;
  TONGDAT_IMPORT_FIELDS.forEach((f, i) => {
    const col = ws.getColumn(i + 1);
    col.width = f.inBook ? 28 : 24;
    col.numFmt = '@'; // ô văn bản: Excel không tự đổi "10/10/2026" hay "12A/2026" thành ngày/số.
  });
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  const guide = wb.addWorksheet('Hướng dẫn');
  guide.getColumn(1).width = 44;
  guide.getColumn(2).width = 100;
  guide.addRow(['Nhập hồ sơ Tống đạt từ Excel']).font = { bold: true, size: 14 };
  guide.addRow([
    'Mỗi dòng ở trang "Tống đạt" là MỘT hồ sơ nháp (một dòng sổ S-01 sau khi xác nhận lưu chính thức). Không điền cột STT: hệ thống tự cấp khi xác nhận lưu chính thức.',
  ]);
  guide.addRow([
    `Tối đa ${MAX_IMPORT_ROWS} dòng mỗi tệp. Giữ nguyên hàng tiêu đề. Cột nào không cần có thể để trống hoặc xóa cả cột.`,
  ]);
  guide.addRow([]);
  const gh = guide.addRow(['Cột', 'Cách điền']);
  gh.font = { bold: true };
  for (const f of TONGDAT_IMPORT_FIELDS) guide.addRow([f.header, f.hint]);
  guide.eachRow((row) => {
    row.alignment = { wrapText: true, vertical: 'top' };
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
