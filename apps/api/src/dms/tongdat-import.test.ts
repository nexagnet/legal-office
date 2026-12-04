import { crc32, deflateRawSync } from 'node:zlib';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { BOOKS } from './books';
import {
  ImportError,
  assertSafeXlsx,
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
  'Số, ngày, tháng, năm văn bản tống đạt',
  'Cơ quan Tòa án',
  'Ngày, tháng, năm tống đạt',
];

/** Tiêu đề hai tầng đúng như "Sổ theo dõi tống đạt" của văn phòng (ô gộp), kèm dòng số cột 1-10. */
async function paperLedger(data: ExcelJS.CellValue[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.addRow([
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
  ]);
  ws.addRow([
    'STT',
    'LOẠI VĂN BẢN',
    'SỐ, NGÀY, THÁNG, NĂM VĂN BẢN TỐNG ĐẠT',
    'CƠ QUAN TÒA ÁN',
    'CƠ QUAN THADS',
    'CƠ QUAN KIỂM SÁT',
    'NGÀY, THÁNG, NĂM TỐNG ĐẠT',
    'HÌNH THỨC TỐNG ĐẠT ĐÃ THỰC HIỆN',
    '(Ghi rõ họ tên, số thẻ)',
    'GHI CHÚ',
  ]);
  ws.addRow([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  for (const m of ['J1:J2', 'A1:A2', 'B1:B2', 'C1:C2', 'D1:F1', 'G1:G2', 'H1:H2']) ws.mergeCells(m);
  data.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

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
    const ws = wb.worksheets[0]!;
    // Bố cục như sổ theo dõi của văn phòng: tiêu đề hai tầng (ô gộp), dòng số cột 1-10, chưa có dòng dữ liệu.
    expect(ws.getRow(1).getCell(1).value).toBe('STT');
    expect(ws.getRow(1).getCell(4).value).toBe('TÊN CƠ QUAN GIAO VĂN BẢN');
    expect(ws.getRow(2).getCell(4).value).toBe('CƠ QUAN TÒA ÁN');
    expect(ws.getRow(2).getCell(9).value).toBe('(Ghi rõ họ tên, số thẻ)');
    expect(ws.getRow(3).values).toEqual([undefined, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    await expect(parseTongDatWorkbook(buf)).rejects.toMatchObject({ code: 'IMPORT_EMPTY' });
  });

  it('điền dữ liệu từ hàng 4 của tệp mẫu rồi nhập lại: đọc đủ cột, bỏ STT, không coi dòng số cột là dữ liệu', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildTongDatTemplate()) as unknown as ArrayBuffer);
    wb.worksheets[0]!.addRow([
      1,
      'Bản án',
      '12A/2026/QĐ-TA ngày 10/10/2026',
      'TAND quận Hai Bà Trưng',
      null,
      null,
      '15/10/2026',
      'Trực tiếp',
      'Nguyễn Văn A, số thẻ 123',
      'Giao tại nhà',
      'Hồ sơ A',
      '0912 345 678',
      'Khách quen',
    ]);
    const r = await parseTongDatWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({
      line: 4,
      title: 'Hồ sơ A',
      errors: [],
      warnings: [],
      attributes: {
        loai_van_ban: 'Bản án',
        co_quan_toa_an: 'TAND quận Hai Bà Trưng',
        ngay_tong_dat: '15/10/2026',
        hinh_thuc_tong_dat: 'Trực tiếp',
        thua_hanh_vien: 'Nguyễn Văn A, số thẻ 123',
        ghi_chu: 'Giao tại nhà',
        so_dien_thoai: '0912 345 678',
        note: 'Khách quen',
      },
    });
    expect(r.ignored).toEqual([]);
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

describe('nhập Excel Tống đạt: sổ theo dõi tống đạt của văn phòng', () => {
  it('tiêu đề hai tầng có ô gộp: nhận đủ 3 cột cơ quan, thừa hành viên, bỏ STT và dòng số cột', async () => {
    const r = await parseTongDatWorkbook(
      await paperLedger([
        [
          1,
          'Quyết định',
          '45/QĐ-THA ngày 11/10/2026',
          null,
          'Chi cục THADS quận Cầu Giấy',
          null,
          new Date(Date.UTC(2026, 9, 16)),
          'niem yet',
          'Trần B, số thẻ 77',
          null,
        ],
        [
          2,
          'Bản án',
          '9/2026/DS-ST',
          'TAND thành phố',
          null,
          'VKSND quận',
          '17/10/2026',
          'Qua bưu chính',
          null,
          'Gửi đảm bảo',
        ],
      ]),
    );
    expect(r.rows.map((x) => x.line)).toEqual([4, 5]);
    expect(r.rows[0]).toMatchObject({
      errors: [],
      warnings: [],
      attributes: {
        loai_van_ban: 'Quyết định',
        so_ngay_van_ban: '45/QĐ-THA ngày 11/10/2026',
        co_quan_thads: 'Chi cục THADS quận Cầu Giấy',
        ngay_tong_dat: '16/10/2026',
        hinh_thuc_tong_dat: 'Niêm yết',
        thua_hanh_vien: 'Trần B, số thẻ 77',
      },
    });
    expect(r.rows[0]!.attributes.co_quan_toa_an).toBeUndefined();
    expect(r.rows[1]!.attributes).toMatchObject({
      co_quan_toa_an: 'TAND thành phố',
      co_quan_kiem_sat: 'VKSND quận',
      ghi_chu: 'Gửi đảm bảo',
    });
    expect(r.recognized).toHaveLength(9);
    expect(r.ignored).toEqual([]);
  });

  it('chưa có dòng nào: báo trống; tệp tiêu đề một tầng kiểu cũ vẫn nhập được và dòng dữ liệu đầu không bị nuốt', async () => {
    await expect(parseTongDatWorkbook(await paperLedger([]))).rejects.toMatchObject({
      code: 'IMPORT_EMPTY',
    });
    const old = await parseTongDatWorkbook(
      await sheet([
        [
          'Loại văn bản',
          'Cơ quan giao: Tòa án',
          'Cơ quan giao: Cơ quan THADS',
          'Thừa hành viên thực hiện (họ tên, số thẻ)',
        ],
        ['Tòa án', 'TAND A', 'THADS B', 'C'],
      ]),
    );
    expect(old.rows).toHaveLength(1);
    expect(old.rows[0]!.line).toBe(2);
    expect(old.rows[0]!.attributes).toMatchObject({
      loai_van_ban: 'Tòa án',
      co_quan_toa_an: 'TAND A',
      co_quan_thads: 'THADS B',
      thua_hanh_vien: 'C',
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

/** Zip tối thiểu một mục, cho phép khai SAI kích thước giải nén (như tệp độc hại). */
function zipWith(name: string, raw: Buffer, claimedSize: number): Buffer {
  const data = deflateRawSync(raw);
  const nm = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc32(raw), 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(claimedSize, 22);
  local.writeUInt16LE(nm.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc32(raw), 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(claimedSize, 24);
  central.writeUInt16LE(nm.length, 28);
  const localPart = Buffer.concat([local, nm, data]);
  const cd = Buffer.concat([central, nm]);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(localPart.length, 16);
  return Buffer.concat([localPart, cd, eocd]);
}

describe('nhập Excel Tống đạt: tệp thưa', () => {
  it('một ô ở dòng rất xa không làm quét hàng triệu dòng và dòng đó vẫn đọc được', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Tống đạt');
    ws.addRow(HEAD);
    ws.addRow(['A', '1', 'T', null]);
    ws.getCell(1_000_000, 1).value = 'Cuối';
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const t0 = Date.now();
    const r = await parseTongDatWorkbook(buf);
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(r.rows.map((x) => x.line)).toEqual([2, 1_000_000]);
  });
});

describe('nhập Excel Tống đạt: chặn zip bomb', () => {
  it('khai kích thước giải nén nhỏ nhưng dữ liệu thật rất lớn vẫn bị chặn (không tin số khai báo)', async () => {
    const bomb = zipWith('xl/worksheets/sheet1.xml', Buffer.alloc(80 * 1024 * 1024), 100);
    expect(bomb.length).toBeLessThan(200 * 1024); // vài chục KB nén, qua được trần 5 MB của tệp
    expect(() => assertSafeXlsx(bomb)).toThrowError(
      expect.objectContaining({ code: 'IMPORT_UNZIP_TOO_LARGE' }),
    );
    await expect(parseTongDatWorkbook(bomb)).rejects.toMatchObject({
      code: 'IMPORT_UNZIP_TOO_LARGE',
    });
  });

  it('tệp xlsx thật và tệp zip nhỏ vẫn qua; dữ liệu nén hỏng bị từ chối', async () => {
    expect(() => assertSafeXlsx(zipWith('a.txt', Buffer.from('xin chào'), 8))).not.toThrow();
    const ok = await sheet([HEAD, ['A', '1', 'T', null]]);
    expect(() => assertSafeXlsx(ok)).not.toThrow();
    const broken = zipWith('a.txt', Buffer.from('xin chào xin chào'), 17);
    broken[35] = 0xff;

    expect(() => assertSafeXlsx(broken)).toThrowError(
      expect.objectContaining({ code: 'IMPORT_NOT_XLSX' }),
    );
  });
});
