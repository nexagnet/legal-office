/**
 * Bản xuất Word (.docx) của các sổ DMS, để khách tự sửa nội dung (ví dụ gõ lại địa chỉ) rồi in. Khổ A4 ngang, phông Times New
 * Roman, tiêu đề cột và hàng đánh số cột đúng mẫu Phụ lục I Thông tư 08/2026/TT-BTP (cùng bố cục cột với bản PDF); bốn sổ
 * nghiệp vụ có đủ bìa 1, bìa 2 rồi các trang ruột như bản PDF; ba sổ Văn thư theo sổ Excel của bộ phận Văn thư. Phần thân là bảng thường của Word: gõ, thêm hàng, xóa hàng được. Dữ liệu là dòng sổ
 * do API cấp (đã lọc theo quyền); ô thiếu để trống, không điền hộ. Hàm thuần: không đọc đĩa, không mạng.
 */
import {
  AlignmentType,
  BorderStyle,
  Bookmark,
  Document,
  Footer,
  Packer,
  PageNumber,
  PageOrientation,
  PageReference,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx';
import { bookCells, type BookRowRaw, type BookSpec, type VanThuCode } from './books';
import {
  COVER_GEOM,
  COVER_TITLES,
  FORM_LAYOUTS,
  HEADER_GAP,
  VANTHU_LAYOUTS,
  type CoverGeom,
} from './book-pdf-layout';
import { officeHeading } from './book-pdf';
import type { FormLayout, HeaderCell } from './book-pdf-layout';

export const BOOK_DOCX_MIME =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const FONT = 'Times New Roman';
const HEAD_SIZE = 18; // 9 pt (nửa điểm)
const BODY_SIZE = 20; // 10 pt
const TITLE_SIZE = 28; // 14 pt
/** A4 ngang, đơn vị twip (1/20 pt). */
const PAGE_W = 16838;
const PAGE_H = 11906;
const MARGIN = 567; // 1 cm
const USABLE_W = PAGE_W - MARGIN * 2;

export interface BookDocxInput {
  readonly spec: BookSpec;
  readonly rows: readonly BookRowRaw[];
  readonly year: number;
  /** Tên pháp lý của văn phòng; `null` thì bỏ dòng này. */
  readonly officeName: string | null;
}

const line = (style: (typeof BorderStyle)[keyof typeof BorderStyle] = BorderStyle.SINGLE) => ({
  style,
  size: 6,
  color: '000000',
});
const BORDERS = { top: line(), bottom: line(), left: line(), right: line() };

/** Độ rộng cột (twip) theo tỷ lệ `weights`, tổng không vượt bề rộng trang. */
export function columnWidths(weights: readonly number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map((w) => Math.round((w / sum) * USABLE_W));
  // Dồn chênh lệch do làm tròn vào cột cuối để tổng đúng bằng bề rộng trang.
  widths[widths.length - 1] = USABLE_W - widths.slice(0, -1).reduce((a, b) => a + b, 0);
  return widths;
}

/**
 * Các dòng chú thích tiêu đề của mẫu đã bị ngắt sẵn theo bề rộng ô giấy; gộp lại thành đoạn để Word tự xuống dòng.
 * Đoạn mới bắt đầu ở khoảng trống `HEADER_GAP` hoặc ở dòng mở đầu bằng "(" (phần chú thích trong ngoặc).
 */
export function headerParagraphs(lines: readonly string[]): string[] {
  const out: string[] = [];
  let cur = '';
  const flush = () => {
    if (cur !== '') out.push(cur);
    cur = '';
  };
  for (const l of lines) {
    if (l === HEADER_GAP) flush();
    else {
      if (l.startsWith('(')) flush();
      cur = cur === '' ? l : `${cur} ${l}`;
    }
  }
  flush();
  return out;
}

const cellParagraphs = (
  text: string,
  o: { size: number; bold?: boolean; italics?: boolean; align: 'center' | 'left' },
) =>
  (text === '' ? [''] : text.split(/\r?\n/)).map(
    (t) =>
      new Paragraph({
        alignment: o.align === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT,
        spacing: { before: 20, after: 20 },
        children: [
          new TextRun({ text: t, font: FONT, size: o.size, bold: o.bold, italics: o.italics }),
        ],
      }),
  );

interface CellOpts {
  readonly width: number;
  readonly columnSpan?: number;
  readonly rowSpan?: number;
}

const tableCell = (
  children: Paragraph[],
  o: CellOpts,
  vertical: 'center' | 'top' = VerticalAlign.CENTER,
) =>
  new TableCell({
    children,
    width: { size: o.width, type: WidthType.DXA },
    columnSpan: o.columnSpan,
    rowSpan: o.rowSpan,
    verticalAlign: vertical,
    borders: BORDERS,
    margins: { top: 40, bottom: 40, left: 70, right: 70 },
  });

const headCell = (lines: readonly string[], o: CellOpts) =>
  tableCell(
    headerParagraphs(lines).flatMap((t) =>
      cellParagraphs(t, { size: HEAD_SIZE, bold: true, align: 'center' }),
    ),
    o,
  );

/** Hàng tiêu đề (một hoặc hai hàng nếu mẫu có nhóm cột) và hàng đánh số cột 1..n của sổ theo mẫu TT 08. */
function formHeadRows(L: FormLayout, widths: readonly number[]): TableRow[] {
  const span = (c: HeaderCell) => widths.slice(c.from - 1, c.to).reduce((a, b) => a + b, 0);
  const two = L.split !== undefined;
  const top = L.cells
    .filter((c) => c.zone !== 'sub')
    .sort((a, b) => a.from - b.from)
    .map((c) =>
      headCell(c.lines, {
        width: span(c),
        columnSpan: c.to > c.from ? c.to - c.from + 1 : undefined,
        rowSpan: two && c.zone === 'full' ? 2 : undefined,
      }),
    );
  const rows = [new TableRow({ tableHeader: true, cantSplit: true, children: top })];
  if (two) {
    const sub = L.cells
      .filter((c) => c.zone === 'sub')
      .sort((a, b) => a.from - b.from)
      .map((c) => headCell(c.lines, { width: span(c) }));
    rows.push(new TableRow({ tableHeader: true, cantSplit: true, children: sub }));
  }
  rows.push(
    new TableRow({
      tableHeader: true,
      cantSplit: true,
      children: widths.map((w, i) =>
        tableCell(
          cellParagraphs(String(i + 1), { size: HEAD_SIZE, italics: true, align: 'center' }),
          {
            width: w,
          },
        ),
      ),
    }),
  );
  return rows;
}

const bodyRow = (
  cells: readonly string[],
  widths: readonly number[],
  centered: (i: number, text: string) => boolean,
) =>
  new TableRow({
    cantSplit: true,
    children: widths.map((w, i) => {
      const text = cells[i] ?? '';
      return tableCell(
        cellParagraphs(text, {
          size: BODY_SIZE,
          align: centered(i, text) ? 'center' : 'left',
        }),
        { width: w },
        VerticalAlign.TOP,
      );
    }),
  });

const titleParagraph = (text: string, o: { size?: number; right?: boolean; italics?: boolean }) =>
  new Paragraph({
    alignment: o.right ? AlignmentType.RIGHT : AlignmentType.CENTER,
    spacing: { after: 60 },
    children: [
      new TextRun({
        text,
        font: FONT,
        size: o.size ?? TITLE_SIZE,
        bold: !o.italics,
        italics: o.italics,
      }),
    ],
  });

function buildTable(input: BookDocxInput): { title: string[]; table: Table } {
  const { spec, rows } = input;
  const formLayout = FORM_LAYOUTS[spec.code as keyof typeof FORM_LAYOUTS] as FormLayout | undefined;
  if (formLayout) {
    const L = formLayout;
    const widths = columnWidths(L.xs.slice(1).map((x, i) => x - (L.xs[i] ?? x)));
    const data = rows.map((r) => {
      const cells = bookCells(spec, r);
      return L.columnIndex.map((idx) => (idx === null ? '' : (cells[idx] ?? '')));
    });
    // Sổ chưa có dòng nào: để một hàng trống để người dùng gõ vào.
    if (data.length === 0) data.push(L.columnIndex.map(() => ''));
    return {
      title: [],
      table: new Table({
        width: { size: USABLE_W, type: WidthType.DXA },
        columnWidths: widths,
        layout: TableLayoutType.FIXED,
        rows: [
          ...formHeadRows(L, widths),
          ...data.map((cells) => bodyRow(cells, widths, (i, t) => i === 0 || t === '✓')),
        ],
      }),
    };
  }
  // Ba sổ Văn thư: một hàng tiêu đề, độ rộng cột theo sổ Excel.
  const V = VANTHU_LAYOUTS[spec.code as VanThuCode];
  const widths = columnWidths(V.widths);
  const head = new TableRow({
    tableHeader: true,
    cantSplit: true,
    children: spec.columns.map((c, i) => {
      const sub = V.subHeadings?.[i];
      const main = sub ? c.heading.replace(/\s*\(.*\)$/, '') : c.heading;
      return tableCell(
        [
          ...cellParagraphs(main, { size: HEAD_SIZE + 2, bold: true, align: 'center' }),
          ...(sub ? cellParagraphs(sub, { size: HEAD_SIZE, align: 'center' }) : []),
        ],
        { width: widths[i] ?? 0 },
      );
    }),
  });
  const data = rows.map((r) => bookCells(spec, r));
  if (data.length === 0) data.push(spec.columns.map(() => ''));
  return {
    title: [V.title],
    table: new Table({
      width: { size: USABLE_W, type: WidthType.DXA },
      columnWidths: widths,
      layout: TableLayoutType.FIXED,
      rows: [head, ...data.map((cells) => bodyRow(cells, widths, (i) => V.centered.includes(i)))],
    }),
  };
}

const mm = (pt: number) => Math.max(0, Math.round(pt * 20));
const PAGE_PROPS = {
  page: {
    // docx tự đổi chiều khi orientation là LANDSCAPE: truyền kích thước khổ đứng.
    size: { width: PAGE_H, height: PAGE_W, orientation: PageOrientation.LANDSCAPE },
    margin: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
  },
} as const;
const MARGIN_PT = MARGIN / 20;

const coverRun = (text: string, o: { size?: number; bold?: boolean; italics?: boolean } = {}) =>
  new TextRun({ text, font: FONT, size: o.size ?? 20, bold: o.bold, italics: o.italics });

const coverLine = (
  runs: TextRun[],
  o: {
    before?: number;
    left?: number;
    align?: (typeof AlignmentType)[keyof typeof AlignmentType];
    box?: boolean;
  } = {},
) =>
  new Paragraph({
    alignment: o.align ?? AlignmentType.LEFT,
    spacing: { before: o.before ?? 0, after: 0 },
    indent: o.left === undefined ? undefined : { left: o.left },
    border: o.box ? { top: line(), bottom: line(), left: line(), right: line() } : undefined,
    children: runs,
  });

/**
 * Bìa 1 hoặc bìa 2 của sổ nghiệp vụ, theo bìa trong mẫu Phụ lục I (cùng nội dung với bản PDF). Vị trí đặt gần đúng bằng
 * khoảng cách đoạn; Word là bản để sửa nên không cần khớp từng điểm ảnh. Bìa 2 có tổng số trang ruột (trường Word tự tính).
 */
function coverChildren(input: BookDocxInput, g: CoverGeom, page: 1 | 2): Paragraph[] {
  const { spec, year, officeName } = input;
  const title = COVER_TITLES[spec.code as keyof typeof COVER_TITLES];
  const blockLeft = mm((page === 1 ? 491.4 : 453.1) - MARGIN_PT);
  const period = `từ ngày 01/01/${year} đến ngày 31/12/${year}`;
  const out: Paragraph[] = [
    // Khung ký hiệu mẫu ở góc phải (rộng 222 pt).
    coverLine(
      [
        coverRun(spec.form),
        new TextRun({ break: 1, text: '', font: FONT }),
        coverRun('(Ban hành kèm theo Thông tư số 08/2026/TT-BTP)', { italics: true }),
      ],
      {
        before: mm(g.box - MARGIN_PT),
        left: USABLE_W - mm(222),
        align: AlignmentType.CENTER,
        box: true,
      },
    ),
    coverLine([coverRun(officeHeading(officeName), { bold: true })], {
      before: mm(g.office - g.box - 40),
      left: mm(85 - MARGIN_PT),
    }),
    coverLine([coverRun(`Địa chỉ: ${'.'.repeat(88)}`, { bold: true })], {
      before: mm(g.address - g.office - 12),
      left: mm(85 - MARGIN_PT),
    }),
    coverLine([coverRun('SỔ', { size: 40, bold: true })], {
      before: mm(g.so - g.address - 12),
      align: AlignmentType.CENTER,
    }),
    coverLine([coverRun(title, { size: 40, bold: true })], { align: AlignmentType.CENTER }),
    coverLine([coverRun('Quyển số: 01', { bold: true })], {
      before: mm(g.block - g.so - 70),
      left: blockLeft,
    }),
  ];
  if (page === 2) {
    out.push(
      coverLine(
        [
          coverRun('Tổng số trang: ', { bold: true }),
          // Số trang cuối của phần trang ruột (đánh số từ 1); Word tự tính khi mở, in hoặc cập nhật trường (F9).
          new PageReference('het_so'),
        ],
        { left: blockLeft },
      ),
    );
  }
  out.push(
    coverLine([coverRun('Thời gian sử dụng:', { bold: true })], { left: blockLeft }),
    coverLine([coverRun(period, { italics: true })], { left: blockLeft }),
  );
  if (page === 2) {
    out.push(
      coverLine([coverRun('TRƯỞNG VĂN PHÒNG', { bold: true })], {
        before: 480,
        left: mm(549.3 - MARGIN_PT),
        align: AlignmentType.CENTER,
      }),
      coverLine([coverRun('(Ký tên, đóng dấu)', { italics: true })], {
        left: mm(549.3 - MARGIN_PT),
        align: AlignmentType.CENTER,
      }),
    );
  }
  return out;
}

const footerOf = (total: (typeof PageNumber)[keyof typeof PageNumber]) =>
  new Footer({
    children: [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [
          new TextRun({
            children: ['Trang ', PageNumber.CURRENT, '/', total],
            font: FONT,
            size: 16,
            italics: true,
          }),
        ],
      }),
    ],
  });

