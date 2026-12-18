import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  bookCells,
  BOOKS,
  BOOK_CODES,
  VANTHU_BOOKS,
  VANTHU_CODES,
  type BookRowRaw,
  type BookSpec,
} from './books';
import { buildBookDocx, columnWidths, headerParagraphs } from './book-docx';
import { HEADER_GAP } from './book-pdf-layout';

const rowsFor = (spec: BookSpec, n: number): BookRowRaw[] =>
  Array.from({ length: n }, (_, i) => ({
    stt: i + 1,
    case_title: `Công văn ${i + 1}`,
    case_attributes: Object.fromEntries(
      spec.columns.map((c) => [c.key, `Giá trị ${c.no}/${i + 1}`]),
    ),
    doc_kind: null,
    doc_attributes: null,
  }));

const build = (spec: BookSpec, n: number, officeName: string | null = 'Văn phòng Hải Bà Trưng') =>
  buildBookDocx({ spec, rows: rowsFor(spec, n), year: 2026, officeName });

const xmlOf = async (buf: Buffer) =>
  (await (await JSZip.loadAsync(buf)).file('word/document.xml')!.async('string')).replace(
    /<[^>]+>/g,
    ' ',
  );
const rawXml = async (buf: Buffer) =>
  (await JSZip.loadAsync(buf)).file('word/document.xml')!.async('string');

describe('headerParagraphs', () => {
  it('gộp các dòng đã ngắt sẵn thành đoạn; chú thích trong ngoặc và khoảng trống bắt đầu đoạn mới', () => {
    expect(
      headerParagraphs(['ĐỊA CHỈ NƠI LẬP', 'VI BẰNG', '(xã/phường, tỉnh/thành', 'phố)']),
    ).toEqual(['ĐỊA CHỈ NƠI LẬP VI BẰNG', '(xã/phường, tỉnh/thành phố)']);
    expect(
      headerParagraphs(['HỢP ĐỒNG', 'DỊCH VỤ', HEADER_GAP, '(Số, ngày,', 'tháng, năm)']),
    ).toEqual(['HỢP ĐỒNG DỊCH VỤ', '(Số, ngày, tháng, năm)']);
  });
});

describe('columnWidths', () => {
  it('tổng đúng bằng bề rộng vùng in, cột giữ tỷ lệ', () => {
    const w = columnWidths([1, 2, 3]);
    expect(w.reduce((a, b) => a + b, 0)).toBe(16838 - 567 * 2);
    expect(w[2]! / w[0]!).toBeCloseTo(3, 1);
  });
});

