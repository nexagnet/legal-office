import { describe, expect, it } from 'vitest';
import {
  parsePeriodParams,
  periodLabel,
  periodReportToCsv,
  pivotPeriodRows,
  presetRanges,
  type PeriodRow,
} from '../lib/dms-report-period';

const r = (
  period: string,
  domain: string,
  recorded_cases: number,
  documents = 0,
  scans = 0,
  missing_scan_cases = 0,
): PeriodRow => ({ period, domain, recorded_cases, documents, scans, missing_scan_cases });

const rows = [
  r('2026-12-02', 'tongdat', 3, 3, 2, 1),
  r('2026-12-01', 'vibang', 2, 4, 4, 0),
  r('2026-12-02', 'vibang', 1, 1, 0, 1),
];

describe('tổng hợp số liệu theo ngày', () => {
  it('gộp mỗi kỳ một dòng, sắp theo thời gian, cột nghiệp vụ theo thứ tự chuẩn, có tổng', () => {
    const p = pivotPeriodRows(rows);
    expect(p.lines.map((l) => l.period)).toEqual(['2026-12-01', '2026-12-02']);
    expect(p.domains).toEqual(['vibang', 'tongdat']);
    expect(p.lines[1]).toMatchObject({
      recorded_cases: 4,
      documents: 4,
      scans: 2,
      missing_scan_cases: 2,
      byDomain: { tongdat: 3, vibang: 1 },
    });
    expect(p.totals).toEqual({ recorded_cases: 6, documents: 8, scans: 6, missing_scan_cases: 2 });
    expect(p.domainTotals).toEqual({ vibang: 3, tongdat: 3 });
  });

  it('lọc một nghiệp vụ', () => {
    const p = pivotPeriodRows(rows, 'vibang');
    expect(p.domains).toEqual(['vibang']);
    expect(p.totals.recorded_cases).toBe(3);
  });

  it('không có dữ liệu thì bảng rỗng, tổng bằng 0', () => {
    const p = pivotPeriodRows([]);
    expect(p.lines).toEqual([]);
    expect(p.totals.recorded_cases).toBe(0);
  });

  it('tham số URL: mặc định từ đầu tháng đến hôm nay; đảo ngày thì đổi chỗ; khoảng dài hơn một năm tự nhóm theo tháng', () => {
    expect(parsePeriodParams({}, '2026-12-04')).toEqual({
      from: '2026-12-01',
      to: '2026-12-04',
      unit: 'day',
      domain: undefined,
    });
    expect(parsePeriodParams({ from: '2026-12-10', to: '2026-12-01' }, '2026-12-20')).toMatchObject(
      {
        from: '2026-12-01',
        to: '2026-12-10',
      },
    );
    expect(parsePeriodParams({ from: 'abc', to: '2026-02-30' }, '2026-12-04')).toMatchObject({
      from: '2026-12-01',
      to: '2026-12-04',
    });
    expect(parsePeriodParams({ from: '2024-01-01', to: '2026-01-01', unit: 'day' }).unit).toBe(
      'month',
    );
    expect(parsePeriodParams({ nv: 'tongdat' }, '2026-12-04').domain).toBe('tongdat');
    expect(parsePeriodParams({ nv: '<x>' }, '2026-12-04').domain).toBeUndefined();
  });

  it('nhãn kỳ và mốc nhanh', () => {
    expect(periodLabel('2026-12-04', 'day')).toBe('04/12/2026');
    expect(periodLabel('2026-12-01', 'month')).toBe('12/2026');
    const [thang, truoc, quy, nam] = presetRanges('2026-01-15');
    expect(thang).toMatchObject({ from: '2026-01-01', to: '2026-01-15' });
    expect(truoc).toMatchObject({ from: '2025-12-01', to: '2025-12-31' });
    expect(quy).toMatchObject({ from: '2026-01-01' });
    expect(nam).toMatchObject({ from: '2026-01-01', unit: 'month' });
    expect(presetRanges('2026-03-10')[1]).toMatchObject({ from: '2026-02-01', to: '2026-02-28' });
  });

  it('CSV có BOM, tiêu đề, dòng tổng', () => {
    const csv = periodReportToCsv(pivotPeriodRows(rows), 'day');
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe(
      '"Ngày","Vi bằng","Tống đạt","Tổng hồ sơ ghi sổ","Tài liệu","Bản scan","Hồ sơ thiếu scan"',
    );
    expect(lines[1]).toBe('"01/12/2026","2","0","2","4","4","0"');
    expect(lines.at(-1)).toBe('"Tổng","3","3","6","8","6","2"');
  });
});
