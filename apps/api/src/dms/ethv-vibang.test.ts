import { describe, expect, it } from 'vitest';
import {
  ETHV_NOTE_MAX,
  buildEthvVibang,
  ethvVibangNumber,
  normalizeEthvContent,
  parseEthvDate,
  type EthvVibangInput,
} from './ethv-vibang';

const base: EthvVibangInput = {
  status: 'RECORDED',
  voided: false,
  caseNumber: '037/2026/VB-THV',
  dateText: '31/10/2026',
  content: 'Ghi nhận việc giao nhận tiền tại địa chỉ A.',
  thv: {
    fullName: 'Nguyễn Văn Test',
    cardNo: 'TEST-001',
    status: 'ACTIVE',
    effectiveFrom: '2026-01-01',
    effectiveTo: null,
  },
  hasScan: true,
  today: '2026-12-01',
};

const codes = (r: ReturnType<typeof buildEthvVibang>) => r.issues.map((i) => i.code);

describe('ethvVibangNumber', () => {
  it('bỏ số 0 đầu của phần số', () => {
    expect(ethvVibangNumber('037/2026/VB-THV')).toEqual({ value: '37/2026/VB-THV', year: 2026 });
    expect(ethvVibangNumber('005/2026/VB-THV')?.value).toBe('5/2026/VB-THV');
  });
  it('giữ nguyên số từ 3 chữ số trở lên', () => {
    expect(ethvVibangNumber('1234/2027/VB-THV')?.value).toBe('1234/2027/VB-THV');
    expect(ethvVibangNumber('100/2026/VB-THV')?.value).toBe('100/2026/VB-THV');
  });
  it('từ chối dạng khác (ký hiệu cũ, số 0, thiếu năm)', () => {
    expect(ethvVibangNumber('037/2026/VB-TPL')).toBeNull();
    expect(ethvVibangNumber('000/2026/VB-THV')).toBeNull();
    expect(ethvVibangNumber('37/26/VB-THV')).toBeNull();
    expect(ethvVibangNumber('TEST-002/2026')).toBeNull();
    expect(ethvVibangNumber('')).toBeNull();
    expect(ethvVibangNumber(null)).toBeNull();
  });
});

describe('parseEthvDate', () => {
  const ok = (s: string) => {
    const r = parseEthvDate(s);
    return r.kind === 'ok' ? r.ddmmyyyy : r.kind;
  };
  it('chấp nhận các cách viết thường gặp và đưa về DD/MM/YYYY', () => {
    expect(ok('31/10/2026')).toBe('31/10/2026');
    expect(ok('ngày 31/10/2026')).toBe('31/10/2026');
    expect(ok('Ngày 5/3/2026')).toBe('05/03/2026');
    expect(ok('31-10-2026')).toBe('31/10/2026');
    expect(ok('31.10.2026')).toBe('31/10/2026');
    expect(ok('31 / 10 / 2026')).toBe('31/10/2026');
    expect(ok('2026-10-31')).toBe('31/10/2026');
    expect(ok('ngày 31 tháng 10 năm 2026')).toBe('31/10/2026');
  });
  it('báo thiếu, không hợp lệ, nhiều ngày; không đoán', () => {
    expect(ok('')).toBe('missing');
    expect(ok('chưa có')).toBe('missing');
    expect(ok('31/02/2026')).toBe('invalid');
    expect(ok('13/13/2026')).toBe('invalid');
    expect(ok('1/2/2026 và 3/4/2026')).toBe('ambiguous');
  });
  it('số hồ sơ nhập tay kiểu cũ kèm ngày: lấy ngày và đánh dấu có chữ thừa', () => {
    const r = parseEthvDate('TEST-002/2026 ngày 24/10/2026');
    expect(r).toMatchObject({ kind: 'ok', ddmmyyyy: '24/10/2026', extraText: true });
    expect(parseEthvDate('ngày 24/10/2026')).toMatchObject({ extraText: false });
  });
});

describe('normalizeEthvContent', () => {
  it('đưa xuống dòng về LF, bỏ khoảng trắng hai đầu, không đổi chữ', () => {
    expect(normalizeEthvContent('  a\r\nb\rc\n  ')).toBe('a\nb\nc');
  });
  it('chữ có dấu dạng tổ hợp được đưa về dạng dựng sẵn (đếm đúng ký tự)', () => {
    const decomposed = 'ế'.repeat(10); // 3 đơn vị mỗi chữ
    expect(decomposed.length).toBe(30);
    expect(normalizeEthvContent(decomposed)).toBe('ế'.repeat(10));
  });
});

