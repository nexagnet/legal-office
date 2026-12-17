import { getJson } from './case-api';

/** Một thông báo trong ứng dụng (mọi sự kiện: hồ sơ, tài khoản, quyền...). Không chứa nội dung vi bằng. */
export interface InboxItem {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly body: string | null;
  readonly link: string | null;
  readonly caseId: string | null;
  readonly createdAt: string;
  readonly readAt: string | null;
}

export interface Inbox {
  readonly unreadCount: number;
  readonly items: readonly InboxItem[];
}

export interface MailPrefs {
  readonly workMail: boolean;
  readonly hasEmail: boolean;
}

export async function loadInbox(
  cookie: string | null,
  officeId: string,
  limit = 100,
): Promise<Inbox | 'error'> {
  const r = await getJson<Inbox>(
    `/office/inbox?officeId=${encodeURIComponent(officeId)}&limit=${limit}`,
    cookie,
  );
  return r === 404 || r === 'error' ? 'error' : r;
}

/** Số thông báo chưa đọc cho chấm trên chuông; lỗi thì coi như 0 để không làm hỏng khung trang. */
export async function loadInboxUnread(cookie: string | null, officeId: string): Promise<number> {
  const r = await getJson<Inbox>(
    `/office/inbox?officeId=${encodeURIComponent(officeId)}&unread=true&limit=1`,
    cookie,
  );
  return r === 404 || r === 'error' ? 0 : r.unreadCount;
}

export async function loadMailPrefs(
  cookie: string | null,
  officeId: string,
): Promise<MailPrefs | null> {
  const r = await getJson<MailPrefs>(
    `/office/mail-prefs?officeId=${encodeURIComponent(officeId)}`,
    cookie,
  );
  return r === 404 || r === 'error' ? null : r;
}
