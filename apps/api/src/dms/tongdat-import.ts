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
    header: 'Số, ngày, tháng, năm văn bản tống đạt',
    hint: 'Gõ cả số và ngày như trên văn bản, ví dụ: 12A/2026/QĐ-TA ngày 10/10/2026. Không bắt buộc để nhập nháp, nhưng bắt buộc để xác nhận lưu chính thức.',
    inBook: true,
    maxLength: MAX_TEXT,
  },
  {
    key: 'co_quan_toa_an',
    header: 'Cơ quan Tòa án',
    hint: 'Gõ TÊN Tòa án giao văn bản (không đánh dấu ✓). Cần ít nhất một trong ba cột cơ quan để xác nhận lưu chính thức.',
    inBook: true,
    maxLength: MAX_TEXT,
  },
  {
    key: 'co_quan_thads',
    header: 'Cơ quan THADS',
    hint: 'Gõ TÊN cơ quan thi hành án dân sự giao văn bản.',
    inBook: true,
    maxLength: MAX_TEXT,
  },
  {
    key: 'co_quan_kiem_sat',
    header: 'Cơ quan kiểm sát',
    hint: 'Gõ TÊN cơ quan kiểm sát giao văn bản.',
    inBook: true,
    maxLength: MAX_TEXT,
  },
  {
    key: 'ngay_tong_dat',
    header: 'Ngày, tháng, năm tống đạt',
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
    header: 'Thừa hành viên thực hiện tống đạt (họ tên, số thẻ)',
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

/** Cột STT của sổ: nhận ra để bỏ qua (hệ thống tự cấp STT khi xác nhận lưu chính thức, không lấy từ tệp). */
const STT_KEY = '@stt';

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

/**
 * Cách gọi khác của cùng một cột (chữ đã chuẩn hóa). Sổ giấy của văn phòng ghi "TÊN CƠ QUAN GIAO VĂN BẢN" phía trên rồi "CƠ QUAN
 * TÒA ÁN"... phía dưới, "THỪA HÀNH VIÊN THỰC HIỆN TỐNG ĐẠT" kèm dòng "(Ghi rõ họ tên, số thẻ)": nên khớp theo phần đặc trưng.
 */
const HEADER_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/^(stt|so thu tu)$/, STT_KEY],
  [/^loai van ban$/, 'loai_van_ban'],
  [/^so ngay thang nam van ban\b/, 'so_ngay_van_ban'],
  [/(^| )toa an$/, 'co_quan_toa_an'],
  [/(^| )(thads|thi hanh an dan su)$/, 'co_quan_thads'],
  [/(^| )kiem sat$/, 'co_quan_kiem_sat'],
  [/^ngay thang nam tong dat$/, 'ngay_tong_dat'],
  [/^hinh thuc tong dat\b/, 'hinh_thuc_tong_dat'],
  [/^thua hanh vien\b/, 'thua_hanh_vien'],
  [/^ghi chu$/, 'ghi_chu'],
  [/^ten ho so\b/, TITLE_KEY],
  [/^(sdt|so dien thoai)\b/, PHONE_KEY],
  [/^ghi chu khac\b/, NOTE_KEY],
];

function matchHeader(text: string): string | null {
  const n = normalizeHeader(text);
  if (n === '') return null;
  const exact = HEADER_LOOKUP.get(n);
  if (exact) return exact;
  for (const [re, key] of HEADER_PATTERNS) if (re.test(n)) return key;
  return null;
}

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

type Labels = ReadonlyMap<number, string>;

/** Chữ từng ô của một dòng (ô gộp trả về chữ của ô gốc nên cả dải cột đều có chữ). */
function rowLabels(ws: ExcelJS.Worksheet, r: number): Labels {
  const m = new Map<number, string>();
  if (r < 1 || r > ws.rowCount) return m;
  ws.getRow(r).eachCell({ includeEmpty: false }, (cell, col) => {
    const t = cellText(cell.value);
    if (t !== '') m.set(col, t);
  });
  return m;
}

interface HeaderGuess {
  /** Cột -> khóa (không gồm cột STT). */
  readonly columns: ReadonlyMap<number, string>;
  readonly unknown: readonly string[];
  /** Số cột nhận ra, tính cả STT. */
  readonly matched: number;
  /** Dòng dưới có tự nhận ra thêm cột nào không (hay chỉ lặp lại ô gộp / là dữ liệu). */
  readonly lowerUsed: boolean;
}

