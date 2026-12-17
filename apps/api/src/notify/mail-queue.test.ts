import { describe, expect, it } from 'vitest';
import { renderNoticeMail } from '../mail/notice';
import { tmpdir } from 'node:os';
import { diskUsedPercent, limitsFromEnv, mailTenantIds, redact } from './mail-queue';

describe('hàng đợi thư', () => {
  it('đọc giới hạn từ môi trường, giá trị sai thì dùng mặc định', () => {
    expect(limitsFromEnv({})).toMatchObject({ perHour: 100, perUserPerHour: 10, maxAttempts: 5 });
    expect(limitsFromEnv({ MAIL_MAX_PER_HOUR: '30', MAIL_MAX_ATTEMPTS: 'abc' })).toMatchObject({
      perHour: 30,
      maxAttempts: 5,
    });
  });

  it('dùng danh sách tenant của nhắc hạn khi không đặt MAIL_TENANT_IDS', () => {
    expect(mailTenantIds({ REMINDER_TENANT_IDS: 'a, b' })).toEqual(['a', 'b']);
    expect(mailTenantIds({ MAIL_TENANT_IDS: 'x', REMINDER_TENANT_IDS: 'a' })).toEqual(['x']);
    expect(mailTenantIds({})).toEqual([]);
  });

  it('bỏ địa chỉ email khỏi thông báo lỗi', () => {
    expect(redact('550 <a.b@vp.test>: Recipient rejected for c@d.vn')).not.toMatch(/@/);
  });

  it('thư thông báo escape nội dung, có nút khi có địa chỉ, không có nút khi không', async () => {
    const withUrl = await renderNoticeMail({
      subject: 'Gắn hồ sơ <b>12</b>',
      body: 'Dòng 1 & "2"\nDòng 3',
      url: 'https://app.test/dms/xem/c1',
      mailClass: 'work',
    });
    expect(withUrl.html).not.toContain('<b>12</b>');
    expect(withUrl.html).toContain('&amp;');
    expect(withUrl.html).toContain('href="https://app.test/dms/xem/c1"');
    expect(withUrl.text).toContain('Mở trong hệ thống: https://app.test/dms/xem/c1');
    expect(withUrl.text).toContain('mục Thông báo');
    const none = await renderNoticeMail({
      subject: 'X',
      body: 'Y',
      url: null,
      mailClass: 'security',
    });
    expect(none.html).not.toContain('Mở trong hệ thống');
    expect(none.text).toContain('luôn được gửi');
  });

  it('đo phần trăm ổ đĩa đã dùng; đường dẫn không đọc được thì trả null', async () => {
    const used = await diskUsedPercent(tmpdir());
    expect(used).not.toBeNull();
    expect(used!).toBeGreaterThanOrEqual(0);
    expect(used!).toBeLessThanOrEqual(100);
    expect(await diskUsedPercent('/khong/co/duong/dan/nay')).toBeNull();
  });
});
