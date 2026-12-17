import type { MailBrand } from '../brand/brand';
import { card, heading, paragraph, renderLayout } from './layout';
import type { RenderedMail } from './rendered-mail';

export async function renderTestMail(brand?: MailBrand): Promise<RenderedMail> {
  const subject = `${brand?.name ?? 'Hệ thống'}: thư thử cấu hình email`;
  const sentence =
    'Đây là thư thử. Cấu hình gửi thư đang hoạt động; thư nhắc hạn và thông báo sẽ được gửi theo lịch đã cài.';
  const html = await renderLayout({
    brand,
    title: subject,
    preheader: 'Cấu hình gửi thư đang hoạt động.',
    footerNote: 'Thư thử do quản trị viên yêu cầu từ trang cấu hình email.',
    body: card([heading('Thư thử cấu hình email'), paragraph(sentence)].join('')),
  });
  return { subject, html, text: sentence };
}