/**
 * Dựng Word của một sổ (`spec`) với các dòng sổ đã lấy từ API. Bốn sổ nghiệp vụ: bìa 1, bìa 2 rồi phần trang ruột (đánh số
 * từ 1, bìa không có số) như PDF; sổ Văn thư: tiêu đề rồi bảng. Mọi dòng sổ đều nằm trong một bảng duy nhất, Word tự ngắt trang.
 */
export async function buildBookDocx(input: BookDocxInput): Promise<Buffer> {
  const { spec, year, officeName } = input;
  const { title, table } = buildTable(input);
  const office = (officeName ?? '').trim();
  const isForm = spec.code in COVER_GEOM;
  const children = isForm
    ? [
        table,
        // Đoạn sau bảng (Word bắt buộc có) mang dấu để bìa 2 tra được số trang cuối.
        new Paragraph({
          spacing: { before: 0, after: 0 },
          children: [
            new Bookmark({
              id: 'het_so',
              children: [new TextRun({ text: '', font: FONT, size: 2 })],
            }),
          ],
        }),
      ]
    : [
        ...(office === '' ? [] : [titleParagraph(office.toLocaleUpperCase('vi-VN'), { size: 22 })]),
        ...title.map((t) => titleParagraph(t, {})),
        titleParagraph(`Năm ${year}`, { size: 24 }),
        titleParagraph(`Mẫu số ${spec.form}`, { size: 20, italics: true, right: true }),
        table,
      ];
  const body = {
    properties: {
      page: {
        ...PAGE_PROPS.page,
        pageNumbers: { start: 1 },
      },
    },
    footers: {
      default: footerOf(isForm ? PageNumber.TOTAL_PAGES_IN_SECTION : PageNumber.TOTAL_PAGES),
    },
    children,
  };
  const covers = isForm
    ? ([1, 2] as const).map((page) => ({
        properties: PAGE_PROPS,
        children: coverChildren(
          input,
          COVER_GEOM[spec.code as keyof typeof COVER_GEOM][page === 1 ? 'c1' : 'c2'],
          page,
        ),
      }))
    : [];
  const doc = new Document({
    title: `${spec.form} ${year}`,
    creator: 'Legal Office',
    styles: { default: { document: { run: { font: FONT, size: BODY_SIZE } } } },
    sections: [...covers, body],
  });
  return Packer.toBuffer(doc);
}
