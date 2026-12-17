import { describe, expect, it } from 'vitest';
import { buildDigests } from '../reminders/digest';
import { renderLoginLinkMail } from './login-link';
import { buttonLabel, renderNoticeMail } from './notice';
import { renderPasswordResetMail } from './password-reset';
import { brandInitials } from './layout';
import { renderReminderDigestMail } from './reminder-digest';
import { renderTestMail } from './test-mail';

describe('email HTML', () => {
  it('thư đăng nhập chỉ có một link, không chứa mã, giữ bản text', async () => {
    const url = 'https://app.test/xac-thuc?t=abc.def';
    const m = await renderLoginLinkMail({ url, validMinutes: 15 });
    expect(m.text).toContain(url);
    expect(m.text.match(/https?:\/\//g)).toHaveLength(1);
    expect(m.html).toContain(`href="${url}"`);
    expect(m.html).toContain('Nhận mã đăng nhập');
    expect(m.html).not.toMatch(/\b\d{6}\b/);
  });

  it('escape dữ liệu động trong thư nhắc hạn', async () => {
    const [d] = buildDigests([
      {
        notification_id: 'n1',
        user_id: 'u1',
        email: 'a@example.test',
        office_id: 'o1',
        office_name: 'VP <b>A</b>',
        kind: 'DEADLINE_OVERDUE',
        domain: 'CONG_VAN',
        label: 'X & "Y"',
        deadline_at: new Date('2026-10-20T03:00:00Z'),
      },
    ]);
    const html = await renderReminderDigestMail(d!);
    expect(html).not.toContain('<b>A</b>');
    expect(html).toContain('VP &lt;b&gt;A&lt;/b&gt;');
    expect(html).toContain('X &amp; &quot;Y&quot;');
    expect(html).toContain('Đã quá hạn');
  });

  it('thư thử có html và text', async () => {
    const m = await renderTestMail();
    expect(m.html).toContain('<!doctype html>'.toLowerCase());
    expect(m.text.length).toBeGreaterThan(0);
  });

  const brand = {
    name: 'Văn phòng Thừa hành viên Hai Bà Trưng',
    logoUrl: 'https://vp.test/api/public/brand/logo?tenantId=t&officeId=o&v=1',
  };

  it('thư thông báo dùng tên và logo văn phòng, không còn "Legal Office"/"LO"', async () => {
    const m = await renderNoticeMail({
      subject: 'Bạn được cấp thêm quyền: Xóa file scan',
      body: 'Quản trị viên đã cấp thêm cho bạn quyền "Xóa file scan".\nBạn có thể xóa file scan của hồ sơ.',
      url: 'https://vp.test/',
      link: '/',
      mailClass: 'security',
      brand,
    });
    expect(m.html).toContain('Văn phòng Thừa hành viên Hai Bà Trưng');
    expect(m.html).toContain('<img');
    expect(m.html).toContain('alt="Văn phòng Thừa hành viên Hai Bà Trưng"');
    expect(m.html).not.toContain('Legal Office');
    expect(m.html).not.toMatch(/>LO</);
    expect(m.html).toContain('Mở hệ thống');
    expect(m.text).toContain('Mở hệ thống: https://vp.test/');
    expect(m.text).not.toMatch(/dms\./);
    expect(m.html).toContain('Thư tự động từ Văn phòng Thừa hành viên Hai Bà Trưng');
  });

  it('chưa có logo: vẽ ô chữ cái đầu; tên văn phòng được escape', async () => {
    const m = await renderNoticeMail({
      subject: 'x',
      body: 'y',
      url: null,
      mailClass: 'work',
      brand: { name: 'VP <script>', logoUrl: null },
    });
    expect(m.html).not.toContain('<img');
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('VP &lt;script&gt;');
    expect(m.html).toContain('>VS<');
    expect(brandInitials('Văn phòng Thừa hành viên')).toBe('VP');
    expect(brandInitials('  ')).toBe('VP');
    expect(brandInitials('Đoàn')).toBe('Đ');
  });

  it('nút theo nơi dẫn tới, dùng tên mục như trên giao diện', () => {
    expect(buttonLabel('/')).toBe('Mở hệ thống');
    expect(buttonLabel(null)).toBe('Mở hệ thống');
    expect(buttonLabel(undefined)).toBe('Mở trong hệ thống');
    expect(buttonLabel('/login')).toBe('Đăng nhập');
    expect(buttonLabel('/quan-tri/gan-thv')).toBe('Mở trang quản trị');
    expect(buttonLabel('/dms/vi-bang/abc')).toBe('Mở hồ sơ');
    expect(buttonLabel('/thong-bao')).toBe('Xem thông báo');
  });

  it('chân thư chỉ đúng chỗ tắt thư công việc (mục Thông báo)', async () => {
    const work = await renderNoticeMail({ subject: 'x', body: 'y', url: null, mailClass: 'work' });
    expect(work.text).toContain('mục Thông báo');
    expect(work.text).not.toContain('Hồ sơ cá nhân');
    const sec = await renderNoticeMail({
      subject: 'x',
      body: 'y',
      url: null,
      mailClass: 'security',
    });
    expect(sec.text).toContain('luôn được gửi');
  });

  it('thư đặt lại mật khẩu: tiêu đề và khung mang tên văn phòng', async () => {
    const m = await renderPasswordResetMail({
      url: 'https://vp.test/dat-lai-mat-khau?t=a.b',
      validMinutes: 30,
      brand,
    });
    expect(m.subject).toBe('Đặt lại mật khẩu - Văn phòng Thừa hành viên Hai Bà Trưng');
    expect(m.html).toContain('Văn phòng Thừa hành viên Hai Bà Trưng');
    expect(m.html).not.toContain('Legal Office');
  });
});
