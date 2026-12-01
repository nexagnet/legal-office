import { describe, expect, it } from 'vitest';
import { ethvDeclareDue, isEthvOverdue, vnToday } from './ethv-deadline';

const cal = { workingWeekdays: [1, 2, 3, 4, 5], holidays: [] as string[] };

describe('ethvDeclareDue', () => {
  it('3 ngày làm việc sau ngày lập, bỏ cuối tuần', () => {
    // 2026-10-30 là thứ Sáu: T2, T3, T4 kế tiếp.
    expect(ethvDeclareDue('30/10/2026', cal)).toBe('2026-11-04');
    // 2026-11-02 là thứ Hai: T3, T4, T5.
    expect(ethvDeclareDue('02/11/2026', cal)).toBe('2026-11-05');
  });
  it('bỏ ngày lễ trong lịch văn phòng', () => {
    expect(ethvDeclareDue('02/11/2026', { ...cal, holidays: ['2026-11-03'] })).toBe('2026-11-06');
  });
  it('ngày không đọc được thì null', () => {
    expect(ethvDeclareDue('2026-11-02', cal)).toBeNull();
    expect(ethvDeclareDue('', cal)).toBeNull();
  });
});

describe('isEthvOverdue', () => {
  it('hết ngày hạn mới là quá hạn (ngày hạn vẫn còn hạn)', () => {
    const lap = '02/11/2026'; // hạn 05/11/2026
    expect(isEthvOverdue(lap, new Date('2026-11-05T16:00:00+07:00'), cal)).toBe(false);
    expect(isEthvOverdue(lap, new Date('2026-11-06T00:30:00+07:00'), cal)).toBe(true);
  });
  it('tính theo giờ Việt Nam, không theo UTC', () => {
    // 2026-11-05 18:00 UTC là 01:00 ngày 06/11 ở Việt Nam.
    expect(isEthvOverdue('02/11/2026', new Date('2026-11-05T18:00:00Z'), cal)).toBe(true);
    expect(vnToday(new Date('2026-11-05T18:00:00Z'))).toBe('2026-11-06');
  });
});
