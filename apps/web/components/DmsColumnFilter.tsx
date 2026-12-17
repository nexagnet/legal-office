'use client';

import * as Popover from '@radix-ui/react-popover';
import { Funnel } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState, useTransition, type ReactNode } from 'react';
import {
  COLUMN_FILTERS,
  colsToParam,
  parseCols,
  withCol,
  type ColField,
  type ColFilter,
  type ColFilters,
} from '../lib/dms-col-filters';
import { Button } from './ui/button';
import { Input, Select } from './ui/field';
import { useReportListBusy } from './DmsListBusy';

/** Cách nhìn của danh sách chính thức mà cột STT điều khiển (sắp xếp, hồ sơ đã hủy). */
export interface DmsListView {
  /** Cách sắp xếp đang dùng (đã tính mặc định): `stt`, `-stt`, `moi`, `cu`, hoặc khóa cột. */
  readonly sort: string;
  /** Cách sắp xếp mặc định của danh sách này (không ghi lên URL). */
  readonly sortDefault: string;
  readonly sortChanged: boolean;
  /** Đang ẩn hồ sơ đã hủy; undefined khi nghiệp vụ không có hồ sơ hủy (Văn thư). */
  readonly hideVoid: boolean | undefined;
  readonly canHideVoid: boolean;
}

/** Số giá trị tối đa máy chủ trả cho một danh sách (và cũng là số giá trị chọn tối đa của một cột). */
const MAX_VALUES = 50;

/**
 * Danh sách giá trị đang có trong cột, kiểu "Lọc theo giá trị" của Google Bảng tính: ô tìm trong danh sách, Chọn tất cả / Bỏ chọn,
 * có số hồ sơ cho từng giá trị và dòng "(Trống)". Số đếm tính theo các bộ lọc KHÁC đang áp (không tính chính cột này), nên khớp với
 * danh sách. Giá trị đã chọn nhưng không nằm trong 50 giá trị đầu vẫn hiện (ở đầu danh sách) để bỏ chọn được.
 */
