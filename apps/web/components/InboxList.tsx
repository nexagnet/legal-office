'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from './ui/button';
import type { InboxItem, MailPrefs } from '../lib/inbox';
import { messageFor } from '../lib/messages';
import { postJson } from '../lib/post-json';

const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

/** Thông báo trong ứng dụng + công tắc nhận thư về công việc (thư tài khoản/bảo mật luôn gửi). */
export function InboxList({
  items,
  officeId,
  prefs,
}: {
  readonly items: readonly InboxItem[];
  readonly officeId: string;
  readonly prefs: MailPrefs | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [workMail, setWorkMail] = useState(prefs?.workMail ?? true);
  const unread = items.filter((i) => i.readAt === null).length;

  async function markRead(id?: string) {
    setBusy(true);
    setError(null);
    try {
      const r = await postJson('/office/inbox/read', { officeId, ...(id ? { id } : {}) });
      if (!r.ok) return setError(messageFor(r.code));
      router.refresh();
    } catch {
      setError('Không kết nối được máy chủ. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }

  async function toggleMail(next: boolean) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/office/mail-prefs', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ officeId, workMail: next }),
      });
      if (!res.ok) return setError('Không lưu được lựa chọn. Vui lòng thử lại.');
      setWorkMail(next);
    } catch {
      setError('Không kết nối được máy chủ. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-testid="inbox">
      <div className="toolbar notif-toolbar">
        <Button
          variant="secondary"
          disabled={busy || unread === 0}
          loading={busy}
          onClick={() => void markRead()}
        >
          Đánh dấu đã đọc tất cả
        </Button>
        {prefs ? (
          <label className="text-sm">
            <input
              type="checkbox"
              checked={workMail}
              disabled={busy || !prefs.hasEmail}
              onChange={(e) => void toggleMail(e.target.checked)}
            />{' '}
            Nhận thư về công việc (gắn hồ sơ, yêu cầu sửa...)
            {!prefs.hasEmail ? ' · tài khoản chưa có email hợp lệ nên chưa nhận được thư' : ''}
            <span className="muted"> · Thư về tài khoản và bảo mật luôn được gửi.</span>
          </label>
        ) : null}
      </div>
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}
      {items.length === 0 ? (
        <div className="state" role="status">
          <h2>Chưa có thông báo</h2>
          <p>Việc được giao, được duyệt hoặc thay đổi tài khoản sẽ hiện ở đây.</p>
        </div>
      ) : (
        <ul className="rows deadline-rows notif-list">
          {items.map((n) => (
            <li key={n.id} data-unread={n.readAt === null}>
              <span className="deadline-main">
                {n.readAt === null ? <span className="sr-only">Chưa đọc: </span> : null}
                {n.link ? <Link href={n.link}>{n.title}</Link> : <span>{n.title}</span>}
                {n.body ? <span className="muted">{n.body}</span> : null}
              </span>
              <span className="deadline-when">
                <span className="muted">{dateTime(n.createdAt)}</span>
                {n.readAt === null ? (
                  <Button variant="ghost" disabled={busy} onClick={() => void markRead(n.id)}>
                    Đã đọc
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