/**
 * Ghép tiêu đề một hoặc hai dòng. Sổ giấy có tiêu đề hai tầng (nhóm "TÊN CƠ QUAN GIAO VĂN BẢN" gộp ba cột, tầng dưới ghi từng
 * cơ quan): mỗi cột thử chữ tầng trên, rồi tầng dưới, rồi ghép cả hai.
 */
function guessHeader(upper: Labels, lower: Labels | null): HeaderGuess {
  const columns = new Map<number, string>();
  const used = new Set<string>();
  const unknown: string[] = [];
  let matched = 0;
  let lowerUsed = false;
  const cols = [...new Set([...upper.keys(), ...(lower?.keys() ?? [])])].sort((x, y) => x - y);
  for (const col of cols) {
    const u = upper.get(col) ?? '';
    const l = lower?.get(col) ?? '';
    const both = u !== '' && l !== '' && u !== l ? `${u} ${l}` : '';
    const tries: [string, boolean][] = [
      [u, false],
      [l, l !== u],
      [both, true],
    ];
    let key: string | null = null;
    for (const [text, viaLower] of tries) {
      const k = text === '' ? null : matchHeader(text);
      if (k && (k === STT_KEY || !used.has(k))) {
        key = k;
        lowerUsed ||= viaLower;
        break;
      }
    }
    if (!key) {
      unknown.push(both || u || l);
      continue;
    }
    matched++;
    if (key === STT_KEY) continue;
    used.add(key);
    columns.set(col, key);
  }
  return { columns, unknown, matched, lowerUsed };
}

/** Dòng số thứ tự cột (1, 2, 3... đúng số cột) in ngay dưới tiêu đề của sổ giấy: không phải dữ liệu. */
function isIndexRow(row: ExcelJS.Row): boolean {
  let n = 0;
  let ok = true;
  row.eachCell({ includeEmpty: false }, (cell, col) => {
    const t = cellText(cell.value);
    if (t === '') return;
    n++;
    if (t !== String(col)) ok = false;
  });
  return ok && n >= 3;
}

/**
 * Đọc tệp .xlsx: tìm hàng tiêu đề (trong 20 dòng đầu; một hoặc hai tầng như sổ theo dõi của văn phòng), bỏ dòng số thứ tự cột
 * nếu có, đọc các dòng dưới, kiểm từng dòng. Trần 1000 dòng có chữ. Cột STT trong tệp bị bỏ qua (STT do hệ thống cấp).
 */