function ChoiceList({
  officeId,
  domain,
  field,
  valuesQuery,
  value,
  blank,
  onChange,
}: {
  readonly officeId: string;
  readonly domain: string;
  readonly field: ColField;
  /** Chuỗi truy vấn của danh sách đang xem (bộ lọc khác, năm, hồ sơ hủy); không có thì chỉ lấy hồ sơ đã ghi sổ. */
  readonly valuesQuery?: string;
  readonly value: readonly string[];
  readonly blank: boolean;
  readonly onChange: (v: { in: string[]; nul: boolean }) => void;
}) {
  const [options, setOptions] = useState<{ value: string; n: number }[] | null>(null);
  const [term, setTerm] = useState('');
  useEffect(() => {
    const ctrl = new AbortController();
    const q = new URLSearchParams(valuesQuery ?? { officeId, domain, status: 'RECORDED' });
    q.set('key', field.key);
    if (term.trim()) q.set('term', term.trim());
    else q.delete('term');
    const timer = setTimeout(() => {
      fetch(`/api/dms/case-col-values?${q}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : []))
        .then((v: { value: string; n: number }[]) => setOptions(v))
        .catch(() => undefined);
    }, 200);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [officeId, domain, valuesQuery, field.key, term]);
  const listed = options ?? [];
  const blankRow = listed.find((o) => o.value === '');
  const values = listed.filter((o) => o.value !== '');
  // Đã chọn mà không có trong danh sách (không nằm trong 50 đầu, hoặc đang tìm chữ khác): giữ ở đầu để còn bỏ chọn.
  const missing = value.filter((v) => !values.some((o) => o.value === v));
  const rows: { value: string; n: number | undefined }[] = [
    ...missing
      .filter((v) => !term.trim() || plain(v).includes(plain(term.trim())))
      .map((v) => ({ value: v, n: undefined })),
    ...values,
  ];
  const chosen = value.length + (blank ? 1 : 0);
  const toggle = (v: string, on: boolean) =>
    onChange({ in: on ? [...value, v] : value.filter((x) => x !== v), nul: blank });
  const selectAll = () =>
    onChange({
      in: [...new Set([...value, ...values.map((o) => o.value)])].slice(0, MAX_VALUES),
      nul: blank || blankRow !== undefined,
    });
  return (
    <div className="grid gap-1.5">
      <Input
        value={term}
        onChange={(e) => setTerm(e.target.value)}
        placeholder="Tìm trong danh sách"
        aria-label={`Tìm giá trị ${field.label}`}
      />
      <div className="flex items-center justify-between text-xs">
        <span className="flex gap-3">
          <button type="button" className="text-accent hover:underline" onClick={selectAll}>
            Chọn tất cả
          </button>
          <button
            type="button"
            className="text-accent hover:underline"
            onClick={() => onChange({ in: [], nul: false })}
          >
            Bỏ chọn
          </button>
        </span>
        <span className="text-muted" role="status">
          {chosen > 0 ? `Đã chọn ${chosen}` : 'Chưa chọn'}
        </span>
      </div>
      <ul className="m-0 grid max-h-48 list-none gap-0.5 overflow-auto p-0">
        {options === null ? <li className="text-xs text-muted">Đang tải…</li> : null}
        {options !== null && rows.length === 0 && !blankRow ? (
          <li className="text-xs text-muted">Không có giá trị.</li>
        ) : null}
        {blankRow || blank ? (
          <li>
            <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm hover:bg-accent-soft">
              <input
                type="checkbox"
                checked={blank}
                onChange={(e) => onChange({ in: [...value], nul: e.target.checked })}
              />
              <span className="min-w-0 flex-1 truncate italic text-muted">(Trống)</span>
              {blankRow ? (
                <span className="text-xs text-muted">{blankRow.n.toLocaleString('vi-VN')}</span>
              ) : null}
            </label>
          </li>
        ) : null}
        {rows.map((o) => (
          <li key={o.value}>
            <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm hover:bg-accent-soft">
              <input
                type="checkbox"
                checked={value.includes(o.value)}
                onChange={(e) => toggle(o.value, e.target.checked)}
              />
              <span className="min-w-0 flex-1 truncate" title={o.value}>
                {o.value}
              </span>
              {o.n === undefined ? null : (
                <span className="text-xs text-muted">{o.n.toLocaleString('vi-VN')}</span>
              )}
            </label>
          </li>
        ))}
      </ul>
      {values.length >= MAX_VALUES ? (
        <p className="m-0 text-xs text-muted">
          Chỉ hiện {MAX_VALUES} giá trị nhiều nhất. Gõ vào ô tìm để thấy thêm.
        </p>
      ) : null}
    </div>
  );
}

/** Bộ lọc của ô có nội dung thật (sau khi bỏ khoảng trắng và giá trị rỗng). */
const isSet = (f: ColFilter | undefined, type: ColField['type']): boolean => {
  const c = withCol({}, 'k', f).k;
  return type === 'date'
    ? c?.d !== undefined
    : type === 'bool'
      ? c?.b !== undefined
      : !!(c && (c.c || c.in || c.nul));
};

/** Bỏ dấu, thường hóa: so khớp "gõ không dấu" trong danh sách đã chọn. */
const plain = (s: string): string =>
  s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();

/**
 * Phễu lọc trên tiêu đề một cột của danh sách: bấm mở popover đúng loại lọc của cột (chữ chứa, khoảng ngày, chọn nhiều,
 * có/không). Bộ lọc nằm trên URL (`cl`), nên chia sẻ và lưu bộ lọc được; áp dụng thì về trang 1.
 */
export function DmsColumnFilter({
  domain,
  officeId,
  columnId,
  head,
  listView,
  valuesQuery,
}: {
  readonly domain: string;
  readonly officeId: string;
  readonly columnId: string;
  readonly head: ReactNode;
  /** Chuỗi truy vấn của danh sách đang xem, để số đếm trong danh sách giá trị khớp với danh sách (xem `colValuesQuery`). */
  readonly valuesQuery?: string;
  /** Cách nhìn của danh sách chính thức (cột STT mang thêm ô "Sắp xếp" và "Hồ sơ đã hủy"). */
  readonly listView?: DmsListView;
}) {
  const fields = COLUMN_FILTERS[domain]?.[columnId];
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const current = parseCols(sp.get('cl') ?? undefined);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<ColFilters>(current);
  const [dSort, setDSort] = useState<string>(listView?.sort ?? '');
  const [dHide, setDHide] = useState<boolean>(listView?.hideVoid ?? false);
  const [tab, setTab] = useState(0);
  const [pending, startTransition] = useTransition();
  useReportListBusy(pending);
  const isStt = columnId === 'stt' && listView !== undefined;
  if (!fields) return <>{head}</>;
  const sortedHere = isStt && (listView?.sort === 'stt' || listView?.sort === '-stt');
  const active =
    fields.some((f) => current[f.key] !== undefined) ||
    (isStt && (listView?.sortChanged || listView?.hideVoid === false));
  const set = (key: string, patch: Partial<ColFilter>) =>
    setDraft((d) => ({ ...d, [key]: { ...(d[key] ?? {}), ...patch } }));

  function go(raw: ColFilters, over?: { sort: string; hide: boolean }) {
    // Bản nháp giữ nguyên chữ đang gõ (kể cả dấu cách); chỉ khi áp dụng mới cắt khoảng trắng đầu/cuối và bỏ ô rỗng.
    let next: ColFilters = {};
    for (const [k, v] of Object.entries(raw)) next = withCol(next, k, v);
    const params = new URLSearchParams(sp.toString());
    const v = colsToParam(next);
    if (v) params.set('cl', v);
    else params.delete('cl');
    if (isStt && listView) {
      // Mặc định không ghi lên URL: sắp theo mặc định của danh sách (`sortDefault`) và ẩn hồ sơ đã hủy.
      const sortNow = over ? over.sort : dSort;
      const hideNow = over ? over.hide : dHide;
      if (sortNow === '' || sortNow === listView.sortDefault) params.delete('sx');
      else params.set('sx', sortNow);
      if (listView.canHideVoid) {
        if (hideNow) params.delete('hv');
        else params.set('hv', '1');
      }
    }
    params.delete('p');
    const qs = params.toString();
    setOpen(false);
    startTransition(() => router.push(qs ? `${pathname}?${qs}` : pathname));
  }
  function clearHere() {
    let next = current;
    for (const f of fields!) next = withCol(next, f.key, undefined);
    if (isStt && listView) {
      // "Xóa lọc cột" đưa cột STT về mặc định: sắp theo mặc định và ẩn hồ sơ đã hủy.
      setDSort(listView.sortDefault);
      go(next, { sort: listView.sortDefault, hide: true });
    } else go(next);
  }

  return (
    <span className="group/h relative inline-block max-w-full pr-3">
      {head}
      {sortedHere ? (
        <span
          className="ml-1 text-accent"
          role="img"
          aria-label={listView?.sort === 'stt' ? 'Sắp xếp tăng dần' : 'Sắp xếp giảm dần'}
          data-testid="stt-sort-arrow"
        >
          {listView?.sort === 'stt' ? '↑' : '↓'}
        </span>
      ) : null}
      <Popover.Root
        open={open}
        onOpenChange={(o) => {
          if (o) {
            setDraft(current);
            // Mở vào ô đang có bộ lọc (nếu cột có nhiều ô lọc), không thì ô đầu.
            setTab(Math.max(0, fields?.findIndex((f) => current[f.key] !== undefined) ?? 0));
            setDSort(listView?.sort ?? '');
            setDHide(listView?.hideVoid ?? false);
          }
          setOpen(o);
        }}
      >
        <Popover.Trigger
          aria-label={`Lọc cột ${fields.map((f) => f.label).join(' / ')}`}
          data-active={active ? 'true' : undefined}
          className={
            active
              ? 'absolute -top-2 -right-2 grid size-5 place-items-center rounded-full bg-surface text-accent shadow-sm outline-none ring-1 ring-line focus-visible:ring-2 focus-visible:ring-accent'
              : 'absolute -top-2 -right-2 grid size-5 place-items-center rounded-full bg-surface text-muted opacity-0 shadow-sm outline-none ring-1 ring-line group-hover/h:opacity-100 hover:text-accent focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-accent data-[state=open]:opacity-100'
          }
        >
          <Funnel size={11} aria-hidden="true" fill={active ? 'currentColor' : 'none'} />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={6}
            className="z-50 grid w-80 gap-3 rounded-xl border border-line bg-surface p-3 text-left font-normal shadow-xl"
          >
            {fields.length > 1 ? (
              <div role="tablist" aria-label="Chọn ô để lọc" className="flex flex-wrap gap-1">
                {fields.map((f, i) => (
                  <button
                    key={`${f.key}-${f.type}-${i}`}
                    type="button"
                    role="tab"
                    aria-selected={i === tab}
                    onClick={() => setTab(i)}
                    className={
                      i === tab
                        ? 'rounded-full bg-accent px-2.5 py-1 text-xs font-semibold text-white'
                        : 'rounded-full bg-accent-soft px-2.5 py-1 text-xs text-ink hover:text-accent'
                    }
                  >
                    {f.label}
                    {isSet(draft[f.key], f.type) ? ' •' : ''}
                  </button>
                ))}
              </div>
            ) : null}
            {fields.map((f, i) => {
              if (i !== (fields.length > 1 ? tab : 0)) return null;
              const d = draft[f.key];
              return (
                <div key={`${f.key}-${f.type}-${i}`} className="grid gap-1.5">
                  {fields.length > 1 ? null : (
                    <span className="text-[13px] font-semibold">{f.label}</span>
                  )}
                  {(f.type === 'text' && f.key !== 'stt') || f.type === 'choice' ? (
                    <ChoiceList
                      officeId={officeId}
                      domain={domain}
                      field={f}
                      valuesQuery={valuesQuery}
                      value={d?.in ?? []}
                      blank={d?.nul === true}
                      onChange={(v) =>
                        set(f.key, {
                          in: v.in.length > 0 ? v.in : undefined,
                          nul: v.nul ? true : undefined,
                        })
                      }
                    />
                  ) : null}
                  {f.type === 'text' ? (
                    <Input
                      value={d?.c ?? ''}
                      onChange={(e) => set(f.key, { c: e.target.value })}
                      placeholder="Chứa chữ…"
                      aria-label={`${f.label} chứa`}
                    />
                  ) : null}
                  {f.type === 'date' ? (
                    <p className="muted m-0 text-xs">
                      Lọc theo ngày do người nhập ghi trong cột này.
                    </p>
                  ) : null}
                  {f.type === 'date' ? (
                    <div className="grid grid-cols-2 gap-2">
                      <Input
                        type="date"
                        value={d?.d?.from ?? ''}
                        aria-label={`${f.label} từ ngày`}
                        onChange={(e) =>
                          set(f.key, { d: { ...(d?.d ?? {}), from: e.target.value || undefined } })
                        }
                      />
                      <Input
                        type="date"
                        value={d?.d?.to ?? ''}
                        aria-label={`${f.label} đến ngày`}
                        onChange={(e) =>
                          set(f.key, { d: { ...(d?.d ?? {}), to: e.target.value || undefined } })
                        }
                      />
                    </div>
                  ) : null}
                  {f.type === 'bool' ? (
                    <Select
                      value={d?.b === undefined ? '' : d.b ? '1' : '0'}
                      aria-label={`${f.label}: có hay không`}
                      onChange={(e) =>
                        set(f.key, {
                          b: e.target.value === '' ? undefined : e.target.value === '1',
                        })
                      }
                    >
                      <option value="">Tất cả</option>
                      <option value="1">Có</option>
                      <option value="0">Không</option>
                    </Select>
                  ) : null}
                </div>
              );
            })}
            {isStt && listView ? (
              <div className="grid gap-1.5">
                <span className="text-[13px] font-semibold">Sắp xếp</span>
                <Select
                  value={dSort || listView.sortDefault}
                  aria-label="Sắp xếp danh sách"
                  onChange={(e) => setDSort(e.target.value)}
                >
                  <option value="stt">STT tăng dần (như sổ)</option>
                  <option value="-stt">STT giảm dần</option>
                  <option value="moi">Mới ghi sổ nhất</option>
                  <option value="cu">Cũ nhất</option>
                </Select>
                {listView.canHideVoid ? (
                  <label className="flex cursor-pointer items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={dHide}
                      onChange={(e) => setDHide(e.target.checked)}
                    />
                    Ẩn hồ sơ đã hủy
                  </label>
                ) : null}
              </div>
            ) : null}
            <div className="flex justify-between gap-2">
              <Button type="button" variant="secondary" onClick={clearHere}>
                Xóa lọc cột
              </Button>
              <Button type="button" onClick={() => go(draft)}>
                Áp dụng
              </Button>
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </span>
  );
}
