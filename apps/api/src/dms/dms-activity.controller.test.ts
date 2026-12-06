import { describe, expect, it } from 'vitest';
import { nextDayStart } from './dms-activity.controller';

describe('nextDayStart', () => {
  it('trả 00:00 giờ Việt Nam của ngày kế tiếp (đổi sang UTC)', () => {
    expect(nextDayStart('2026-12-06')).toBe('2026-12-06T17:00:00.000Z');
    expect(nextDayStart('2026-12-31')).toBe('2026-12-31T17:00:00.000Z');
    expect(nextDayStart('2028-02-28')).toBe('2028-02-28T17:00:00.000Z');
  });
});
