'use client';

import { DataTable } from './ui/data-table';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { ROLE_LABEL } from '../lib/messages';
import {
  ACCOUNT_STATE_LABEL,
  normalizeText,
  type AccountState,
  type MemberRow,
} from '../lib/permission-model';
import { CaseActionDialog } from './CaseActionDialog';
import { MemberNameForm } from './MemberNameForm';
import { Pill, type PillTone } from './permissions/Pill';
import { Avatar } from './ui/avatar';
import { ColumnFilter } from './ui/column-filter';

export type { MemberRow } from '../lib/permission-model';

type Filter = 'all' | 'pending' | 'norole' | 'suspended' | 'offboarded';

const STATE_TONE: Record<AccountState, PillTone> = {
  active: 'ok',
  'no-access': 'warn',
  waiting: 'brass',
  suspended: 'danger',
  offboarded: 'danger',
};

const STATE_ORDER: readonly AccountState[] = [
  'active',
  'no-access',
  'waiting',
  'suspended',
  'offboarded',
];
/** Mặc định ẩn người đã nghỉ việc; bỏ lọc cột "Tài khoản" thì hiện tất cả. */
const DEFAULT_STATES: readonly string[] = STATE_ORDER.filter((s) => s !== 'offboarded');

const PLACE_ALL = 'Toàn văn phòng';
const PLACE_NONE = 'Chưa có địa điểm';
const GROUP_ADMIN = 'Admin (mặc nhiên)';
const GROUP_NONE = 'Chưa có nhóm';

const placesOf = (m: MemberRow): readonly string[] =>
  m.isAdmin ? [PLACE_ALL] : m.branches.length > 0 ? m.branches : [PLACE_NONE];
const groupsOf = (m: MemberRow): readonly string[] =>
  m.groupNames.length > 0 ? m.groupNames : m.isAdmin ? [GROUP_ADMIN] : [GROUP_NONE];

/** Lọc theo cột: rỗng = không lọc cột đó. Hai giá trị khác nhau trong cùng một cột là "hoặc"; giữa các cột là "và". */
interface ColFilters {
  readonly text: string;
  readonly places: readonly string[];
  readonly states: readonly string[];
  readonly groups: readonly string[];
}

/**
 * Danh bạ thành viên (Figma N11 · Q1): tên, email, địa điểm làm việc là dữ liệu nhân sự. Quyền truy cập ứng dụng
 * nằm ở mục Phân quyền, nên bảng này chỉ cho biết nhóm quyền của từng người và dẫn sang "Xem quyền hiệu lực".
 */
