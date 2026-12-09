'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import type { DmsBookColumn, DmsThvOption } from '../lib/dms';
import { dateOnly, numberPrefix } from '../lib/dms-number';
import { Button } from './ui/button';
import { AttrInput } from './AttrInput';
import { NumberDateInput } from './NumberDateInput';
import { ThvCombobox } from './ThvCombobox';
import { failureText, responseText, timedFetch } from '../lib/client-fetch';
import { useDraftDirty } from '../lib/draft-dirty';

/** Khóa của cột "Thừa hành viên" trong cả 4 sổ. */
const THV_KEY = 'thua_hanh_vien';

/**
 * Nhập các cột của sổ cho BẢN NHÁP (hồ sơ hoặc giấy tờ). `method`/`url`/`extra` do trang quyết định;
 * thuộc tính khác (vd ghi chú) được giữ nguyên, chỉ ghi đè các khóa của cột sổ. Máy chủ vẫn từ chối nếu đã ghi sổ.
 */
export function DmsAttributesForm({
  url,
  columns,
  current,
  fixed,
  legend,
  domain,
  caseNumber,
  thv,
}: {
  readonly url: string;
  readonly columns: readonly DmsBookColumn[];
  readonly current: Record<string, unknown>;
  /** Phần thân cố định của yêu cầu (vd title hoặc kind/title/isOfficial). */
  readonly fixed: Record<string, unknown>;
  readonly legend: string;
  /** Mã nghiệp vụ và số hồ sơ (nếu đã cấp): dùng làm chữ mờ trước ô "số, ngày" của cột tự cấp số. */
  readonly domain?: string;
  readonly caseNumber?: string | null;
  /** Hồ sơ nháp: ô của cột THV vừa chọn gợi ý vừa gõ tùy ý; THV được chọn ghi tên cùng lúc với "Lưu nháp". */
  readonly thv?: {
    readonly caseId: string;
    readonly options: readonly DmsThvOption[];
    readonly currentId: string | null;
    readonly confirmed: boolean | null;
  };
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const dirty = useDraftDirty(`attrs:${url}:${legend}`, legend);
  const thvPicked = useRef<string | null | undefined>(undefined);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const attributes: Record<string, unknown> = { ...current };
    for (const c of columns) attributes[c.key] = String(f.get(c.key) ?? '').trim();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      if (thv && thvPicked.current !== undefined && thvPicked.current !== thv.currentId) {
        const r = await timedFetch(`/api/dms/cases/${thv.caseId}/thv`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ thvUserId: thvPicked.current }),
        });
        const j = (await r.json().catch(() => ({}))) as { code?: string };
        if (!r.ok) return setError(responseText(r.status, j.code));
      }
      const res = await timedFetch(url, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...fixed, attributes }),
      });
      const json = (await res.json().catch(() => ({}))) as { code?: string };
      if (!res.ok) return setError(responseText(res.status, json.code));
      setSaved(true);
      dirty.saved();
      router.refresh();
    } catch (err) {
      setError(failureText(err));
    } finally {
      setBusy(false);
    }
  }

  const isBook = /^(Nội dung|Giấy tờ) vào sổ/.test(legend);
  return (
    <form
      onSubmit={submit}
      onChange={() => {
        setSaved(false);
        dirty.onChange();
      }}
      aria-label={legend}
      className="mb-4"
    >
      <fieldset className="grid gap-x-4 gap-y-3 border-0 p-0 sm:grid-cols-2 lg:grid-cols-4">
        <legend className="mb-2 font-serif text-lg font-bold">{legend}</legend>
        {columns.map((c) => (
          <label key={c.key} className="flex flex-col gap-1 text-[13px] font-semibold">
            <span>
              {isBook ? `Cột ${c.no}: ` : ''}
              {c.group ? `${c.group} · ` : ''}
              {c.heading}
            </span>
            {thv && c.key === THV_KEY ? (
              <ThvCombobox
                name={c.key}
                listId={`thv-${thv.caseId}`}
                defaultValue={String(current[c.key] ?? '')}
                options={thv.options}
                currentId={thv.currentId}
                confirmed={thv.confirmed}
                onChange={(id) => {
                  thvPicked.current = id;
                }}
              />
            ) : c.autoNumber && domain ? (
              <NumberDateInput
                name={c.key}
                prefix={numberPrefix(domain, new Date().getFullYear(), caseNumber)}
                defaultValue={dateOnly(current[c.key])}
              />
            ) : (
              <AttrInput name={c.key} defaultValue={String(current[c.key] ?? '')} tick={c.tick} />
            )}
          </label>
        ))}
      </fieldset>
      <p className="mt-3 flex items-center gap-3">
        <Button type="submit" variant="secondary" loading={busy}>
          Lưu nháp
        </Button>
        {saved ? <span role="status"> Đã lưu nháp.</span> : null}
      </p>
      {error ? <p role="alert">{error}</p> : null}
    </form>
  );
}
