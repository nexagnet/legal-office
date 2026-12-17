'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor } from '../lib/messages';
import { Button } from './ui/button';

/** Xếp lại một thư lỗi / bị bỏ qua vào hàng đợi để tiến trình nền gửi lại. */
export function MailRetryButton({
  officeId,
  id,
}: {
  readonly officeId: string;
  readonly id: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function retry() {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch('/api/office/mail-log/retry', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ officeId, id }),
      });
      const json = (await res.json().catch(() => ({}))) as { code?: string };
      if (!res.ok) return setErr(messageFor(json.code));
      router.refresh();
    } catch {
      setErr('Không kết nối được máy chủ. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button type="button" variant="secondary" disabled={busy} onClick={() => void retry()}>
        Gửi lại
      </Button>
      {err ? (
        <span role="alert" className="text-[13px] text-[#7a1f1f]">
          {' '}
          {err}
        </span>
      ) : null}
    </>
  );
}
