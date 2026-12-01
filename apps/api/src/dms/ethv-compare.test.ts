import { describe, expect, it } from 'vitest';
import { compareEthvObserved } from './ethv-compare';

const expected = {
  soVibang: '37/2026/VB-THV',
  ngayLap: '31/10/2026',
  thvHoTen: 'Nguyễn Văn Test',
  thvSoThe: 'TEST-001',
  thongTinSuKien: 'Dòng 1\nDòng 2',
};

describe('compareEthvObserved', () => {
  it('khớp khi chỉ khác xuống dòng CRLF và khoảng trắng hai đầu', () => {
    const r = compareEthvObserved(expected, {
      ...expected,
      thongTinSuKien: ' Dòng 1\r\nDòng 2  ',
    });
    expect(r).toEqual({ match: true, mismatch: [], unobserved: [] });
  });
  it('báo đúng ô lệch, kể cả lệch một ký tự', () => {
    const r = compareEthvObserved(expected, { ...expected, thvSoThe: 'TEST-002' });
    expect(r.match).toBe(false);
    expect(r.mismatch).toEqual(['thvSoThe']);
  });
  it('ô không đọc lại được thì không coi là khớp', () => {
    const r = compareEthvObserved(expected, { ...expected, ngayLap: null, soVibang: undefined });
    expect(r.match).toBe(false);
    expect(r.unobserved).toEqual(['soVibang', 'ngayLap']);
  });
  it('dấu tổ hợp và dựng sẵn coi là một', () => {
    const r = compareEthvObserved(
      { ...expected, thvHoTen: 'Nguyễn' },
      { ...expected, thvHoTen: 'Nguyễn' },
    );
    expect(r.mismatch).toEqual([]);
  });
});
