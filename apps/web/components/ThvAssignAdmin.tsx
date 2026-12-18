'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import type { DmsThvOption } from '../lib/dms';
import { caseHref, type ThvStaleRow, type ThvUnassignedRow } from '../lib/thv-assign-view';
import { messageFor } from '../lib/messages';
import { StaffName } from './ui/avatar';
import { Button } from './ui/button';
import { ConfirmModal } from './ui/confirm-modal';
import { ThvOptionItem } from './ThvSelect';
import { Input, Select } from './ui/field';
import { Pill } from './permissions/Pill';

async function send(method: 'PUT' | 'POST', path: string, body: unknown) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { code?: string; label?: string | null };
  return { ok: res.ok, code: json.code, label: json.label };
}

/** "đã làm:bỏ qua" của máy chủ → câu cho người dùng. */
function doneText(label: string | null | undefined, verb: string): string {
  const [done, skipped] = (label ?? '').split(':').map((n) => Number(n));
  if (!Number.isFinite(done)) return `${verb}.`;
  return `${verb} ${done} hồ sơ${skipped ? `, bỏ qua ${skipped} hồ sơ không còn hợp lệ` : ''}.`;
}

/**
 * Trang Quản trị "Gắn THV": hồ sơ cần chuyển THV (thẻ hết hạn, nghỉ việc, khóa)
 * và hồ sơ chưa có THV phụ trách, cả bản nháp lẫn đã ghi sổ (có gợi ý ghép theo số thẻ), có bộ lọc để tích chọn hết rồi gán hàng loạt.
 * Hồ sơ đã ghi sổ gán / chuyển được khi Admin nêu lý do (nội dung hồ sơ không đổi).
 */