describe('buildBookDocx', () => {
  it.each([...BOOK_CODES, ...VANTHU_CODES])(
    '%s: ra tệp docx hợp lệ, A4 ngang, Times New Roman',
    async (code) => {
      const spec =
        BOOKS[code as keyof typeof BOOKS] ?? VANTHU_BOOKS[code as keyof typeof VANTHU_BOOKS];
      const buf = await build(spec, 3);
      expect(buf.subarray(0, 2).toString()).toBe('PK');
      const xml = await rawXml(buf);
      expect(xml).toMatch(/<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/);
      expect(xml).toContain('Times New Roman');
      expect(xml).toContain('<w:tbl>');
      expect(xml).toContain('<w:tblHeader');
    },
  );

  it('S-02: tiêu đề cột, hàng đánh số 1-7 và dữ liệu từng dòng; không có dấu chấm chấm', async () => {
    const text = await xmlOf(await build(BOOKS['S-02'], 2));
    expect(text).toContain('NGƯỜI YÊU CẦU LẬP VI BẰNG');
    expect(text).toContain('ĐỊA CHỈ NƠI LẬP VI BẰNG');
    expect(text).toContain('THEO DÕI VIỆC LẬP VI BẰNG');
    expect(text).toContain('VĂN PHÒNG HẢI BÀ TRƯNG');
    expect(text).toContain('Giá trị 5/2');
    for (let i = 1; i <= 7; i++) expect(text).toMatch(new RegExp(`\\s${i}\\s`));
    // Chấm chấm chỉ còn ở bìa (chỗ viết tay), không có ở các ô dữ liệu.
    expect(text.split('Giá trị')[1]).not.toContain('....');
  });

  it('S-01 và S-05 có hai hàng tiêu đề (nhóm cột và cột con) với ô gộp', async () => {
    for (const code of ['S-01', 'S-05'] as const) {
      const xml = await rawXml(await build(BOOKS[code], 1));
      expect(xml).toContain('<w:gridSpan');
      expect(xml).toContain('<w:vMerge');
      expect((xml.match(/<w:tblHeader/g) ?? []).length).toBeGreaterThanOrEqual(3);
    }
  });

  it('ô thiếu để trống, chưa có dòng nào thì có một hàng trống để gõ; không tên văn phòng thì bỏ dòng tên', async () => {
    const xml = await xmlOf(await build(VANTHU_BOOKS['VT-DEN'], 0, null));
    expect(xml).not.toContain('VĂN PHÒNG');
    const rows = ((await rawXml(await build(BOOKS['S-04'], 0, null))).match(/<w:tr>|<w:tr /g) ?? [])
      .length;
    expect(rows).toBeGreaterThanOrEqual(2);
  });

  it('chuỗi có ký tự đặc biệt XML được thoát', async () => {
    const spec = BOOKS['S-02'];
    const rows = rowsFor(spec, 1).map((r) => ({
      ...r,
      case_attributes: { ...r.case_attributes, [spec.columns[1]!.key]: 'A & B <x> "y"' },
    }));
    const buf = await buildBookDocx({ spec, rows, year: 2026, officeName: null });
    expect(await xmlOf(buf)).toContain('A &amp; B &lt;x&gt; &quot;y&quot;');
  });

  // Bản Word phải ra đủ như PDF: cùng bộ dòng (không cắt ở một trang), thêm bìa 1, bìa 2 và các trang ruột.
  it.each([...BOOK_CODES, ...VANTHU_CODES])(
    '%s: Word chứa ĐỦ mọi dòng sổ (nhiều trang), số dòng bằng số dòng đưa vào PDF',
    async (code) => {
      const spec =
        BOOKS[code as keyof typeof BOOKS] ?? VANTHU_BOOKS[code as keyof typeof VANTHU_BOOKS];
      const n = 250;
      const input = { spec, rows: rowsFor(spec, n), year: 2026, officeName: 'VP' };
      const xml = await rawXml(await buildBookDocx(input));
      const trs = xml.match(/<w:tr>|<w:tr /g) ?? [];
      const headRows = xml.match(/<w:tblHeader/g) ?? [];
      expect(trs.length - headRows.length).toBe(n);
      const text = xml.replace(/<[^>]+>/g, ' ');
      for (const i of [1, 2, 125, n]) {
        for (const cell of bookCells(spec, input.rows[i - 1]!)) {
          if (cell !== '') expect(text).toContain(cell);
        }
      }
      expect(text).toContain(`Giá trị`);
      // Word tự ngắt trang giữa các dòng: không ép tất cả vào một trang.
      expect(xml).not.toContain('<w:tblpPr');
    },
  );

  it.each(BOOK_CODES)(
    '%s: có bìa 1, bìa 2 rồi phần trang ruột đánh số từ 1, như PDF',
    async (code) => {
      const spec = BOOKS[code as keyof typeof BOOKS];
      const xml = await rawXml(await build(spec, 3));
      // Ba phần (section): hai bìa + trang ruột; chỉ phần ruột đánh số lại từ 1.
      expect((xml.match(/<w:sectPr/g) ?? []).length).toBe(3);
      expect((xml.match(/<w:pgNumType w:start="1"/g) ?? []).length).toBe(1);
      const text = xml.replace(/<[^>]+>/g, ' ');
      expect(text).toContain('Quyển số: 01');
      expect(text).toContain('Tổng số trang');
      expect(text).toContain('TRƯỞNG VĂN PHÒNG');
      expect(text).toContain('từ ngày 01/01/2026 đến ngày 31/12/2026');
      expect(text).toContain('(Ban hành kèm theo Thông tư số 08/2026/TT-BTP)');
    },
  );
});