export function MemberTable({
  members,
  action,
  officeId,
  initialPlace,
}: {
  readonly members: readonly MemberRow[];
  readonly action?: ReactNode;
  /** Có mã văn phòng thì Admin sửa được họ tên từng người. */
  readonly officeId?: string;
  /** Mở sẵn bộ lọc địa điểm (từ "Xem người được cấp" ở mục Chi nhánh); Admin toàn văn phòng vẫn hiện. */
  readonly initialPlace?: string;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [cols, setCols] = useState<ColFilters>({
    text: '',
    places: initialPlace ? [initialPlace, PLACE_ALL] : [],
    states: DEFAULT_STATES,
    groups: [],
  });
  const patch = (p: Partial<ColFilters>) => setCols((c) => ({ ...c, ...p }));
  const match = (m: MemberRow, f: Filter) =>
    f === 'all' ||
    (f === 'pending'
      ? m.pending && m.state !== 'offboarded'
      : f === 'suspended'
        ? m.state === 'suspended'
        : f === 'offboarded'
          ? m.state === 'offboarded'
          : m.state === 'no-access' || m.state === 'waiting');
  /** Qua các bộ lọc cột (trừ cột Tài khoản khi `skipState`: các nút lọc nhanh tự quyết trạng thái). */
  const passCols = (m: MemberRow, skipState: boolean) => {
    const needle = normalizeText(cols.text.trim());
    return (
      (!needle || normalizeText(`${m.name} ${m.email ?? ''}`).includes(needle)) &&
      (cols.places.length === 0 || placesOf(m).some((x) => cols.places.includes(x))) &&
      (cols.groups.length === 0 || groupsOf(m).some((x) => cols.groups.includes(x))) &&
      (skipState || cols.states.length === 0 || cols.states.includes(m.state))
    );
  };
  const needleTop = normalizeText(query.trim());
  const inSearch = (m: MemberRow) =>
    !needleTop || normalizeText(`${m.name} ${m.email ?? ''}`).includes(needleTop);
  const inChip = (m: MemberRow, f: Filter) =>
    match(m, f) && passCols(m, f !== 'all') && inSearch(m);
  const counts = {
    all: members.filter((m) => inChip(m, 'all')).length,
    pending: members.filter((m) => inChip(m, 'pending')).length,
    norole: members.filter((m) => inChip(m, 'norole')).length,
    suspended: members.filter((m) => inChip(m, 'suspended')).length,
    offboarded: members.filter((m) => inChip(m, 'offboarded')).length,
  };
  const shown = members.filter((m) => inChip(m, filter));
  const chips: readonly [Filter, string][] = [
    ['all', 'Tất cả'],
    ['pending', 'Chờ duyệt'],
    ['norole', 'Chưa có quyền'],
    ['suspended', 'Tạm khóa'],
    ['offboarded', 'Đã nghỉ việc'],
  ];
  const optionList = (
    values: readonly string[],
    of: (m: MemberRow) => readonly string[],
  ): { value: string; label: string; count: number }[] =>
    values.map((v) => ({
      value: v,
      label: v,
      count: members.filter((m) => of(m).includes(v)).length,
    }));
  const sortedUnique = (of: (m: MemberRow) => readonly string[]) =>
    [...new Set(members.flatMap(of))].sort((a, b) => a.localeCompare(b, 'vi'));
  const placeOptions = optionList(sortedUnique(placesOf), placesOf);
  const groupOptions = optionList(sortedUnique(groupsOf), groupsOf);
  const stateOptions = STATE_ORDER.map((st) => ({
    value: st,
    label: ACCOUNT_STATE_LABEL[st],
    count: members.filter((m) => m.state === st).length,
  }));

  return (
    <>
      <div className="member-bar" role="search">
        <input
          type="search"
          aria-label="Tìm thành viên"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Tìm thành viên…"
          className="!max-w-[220px] !flex-none"
        />
        <div className="chip-row flex-1" role="group" aria-label="Lọc theo trạng thái">
          {chips.map(([k, label]) => (
            <button
              key={k}
              type="button"
              className="chip"
              aria-pressed={filter === k}
              onClick={() => setFilter(k)}
            >
              {label} {counts[k]}
            </button>
          ))}
        </div>
        {action}
      </div>
      <p className="sr-only" role="status">
        {shown.length}/{members.length} thành viên
      </p>
      <DataTable tableKey="MemberTable-1" className="member-card people">
        <table>
          <caption className="sr-only">Thành viên văn phòng</caption>
          <thead>
            <tr>
              <th scope="col">
                <ColumnFilter
                  kind="text"
                  name="Thành viên"
                  head="Thành viên"
                  value={cols.text}
                  onChange={(v) => patch({ text: v })}
                  active={cols.text.trim() !== ''}
                  onClear={() => patch({ text: '' })}
                />
              </th>
              <th scope="col">
                <ColumnFilter
                  kind="choice"
                  name="Địa điểm làm việc"
                  head="Địa điểm làm việc"
                  options={placeOptions}
                  value={cols.places}
                  onChange={(v) => patch({ places: v })}
                  active={cols.places.length > 0}
                  onClear={() => patch({ places: [] })}
                />
              </th>
              <th scope="col">
                <ColumnFilter
                  kind="choice"
                  name="Tài khoản"
                  head="Tài khoản"
                  options={stateOptions}
                  value={cols.states}
                  onChange={(v) => patch({ states: v })}
                  active={cols.states.length > 0}
                  onClear={() => patch({ states: [] })}
                />
              </th>
              <th scope="col">
                <ColumnFilter
                  kind="choice"
                  name="Nhóm quyền"
                  head="Nhóm quyền"
                  options={groupOptions}
                  value={cols.groups}
                  onChange={(v) => patch({ groups: v })}
                  active={cols.groups.length > 0}
                  onClear={() => patch({ groups: [] })}
                />
              </th>
              <th scope="col">
                <span className="sr-only">Quyền hiệu lực</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr>
                <td colSpan={5} className="muted">
                  Không có thành viên nào khớp bộ lọc.
                </td>
              </tr>
            ) : null}
            {shown.map((m) => (
              <tr key={m.userId}>
                <th scope="row">
                  <span className="person w-full">
                    <Avatar
                      name={m.name}
                      id={m.userId}
                      size="md"
                      className={m.state === 'offboarded' ? 'opacity-60' : undefined}
                    />
                    <span className="grid min-w-0 flex-1">
                      <span className="person-name">{m.name}</span>
                      {m.email ? <span className="person-mail">{m.email}</span> : null}
                    </span>
                  </span>
                </th>
                <td>
                  {m.isAdmin ? PLACE_ALL : m.branches.length > 0 ? m.branches.join(', ') : '—'}
                </td>
                <td>
                  <Pill tone={STATE_TONE[m.state]}>{ACCOUNT_STATE_LABEL[m.state]}</Pill>
                </td>
                <td>
                  {m.offboarded || m.suspended ? (
                    <span className="grid">
                      <span>Không còn quyền hiệu lực</span>
                      <span className="person-mail">
                        {m.offboarded
                          ? 'Đã nghỉ việc, lịch sử giữ nguyên'
                          : 'Đã tạm khóa, lịch sử giữ nguyên'}
                      </span>
                    </span>
                  ) : m.groupNames.length > 0 ? (
                    m.groupNames.join(' + ')
                  ) : m.isAdmin ? (
                    'Admin (mặc nhiên)'
                  ) : (
                    <span className="grid">
                      <span>Chưa có nhóm</span>
                      {m.legacyRole ? (
                        <span className="person-mail">
                          Vai cũ: {ROLE_LABEL[m.legacyRole] ?? m.legacyRole}
                        </span>
                      ) : null}
                    </span>
                  )}
                </td>
                <td>
                  <span className="grid justify-items-start gap-0.5">
                    <Link
                      className="link-btn font-semibold whitespace-nowrap"
                      href={`/quan-tri/phan-quyen/nguoi-dung/${m.userId}`}
                    >
                      Xem quyền hiệu lực ›
                    </Link>
                    {officeId ? (
                      <CaseActionDialog
                        label="Sửa tên"
                        title="Sửa họ tên hiển thị"
                        description={m.email ?? undefined}
                        className="link-btn whitespace-nowrap font-semibold text-muted"
                      >
                        <MemberNameForm
                          userId={m.userId}
                          officeId={officeId}
                          currentName={m.name}
                        />
                      </CaseActionDialog>
                    ) : null}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </DataTable>
    </>
  );
}

export function AddMemberLink() {
  return (
    <Link className="primary btn-link" href="/quan-tri/nhan-su/them">
      + Thêm thành viên
    </Link>
  );
}
