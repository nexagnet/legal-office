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
import {
  DATE_OPS,
  NUM_OPS,
  TEXT_OPS,
  applyDateOp,
  applyNumOp,
  applyTextOp,
  dateOpOf,
  numOpOf,
  numTextsOf,
  textOpOf,
  textValueOf,
  type DateOp,
  type NumOp,
  type TextOp,
} from '../lib/dms-col-ops';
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
  /** Cột STT có ô sắp xếp riêng (STT tăng/giảm, mới/cũ ghi sổ): chỉ 4 nghiệp vụ, vì số hồ sơ = STT của sổ. */
  readonly sttSort: boolean;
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
  if (!c) return false;
  if (c.b !== undefined) return true; // Trống / Không trống áp cho mọi kiểu ô
  if (type === 'date') return c.d !== undefined || c.dp !== undefined;
  if (type === 'num') return c.n !== undefined;
  return !!(c.c || c.nc || c.eq || c.sw || c.ew || c.in || c.nul);
};

/** Bỏ dấu, thường hóa: so khớp "gõ không dấu" trong danh sách đã chọn. */
const plain = (s: string): string =>
  s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();

/** Khóa sắp xếp của một ô: chữ `khóa`, ngày `khóa.d`, số `khóa.n` (xem migration 0169). */
const sortKeyOf = (f: ColField): string =>
  f.type === 'date' ? `${f.key}.d` : f.type === 'num' ? `${f.key}.n` : f.key;
const SORT_WORDS: Readonly<Record<ColField['type'], readonly [string, string]>> = {
  text: ['A → Z', 'Z → A'],
  choice: ['A → Z', 'Z → A'],
  date: ['Cũ → mới', 'Mới → cũ'],
  num: ['Nhỏ → lớn', 'Lớn → nhỏ'],
};

/** Khóa cột của một cách sắp xếp (bỏ `-` và hậu tố ngày/số); moi/cu không thuộc cột nào. */
export const sortColumnKey = (sort: string): string | undefined =>
  sort === 'moi' || sort === 'cu' ? undefined : sort.replace(/^-/, '').replace(/\.[dn]$/, '');

function OpSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  readonly label: string;
  readonly value: T;
  readonly options: readonly { readonly op: T; readonly label: string }[];
  readonly onChange: (v: T) => void;
}) {
  return (
    <Select value={value} aria-label={label} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => (
        <option key={o.op} value={o.op}>
          {o.label}
        </option>
      ))}
    </Select>
  );
}

