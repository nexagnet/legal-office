import { isIP } from 'node:net';

/**
 * Địa chỉ mạng của người gọi (`req.ip`, đã tính proxy tin cậy) ở dạng Postgres `inet` nhận được; không hợp lệ thì null.
 * Bỏ tiền tố IPv4-trong-IPv6 để hai cách viết của một máy không thành hai máy.
 */
export function clientIp(raw: string | undefined): string | null {
  if (!raw) return null;
  const ip = raw.split('%')[0]!.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '');
  return isIP(ip) ? ip : null;
}
