import { describe, expect, it } from 'vitest';
import { BOOKS } from './books';
import {
  INCOMPLETE_PREVIEW_NOTICE,
  bookColumnKeys,
  checkBook,
  checkLogFilters,
} from './book-completeness';
import { buildBookPdf } from './book-pdf';

const stt = (...n: number[]) => n.map((x) => ({ stt: x }));

describe('tự kiểm tra sổ khi xuất', () => {
  it('đủ dòng: STT liền nhau, khớp bộ đếm và số dòng DB', () => {
    const c = checkBook(stt(1, 2, 3, 4), { last_stt: 4, expected_rows: 4, first_stt: 1 });
    expect(c).toMatchObject({ complete: true, rows: 4, missingCount: 0, missing: [], lastStt: 4 });
  });

  it('thiếu STT ở giữa và ở cuối thì liệt kê, đếm đủ, và báo chưa đủ', () => {
    const c = checkBook(stt(1, 2, 5, 6), { last_stt: 8, expected_rows: 6, first_stt: 1 });
    expect(c.complete).toBe(false);
    expect(c.missing).toEqual([3, 4, 7, 8]);
    expect(c.missingCount).toBe(4);
  });

  it('phần trước STT đầu tiên (sổ giấy khách dùng trước khi lên hệ thống) không tính là thiếu', () => {
    const c = checkBook(stt(120, 121, 122), { last_stt: 122, expected_rows: 3, first_stt: 120 });
    expect(c).toMatchObject({ complete: true, missingCount: 0, firstStt: 120 });
  });

  it('số dòng lấy được khác số dòng hiện hành trong DB thì chưa đủ dù STT liền nhau', () => {
    const c = checkBook(stt(1, 2, 3), { last_stt: 3, expected_rows: 5, first_stt: 1 });
    expect(c).toMatchObject({ complete: false, missingCount: 0, rows: 3, expectedRows: 5 });
  });

  it('sổ trống chưa có dòng nào thì đủ', () => {
    expect(checkBook([], { last_stt: 0, expected_rows: 0, first_stt: null }).complete).toBe(true);
  });

  it('danh sách STT thiếu chỉ giữ 50 số đầu nhưng đếm đủ', () => {
    const c = checkBook(stt(1), { last_stt: 200, expected_rows: 1, first_stt: 1 });
    expect(c.missing).toHaveLength(50);
    expect(c.missingCount).toBe(199);
  });

  it('nhật ký xuất ghi cờ đủ dòng, số thiếu và STT cuối', () => {
    const c = checkBook(stt(1, 3), { last_stt: 3, expected_rows: 3, first_stt: 1 });
    expect(checkLogFilters(c)).toEqual({ complete: false, missing: 1, last_stt: 3 });
  });

  it('khóa thuộc tính trả về chỉ gồm cột của sổ', () => {
    for (const spec of Object.values(BOOKS)) {
      expect(bookColumnKeys(spec)).toEqual(spec.columns.map((c) => c.key));
      expect(bookColumnKeys(spec)).not.toContain('so_dien_thoai');
    }
  });

  it('bản xem trước không đủ có dòng cảnh báo trên mọi trang, bản xuất thì không', async () => {
    const spec = BOOKS['S-02'];
    const rows = Array.from({ length: 60 }, (_, i) => ({
      stt: i + 1,
      case_title: `Hồ sơ ${i + 1}`,
      case_attributes: {},
      doc_kind: null,
      doc_attributes: null,
    }));
    const base = { spec, rows, year: 2026, officeName: 'VP thử' };
    const plain = await buildBookPdf(base);
    const marked = await buildBookPdf({ ...base, incompleteNotice: INCOMPLETE_PREVIEW_NOTICE });
    const count = (b: Buffer) => Number(/\/Count (\d+)/.exec(b.toString('latin1'))?.[1]);
    expect(count(marked)).toBe(count(plain));
    expect(marked.length).toBeGreaterThan(plain.length);
  });
});
