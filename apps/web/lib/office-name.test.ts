import { describe, expect, it } from 'vitest';
import { pickOfficeName } from './office-name';

describe('pickOfficeName', () => {
  it('ưu tiên tên hiển thị đã đổi', () => {
    expect(pickOfficeName({ officeName: 'A', legalName: 'A', displayName: 'Văn phòng B' })).toBe(
      'Văn phòng B',
    );
  });
  it('dùng tên pháp lý khi chỉ đổi tên pháp lý', () => {
    expect(pickOfficeName({ officeName: 'A', legalName: 'Văn phòng C', displayName: 'A' })).toBe(
      'Văn phòng C',
    );
  });
  it('chưa đổi gì thì dùng tên gốc, thiếu dữ liệu thì null', () => {
    expect(pickOfficeName({ officeName: 'A', legalName: 'A', displayName: 'A' })).toBe('A');
    expect(pickOfficeName({})).toBeNull();
  });
});
