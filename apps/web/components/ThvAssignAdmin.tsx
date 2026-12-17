'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import type { DmsThvOption } from '../lib/dms';
import {
  caseHref,
  type ThvAssignMode,
  type ThvPendingRow,
  type ThvStaleRow,
  type ThvUnassignedRow,
} from '../lib/thv-assign-view';
import { messageFor } from '../lib/messages';
import { Button } from './ui/button';
import { ConfirmModal } from './ui/confirm-modal';
import { thvOptionText } from './ThvSelect';
import { Select } from './ui/field';

async function send(method: 'PUT' | 'POST', path: string, body: unknown) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { code?: string; label?: string | null };
  return { ok: res.ok, code: json.code, label: json.label };
}

const fmt = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'Asia/Ho_Chi_Minh',
});

/** "đã làm:bỏ qua" của máy chủ → câu cho người dùng. */
function doneText(label: string | null | undefined, verb: string): string {
  const [done, skipped] = (label ?? '').split(':').map((n) => Number(n));
  if (!Number.isFinite(done)) return `${verb}.`;
  return `${verb} ${done} hồ sơ${skipped ? `, bỏ qua ${skipped} hồ sơ không còn hợp lệ` : ''}.`;
}

/**
 * Trang Quản trị "Gắn THV": công tắc Tự động / Cấp tay, hàng chờ cấp quyền, hồ sơ cần chuyển THV (thẻ hết hạn, nghỉ việc, khóa)
 * và hồ sơ nháp chưa có THV phụ trách (có gợi ý ghép theo số thẻ). Hồ sơ đã ghi sổ không đổi qua đây (mở hồ sơ để Admin đổi kèm lý do).
 */
