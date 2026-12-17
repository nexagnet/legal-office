import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { InboxItem } from '../lib/inbox';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const item = (over: Partial<InboxItem>): InboxItem => ({
  id: 'n1',
  kind: 'case.thv_assigned',
  title: 'Bạn được gắn vào hồ sơ 12/2026',
  body: 'Vào tải bản scan lên nếu có quyền.',
  link: '/dms/xem/c1',
  caseId: 'c1',
  createdAt: '2026-12-17T03:00:00Z',
  readAt: null,
  ...over,
});

describe('Thông báo trong ứng dụng', () => {
  it('hiện tiêu đề, đường dẫn, chữ chưa đọc cho trình đọc màn hình', async () => {
    const { InboxList } = await import('../components/InboxList');
    const html = renderToStaticMarkup(
      <InboxList items={[item({})]} officeId="o1" prefs={{ workMail: true, hasEmail: true }} />,
    );
    expect(html).toContain('Bạn được gắn vào hồ sơ 12/2026');
    expect(html).toContain('href="/dms/xem/c1"');
    expect(html).toContain('Chưa đọc');
    expect(html).toContain('Thư về tài khoản và bảo mật luôn được gửi');
  });

  it('khóa công tắc thư khi tài khoản chưa có email, trạng thái rỗng có lời giải thích', async () => {
    const { InboxList } = await import('../components/InboxList');
    const html = renderToStaticMarkup(
      <InboxList items={[]} officeId="o1" prefs={{ workMail: true, hasEmail: false }} />,
    );
    expect(html).toContain('chưa có email hợp lệ');
    expect(html).toContain('disabled');
    expect(html).toContain('Chưa có thông báo');
  });
});
