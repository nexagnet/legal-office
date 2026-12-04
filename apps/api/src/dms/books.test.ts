import { describe, expect, it } from 'vitest';
import { BOOKS, BOOK_CODES, VANTHU_BOOKS, bookCells, bookForDomain, bookOf, toCsv } from './books';

describe('định nghĩa sổ nghiệp vụ', () => {
  it('số cột và thứ tự đúng mẫu: S-01 10 cột, S-02 7, S-04 11, S-05 12; cột đầu là STT', () => {
    expect(BOOK_CODES.map((c) => BOOKS[c].columns.length)).toEqual([10, 7, 11, 12]);
    for (const c of BOOK_CODES) {
      const cols = BOOKS[c].columns;
      expect(cols[0]).toMatchObject({ no: 1, key: 'stt' });
      expect(cols.map((x) => x.no)).toEqual(cols.map((_, i) => i + 1));
    }
  });

  it('mỗi miền ứng với đúng một sổ', () => {
    expect(bookForDomain('vibang')?.code).toBe('S-02');
    expect(bookForDomain('tongdat')?.code).toBe('S-01');
    expect(bookForDomain('xacminh')?.code).toBe('S-04');
    expect(bookForDomain('tochuc')?.code).toBe('S-05');
    expect(bookForDomain('khac')).toBeUndefined();
  });

  it('không tự điền hộ: ô thiếu để trống; dòng S-01 cũ (theo giấy tờ) vẫn đọc được từ thuộc tính giấy tờ; cột cơ quan giao hiện đúng tên đã nhập (giá trị ✓ cũ vẫn giữ nguyên)', () => {
    const row = {
      stt: 3,
      case_title: 't',
      case_attributes: {},
      doc_kind: 'Giấy triệu tập',
      doc_attributes: { co_quan_thads: 'x', so_ngay_van_ban: '45/GTT, 02/10/2026' },
    };
    expect(bookCells(BOOKS['S-01'], row)).toEqual([
      '3',
      'Giấy triệu tập',
      '45/GTT, 02/10/2026',
      '',
      'x',
      '',
      '',
      '',
      '',
      '',
    ]);
    expect(bookCells(BOOKS['S-02'], { ...row, case_attributes: { nguoi_yeu_cau: 'A' } })).toEqual([
      '3',
      'A',
      '',
      '',
      '',
      '',
      '',
    ]);
  });

  it('cột số tự cấp: ghép số hồ sơ với ngày người nhập (Vi bằng, Xác minh, Tổ chức)', () => {
    const base = { stt: 37, case_title: 't', doc_kind: null, doc_attributes: null };
    const vb = {
      ...base,
      case_number: '037/2026/VB-THV',
      case_attributes: { so_ngay_vi_bang: '31/10/2026' },
    };
    expect(bookCells(BOOKS['S-02'], vb)[3]).toBe('037/2026/VB-THV ngày 31/10/2026');
    // Giá trị cũ "ngày 31/10/2026" không bị lặp chữ "ngày".
    const old = { ...vb, case_attributes: { so_ngay_vi_bang: 'ngày 31/10/2026' } };
    expect(bookCells(BOOKS['S-02'], old)[3]).toBe('037/2026/VB-THV ngày 31/10/2026');
    // Giá trị cũ đã có số nhập tay thì giữ nguyên, không gắn thêm số.
    const legacy = {
      ...vb,
      case_attributes: { so_ngay_vi_bang: 'TEST-002/2026 ngày 24/10/2026' },
    };
    expect(bookCells(BOOKS['S-02'], legacy)[3]).toBe('TEST-002/2026 ngày 24/10/2026');
    // Chưa nhập ngày: chỉ hiện số. Chưa có số (nháp): chỉ hiện phần ngày.
    expect(bookCells(BOOKS['S-02'], { ...vb, case_attributes: {} })[3]).toBe('037/2026/VB-THV');
    expect(bookCells(BOOKS['S-02'], { ...vb, case_number: null })[3]).toBe('31/10/2026');
    const xm = {
      ...base,
      case_number: '012/2026/HĐDV-XM',
      case_attributes: { hop_dong_dich_vu: '01/11/2026' },
    };
    expect(bookCells(BOOKS['S-04'], xm)[1]).toBe('012/2026/HĐDV-XM ngày 01/11/2026');
    const tc = {
      ...base,
      case_number: '005/2026/HĐDV-THA',
      case_attributes: { hop_dong_dich_vu: '02/11/2026' },
    };
    expect(bookCells(BOOKS['S-05'], tc)[1]).toBe('005/2026/HĐDV-THA ngày 02/11/2026');
  });

  it('Tống đạt S-01: một hồ sơ một dòng, cột 3 là chữ người nhập, không tự gắn số', () => {
    const row = {
      stt: 20,
      case_title: 't',
      case_number: '020/2026/TĐ-TPL',
      case_attributes: {
        loai_van_ban: 'Bản án',
        so_ngay_van_ban: 'Số 12A/2026/QĐ-TA ngày 10/10/2026',
        co_quan_toa_an: 'x',
        ngay_tong_dat: '15/10/2026',
      },
      doc_kind: null,
      doc_attributes: null,
    };
    expect(BOOKS['S-01'].source).toBe('case');
    expect(bookCells(BOOKS['S-01'], row).slice(0, 7)).toEqual([
      '20',
      'Bản án',
      'Số 12A/2026/QĐ-TA ngày 10/10/2026',
      'x',
      '',
      '',
      '15/10/2026',
    ]);
  });

  it('CSV có BOM, thoát dấu, và chặn chèn công thức', () => {
    const csv = toCsv(BOOKS['S-02'], [
      {
        stt: 1,
        case_title: 't',
        case_attributes: { nguoi_yeu_cau: 'Trần, "Việt"', noi_dung_yeu_cau: '=HYPERLINK("x")' },
        doc_kind: null,
        doc_attributes: null,
      },
    ]);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toContain('"Trần, ""Việt"""');
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe('sổ Văn thư', () => {
  it('ba sổ có cột đúng Figma và chỉ cấp số tự động ở cột Số đến/STT', () => {
    expect(VANTHU_BOOKS['VT-DEN'].columns.map((c) => c.heading)).toContain('Số đến');
    expect(VANTHU_BOOKS['VT-DI'].columns[0]?.key).toBe('stt');
    expect(bookForDomain('vtnb')?.code).toBe('VT-NB');
    expect(bookOf('VT-DEN')?.domain).toBe('vtden');
  });
  it('trích yếu lấy từ tiêu đề hồ sơ, số ký hiệu từ thuộc tính', () => {
    const cells = bookCells(VANTHU_BOOKS['VT-DI'], {
      stt: 3,
      case_title: 'Công văn đề nghị',
      case_attributes: { so_ky_hieu: '05/CV-VP' },
      doc_kind: null,
      doc_attributes: null,
    });
    expect(cells.slice(0, 4)).toEqual(['3', '05/CV-VP', '', 'Công văn đề nghị']);
  });
});

describe('hồ sơ đã hủy (migration 0140)', () => {
  const row = {
    stt: 5,
    case_title: 'VB',
    case_attributes: { ghi_chu: 'Có phụ lục' },
    doc_kind: null,
    doc_attributes: null,
    case_number: '005/2026/VB-THV',
  };
  it('nối "Đã hủy vi bằng" vào cột Ghi chú, giữ nguyên STT và ghi chú cũ', () => {
    const spec = BOOKS['S-02'];
    const cells = bookCells(spec, { ...row, void_note: 'Đã hủy vi bằng' });
    expect(cells[0]).toBe('5');
    expect(cells[cells.length - 1]).toBe('Có phụ lục. Đã hủy vi bằng');
  });
  it('ghi chú trống thì chỉ có chữ hủy; chưa hủy thì không đổi', () => {
    const spec = BOOKS['S-04'];
    const empty = { ...row, case_attributes: {} };
    expect(bookCells(spec, { ...empty, void_note: 'Đã hủy xác minh' }).at(-1)).toBe(
      'Đã hủy xác minh',
    );
    expect(bookCells(spec, empty).at(-1)).toBe('');
  });
});
