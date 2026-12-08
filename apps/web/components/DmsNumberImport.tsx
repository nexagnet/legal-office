'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor } from '../lib/messages';
import { Button } from './ui/button';
import { Input } from './ui/field';
import { Notice } from './ui/sheet';

export interface NumberRow {
  readonly kind: string;
  readonly lastValue: number;
  readonly importedValue: number | null;
  readonly importedAt: string | null;
}

/** Nhãn từng bộ đếm: STT sổ, đồng thời là phần đầu của số hồ sơ (cả 4 nghiệp vụ). */
export const KIND_LABEL: Readonly<Record<string, string>> = {
  'S-01': 'Sổ Tống đạt (S-01)',
  'S-02': 'Sổ Vi bằng (S-02)',
  'S-04': 'Sổ Xác minh điều kiện THA (S-04)',
  'S-05': 'Sổ Tổ chức thi hành án (S-05)',
};
const ORDER = ['S-01', 'S-02', 'S-04', 'S-05'];

const day = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'Asia/Ho_Chi_Minh',
});

/**
 * Nhập số cuối của sổ giấy cho từng sổ DMS trong một năm. Chỉ Admin; chỉ tiến, không lùi; mỗi lần nhập được ghi lại.
 * Nhập số ĐÃ DÙNG cuối cùng: hệ thống cấp số kế tiếp là số đó cộng một.
 */
export function DmsNumberImport({
  officeId,
  year,
  rows,
}: {
  readonly officeId: string;
  readonly year: number;
  readonly rows: readonly NumberRow[];
}) {
  const sorted = [...rows].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  return (
    <div>
      <p className="muted">
        Nhập số <strong>đã dùng cuối cùng</strong> trên sổ giấy (ví dụ 120 thì số kế tiếp là 121).
        Chỉ tăng, không giảm.
      </p>
      <ul className="mt-3 mb-0 list-none p-0">
        {sorted.map((r) => (
          <NumberRowForm key={r.kind} officeId={officeId} year={year} row={r} />
        ))}
      </ul>
    </div>
  );
}

function NumberRowForm({
  officeId,
  year,
  row,
}: {
  readonly officeId: string;
  readonly year: number;
  readonly row: NumberRow;
}) {
  const router = useRouter();
  const [last, setLast] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const label = KIND_LABEL[row.kind] ?? row.kind;
  const inputId = `ni-${row.kind}`;

  async function submit() {
    const n = Number(last);
    setSaved(false);
    if (last.trim() === '' || !Number.isInteger(n) || n < 0)
      return setError('Nhập số cuối là số nguyên không âm.');
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/dms/number-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ officeId, kind: row.kind, year, lastNumber: n }),
      });
      const json = (await res.json().catch(() => ({}))) as { code?: string };
      if (!res.ok) return setError(messageFor(json.code));
      setLast('');
      setSaved(true);
      router.refresh();
    } catch {
      setError('Không kết nối được máy chủ. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="mb-3">
      <label htmlFor={inputId}>
        <span>
          <strong>{label}</strong> · {year}
        </span>
      </label>
      <p className="muted">
        Số đang dùng: <strong>{row.lastValue}</strong>; số kế tiếp là{' '}
        <strong>{row.lastValue + 1}</strong>.
        {row.importedValue !== null
          ? ` Lần nhập gần nhất: ${row.importedValue}${
              row.importedAt ? ` (ngày ${day.format(new Date(row.importedAt))})` : ''
            }.`
          : ' Chưa nhập số cuối sổ giấy.'}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={inputId}
          className="!w-auto min-w-0 flex-1 basis-36"
          type="number"
          min={0}
          inputMode="numeric"
          placeholder="Số cuối đã dùng"
          value={last}
          onChange={(e) => setLast(e.target.value)}
        />
        <Button
          type="button"
          variant="secondary"
          className="shrink-0 whitespace-nowrap"
          loading={busy}
          onClick={() => void submit()}
        >
          Lưu số cuối
        </Button>
      </div>
      {error ? (
        <Notice tone="danger" title="Chưa lưu được">
          {error}
        </Notice>
      ) : null}
      {saved ? <p role="status">Đã lưu số cuối {label}.</p> : null}
    </li>
  );
}
