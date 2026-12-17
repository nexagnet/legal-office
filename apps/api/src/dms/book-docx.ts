/**
 * Bản xuất Word (.docx) của các sổ DMS, để khách tự sửa nội dung (ví dụ gõ lại địa chỉ) rồi in. Khổ A4 ngang, phông Times New
 * Roman, tiêu đề cột và hàng đánh số cột đúng mẫu Phụ lục I Thông tư 08/2026/TT-BTP (cùng bố cục cột với bản PDF); ba sổ Văn
 * thư theo sổ Excel của bộ phận Văn thư. Phần thân là bảng thường của Word: gõ, thêm hàng, xóa hàng được. Dữ liệu là dòng sổ
 * do API cấp (đã lọc theo quyền); ô thiếu để trống, không điền hộ. Hàm thuần: không đọc đĩa, không mạng.
 */
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Packer,
  PageNumber,
  PageOrientation,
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
import { COVER_TITLES, FORM_LAYOUTS, HEADER_GAP, VANTHU_LAYOUTS } from './book-pdf-layout';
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
      title: [`SỔ ${COVER_TITLES[spec.code as keyof typeof COVER_TITLES]}`],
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

/** Dựng Word của một sổ (`spec`) với các dòng sổ đã lấy từ API. */
export async function buildBookDocx(input: BookDocxInput): Promise<Buffer> {
  const { spec, year, officeName } = input;
  const { title, table } = buildTable(input);
  const office = (officeName ?? '').trim();
  const children = [
    ...(office === '' ? [] : [titleParagraph(office.toLocaleUpperCase('vi-VN'), { size: 22 })]),
    ...title.map((t) => titleParagraph(t, {})),
    titleParagraph(`Năm ${year}`, { size: 24 }),
    titleParagraph(`Mẫu số ${spec.form}`, { size: 20, italics: true, right: true }),
    table,
  ];
  const doc = new Document({
    title: `${spec.form} ${year}`,
    creator: 'Legal Office',
    styles: { default: { document: { run: { font: FONT, size: BODY_SIZE } } } },
    sections: [
      {
        properties: {
          page: {
            // docx tự đổi chiều khi orientation là LANDSCAPE: truyền kích thước khổ đứng.
            size: { width: PAGE_H, height: PAGE_W, orientation: PageOrientation.LANDSCAPE },
            margin: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
          },
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    children: ['Trang ', PageNumber.CURRENT, '/', PageNumber.TOTAL_PAGES],
                    font: FONT,
                    size: 16,
                    italics: true,
                  }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });
  return Packer.toBuffer(doc);
}