export function ThvAssignAdmin({
  officeId,
  stale,
  unassigned,
  options,
}: {
  readonly officeId: string;
  readonly stale: readonly ThvStaleRow[];
  readonly unassigned: readonly ThvUnassignedRow[];
  readonly options: readonly DmsThvOption[];
}) {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(
    method: 'PUT' | 'POST',
    path: string,
    body: unknown,
    verb: string,
  ): Promise<boolean> {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const r = await send(method, path, body);
      if (!r.ok) {
        setErr(messageFor(r.code));
        return false;
      }
      setMsg(doneText(r.label, verb));
      router.refresh();
      return true;
    } catch {
      setErr('Không kết nối được máy chủ. Vui lòng thử lại.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** Gán hàng loạt, tự chia lô 200 hồ sơ (giới hạn của máy chủ mỗi lần) và cộng dồn kết quả. */
  async function bulk(groups: readonly BulkGroup[], reason?: string): Promise<boolean> {
    setBusy(true);
    setErr(null);
    setMsg(null);
    let done = 0;
    let skipped = 0;
    try {
      for (const g of groups) {
        for (let i = 0; i < g.ids.length; i += BULK_CHUNK) {
          const r = await send('POST', '/dms/thv/assign-bulk', {
            officeId,
            caseIds: g.ids.slice(i, i + BULK_CHUNK),
            thvUserId: g.thv,
            ...(reason ? { reason } : {}),
          });
          if (!r.ok) {
            setErr(messageFor(r.code));
            if (done > 0) setMsg(`Đã gán ${done} hồ sơ trước khi dừng.`);
            router.refresh();
            return false;
          }
          const [d, sk] = (r.label ?? '').split(':').map((n) => Number(n));
          done += Number.isFinite(d) ? d! : 0;
          skipped += Number.isFinite(sk) ? sk! : 0;
        }
      }
      setMsg(`Đã gán ${done} hồ sơ${skipped ? `, bỏ qua ${skipped} hồ sơ không còn hợp lệ` : ''}.`);
      router.refresh();
      return true;
    } catch {
      setErr('Không kết nối được máy chủ. Vui lòng thử lại.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4">
      {msg ? (
        <p role="status" className="m-0 text-sm">
          {msg}
        </p>
      ) : null}
      {err ? (
        <p role="alert" className="m-0 text-sm text-[#7a1f1f]">
          {err}
        </p>
      ) : null}
      <StaleCard officeId={officeId} rows={stale} options={options} run={run} busy={busy} />
      <UnassignedCard rows={unassigned} options={options} bulk={bulk} busy={busy} />
    </div>
  );
}

const BULK_CHUNK = 200;
/** Số hồ sơ tối đa máy chủ trả về cho danh sách chưa có THV (xem dms_thv_assign_unassigned). */
const UNASSIGNED_CAP = 2000;
interface BulkGroup {
  readonly thv: string;
  readonly ids: readonly string[];
}
type Run = (method: 'PUT' | 'POST', path: string, body: unknown, verb: string) => Promise<boolean>;

const card = 'rounded-2xl bg-surface p-5 shadow-sm';

function useSelection(ids: readonly string[]) {
  const [sel, setSel] = useState<ReadonlySet<string>>(new Set());
  const all = ids.length > 0 && ids.every((i) => sel.has(i));
  return {
    sel,
    all,
    toggle: (id: string) =>
      setSel((s) => {
        const n = new Set(s);
        if (n.has(id)) n.delete(id);
        else n.add(id);
        return n;
      }),
    toggleAll: () => setSel(all ? new Set() : new Set(ids)),
    clear: () => setSel(new Set()),
  };
}

const caseName = (domain: string, number: string | null, title?: string) =>
  [number, title].filter(Boolean).join(' · ') || domain;

/** "Bản nháp" hay "Đã ghi sổ" (chính thức): luôn hiện để Admin biết đang gán cho loại nào. */
function statusPill(status: string) {
  return status === 'RECORDED' ? (
    <Pill tone="ok">Đã ghi sổ</Pill>
  ) : (
    <Pill tone="mute">Bản nháp</Pill>
  );
}

function ThvPickSelect({
  value,
  onChange,
  options,
  label,
}: {
  readonly value: string;
  readonly onChange: (v: string) => void;
  readonly options: readonly DmsThvOption[];
  readonly label: string;
}) {
  return (
    <label className="flex flex-col gap-1 text-[13px] font-semibold">
      {label}
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">— Chọn —</option>
        {options.map((o) => (
          <ThvOptionItem key={o.userId} o={o} />
        ))}
      </Select>
    </label>
  );
}

function StaleCard({
  officeId,
  rows,
  options,
  run,
  busy,
}: {
  readonly officeId: string;
  readonly rows: readonly ThvStaleRow[];
  readonly options: readonly DmsThvOption[];
  readonly run: Run;
  readonly busy: boolean;
}) {
  const s = useSelection(rows.map((r) => r.case_id));
  const [thv, setThv] = useState('');
  const [open, setOpen] = useState(false);
  const caseIds = [...s.sel];
  return (
    <section aria-labelledby="stale-h" className={card}>
      <h2 id="stale-h" className="mt-0 text-base">
        Cần chuyển THV ({rows.length})
      </h2>
      <p className="m-0 mb-2 text-[13px] text-muted">
        Hồ sơ đang gắn THV có thẻ hết hạn, đã nghỉ việc hoặc bị khóa. Chọn hồ sơ rồi chuyển hàng
        loạt; nêu lý do khi chuyển (nội dung hồ sơ không đổi).
      </p>
      {rows.length === 0 ? (
        <p className="m-0 text-sm text-muted">Không có hồ sơ nào cần chuyển.</p>
      ) : (
        <>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted">
                <th className="w-8 py-1">
                  <input
                    type="checkbox"
                    aria-label="Chọn tất cả hồ sơ cần chuyển"
                    checked={s.all}
                    onChange={s.toggleAll}
                  />
                </th>
                <th>Hồ sơ</th>
                <th>THV hiện tại</th>
                <th>Tình trạng</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-line">
                  <td className="py-1">
                    <input
                      type="checkbox"
                      aria-label={`Chọn ${caseName(r.domain, r.case_number)}`}
                      checked={s.sel.has(r.case_id)}
                      onChange={() => s.toggle(r.case_id)}
                    />
                  </td>
                  <td>
                    <Link href={caseHref(r.domain, r.case_id)}>
                      {caseName(r.domain, r.case_number)}
                    </Link>
                  </td>
                  <td>{r.thv_label ? <StaffName name={r.thv_label} id={r.thv_user_id} /> : '—'}</td>
                  <td>{statusPill(r.case_status)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <ThvPickSelect
              value={thv}
              onChange={setThv}
              options={options}
              label="Chuyển sang THV"
            />
            <Button
              type="button"
              disabled={caseIds.length === 0 || !thv || busy}
              onClick={() => setOpen(true)}
            >
              Chuyển ({caseIds.length})
            </Button>
          </div>
          <ConfirmModal
            open={open}
            onOpenChange={setOpen}
            title="Chuyển THV phụ trách"
            description="THV cũ mất quyền ngay; THV mới có quyền ngay. Nội dung hồ sơ không đổi."
            confirmLabel="Chuyển"
            reasonLabel="Lý do (bắt buộc)"
            busy={busy}
            onConfirm={(reason) =>
              void run(
                'POST',
                '/dms/thv/assign-bulk',
                { officeId, caseIds, thvUserId: thv, reason },
                'Đã chuyển',
              ).then((ok) => {
                if (ok) {
                  setOpen(false);
                  s.clear();
                }
              })
            }
          />
        </>
      )}
    </section>
  );
}

const ALL = '';
const NONE = '__none';
const ANY = '__any';
const DOMAIN_LABEL: Readonly<Record<string, string>> = {
  vibang: 'Vi bằng',
  tongdat: 'Tống đạt',
  xacminh: 'Xác minh điều kiện THA',
  tochuc: 'Tổ chức thi hành án',
};

function UnassignedCard({
  rows,
  options,
  bulk,
  busy,
}: {
  readonly rows: readonly ThvUnassignedRow[];
  readonly options: readonly DmsThvOption[];
  readonly bulk: (groups: readonly BulkGroup[], reason?: string) => Promise<boolean>;
  readonly busy: boolean;
}) {
  const [status, setStatus] = useState(ALL);
  const [domain, setDomain] = useState(ALL);
  const [creator, setCreator] = useState(ALL);
  const [hint, setHint] = useState(ALL);
  const [text, setText] = useState('');
  const [sel, setSel] = useState<ReadonlySet<string>>(new Set());
  const [thv, setThv] = useState('');
  const [ask, setAsk] = useState<'pick' | 'hint' | null>(null);

  const creators = useMemo(
    () => [...new Set(rows.map((r) => r.created_by_label).filter((x): x is string => !!x))].sort(),
    [rows],
  );
  const hints = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows) if (r.suggested_thv) m.set(r.suggested_thv, r.suggested_label ?? '—');
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [rows]);
  const domains = useMemo(() => [...new Set(rows.map((r) => r.domain))], [rows]);

  const filtered = useMemo(() => {
    const t = text.trim().toLowerCase();
    return rows.filter((r) => {
      if (status && r.case_status !== status) return false;
      if (domain && r.domain !== domain) return false;
      if (creator === NONE ? !!r.created_by_label : creator && r.created_by_label !== creator)
        return false;
      if (hint === NONE && r.suggested_thv) return false;
      if (hint === ANY && !r.suggested_thv) return false;
      if (hint && hint !== NONE && hint !== ANY && r.suggested_thv !== hint) return false;
      if (
        t &&
        !`${r.title} ${r.ledger_text ?? ''} ${r.case_number ?? ''}`.toLowerCase().includes(t)
      )
        return false;
      return true;
    });
  }, [rows, status, domain, creator, hint, text]);

  // Chỉ tính những hồ sơ đang hiện (đã lọc): đổi bộ lọc không làm gán nhầm hồ sơ đang bị ẩn.
  const picked = useMemo(() => filtered.filter((r) => sel.has(r.case_id)), [filtered, sel]);
  const all = filtered.length > 0 && picked.length === filtered.length;
  const recordedPicked = picked.filter((r) => r.case_status === 'RECORDED').length;
  const hintGroups = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const r of picked)
      if (r.suggested_thv) m.set(r.suggested_thv, [...(m.get(r.suggested_thv) ?? []), r.case_id]);
    return [...m.entries()].map(([t, ids]) => ({ thv: t, ids }));
  }, [picked]);
  const hintCount = hintGroups.reduce((n, g) => n + g.ids.length, 0);
  const hintRecorded = picked.filter((r) => r.suggested_thv && r.case_status === 'RECORDED').length;
  const filtering = filtered.length !== rows.length;

  const toggle = (id: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const toggleAll = () =>
    setSel((s) => {
      const n = new Set(s);
      for (const r of filtered) {
        if (all) n.delete(r.case_id);
        else n.add(r.case_id);
      }
      return n;
    });
  const pickGroups = (): BulkGroup[] => [{ thv, ids: picked.map((r) => r.case_id) }];
  const exec = async (groups: readonly BulkGroup[], reason?: string) => {
    if (await bulk(groups, reason)) {
      setSel(new Set());
      setAsk(null);
    }
  };

  return (
    <section aria-labelledby="un-h" className={card}>
      <h2 id="un-h" className="mt-0 text-base">
        Hồ sơ chưa có THV phụ trách ({rows.length})
      </h2>
      <p className="m-0 mb-2 text-[13px] text-muted">
        Gồm bản nháp và hồ sơ đã ghi sổ (chính thức). Cột gợi ý ghép theo số thẻ trong chữ cột THV
        của sổ; bạn xác nhận rồi mới gán. Gán cho hồ sơ đã ghi sổ cần nêu lý do; nội dung hồ sơ
        không đổi.
      </p>
      {rows.length === 0 ? (
        <p className="m-0 text-sm text-muted">Mọi hồ sơ đều đã có THV phụ trách.</p>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-end gap-3" role="group" aria-label="Bộ lọc">
            <FilterSelect label="Tình trạng" value={status} onChange={setStatus}>
              <option value={ALL}>Tất cả</option>
              <option value="DRAFT">Bản nháp</option>
              <option value="RECORDED">Đã ghi sổ</option>
            </FilterSelect>
            {domains.length > 1 ? (
              <FilterSelect label="Nghiệp vụ" value={domain} onChange={setDomain}>
                <option value={ALL}>Tất cả</option>
                {domains.map((d) => (
                  <option key={d} value={d}>
                    {DOMAIN_LABEL[d] ?? d}
                  </option>
                ))}
              </FilterSelect>
            ) : null}
            <FilterSelect label="Người tạo" value={creator} onChange={setCreator}>
              <option value={ALL}>Tất cả</option>
              {creators.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
              {rows.some((r) => !r.created_by_label) ? (
                <option value={NONE}>Không rõ</option>
              ) : null}
            </FilterSelect>
            <FilterSelect label="THV gợi ý" value={hint} onChange={setHint}>
              <option value={ALL}>Tất cả</option>
              <option value={ANY}>Có gợi ý</option>
              <option value={NONE}>Chưa có gợi ý</option>
              {hints.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </FilterSelect>
            <label className="flex flex-col gap-1 text-[13px] font-semibold">
              Tìm chữ
              <Input
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Tên hồ sơ, số hồ sơ, chữ THV"
                aria-label="Tìm chữ"
              />
            </label>
            {filtering || text ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setStatus(ALL);
                  setDomain(ALL);
                  setCreator(ALL);
                  setHint(ALL);
                  setText('');
                }}
              >
                Bỏ lọc
              </Button>
            ) : null}
          </div>
          <p className="m-0 mb-2 text-[13px] text-muted" role="status">
            {filtering
              ? `Đang lọc ${filtered.length} / ${rows.length} hồ sơ`
              : `${rows.length} hồ sơ`}
            {' · '}đã chọn {picked.length}
            {recordedPicked > 0 ? ` (${recordedPicked} đã ghi sổ)` : ''}
            {rows.length >= UNASSIGNED_CAP
              ? ` · chỉ hiện ${UNASSIGNED_CAP} hồ sơ mới nhất, lọc hoặc gán xong rồi tải lại để thấy tiếp`
              : ''}
          </p>
          {filtered.length === 0 ? (
            <p className="m-0 text-sm text-muted">Không có hồ sơ nào khớp bộ lọc.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted">
                  <th className="w-8 py-1">
                    <input
                      type="checkbox"
                      aria-label="Chọn tất cả hồ sơ đang lọc"
                      checked={all}
                      onChange={toggleAll}
                    />
                  </th>
                  <th>Tình trạng</th>
                  <th>Hồ sơ</th>
                  <th>Người tạo</th>
                  <th>Chữ THV trong sổ</th>
                  <th>Gợi ý</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <tr key={r.case_id} className="border-t border-line">
                    <td className="py-1">
                      <input
                        type="checkbox"
                        aria-label={`Chọn ${r.title}`}
                        checked={sel.has(r.case_id)}
                        onChange={() => toggle(r.case_id)}
                      />
                    </td>
                    <td>{statusPill(r.case_status)}</td>
                    <td>
                      <Link href={caseHref(r.domain, r.case_id)}>{r.title}</Link>
                      {r.case_number ? (
                        <span className="ml-1 text-muted">· {r.case_number}</span>
                      ) : null}
                    </td>
                    <td>
                      {r.created_by_label ? (
                        <StaffName name={r.created_by_label} id={r.created_by} />
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>{r.ledger_text ?? '—'}</td>
                    <td>
                      {r.suggested_label ? (
                        <StaffName name={r.suggested_label} id={r.suggested_thv} />
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <ThvPickSelect value={thv} onChange={setThv} options={options} label="Gán cho THV" />
            <Button
              type="button"
              disabled={picked.length === 0 || !thv || busy}
              onClick={() => (recordedPicked > 0 ? setAsk('pick') : void exec(pickGroups()))}
            >
              Gán ({picked.length})
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={hintCount === 0 || busy}
              onClick={() => (hintRecorded > 0 ? setAsk('hint') : void exec(hintGroups))}
            >
              Gán theo gợi ý ({hintCount})
            </Button>
          </div>
          <ConfirmModal
            open={ask !== null}
            onOpenChange={(o) => !o && setAsk(null)}
            title="Gán THV cho hồ sơ đã ghi sổ"
            description={`Có ${ask === 'hint' ? hintRecorded : recordedPicked} hồ sơ đã ghi sổ trong lựa chọn. THV được gắn có quyền ngay (xem, tải tệp, tải bản scan); nội dung hồ sơ không đổi. Cần nêu lý do.`}
            confirmLabel="Gán"
            reasonLabel="Lý do (bắt buộc)"
            busy={busy}
            onConfirm={(reason) => void exec(ask === 'hint' ? hintGroups : pickGroups(), reason)}
          />
        </>
      )}
    </section>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  children,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (v: string) => void;
  readonly children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1 text-[13px] font-semibold">
      {label}
      <Select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        {children}
      </Select>
    </label>
  );
}