export function ThvAssignAdmin({
  officeId,
  mode,
  pending,
  stale,
  unassigned,
  options,
}: {
  readonly officeId: string;
  readonly mode: ThvAssignMode;
  readonly pending: readonly ThvPendingRow[];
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

  return (
    <div className="grid gap-4">
      <ModeCard officeId={officeId} mode={mode} run={run} busy={busy} />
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
      <PendingCard rows={pending} run={run} busy={busy} />
      <StaleCard officeId={officeId} rows={stale} options={options} run={run} busy={busy} />
      <UnassignedCard
        officeId={officeId}
        rows={unassigned}
        options={options}
        run={run}
        busy={busy}
      />
    </div>
  );
}

type Run = (method: 'PUT' | 'POST', path: string, body: unknown, verb: string) => Promise<boolean>;

const card = 'rounded-2xl bg-surface p-5 shadow-sm';

function ModeCard({
  officeId,
  mode,
  run,
  busy,
}: {
  readonly officeId: string;
  readonly mode: ThvAssignMode;
  readonly run: Run;
  readonly busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const next = mode.mode === 'AUTO' ? 'MANUAL' : 'AUTO';
  return (
    <section aria-labelledby="mode-h" className={card}>
      <h2 id="mode-h" className="mt-0 text-base">
        Cách cấp quyền cho thừa hành viên
      </h2>
      <p className="m-0 text-sm">
        Đang để: <strong>{mode.mode === 'AUTO' ? 'Tự động' : 'Cấp tay'}</strong>.{' '}
        {mode.mode === 'AUTO'
          ? 'Văn thư gắn THV là THV có quyền ngay (xem, tải tệp, tải bản scan lên).'
          : 'Văn thư gắn THV thì chờ Admin duyệt ở mục "Chờ cấp quyền" bên dưới.'}
      </p>
      {mode.changedAt ? (
        <p className="m-0 mt-1 text-[13px] text-muted">
          Đổi lần cuối {fmt.format(new Date(mode.changedAt))}
          {mode.changedByLabel ? ` bởi ${mode.changedByLabel}` : ''}
          {mode.reason ? ` · ${mode.reason}` : ''}
        </p>
      ) : null}
      <Button className="mt-3" type="button" variant="secondary" onClick={() => setOpen(true)}>
        {next === 'AUTO' ? 'Chuyển sang Tự động' : 'Chuyển sang Cấp tay'}
      </Button>
      <ConfirmModal
        open={open}
        onOpenChange={setOpen}
        title={next === 'AUTO' ? 'Chuyển sang Tự động' : 'Chuyển sang Cấp tay'}
        description={
          next === 'AUTO'
            ? 'Từ giờ THV được gắn có quyền ngay, không qua Admin duyệt. Yêu cầu đang chờ vẫn giữ nguyên.'
            : 'Từ giờ THV được gắn phải chờ Admin duyệt mới có quyền.'
        }
        confirmLabel="Chuyển"
        reasonLabel="Lý do (bắt buộc)"
        busy={busy}
        onConfirm={(reason) =>
          void run('PUT', '/dms/thv/assign-mode', { officeId, mode: next, reason }, 'Đã đổi').then(
            (ok) => ok && setOpen(false),
          )
        }
      />
    </section>
  );
}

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

function PendingCard({
  rows,
  run,
  busy,
}: {
  readonly rows: readonly ThvPendingRow[];
  readonly run: Run;
  readonly busy: boolean;
}) {
  const s = useSelection(rows.map((r) => r.id));
  const [rejecting, setRejecting] = useState(false);
  const ids = [...s.sel];
  return (
    <section aria-labelledby="pending-h" className={card}>
      <h2 id="pending-h" className="mt-0 text-base">
        Chờ cấp quyền ({rows.length})
      </h2>
      {rows.length === 0 ? (
        <p className="m-0 text-sm text-muted">Không có yêu cầu nào đang chờ.</p>
      ) : (
        <>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted">
                <th className="w-8 py-1">
                  <input
                    type="checkbox"
                    aria-label="Chọn tất cả yêu cầu"
                    checked={s.all}
                    onChange={s.toggleAll}
                  />
                </th>
                <th>Hồ sơ</th>
                <th>Thừa hành viên</th>
                <th>Người gắn</th>
                <th>Lúc</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-line">
                  <td className="py-1">
                    <input
                      type="checkbox"
                      aria-label={`Chọn ${caseName(r.domain, r.case_number)}`}
                      checked={s.sel.has(r.id)}
                      onChange={() => s.toggle(r.id)}
                    />
                  </td>
                  <td>
                    <Link href={caseHref(r.domain, r.case_id)}>
                      {caseName(r.domain, r.case_number, r.title)}
                    </Link>
                  </td>
                  <td>
                    {r.thv_label ?? '—'}
                    {r.valid ? null : <span className="text-[#b3261e]"> · không còn hợp lệ</span>}
                  </td>
                  <td>{r.assigned_by_label ?? '—'}</td>
                  <td>{fmt.format(new Date(r.assigned_at))}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-3 flex gap-2">
            <Button
              type="button"
              disabled={ids.length === 0 || busy}
              onClick={() =>
                void run(
                  'POST',
                  '/dms/thv/assign-decide',
                  { ids, approve: true },
                  'Đã cấp quyền cho',
                ).then((ok) => ok && s.clear())
              }
            >
              Cấp quyền ({ids.length})
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={ids.length === 0 || busy}
              onClick={() => setRejecting(true)}
            >
              Từ chối ({ids.length})
            </Button>
          </div>
          <ConfirmModal
            open={rejecting}
            onOpenChange={setRejecting}
            title="Từ chối cấp quyền"
            description="Người tạo và thừa hành viên được báo. Lý do được ghi vào nhật ký."
            confirmLabel="Từ chối"
            danger
            reasonLabel="Lý do (bắt buộc)"
            busy={busy}
            onConfirm={(note) =>
              void run(
                'POST',
                '/dms/thv/assign-decide',
                { ids, approve: false, note },
                'Đã từ chối',
              ).then((ok) => {
                if (ok) {
                  setRejecting(false);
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
          <option key={o.userId} value={o.userId}>
            {thvOptionText(o)}
          </option>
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
  const drafts = rows.filter((r) => r.case_status === 'DRAFT');
  const s = useSelection(drafts.map((r) => r.case_id));
  const [thv, setThv] = useState('');
  const [open, setOpen] = useState(false);
  const caseIds = [...s.sel];
  return (
    <section aria-labelledby="stale-h" className={card}>
      <h2 id="stale-h" className="mt-0 text-base">
        Cần chuyển THV ({rows.length})
      </h2>
      <p className="m-0 mb-2 text-[13px] text-muted">
        Hồ sơ đang gắn THV có thẻ hết hạn, đã nghỉ việc hoặc bị khóa. Bản nháp chuyển được hàng
        loạt; hồ sơ đã ghi sổ mở từng hồ sơ để đổi (kèm lý do).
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
                    aria-label="Chọn tất cả bản nháp cần chuyển"
                    checked={s.all}
                    onChange={s.toggleAll}
                    disabled={drafts.length === 0}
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
                    {r.case_status === 'DRAFT' ? (
                      <input
                        type="checkbox"
                        aria-label={`Chọn ${caseName(r.domain, r.case_number)}`}
                        checked={s.sel.has(r.case_id)}
                        onChange={() => s.toggle(r.case_id)}
                      />
                    ) : null}
                  </td>
                  <td>
                    <Link href={caseHref(r.domain, r.case_id)}>
                      {caseName(r.domain, r.case_number)}
                    </Link>
                  </td>
                  <td>{r.thv_label ?? '—'}</td>
                  <td>{r.case_status === 'DRAFT' ? 'Bản nháp' : 'Đã ghi sổ (đổi từng hồ sơ)'}</td>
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
            description="THV cũ mất quyền ngay; THV mới có quyền theo công tắc của văn phòng."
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

function UnassignedCard({
  officeId,
  rows,
  options,
  run,
  busy,
}: {
  readonly officeId: string;
  readonly rows: readonly ThvUnassignedRow[];
  readonly options: readonly DmsThvOption[];
  readonly run: Run;
  readonly busy: boolean;
}) {
  const s = useSelection(rows.map((r) => r.case_id));
  const [thv, setThv] = useState('');
  const caseIds = [...s.sel];
  // Gợi ý theo số thẻ: gom các hồ sơ đã chọn theo THV được gợi ý.
  const byHint = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const r of rows)
      if (s.sel.has(r.case_id) && r.suggested_thv)
        m.set(r.suggested_thv, [...(m.get(r.suggested_thv) ?? []), r.case_id]);
    return m;
  }, [rows, s.sel]);
  return (
    <section aria-labelledby="un-h" className={card}>
      <h2 id="un-h" className="mt-0 text-base">
        Bản nháp chưa có THV phụ trách ({rows.length})
      </h2>
      <p className="m-0 mb-2 text-[13px] text-muted">
        Gồm các bản nháp văn thư đã tạo trước đây. Cột gợi ý ghép theo số thẻ trong chữ cột THV của
        sổ; bạn xác nhận rồi mới gán. Hồ sơ đã ghi sổ không hiện ở đây.
      </p>
      {rows.length === 0 ? (
        <p className="m-0 text-sm text-muted">Không có bản nháp nào thiếu THV phụ trách.</p>
      ) : (
        <>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted">
                <th className="w-8 py-1">
                  <input
                    type="checkbox"
                    aria-label="Chọn tất cả bản nháp"
                    checked={s.all}
                    onChange={s.toggleAll}
                  />
                </th>
                <th>Hồ sơ</th>
                <th>Người tạo</th>
                <th>Chữ THV trong sổ</th>
                <th>Gợi ý</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.case_id} className="border-t border-line">
                  <td className="py-1">
                    <input
                      type="checkbox"
                      aria-label={`Chọn ${r.title}`}
                      checked={s.sel.has(r.case_id)}
                      onChange={() => s.toggle(r.case_id)}
                    />
                  </td>
                  <td>
                    <Link href={caseHref(r.domain, r.case_id)}>{r.title}</Link>
                  </td>
                  <td>{r.created_by_label ?? '—'}</td>
                  <td>{r.ledger_text ?? '—'}</td>
                  <td>{r.suggested_label ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <ThvPickSelect value={thv} onChange={setThv} options={options} label="Gán cho THV" />
            <Button
              type="button"
              disabled={caseIds.length === 0 || !thv || busy}
              onClick={() =>
                void run(
                  'POST',
                  '/dms/thv/assign-bulk',
                  { officeId, caseIds, thvUserId: thv },
                  'Đã gán',
                ).then((ok) => ok && s.clear())
              }
            >
              Gán ({caseIds.length})
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={byHint.size === 0 || busy}
              onClick={async () => {
                for (const [thvUserId, ids] of byHint)
                  if (
                    !(await run(
                      'POST',
                      '/dms/thv/assign-bulk',
                      { officeId, caseIds: ids, thvUserId },
                      'Đã gán',
                    ))
                  )
                    return;
                s.clear();
              }}
            >
              Gán theo gợi ý ({[...byHint.values()].reduce((n, a) => n + a.length, 0)})
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
