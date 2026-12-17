import type { MailBrand } from '../brand/brand';
import {
  card,
  escapeHtml,
  heading,
  MAIL_COLORS,
  paragraph,
  primaryButton,
  renderLayout,
} from './layout';
import type { RenderedMail } from './rendered-mail';

/** Thư đặt lại mật khẩu: chỉ chứa một liên kết dùng một lần, hết hạn sau ít phút. */
export async function renderPasswordResetMail(input: {
  readonly url: string;
  readonly validMinutes: number;
  readonly brand?: MailBrand;
}): Promise<RenderedMail> {
  const subject = `Đặt lại mật khẩu${input.brand ? ` - ${input.brand.name}` : ''}`;
  const html = await renderLayout({
    brand: input.brand,
    title: subject,
    preheader: 'Bấm vào nút để đặt mật khẩu mới.',
    footerNote: 'Nếu bạn không yêu cầu, cứ bỏ qua thư này; mật khẩu hiện tại vẫn giữ nguyên.',
    body: card(
      [
        heading('Đặt lại mật khẩu'),
        paragraph('Hệ thống nhận được yêu cầu đặt lại mật khẩu cho tài khoản của bạn.'),
        paragraph(
          `Bấm nút bên dưới để đặt mật khẩu mới. Liên kết chỉ dùng được một lần và hết hạn sau <strong>${input.validMinutes} phút</strong>.`,
        ),
        primaryButton('Đặt mật khẩu mới', input.url),
        paragraph(
          `Nếu nút không bấm được, hãy sao chép địa chỉ này vào trình duyệt:<br/><span style="word-break:break-all;color:${MAIL_COLORS.accent}">${escapeHtml(input.url)}</span>`,
          MAIL_COLORS.muted,
        ),
      ].join(''),
    ),
  });
  const text = [
    'Hệ thống nhận được yêu cầu đặt lại mật khẩu cho tài khoản của bạn.',
    '',
    `Mở liên kết sau để đặt mật khẩu mới (chỉ dùng được một lần, hết hạn sau ${input.validMinutes} phút):`,
    input.url,
    '',
    'Nếu bạn không yêu cầu, cứ bỏ qua thư này; mật khẩu hiện tại vẫn giữ nguyên.',
  ].join('\n');
  return { subject, html, text };
}
