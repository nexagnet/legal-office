'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { messageFor } from '../lib/messages';
import { Button } from './ui/button';
import { DataTable } from './ui/data-table';
import { Notice } from './ui/sheet';
import { DropdownSelect } from './ui/dropdown-select';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** Số hồ sơ gửi mỗi lượt: lô nhỏ để có thanh tiến độ và một lượt lỗi không làm mất cả tệp. */
const CHUNK = 50;

export interface PreviewRow {
  readonly line: number;
  readonly title: string | null;
  readonly attributes: Readonly<Record<string, string>>;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}
interface Preview {
  readonly rows: readonly PreviewRow[];
  readonly recognized: readonly string[];
  readonly ignored: readonly string[];
}
interface Result {
  readonly created: number;
  readonly failed: readonly { line: number; message: string }[];
}

/** Tên cơ quan giao văn bản: gộp ba cột để xem trước gọn (cột nào có chữ thì hiện). */
const agencies = (a: Readonly<Record<string, string>>): string =>
  [a.co_quan_toa_an, a.co_quan_thads, a.co_quan_kiem_sat].filter(Boolean).join(' · ');

/**
 * Nhập hồ sơ Tống đạt từ Excel: tải tệp mẫu, chọn tệp đã điền, XEM TRƯỚC từng dòng (lỗi hiện rõ dòng nào, vì sao), rồi mới nhập.
 * Chỉ tạo BẢN NHÁP; STT và số hồ sơ cấp khi xác nhận lưu chính thức từng hồ sơ. Dòng lỗi bị bỏ qua, dòng hợp lệ vẫn nhập.
 * Máy chủ đọc tệp và kiểm lại từng dòng lúc nhập; quyền tạo hồ sơ do máy chủ quyết định.
 */
