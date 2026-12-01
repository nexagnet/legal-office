'use client';

import { useState } from 'react';
import { postJson } from '../lib/post-json';
import { messageFor } from '../lib/messages';
import type { EthvDeclaration } from '../lib/dms-ethv';
import { InfoCard } from './ui/case-detail';

const FIELD_LABEL: Record<string, string> = {
  soVibang: 'Số vi bằng',
  ngayLap: 'Ngày lập vi bằng',
  thvHoTen: 'Thừa hành viên',
  thvSoThe: 'Số thẻ',
  thongTinSuKien: 'Thông tin sự kiện',
};
const names = (keys: readonly string[]) => keys.map((k) => FIELD_LABEL[k] ?? k).join(', ');

/** Trạng thái khai báo eTHV của hồ sơ; Admin có thể mở lại để khai báo lần nữa (bắt buộc lý do, ghi nhật ký). */
export function DmsEthvStatus({
  caseId,
  declaration,
  isAdmin,
}: {
  readonly caseId: string;
  readonly declaration: EthvDeclaration;
  readonly isAdmin: boolean;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const d = declaration;

  async function reopen() {
    setBusy(true);
    setError(null);
    try {
      const r = await postJson(`/dms/cases/${encodeURIComponent(caseId)}/ethv-reopen`, { reason });
      if (r.ok) return window.location.reload();
      setError(messageFor(r.code));
    } catch {
      setError('Không kết nối được máy chủ. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <InfoCard title="Trạng thái khai báo eTHV" id="ethv-status">
      {!d.declared ? (
        <p className="m-0 text-sm text-muted">Chưa khai báo lên eTHV.</p>
      ) : (
        <>
          <p className="m-0 text-sm">
            <strong>Đã khai báo</strong>
            {d.code ? <> · mã {d.code}</> : null}
            {d.status ? <> · trạng thái eTHV: {d.status}</> : null}
            {d.at ? <> · {new Date(d.at).toLocaleString('vi-VN')}</> : null}
          </p>
          {d.match === false ? (
            <p
              role="alert"
              className="m-0 mt-3 rounded-xl bg-[#fde8e8] px-4 py-3 text-[13px] text-[#7a1f1f]"
            >
              <strong>Nội dung trên eTHV lệch so với hồ sơ.</strong>{' '}
              {d.mismatch.length > 0 ? <>Ô lệch: {names(d.mismatch)}. </> : null}
              {d.unobserved.length > 0 ? <>Ô không đọc lại được: {names(d.unobserved)}. </> : null}
              {d.contentChanged ? <>Hồ sơ đã bị sửa sau khi tạo phiếu. </> : null}
              Kiểm tra trực tiếp trên eTHV.
            </p>
          ) : (
            <p className="m-0 mt-2 text-sm text-muted">Đọc lại trên eTHV khớp với hồ sơ.</p>
          )}
          {isAdmin ? (
            <div className="mt-4">
              <label className="block text-xs text-muted" htmlFor="ethv-reopen-reason">
                Mở lại để khai báo lần nữa (Admin, ví dụ eTHV trả lại hồ sơ): ghi lý do
              </label>
              <input
                id="ethv-reopen-reason"
                className="mt-1 w-full"
                value={reason}
                maxLength={1000}
                onChange={(e) => setReason(e.target.value)}
              />
              <button
                type="button"
                className="mt-2"
                disabled={busy || reason.trim() === ''}
                onClick={() => void reopen()}
              >
                Mở lại
              </button>
              {error ? (
                <p role="alert" className="m-0 mt-2 text-sm text-[#7a1f1f]">
                  {error}
                </p>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </InfoCard>
  );
}
