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

export interface NoticeMailInput {
  readonly subject: string;
  /** Vài dòng chữ thường (xuống dòng giữ nguyên). Không chứa nội dung vi bằng hay thông tin khách hàng. */
  readonly body: string;
  /** Địa chỉ đầy đủ để mở đúng chỗ trong ứng dụng; trống thì không có nút. */
  readonly url: string | null;
  readonly mailClass: 'security' | 'work';
}

/** Thư thông báo chung (một khung cho mọi sự kiện): tiêu đề, vài dòng, một nút mở đúng chỗ. */
export async function renderNoticeMail(input: NoticeMailInput): Promise<RenderedMail> {
  const lines = input.body.split(/\r?\n/).filter((l) => l.trim() !== '');
  const footerNote =
    input.mailClass === 'security'
      ? 'Thư về tài khoản và bảo mật, luôn được gửi.'
      : 'Muốn ngừng nhận thư về công việc: vào Hồ sơ cá nhân, mục Thông báo qua thư.';
  const html = await renderLayout({
    title: input.subject,
    preheader: lines[0] ?? input.subject,
    footerNote,
    body: card(
      [
        heading(input.subject),
        ...lines.map((l) => paragraph(escapeHtml(l))),
        input.url ? primaryButton('Mở trong ứng dụng', input.url) : '',
        input.url
          ? paragraph(
              `Nếu nút không bấm được, sao chép địa chỉ này vào trình duyệt:<br/><span style="word-break:break-all;color:${MAIL_COLORS.accent}">${escapeHtml(input.url)}</span>`,
              MAIL_COLORS.muted,
            )
          : '',
      ].join(''),
    ),
  });
  const text = [
    ...lines,
    ...(input.url ? ['', `Mở trong ứng dụng: ${input.url}`] : []),
    '',
    footerNote,
  ].join('\n');
  return { subject: input.subject, html, text };
}