export function DmsExcelImport({
  officeId,
  base,
}: {
  readonly officeId: string;
  /** Đường dẫn danh sách Tống đạt (để quay lại và mở danh sách nháp). */
  readonly base: string;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [branches, setBranches] = useState<readonly { id: string; name: string }[]>([]);
  const [branch, setBranch] = useState('');

  // Chi nhánh người này được cấp: nhiều chi nhánh thì phải chọn (như tạo hồ sơ tay).
  useEffect(() => {
    let alive = true;
    fetch(`/api/dms/me/branches?officeId=${encodeURIComponent(officeId)}`)
      .then((r) => (r.ok ? (r.json() as Promise<{ rows: { id: string; name: string }[] }>) : null))
      .then((b) => {
        if (alive && b) setBranches(b.rows);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [officeId]);

  const counts = useMemo(() => {
    const rows = preview?.rows ?? [];
    const bad = rows.filter((r) => r.errors.length > 0).length;
    const warn = rows.filter((r) => r.errors.length === 0 && r.warnings.length > 0).length;
    return { total: rows.length, bad, warn, ok: rows.length - bad };
  }, [preview]);

  async function readFile(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = e.currentTarget.elements.namedItem('excel');
    const file = input instanceof HTMLInputElement ? input.files?.[0] : undefined;
    if (!file) return setError('Hãy chọn tệp Excel (.xlsx) đã điền.');
    setBusy(true);
    setError(null);
    setResult(null);
    setPreview(null);
    try {
      const res = await fetch(
        `/api/dms/import/tongdat/preview?officeId=${encodeURIComponent(officeId)}`,
        {
          method: 'POST',
          headers: { 'content-type': XLSX_MIME },
          body: file,
        },
      );
      const json = (await res.json().catch(() => ({}))) as Partial<Preview> & { code?: string };
      if (!res.ok)
        return setError(
          res.status === 413
            ? 'Tệp Excel quá lớn (tối đa 5 MB).'
            : res.status === 422 && !json.code
              ? 'Chỉ nhận tệp Excel .xlsx.'
              : messageFor(json.code),
        );
      setFileName(file.name);
      setPreview({
        rows: json.rows ?? [],
        recognized: json.recognized ?? [],
        ignored: json.ignored ?? [],
      });
    } catch {
      setError('Không kết nối được máy chủ. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (!preview) return;
    if (branches.length > 1 && !branch) return setError('Hãy chọn chi nhánh của các hồ sơ.');
    const rows = preview.rows.filter((r) => r.errors.length === 0);
    setBusy(true);
    setError(null);
    setProgress({ done: 0, total: rows.length });
    let created = 0;
    const failed: { line: number; message: string }[] = [];
    try {
      for (let i = 0; i < rows.length; i += CHUNK) {
        const part = rows.slice(i, i + CHUNK);
        const res = await fetch('/api/dms/import/tongdat/commit', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            officeId,
            ...(branch ? { branchId: branch } : {}),
            rows: part.map((r) => ({ line: r.line, title: r.title, attributes: r.attributes })),
          }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          created?: unknown[];
          failed?: { line: number; code: string; errors: string[] }[];
          code?: string;
        };
        if (!res.ok) {
          // Cả lô bị từ chối (hết phiên, không đủ quyền...): dừng, các lô sau không gửi nữa.
          setError(
            res.status === 400 && !json.code
              ? 'Dữ liệu gửi lên chưa hợp lệ. Hãy xem trước lại tệp.'
              : messageFor(json.code),
          );
          break;
        }
        created += json.created?.length ?? 0;
        for (const f of json.failed ?? [])
          failed.push({ line: f.line, message: f.errors[0] ?? messageFor(f.code) });
        setProgress({ done: Math.min(i + CHUNK, rows.length), total: rows.length });
      }
    } catch {
      setError(
        'Mất kết nối giữa chừng. Kiểm tra danh sách nháp trước khi thử lại để không nhập lặp.',
      );
    } finally {
      setBusy(false);
      setProgress(null);
      // Lô đầu bị từ chối cả lô (hết phiên...) thì chỉ hiện lỗi, không hiện "Đã tạo 0 hồ sơ".
      if (created > 0 || failed.length > 0) setResult({ created, failed });
      if (created > 0) setPreview(null);
    }
  }

  return (
    <div className="grid gap-4">
      <section aria-labelledby="xl-1" className="rounded-2xl bg-surface p-5 shadow-sm">
        <h2 id="xl-1" className="font-serif text-lg font-bold">
          1. Tải tệp mẫu và điền
        </h2>
        <p className="mt-2 text-[13px]">
          Mỗi dòng là một hồ sơ Tống đạt. Ba cột cơ quan giao văn bản nhập{' '}
          <strong>tên cơ quan</strong> (không đánh dấu ✓). Không điền STT: hệ thống cấp khi xác nhận
          lưu chính thức (cột STT trong tệp bị bỏ qua). Tệp mẫu chia cột giống Sổ theo dõi tống đạt,
          nhập từ hàng 4. Tối đa 1.000 dòng mỗi tệp.
        </p>
        <Button asChild variant="secondary" className="mt-3">
          <a className="no-underline" href="/api/dms/import/tongdat/template" download>
            Tải tệp mẫu (.xlsx)
          </a>
        </Button>
      </section>

      <form
        onSubmit={readFile}
        aria-label="Chọn tệp Excel"
        className="rounded-2xl bg-surface p-5 shadow-sm"
      >
        <h2 className="font-serif text-lg font-bold">2. Chọn tệp đã điền và xem trước</h2>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <input
            type="file"
            name="excel"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            aria-label="Chọn tệp Excel"
            className="min-w-0 max-w-full text-[13px] file:mr-3 file:cursor-pointer file:rounded-[10px] file:border-0 file:bg-accent-soft file:px-4 file:py-2 file:text-[13px] file:font-semibold file:text-accent"
          />
          <Button type="submit" loading={busy && !progress}>
            Xem trước
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted">Chỉ đọc tệp để kiểm tra, chưa tạo hồ sơ nào.</p>
      </form>

      {error ? (
        <p role="alert" className="text-sm">
          {error}
        </p>
      ) : null}

      {preview ? (
        <section aria-labelledby="xl-3" className="rounded-2xl bg-surface p-5 shadow-sm">
          <h2 id="xl-3" className="font-serif text-lg font-bold">
            3. Kiểm tra và nhập
          </h2>
          <p className="mt-2 text-[13px]" role="status">
            Tệp <strong>{fileName}</strong>: {counts.total} dòng, {counts.ok} dòng nhập được
            {counts.warn > 0 ? ` (${counts.warn} dòng cần bổ sung sau)` : ''}
            {counts.bad > 0 ? `, ${counts.bad} dòng lỗi sẽ bị bỏ qua` : ''}.
          </p>
          {preview.ignored.length > 0 ? (
            <div className="mt-3">
              <Notice tone="warn" title="Cột không nhận ra, đã bỏ qua">
                {preview.ignored.join(' · ')}
              </Notice>
            </div>
          ) : null}
          <div className="mt-3">
            <DataTable tableKey="DmsExcelImport-1" className="dms-table-wrap">
              <table className="dms-table">
                <caption className="sr-only">Xem trước hồ sơ Tống đạt sẽ nhập</caption>
                <thead>
                  <tr>
                    <th scope="col">Dòng</th>
                    <th scope="col">Loại văn bản</th>
                    <th scope="col">Số, ngày văn bản</th>
                    <th scope="col">Cơ quan giao</th>
                    <th scope="col">Ngày tống đạt</th>
                    <th scope="col">Hình thức</th>
                    <th scope="col">Kết quả kiểm tra</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((r) => (
                    <tr
                      key={r.line}
                      data-status={
                        r.errors.length > 0 ? 'error' : r.warnings.length > 0 ? 'warn' : 'ok'
                      }
                    >
                      <th scope="row">{r.line}</th>
                      <td>{r.attributes.loai_van_ban ?? ''}</td>
                      <td>{r.attributes.so_ngay_van_ban ?? ''}</td>
                      <td>{agencies(r.attributes)}</td>
                      <td>{r.attributes.ngay_tong_dat ?? ''}</td>
                      <td>{r.attributes.hinh_thuc_tong_dat ?? ''}</td>
                      <td>
                        {r.errors.length > 0 ? (
                          <span role="alert">Lỗi, bỏ qua: {r.errors.join(' ')}</span>
                        ) : r.warnings.length > 0 ? (
                          <span>{r.warnings.join(' ')}</span>
                        ) : (
                          <span>Hợp lệ</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </DataTable>
          </div>
          {branches.length > 1 ? (
            <label className="mt-4 flex max-w-xs flex-col gap-1 text-[13px] font-semibold">
              Chi nhánh của các hồ sơ
              <DropdownSelect value={branch} onChange={(e) => setBranch(e.target.value)}>
                <option value="" disabled>
                  Chọn chi nhánh
                </option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </DropdownSelect>
            </label>
          ) : null}
          <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
            {progress ? (
              <span role="status" className="text-[13px]">
                Đang nhập {progress.done}/{progress.total}…
              </span>
            ) : null}
            <Button onClick={() => void commit()} disabled={counts.ok === 0} loading={busy}>
              Nhập {counts.ok} hồ sơ nháp
            </Button>
          </div>
        </section>
      ) : null}

      {result ? (
        <section aria-label="Kết quả nhập" className="rounded-2xl bg-surface p-5 shadow-sm">
          <p role="status" className="text-sm font-semibold">
            Đã tạo {result.created} hồ sơ nháp
            {result.failed.length > 0 ? `, ${result.failed.length} dòng không nhập được` : ''}.
          </p>
          {result.failed.length > 0 ? (
            <ul className="mt-2 list-disc pl-5 text-[13px]">
              {result.failed.map((f) => (
                <li key={f.line}>
                  Dòng {f.line}: {f.message}
                </li>
              ))}
            </ul>
          ) : null}
          <p className="mt-2 text-[13px]">
            Các hồ sơ đang là bản nháp. Mở từng hồ sơ để bổ sung, đính kèm scan rồi bấm "Xác nhận
            lưu chính thức" (lúc đó mới cấp STT).
          </p>
          <div className="mt-3 flex gap-3">
            <Button asChild>
              <Link className="no-underline" href={`${base}?loc=nhap`}>
                Xem các bản nháp
              </Link>
            </Button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
