'use client';

import { useEffect, useState } from 'react';
import { messageFor } from '../lib/messages';

interface Candidate {
  readonly caseId: string;
  readonly caseNumber: string | null;
  readonly dueDate: string | null;
  readonly overdue: boolean;
}
interface PreviewItem {
  readonly caseId: string;
  readonly soVibang: string;
  readonly ngayLap: string;
  readonly ready: boolean;
  readonly issues: readonly { code: string; severity: string; message: string }[];
  readonly dueDate: string | null;
  readonly overdue: boolean;
  readonly hasScan: boolean;
}

/**
 * Admin chọn các hồ sơ vi bằng đã ghi sổ, chưa khai báo (hạn gần nhất trước), xem trước rồi duyệt lô MỘT LẦN.
 * Duyệt xong thì không đổi danh sách; hồ sơ đổi nội dung sau đó sẽ bị chặn khi chạy.
 */
export function EthvBatchCreate({
  officeId,
  cap,
  switchOn,
}: {
  readonly officeId: string;
  readonly cap: number;
  readonly switchOn: boolean;
}) {
  const [cands, setCands] = useState<readonly Candidate[] | null>(null);
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [preview, setPreview] = useState<readonly PreviewItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!switchOn) return;
    let live = true;
    (async () => {
      try {
        const res = await fetch('/api/dms/ethv/reconcile', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ items: [] }),
        });
        const body = (await res.json().catch(() => ({}))) as { missingOnEthv?: Candidate[] };
        if (live) setCands(res.ok ? (body.missingOnEthv ?? []) : []);
      } catch {
        if (live) setCands([]);
      }
    })();
    return () => {
      live = false;
    };
  }, [switchOn]);

  const toggle = (id: string) => {
    setPreview(null);
    setPicked((p) =>
      p.includes(id) ? p.filter((x) => x !== id) : p.length < cap ? [...p, id] : p,
    );
  };

  async function post(path: string, body: unknown) {
    const res = await fetch(`/api${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { res, json: (await res.json().catch(() => ({}))) as Record<string, unknown> };
  }

  async function doPreview() {
    setBusy(true);
    setError(null);
    try {
      const { res, json } = await post('/dms/ethv/batches/preview', { caseIds: picked });
      if (!res.ok) return setError(messageFor(json.code as string | undefined));
      setPreview(json.items as PreviewItem[]);
    } catch {
      setError('Không kết nối được máy chủ. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    setBusy(true);
    setError(null);
    try {
      const { res, json } = await post('/dms/ethv/batches', { officeId, caseIds: picked });
      if (res.ok) return window.location.assign(`/quan-tri/ethv-lo/${String(json.batchId)}`);
      setError(messageFor(json.code as string | undefined));
    } catch {
      setError('Không kết nối được máy chủ. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }

  if (!switchOn)
    return (
      <p className="m-0 text-sm text-muted">
        Bật công tắc ở trên để tạo lô. Khi tắt, mọi lô của văn phòng dừng ngay.
      </p>
    );
  if (cands === null) return <p className="m-0 text-sm text-muted">Đang tải danh sách…</p>;
  if (cands.length === 0)
    return (
      <p className="m-0 text-sm text-muted">
        Không có hồ sơ vi bằng nào đã ghi sổ mà chưa khai báo.
      </p>
    );
  const notReady = preview?.some((p) => !p.ready) ?? false;
  return (
    <div>
      <p className="m-0 mb-2 text-sm text-muted">
        Chọn tối đa {cap} hồ sơ (hạn khai báo gần nhất trước). Đã chọn {picked.length}/{cap}.
      </p>
      <ul className="m-0 mb-3 list-none p-0 text-sm">
        {cands.map((c) => (
          <li key={c.caseId} className="border-t border-line py-1">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={picked.includes(c.caseId)}
                onChange={() => toggle(c.caseId)}
              />
              <span>{c.caseNumber ?? c.caseId}</span>
              <span className="text-muted">
                {c.dueDate ? `hạn ${c.dueDate}` : 'không rõ hạn'}
                {c.overdue ? ' · QUÁ HẠN' : ''}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={busy || picked.length === 0}
          onClick={() => void doPreview()}
        >
          Xem trước
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy || !preview || notReady}
          onClick={() => void approve()}
        >
          Duyệt lô (một lần)
        </button>
      </div>
      {error ? (
        <p role="alert" className="m-0 mt-2 text-sm text-[#7a1f1f]">
          {error}
        </p>
      ) : null}
      {preview ? (
        <table className="mt-3 w-full text-sm">
          <thead>
            <tr className="text-left text-muted">
              <th className="py-1">Thứ tự chạy</th>
              <th>Số vi bằng</th>
              <th>Ngày lập</th>
              <th>Hạn</th>
              <th>Scan</th>
              <th>Tình trạng</th>
            </tr>
          </thead>
          <tbody>
            {preview.map((p, i) => (
              <tr key={p.caseId} className="border-t border-line">
                <td className="py-1">{i + 1}</td>
                <td>{p.soVibang}</td>
                <td>{p.ngayLap}</td>
                <td>
                  {p.dueDate ?? '?'}
                  {p.overdue ? ' (quá hạn)' : ''}
                </td>
                <td>{p.hasScan ? 'có' : 'không'}</td>
                <td className={p.ready ? '' : 'text-[#7a1f1f]'}>
                  {p.ready
                    ? 'Sẵn sàng'
                    : p.issues
                        .filter((x) => x.severity === 'error')
                        .map((x) => x.message)
                        .join('; ')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
