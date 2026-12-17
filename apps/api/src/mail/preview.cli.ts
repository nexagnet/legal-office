/** Dựng bản xem thử các thư hệ thống thành tệp HTML: `pnpm --filter @legal-office/api build && node apps/api/dist/mail/preview.cli.js <thư-mục>`. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildDigests } from '../reminders/digest';
import type { MailBrand } from '../brand/brand';
import { renderLoginLinkMail } from './login-link';
import { renderNoticeMail } from './notice';
import { renderPasswordResetMail } from './password-reset';
import { renderReminderDigestMail } from './reminder-digest';
import { renderTestMail } from './test-mail';

async function main(): Promise<void> {
  const dir = process.argv[2] ?? 'email-preview';
  mkdirSync(dir, { recursive: true });
  // Logo mẫu (ảnh 1x1 màu đồng, nhúng thẳng để xem thử ngoại tuyến); thư thật dùng địa chỉ https công khai của hệ thống.
  const logo =
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" rx="14" fill="#0a1f3b"/><text x="40" y="52" font-size="34" text-anchor="middle" fill="#c9a24a" font-family="serif">HB</text></svg>',
    );
  const brand: MailBrand = { name: 'Văn phòng Thừa hành viên Hai Bà Trưng', logoUrl: logo };
  const noLogo: MailBrand = { name: 'Văn phòng Thừa hành viên Hai Bà Trưng', logoUrl: null };
  const login = await renderLoginLinkMail({
    url: 'https://legal-office.example/xac-thuc?t=3f1c2d9e-0000-4000-8000-000000000000.Qm9vdHN0cmFwVG9rZW4',
    validMinutes: 15,
    brand,
  });
  const at = (iso: string) => new Date(iso);
  const base = { user_id: 'u1', email: 'a@example.test', office_id: 'o1' } as const;
  const [digest] = buildDigests([
    {
      ...base,
      notification_id: '1',
      office_name: 'Văn phòng Hai Bà Trưng',
      kind: 'DEADLINE_OVERDUE',
      domain: 'TONG_DAT',
      label: 'Tống đạt: Nguyễn Văn A',
      deadline_at: at('2026-10-25T03:00:00Z'),
    },
    {
      ...base,
      notification_id: '2',
      office_name: 'Văn phòng Hai Bà Trưng',
      kind: 'DEADLINE_DUE_SOON',
      domain: 'VIBANG_CSDL',
      label: 'Vi bằng số 128/2026',
      deadline_at: at('2026-10-28T08:00:00Z'),
    },
    {
      ...base,
      notification_id: '3',
      office_name: 'Văn phòng Hai Bà Trưng',
      kind: 'DEADLINE_DUE_SOON',
      domain: 'CONG_VAN',
      label: 'Công văn trả lời Sở Tư pháp',
      deadline_at: at('2026-10-29T02:00:00Z'),
    },
    {
      ...base,
      notification_id: '4',
      office_name: 'Chi nhánh Đống Đa',
      kind: 'DEADLINE_DUE_SOON',
      domain: 'THA_THU_HOI',
      label: 'Hồ sơ THA 45/2026',
      deadline_at: at('2026-10-30T02:00:00Z'),
    },
  ]);
  const test = await renderTestMail(brand);
  const notice = (n: string, input: Parameters<typeof renderNoticeMail>[0]) =>
    renderNoticeMail(input).then((m) => writeFileSync(join(dir, n), m.html));
  await notice('thong-bao-quyen-co-logo.html', {
    subject: 'Bạn được cấp thêm quyền: Xóa file scan',
    body: [
      'Quản trị viên Nguyễn Văn An đã cấp thêm cho bạn quyền "Xóa file scan".',
      'Bạn có thể xóa file scan của hồ sơ (file bị xóa nằm trong mục "Scan đã xóa" 30 ngày, chỉ quản trị viên xem được).',
      'Quyền này chỉ cấp riêng cho tài khoản của bạn.',
    ].join('\n'),
    url: 'https://thihanhandansuhaibatrung.vn/',
    link: '/',
    mailClass: 'security',
    brand,
  });
  await notice('thong-bao-gan-thv-khong-logo.html', {
    subject: 'Bạn được gắn phụ trách Vi bằng số 021/2026/VB-THV',
    body: [
      'Trần Thị Bình đã gắn bạn phụ trách hồ sơ này.',
      'Bạn xem được hồ sơ, tải tệp xuống và tải bản scan lên được. Mở hồ sơ để làm việc.',
    ].join('\n'),
    url: 'https://thihanhandansuhaibatrung.vn/dms/vi-bang/00000000-0000-4000-8000-000000000001',
    link: '/dms/vi-bang/00000000-0000-4000-8000-000000000001',
    mailClass: 'work',
    brand: noLogo,
  });
  writeFileSync(
    join(dir, 'dat-lai-mat-khau.html'),
    (
      await renderPasswordResetMail({
        url: 'https://thihanhandansuhaibatrung.vn/dat-lai-mat-khau?t=abc.def',
        validMinutes: 30,
        brand,
      })
    ).html,
  );
  writeFileSync(join(dir, 'dang-nhap.html'), login.html);
  writeFileSync(join(dir, 'nhac-han.html'), await renderReminderDigestMail(digest!, brand));
  writeFileSync(join(dir, 'thu-thu.html'), test.html);
}

void main();
