import { describe, expect, it } from 'vitest';
import { clientIp } from './client-ip';

describe('clientIp', () => {
  it('giữ IPv4 và IPv6 hợp lệ, gộp IPv4 viết theo kiểu IPv6', () => {
    expect(clientIp('203.0.113.7')).toBe('203.0.113.7');
    expect(clientIp('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(clientIp('2001:db8::1')).toBe('2001:db8::1');
    expect(clientIp('fe80::1%eth0')).toBe('fe80::1');
  });

  it('trả null khi trống hoặc không phải địa chỉ', () => {
    expect(clientIp(undefined)).toBeNull();
    expect(clientIp('')).toBeNull();
    expect(clientIp('abc; DROP TABLE x')).toBeNull();
  });
});
