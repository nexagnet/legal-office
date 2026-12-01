'use client';

import { useState } from 'react';
import { messageFor } from '../lib/messages';
import { postJson } from '../lib/post-json';

/** Công tắc khai báo theo lô của văn phòng (mặc định TẮT). Tắt là dừng khẩn cấp mọi lô; bật/tắt đều bắt buộc lý do. */
export function EthvBatchSwitch({
  officeId,
  enabled,
}: {
  readonly officeId: string;
  readonly enabled: boolean;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function flip() {
    setBusy(true);
    setError(null);
    try {
      const r = await postJson(`/dms/offices/${encodeURIComponent(officeId)}/ethv-switch`, {
        enabled: !enabled,
        reason,
      });
      if (r.ok) return window.location.reload();
      setError(messageFor(r.code));
    } catch {
      setError('Không kết nối được máy chủ. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <p className="m-0 mb-2 text-sm">
        Chế độ khai báo theo lô: <strong>{enabled ? 'ĐANG BẬT' : 'ĐANG TẮT'}</strong>
        {enabled
          ? ' · tắt để dừng khẩn cấp mọi lô của văn phòng.'
          : ' · bật mới tạo và chạy được lô.'}
      </p>
      <label className="block text-sm">
        Lý do (bắt buộc)
        <input
          className="mt-1 block w-full"
          value={reason}
          maxLength={1000}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <button
        type="button"
        className="mt-2"
        disabled={busy || reason.trim() === ''}
        onClick={() => void flip()}
      >
        {enabled ? 'Tắt (dừng khẩn cấp)' : 'Bật'}
      </button>
      {error ? (
        <p role="alert" className="m-0 mt-2 text-sm text-[#7a1f1f]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
