import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { BOOKS } from './books';
import {
  ImportError,
  MAX_IMPORT_ROWS,
  TONGDAT_IMPORT_FIELDS,
  autoTitle,
  buildTongDatTemplate,
  cellText,
  checkRow,
  normalizeDate,
  parseTongDatWorkbook,
} from './tongdat-import';

async function sheet(rows: ExcelJS.CellValue[][], name = 'Tống đạt'): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(name);
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const HEAD = [
  'Loại văn bản',
  'Số, ngày, tháng, năm văn bản cần tống đạt',
  'Cơ quan giao: Tòa án',
  'Ngày tống đạt',
];

describe('nhập Excel Tống đạt: cột và tệp mẫu', () => {
  it('mọi cột sổ S-01 (trừ STT) đều có cột nhập, cùng thứ tự', () => {
    const bookKeys = BOOKS['S-01'].columns.filter((c) => c.key !== 'stt').map((c) => c.key);
    const inBook = TONGDAT_IMPORT_FIELDS.filter((f) => f.inBook).map((f) => f.key);
    expect(inBook).toEqual(bookKeys);
  });

  it('tệp mẫu đọc lại được: có hàng tiêu đề, chưa có dòng dữ liệu nên báo trống', async () => {
    const buf = await buildTongDatTemplate();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Tống đạt', 'Hướng dẫn']);
    expect(wb.worksheets[0]!.getRow(1).values).toEqual([
      undefined,
      ...TONGDAT_IMPORT_FIELDS.map((f) => f.header),
    ]);
    await expect(parseTongDatWorkbook(buf)).rejects.toMatchObject({ code: 'IMPORT_EMPTY' });
  });
});

describe('nhập Excel Tống đạt: đọc tệp', () => {
  it('đọc dòng hợp lệ; tên cơ quan là chữ, không phải dấu tích; bỏ dòng trống; ghi số dòng Excel', async () => {
    const buf = await sheet([
      ['MẪU NHẬP', null, null, null],
      HEAD,
      ['Bản án', '12A/2026/QĐ-TA ngày 10/10/2026', 'TAND quận Hai Bà Trưng', '15-10-2026'],
      [],
      [
        'Quyết định',
        '45/QĐ-THA ngày 11/10/2026',
        'Tòa án nhân dân thành phố',
        new Date(Date.UTC(2026, 9, 16)),
      ],
    ]);
    const r = await parseTongDatWorkbook(buf);
    expect(r.rows.map((x) => x.line)).toEqual([3, 5]);
    expect(r.rows[0]).toMatchObject({
      errors: [],
      warnings: [],
      attributes: {
        loai_van_ban: 'Bản án',
        co_quan_toa_an: 'TAND quận Hai Bà Trưng',
        ngay_tong_dat: '15/10/2026',
      },
    });
    expect(r.rows[1]!.attributes.ngay_tong_dat).toBe('16/10/2026');
    expect(r.recognized).toEqual(HEAD);
    expect(r.ignored).toEqual([]);
  });

  it('nhận tiêu đề theo cột sổ S-01 hoặc gõ không dấu; cột lạ bị bỏ qua và được báo', async () => {
    const buf = await sheet([
      ['loai van ban', 'TÒA ÁN', 'Ngày tống đạt', 'Cột lạ'],
      ['Giấy báo', 'TAND tỉnh', '01/02/2026', 'abc'],
    ]);
    const r = await parseTongDatWorkbook(buf);
    expect(r.rows[0]!.attributes).toEqual({
      loai_van_ban: 'Giấy báo',
      co_quan_toa_an: 'TAND tỉnh',
      ngay_tong_dat: '01/02/2026',
    });
    expect(r.ignored).toEqual(['Cột lạ']);
  });

  it('báo lỗi từng dòng: ngày không có thật, SĐT sai; dòng khác vẫn đọc được', async () => {
    const buf = await sheet([
      [...HEAD, 'SĐT khách hàng (không vào sổ)'],
      ['A', '1', 'T', '31/02/2026', null],
      ['B', '2', 'T', '15/10/2026', '12ab'],
      ['C', '3', 'T', '15/10/2026', '0912 345 678'],
    ]);
    const r = await parseTongDatWorkbook(buf);
    expect(r.rows.map((x) => x.errors.length)).toEqual([1, 1, 0]);
    expect(r.rows[0]!.errors[0]).toContain('Ngày tống đạt');
    expect(r.rows[1]!.errors[0]).toContain('SĐT');
  });

  it('thiếu cột bắt buộc để ghi sổ chỉ là cảnh báo (vẫn nhập được nháp)', async () => {
    const r = await parseTongDatWorkbook(await sheet([HEAD, ['Bản án', null, null, null]]));
    expect(r.rows[0]!.errors).toEqual([]);
    expect(r.rows[0]!.warnings[0]).toMatch(/số, ngày văn bản.*tên cơ quan/);
  });

  it('trùng số văn bản trong tệp: cảnh báo ở dòng sau, ghi rõ dòng đầu', async () => {
    const r = await parseTongDatWorkbook(
      await sheet([
        HEAD,
        ['A', '12/QĐ ngày 1/1/2026', 'T', null],
        ['A', '12/qđ ngày 1/1/2026', 'T', null],
      ]),
    );
    expect(r.rows[0]!.warnings).toEqual([]);
    expect(r.rows[1]!.warnings.join(' ')).toContain('dòng 2');
  });

  it('chuẩn hóa hình thức tống đạt theo danh sách gợi ý để bộ lọc gom đúng', async () => {
    const r = await parseTongDatWorkbook(
      await sheet([
        ['Loại văn bản', 'Hình thức tống đạt đã thực hiện'],
        ['A', 'niem yet'],
        ['B', 'Giao tận tay'],
      ]),
    );
    expect(r.rows.map((x) => x.attributes.hinh_thuc_tong_dat)).toEqual([
      'Niêm yết',
      'Giao tận tay',
    ]);
  });

  it('ô công thức, văn bản định dạng và liên kết đọc ra chữ', () => {
    expect(cellText({ formula: 'A1&B1', result: 'abc' } as ExcelJS.CellValue)).toBe('abc');
    expect(cellText({ richText: [{ text: 'Tòa ' }, { text: 'án' }] })).toBe('Tòa án');
    expect(cellText({ text: 'x', hyperlink: 'http://a' })).toBe('x');
    expect(cellText({ error: '#REF!' } as ExcelJS.CellValue)).toBe('');
    expect(cellText(12)).toBe('12');
  });

  it('không có hàng tiêu đề, không phải xlsx, quá nhiều dòng', async () => {
    await expect(
      parseTongDatWorkbook(
        await sheet([
          ['a', 'b'],
          ['c', 'd'],
        ]),
      ),
    ).rejects.toMatchObject({
      code: 'IMPORT_NO_HEADER',
    });
    await expect(parseTongDatWorkbook(Buffer.from('không phải zip'))).rejects.toBeInstanceOf(
      ImportError,
    );
    const many = [
      HEAD,
      ...Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => [`L${i}`, null, null, null]),
    ];
    await expect(parseTongDatWorkbook(await sheet(many))).rejects.toMatchObject({
      code: 'IMPORT_TOO_MANY_ROWS',
    });
  });
});