/**
 * Phễu lọc trên tiêu đề một cột của danh sách, kiểu Google Bảng tính: sắp xếp A → Z / Z → A, lọc theo điều kiện (chứa, không chứa,
 * bằng, bắt đầu/kết thúc bằng, trống; ngày: khoảng, từ, đến, hôm nay, tuần này...; số: lớn hơn, nhỏ hơn, khoảng) và lọc theo giá trị
 * có sẵn (có số hồ sơ, ô tìm). Bộ lọc nằm trên URL (`cl`), nên chia sẻ và lưu bộ lọc được; áp dụng thì về trang 1.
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
  /** Cách nhìn của danh sách chính thức: sắp xếp theo cột, và (cột STT) ẩn hồ sơ đã hủy. */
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
  // Điều kiện đang chọn ở mỗi ô (giữ riêng vì chọn điều kiện mà chưa nhập giá trị thì bộ lọc vẫn rỗng) và hai ô số/ngày đang gõ.
  const [ops, setOps] = useState<Record<string, string>>({});
  const [texts, setTexts] = useState<Record<string, [string, string]>>({});
  const [pending, startTransition] = useTransition();
  useReportListBusy(pending);
  if (!fields) return <>{head}</>;
  const isStt = columnId === 'stt' && listView?.sttSort === true;
  const colKeys = fields.map((f) => f.key);
  const sortedKey = listView ? sortColumnKey(listView.sort) : undefined;
  const sortedHere = sortedKey !== undefined && colKeys.includes(sortedKey);
  const active =
    fields.some((f) => isSet(current[f.key], f.type)) ||
    (listView !== undefined && sortedHere && listView.sortChanged) ||
    (isStt && listView?.hideVoid === false);
  const fk = (f: ColField) => `${f.key}:${f.type}`;
  const set = (key: string, next: ColFilter) => setDraft((d) => ({ ...d, [key]: next }));
  const patch = (key: string, p: Partial<ColFilter>) =>
    setDraft((d) => ({ ...d, [key]: { ...(d[key] ?? {}), ...p } }));

  function initFor(c: ColFilters) {
    const o: Record<string, string> = {};
    const t: Record<string, [string, string]> = {};
    for (const f of fields!) {
      const d = c[f.key];
      if (f.type === 'date') {
        o[fk(f)] = dateOpOf(d);
        t[fk(f)] = [d?.d?.from ?? '', d?.d?.to ?? ''];
      } else if (f.type === 'num') {
        o[fk(f)] = numOpOf(d);
        t[fk(f)] = numTextsOf(d);
      } else {
        o[fk(f)] = textOpOf(d);
      }
    }
    setOps(o);
    setTexts(t);
  }

  function go(raw: ColFilters, over?: { sort: string; hide: boolean }) {
    // Bản nháp giữ nguyên chữ đang gõ (kể cả dấu cách); chỉ khi áp dụng mới cắt khoảng trắng đầu/cuối và bỏ ô rỗng.
    let next: ColFilters = {};
    for (const [k, v] of Object.entries(raw)) next = withCol(next, k, v);
    const params = new URLSearchParams(sp.toString());
    const v = colsToParam(next);
    if (v) params.set('cl', v);
    else params.delete('cl');
    if (listView) {
      // Mặc định không ghi lên URL: sắp theo mặc định của danh sách (`sortDefault`) và ẩn hồ sơ đã hủy.
      const sortNow = over ? over.sort : dSort;
      if (sortNow === '' || sortNow === listView.sortDefault) params.delete('sx');
      else params.set('sx', sortNow);
      if (isStt && listView.canHideVoid) {
        if (over ? over.hide : dHide) params.delete('hv');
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
    if (listView) {
      // "Xóa lọc cột" bỏ bộ lọc của cột, và nếu danh sách đang sắp theo cột này thì về cách sắp mặc định; cột STT còn về ẩn hồ sơ hủy.
      const keepSort = sortedHere || isStt ? listView.sortDefault : dSort;
      setDSort(keepSort);
      go(next, { sort: keepSort, hide: isStt ? true : dHide });
    } else go(next);
  }

  const fieldAt = fields[fields.length > 1 ? tab : 0]!;
  const sortWords = SORT_WORDS[fieldAt.type];
  const sk = sortKeyOf(fieldAt);

  return (
    <span className="group/h relative inline-block max-w-full pr-3">
      {head}
      {sortedHere && listView ? (
        <span
          className="ml-1 text-accent"
          role="img"
          aria-label={listView.sort.startsWith('-') ? 'Sắp xếp giảm dần' : 'Sắp xếp tăng dần'}
          data-testid="sort-arrow"
        >
          {listView.sort.startsWith('-') ? '↓' : '↑'}
        </span>
      ) : null}
      <Popover.Root
        open={open}
        onOpenChange={(o) => {
          if (o) {
            setDraft(current);
            // Mở vào ô đang có bộ lọc (nếu cột có nhiều ô lọc), không thì ô đầu.
            setTab(
              Math.max(
                0,
                fields.findIndex((f) => isSet(current[f.key], f.type)),
              ),
            );
            initFor(current);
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
            className="z-50 grid max-h-[80vh] w-80 gap-3 overflow-auto rounded-xl border border-line bg-surface p-3 text-left font-normal shadow-xl"
          >
            {fields.length > 1 ? (
              <div role="tablist" aria-label="Chọn ô để lọc" className="flex flex-wrap gap-1">
                {fields.map((f, i) => (
                  <button
                    key={fk(f)}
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
            ) : (
              <span className="text-[13px] font-semibold">{fieldAt.label}</span>
            )}
            {listView && columnId !== 'stt' ? (
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Sắp xếp">
                {[
                  [sk, sortWords[0]],
                  [`-${sk}`, sortWords[1]],
                ].map(([k, label]) => (
                  <Button
                    key={k}
                    type="button"
                    variant="secondary"
                    aria-pressed={dSort === k}
                    className={dSort === k ? 'border-accent bg-accent-soft text-accent' : ''}
                    onClick={() => setDSort(dSort === k ? listView.sortDefault : k!)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            ) : null}
            {(() => {
              const f = fieldAt;
              const d = draft[f.key];
              const key = fk(f);
              return (
                <div key={key} className="grid gap-2">
                  {f.type === 'text' || f.type === 'choice' || f.type === 'num' ? (
                    f.key === 'stt' ? null : (
                      <ChoiceList
                        officeId={officeId}
                        domain={domain}
                        field={f}
                        valuesQuery={valuesQuery}
                        value={d?.in ?? []}
                        blank={d?.nul === true}
                        onChange={(v) =>
                          patch(f.key, {
                            in: v.in.length > 0 ? v.in : undefined,
                            nul: v.nul ? true : undefined,
                          })
                        }
                      />
                    )
                  ) : null}
                  {f.type === 'text' ? (
                    <div className="grid gap-1.5">
                      <OpSelect
                        label={`Điều kiện lọc ${f.label}`}
                        value={(ops[key] ?? 'c') as TextOp}
                        options={TEXT_OPS}
                        onChange={(op) => {
                          setOps((o) => ({ ...o, [key]: op }));
                          set(f.key, applyTextOp(d, op, textValueOf(d)));
                        }}
                      />
                      {(ops[key] ?? 'c') !== 'blank' && (ops[key] ?? 'c') !== 'nonblank' ? (
                        <Input
                          value={textValueOf(d)}
                          onChange={(e) =>
                            set(f.key, applyTextOp(d, (ops[key] ?? 'c') as TextOp, e.target.value))
                          }
                          placeholder="Chữ cần lọc…"
                          aria-label={`${f.label} ${(TEXT_OPS.find((o) => o.op === (ops[key] ?? 'c'))?.label ?? 'chứa').toLowerCase()}`}
                        />
                      ) : null}
                    </div>
                  ) : null}
                  {f.type === 'date' ? (
                    <div className="grid gap-1.5">
                      <OpSelect
                        label={`Điều kiện lọc ${f.label}`}
                        value={(ops[key] ?? 'range') as DateOp}
                        options={DATE_OPS}
                        onChange={(op) => {
                          setOps((o) => ({ ...o, [key]: op }));
                          const [a, b] = texts[key] ?? ['', ''];
                          set(f.key, applyDateOp(d, op, a, b));
                        }}
                      />
                      {['range', 'from', 'to', 'on'].includes(ops[key] ?? 'range') ? (
                        <div className="grid grid-cols-2 gap-2">
                          {(ops[key] ?? 'range') !== 'to' ? (
                            <Input
                              type="date"
                              value={(texts[key] ?? ['', ''])[0]}
                              aria-label={
                                (ops[key] ?? 'range') === 'on'
                                  ? `${f.label} đúng ngày`
                                  : `${f.label} từ ngày`
                              }
                              onChange={(e) => {
                                const t: [string, string] = [
                                  e.target.value,
                                  (texts[key] ?? ['', ''])[1],
                                ];
                                setTexts((x) => ({ ...x, [key]: t }));
                                set(
                                  f.key,
                                  applyDateOp(d, (ops[key] ?? 'range') as DateOp, t[0], t[1]),
                                );
                              }}
                            />
                          ) : null}
                          {['range', 'to'].includes(ops[key] ?? 'range') ? (
                            <Input
                              type="date"
                              value={(texts[key] ?? ['', ''])[1]}
                              aria-label={`${f.label} đến ngày`}
                              onChange={(e) => {
                                const t: [string, string] = [
                                  (texts[key] ?? ['', ''])[0],
                                  e.target.value,
                                ];
                                setTexts((x) => ({ ...x, [key]: t }));
                                set(
                                  f.key,
                                  applyDateOp(d, (ops[key] ?? 'range') as DateOp, t[0], t[1]),
                                );
                              }}
                            />
                          ) : null}
                        </div>
                      ) : null}
                      <p className="muted m-0 text-xs">
                        Lọc theo ngày đầu tiên người nhập ghi trong ô này.
                      </p>
                    </div>
                  ) : null}
                  {f.type === 'num' ? (
                    <div className="grid gap-1.5">
                      <OpSelect
                        label={`Điều kiện lọc ${f.label}`}
                        value={(ops[key] ?? 'gt') as NumOp}
                        options={NUM_OPS}
                        onChange={(op) => {
                          setOps((o) => ({ ...o, [key]: op }));
                          const [a, b] = texts[key] ?? ['', ''];
                          set(f.key, applyNumOp(d, op, a, b));
                        }}
                      />
                      {!['blank', 'nonblank'].includes(ops[key] ?? 'gt') ? (
                        <div className="grid grid-cols-2 gap-2">
                          <Input
                            inputMode="decimal"
                            value={(texts[key] ?? ['', ''])[0]}
                            placeholder={(ops[key] ?? 'gt') === 'range' ? 'Từ' : 'Số'}
                            aria-label={
                              (ops[key] ?? 'gt') === 'range' ? `${f.label} từ` : `${f.label} số`
                            }
                            onChange={(e) => {
                              const t: [string, string] = [
                                e.target.value,
                                (texts[key] ?? ['', ''])[1],
                              ];
                              setTexts((x) => ({ ...x, [key]: t }));
                              set(f.key, applyNumOp(d, (ops[key] ?? 'gt') as NumOp, t[0], t[1]));
                            }}
                          />
                          {(ops[key] ?? 'gt') === 'range' ? (
                            <Input
                              inputMode="decimal"
                              value={(texts[key] ?? ['', ''])[1]}
                              placeholder="Đến"
                              aria-label={`${f.label} đến`}
                              onChange={(e) => {
                                const t: [string, string] = [
                                  (texts[key] ?? ['', ''])[0],
                                  e.target.value,
                                ];
                                setTexts((x) => ({ ...x, [key]: t }));
                                set(f.key, applyNumOp(d, 'range', t[0], t[1]));
                              }}
                            />
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })()}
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