export async function parseTongDatWorkbook(bytes: Buffer): Promise<ParsedImport> {
  assertSafeXlsx(bytes);
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  } catch {
    throw new ImportError('IMPORT_NOT_XLSX');
  }
  for (const ws of wb.worksheets) {
    let headerEnd = 0;
    let columns: ReadonlyMap<number, string> = new Map();
    let ignored: readonly string[] = [];
    for (let r = 1; r <= Math.min(ws.rowCount, HEADER_SCAN_ROWS) && headerEnd === 0; r++) {
      const upper = rowLabels(ws, r);
      const one = guessHeader(upper, null);
      const two = guessHeader(upper, rowLabels(ws, r + 1));
      // Hàng tiêu đề phải khớp ít nhất 2 cột (và có một cột thật, không chỉ STT) để không nhầm với dòng tiêu đề/lưu ý phía trên.
      const pick =
        two.lowerUsed && two.matched > one.matched && two.matched >= 2 && two.columns.size >= 1
          ? { guess: two, end: r + 1 }
          : one.matched >= 2 && one.columns.size >= 1
            ? { guess: one, end: r }
            : null;
      if (!pick) continue;
      headerEnd = pick.end;
      columns = pick.guess.columns;
      ignored = pick.guess.unknown;
    }
    if (headerEnd === 0) continue;
    const rows: ImportRow[] = [];
    let firstSeen = false;
    // eachRow chỉ đi qua các dòng có dữ liệu thật: tệp nhỏ có một ô ở dòng 1.000.000 không làm vòng quét chạy cả triệu lần.
    ws.eachRow({ includeEmpty: false }, (row, r) => {
      if (r <= headerEnd) return;
      if (!firstSeen) {
        firstSeen = true;
        if (isIndexRow(row)) return;
      }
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

/**
 * Tệp mẫu: trang "Tống đạt" dựng đúng như "Sổ theo dõi tống đạt" của văn phòng (tiêu đề hai tầng, dòng số cột 1-10), thêm ba cột
 * không vào sổ ở bên phải; không có dòng dữ liệu mẫu (tránh nhập nhầm), nhập từ hàng 4. Trang "Hướng dẫn" giải thích từng cột.
 */
export async function buildTongDatTemplate(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Legal Office';
  const ws = wb.addWorksheet('Tống đạt');
  const top = [
    'STT',
    'LOẠI VĂN BẢN',
    'SỐ, NGÀY, THÁNG, NĂM VĂN BẢN TỐNG ĐẠT',
    'TÊN CƠ QUAN GIAO VĂN BẢN',
    null,
    null,
    'NGÀY, THÁNG, NĂM TỐNG ĐẠT',
    'HÌNH THỨC TỐNG ĐẠT ĐÃ THỰC HIỆN',
    'THỪA HÀNH VIÊN THỰC HIỆN TỐNG ĐẠT',
    'GHI CHÚ',
    'THÔNG TIN KHÁC (KHÔNG VÀO SỔ)',
    null,
    null,
  ];
  const sub = [
    null,
    null,
    null,
    'CƠ QUAN TÒA ÁN',
    'CƠ QUAN THADS',
    'CƠ QUAN KIỂM SÁT',
    null,
    null,
    '(Ghi rõ họ tên, số thẻ)',
    null,
    'TÊN HỒ SƠ',
    'SĐT KHÁCH HÀNG',
    'GHI CHÚ KHÁC',
  ];
  const widths = [6, 22, 38, 26, 26, 26, 20, 26, 32, 26, 30, 22, 30];
  widths.forEach((w, i) => {
    const col = ws.getColumn(i + 1);
    col.width = w;
    col.numFmt = '@'; // ô văn bản: Excel không tự đổi "10/10/2026" hay "12A/2026" thành ngày/số.
  });
  ws.addRow(top);
  ws.addRow(sub);
  ws.addRow(Array.from({ length: 10 }, (_, i) => i + 1));
  for (const m of ['A1:A2', 'B1:B2', 'C1:C2', 'D1:F1', 'G1:G2', 'H1:H2', 'J1:J2', 'K1:M1'])
    ws.mergeCells(m);
  const border = { style: 'thin' as const };
  for (let r = 1; r <= 3; r++) {
    const row = ws.getRow(r);
    row.font = { bold: r < 3, italic: r === 3 };
    row.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' };
    for (let c = 1; c <= widths.length; c++) {
      if (r === 3 && c > 10) continue;
      row.getCell(c).border = { top: border, left: border, bottom: border, right: border };
    }
  }
  ws.getRow(1).height = 36;
  ws.getRow(2).height = 30;
  ws.views = [{ state: 'frozen', ySplit: 3 }];
  const guide = wb.addWorksheet('Hướng dẫn');
  guide.getColumn(1).width = 44;
  guide.getColumn(2).width = 100;
  guide.addRow(['Nhập hồ sơ Tống đạt từ Excel']).font = { bold: true, size: 14 };
  guide.addRow([
    'Mỗi dòng ở trang "Tống đạt" là MỘT hồ sơ nháp (một dòng sổ S-01 sau khi xác nhận lưu chính thức). Nhập dữ liệu từ hàng 4, giữ nguyên ba hàng đầu.',
  ]);
  guide.addRow([
    `Tối đa ${MAX_IMPORT_ROWS} dòng mỗi tệp. Cột nào không cần có thể để trống hoặc xóa cả cột. Tệp "Sổ theo dõi tống đạt" của văn phòng (cùng cách chia cột) cũng nhập được.`,
  ]);
  guide.addRow([]);
  const gh = guide.addRow(['Cột', 'Cách điền']);
  gh.font = { bold: true };
  guide.addRow([
    'STT',
    'Không cần điền (nếu có thì bị bỏ qua): hệ thống tự cấp STT và số hồ sơ khi xác nhận lưu chính thức.',
  ]);
  for (const f of TONGDAT_IMPORT_FIELDS) guide.addRow([f.header, f.hint]);
  guide.eachRow((row) => {
    row.alignment = { wrapText: true, vertical: 'top' };
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
