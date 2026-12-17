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

export interface NoticeMailInput {
  readonly subject: string;
  /** Vài dòng chữ thường (xuống dòng giữ nguyên). Không chứa nội dung vi bằng, thông tin khách hàng hay mã nội bộ. */
  readonly body: string;
  /** Địa chỉ đầy đủ để mở đúng chỗ trong ứng dụng; trống thì không có nút. */
  readonly url: string | null;
  /** Đường dẫn tương đối của thông báo (vd. /quan-tri/gan-thv); chỉ để chọn chữ trên nút. */
  readonly link?: string | null;
  readonly mailClass: 'security' | 'work';
  readonly brand?: MailBrand;
}

/** Chữ trên nút theo nơi nút dẫn tới (dùng tên mục đúng như trên giao diện). */
export function buttonLabel(link: string | null | undefined): string {
  if (link === undefined) return 'Mở trong hệ thống';
  if (!link || link === '/') return 'Mở hệ thống';
  if (link.startsWith('/login')) return 'Đăng nhập';
  if (link.startsWith('/thong-bao')) return 'Xem thông báo';
  if (link.startsWith('/quan-tri')) return 'Mở trang quản trị';
  if (link.startsWith('/dms/')) return 'Mở hồ sơ';
  return 'Mở trong hệ thống';
}

export const SECURITY_FOOTER = 'Đây là thư về tài khoản và bảo mật nên luôn được gửi.';
export const WORK_FOOTER =
  'Muốn ngừng nhận thư về công việc: vào mục Thông báo trong hệ thống, bỏ chọn "Nhận thư về công việc".';

/** Thư thông báo chung (một khung cho mọi sự kiện): tiêu đề, vài dòng, một nút mở đúng chỗ. */
export async function renderNoticeMail(input: NoticeMailInput): Promise<RenderedMail> {
  const lines = input.body.split(/\r?\n/).filter((l) => l.trim() !== '');
  const footerNote = input.mailClass === 'security' ? SECURITY_FOOTER : WORK_FOOTER;
  const label = buttonLabel(input.link);
  const html = await renderLayout({
    brand: input.brand,
    title: input.subject,
    preheader: lines[0] ?? input.subject,
    footerNote,
    body: card(
      [
        heading(input.subject),
        ...lines.map((l) => paragraph(escapeHtml(l))),
        input.url ? primaryButton(label, input.url) : '',
        input.url
          ? paragraph(
              `Nếu nút không bấm được, hãy sao chép địa chỉ này vào trình duyệt:<br/><span style="word-break:break-all;color:${MAIL_COLORS.accent}">${escapeHtml(input.url)}</span>`,
              MAIL_COLORS.muted,
            )
          : '',
      ].join(''),
    ),
  });
  const text = [
    ...lines,
    ...(input.url ? ['', `${label}: ${input.url}`] : []),
    '',
    footerNote,
  ].join('\n');
  return { subject: input.subject, html, text };
}