describe('buildEthvVibang', () => {
  it('hồ sơ đầy đủ: sẵn sàng, không lỗi, 5 ô đúng định dạng eTHV', () => {
    const r = buildEthvVibang(base);
    expect(r.ready).toBe(true);
    expect(r.issues).toEqual([]);
    expect(r.fields).toEqual({
      soVibang: '37/2026/VB-THV',
      ngayLap: '31/10/2026',
      thvHoTen: 'Nguyễn Văn Test',
      thvSoThe: 'TEST-001',
      thongTinSuKien: 'Ghi nhận việc giao nhận tiền tại địa chỉ A.',
    });
  });

  it('chỉ hồ sơ đã ghi sổ và chưa hủy', () => {
    expect(codes(buildEthvVibang({ ...base, status: 'DRAFT' }))).toContain('NOT_RECORDED');
    expect(buildEthvVibang({ ...base, voided: true }).ready).toBe(false);
  });

  it('đúng 1000 ký tự được, 1001 thì lỗi và không bị cắt', () => {
    const exact = buildEthvVibang({ ...base, content: 'a'.repeat(ETHV_NOTE_MAX) });
    expect(exact.ready).toBe(true);
    expect(exact.contentLength).toBe(1000);
    expect(codes(exact)).toContain('CONTENT_NEAR_LIMIT');

    const over = buildEthvVibang({ ...base, content: 'a'.repeat(ETHV_NOTE_MAX + 1) });
    expect(over.ready).toBe(false);
    expect(codes(over)).toContain('CONTENT_TOO_LONG');
    expect(over.fields.thongTinSuKien).toHaveLength(1001);
    expect(over.issues.find((i) => i.code === 'CONTENT_TOO_LONG')?.message).toContain('thừa 1');
  });

  it('khoảng trắng và xuống dòng thừa hai đầu không tính vào giới hạn', () => {
    const r = buildEthvVibang({ ...base, content: `\n\n${'a'.repeat(1000)}  \r\n` });
    expect(r.ready).toBe(true);
    expect(r.contentLength).toBe(1000);
  });

  it('nội dung trống là lỗi; dưới 950 ký tự không cảnh báo', () => {
    expect(codes(buildEthvVibang({ ...base, content: '  ' }))).toContain('CONTENT_MISSING');
    expect(codes(buildEthvVibang({ ...base, content: 'a'.repeat(949) }))).toEqual([]);
  });

  it('thiếu số, sai dạng số, thiếu ngày, thiếu THV đều là lỗi chặn', () => {
    expect(codes(buildEthvVibang({ ...base, caseNumber: null }))).toContain('NUMBER_MISSING');
    expect(codes(buildEthvVibang({ ...base, caseNumber: '037/2026/VB-TPL' }))).toContain(
      'NUMBER_FORMAT',
    );
    expect(codes(buildEthvVibang({ ...base, dateText: '' }))).toContain('DATE_MISSING');
    expect(codes(buildEthvVibang({ ...base, dateText: '30/02/2026' }))).toContain('DATE_INVALID');
    expect(codes(buildEthvVibang({ ...base, thv: null }))).toContain('THV_MISSING');
  });

  it('cảnh báo (không chặn): năm lệch, ngày tương lai, thẻ ngừng hiệu lực hoặc ngoài thời gian, thiếu scan', () => {
    const r = buildEthvVibang({
      ...base,
      caseNumber: '037/2025/VB-THV',
      dateText: '31/12/2026',
      thv: { ...base.thv!, status: 'SUSPENDED', effectiveTo: '2026-06-30' },
      hasScan: false,
    });
    expect(r.ready).toBe(true);
    expect(codes(r)).toEqual(
      expect.arrayContaining([
        'YEAR_MISMATCH',
        'DATE_FUTURE',
        'THV_NOT_ACTIVE',
        'THV_OUTSIDE_PERIOD',
        'SCAN_MISSING',
      ]),
    );
  });

  it('ô ngày có chữ thừa vẫn lấy được ngày nhưng cảnh báo', () => {
    const r = buildEthvVibang({ ...base, dateText: 'TEST-002/2026 ngày 24/10/2026' });
    expect(r.fields.ngayLap).toBe('24/10/2026');
    expect(codes(r)).toContain('DATE_EXTRA_TEXT');
    expect(r.ready).toBe(true);
  });
});