describe('nhập Excel Tống đạt: kiểm từng dòng', () => {
  it('ngày: chấp nhận dd/mm/yyyy, gạch, chấm; từ chối ngày không có thật', () => {
    expect(normalizeDate('5/3/2026')).toBe('05/03/2026');
    expect(normalizeDate('05-03-2026')).toBe('05/03/2026');
    expect(normalizeDate('29/02/2024')).toBe('29/02/2024');
    expect(normalizeDate('29/02/2026')).toBeNull();
    expect(normalizeDate('2026-03-05')).toBeNull();
  });

  it('chỉ giữ khóa đã biết, bỏ ô trống, dòng trống trả null; client gửi khóa lạ bị bỏ', () => {
    expect(checkRow({ line: 1, attributes: { loai_van_ban: '  ', x: 'y' } })).toBeNull();
    const r = checkRow({
      line: 4,
      attributes: { loai_van_ban: 'A', co_quan_thads: 'THADS Q1', so_ngay_van_ban: '1', hack: 'z' },
    })!;
    expect(r.attributes).toEqual({
      loai_van_ban: 'A',
      co_quan_thads: 'THADS Q1',
      so_ngay_van_ban: '1',
    });
    expect(r.warnings).toEqual([]);
  });

  it('quá dài là lỗi; tên tự đặt theo loại văn bản', () => {
    const r = checkRow({ line: 2, title: 'x'.repeat(501), attributes: { loai_van_ban: 'A' } })!;
    expect(r.errors[0]).toContain('Tên hồ sơ');
    expect(autoTitle({ loai_van_ban: 'Bản án' }, 2)).toBe('Tống đạt · Bản án');
    expect(autoTitle({}, 7)).toBe('Tống đạt · nhập Excel dòng 7');
  });
});
