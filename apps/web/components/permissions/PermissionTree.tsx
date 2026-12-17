'use client';

import { useRef, useState } from 'react';
import { cn } from '../../lib/cn';
import {
  PERMISSION_ACTIONS,
  PERMISSION_ACTIONS_SHOWN,
  PERMISSION_DOMAINS,
  PERMISSION_SOURCE_LABEL,
  SCOPE_LABEL,
  SCAN_DELETE_WARNING,
  BOOK_EXPORT_HINT,
  SPECIAL_PERMISSIONS,
  isOverridable,
  parsePermission,
  permissionLabel,
  permissionSource,
  type PermissionSource,
} from '../../lib/permission-model';
import { Pill } from './Pill';

const SOURCE_TONE: Record<Exclude<PermissionSource, 'none'>, 'ok' | 'brass' | 'danger'> = {
  group: 'ok',
  grant: 'brass',
  revoke: 'danger',
};

/** Dấu cho biết quyền đến từ nhóm, thêm riêng hay bỏ riêng. Quyền chưa tick và không thuộc nhóm thì không có dấu. */
function SourcePill({ source }: { readonly source: PermissionSource }) {
  if (source === 'none') return null;
  return <Pill tone={SOURCE_TONE[source]}>{PERMISSION_SOURCE_LABEL[source]}</Pill>;
}

/**
 * Quyền "mọi hồ sơ" (`.all`) đã gồm cả hồ sơ do chính người đó tạo (DB: `dms_authorize` cho qua khi có `.all`), nên quyền
 * "hồ sơ do tôi tạo" (`.own`) cùng hành động là thừa. Trả mã `.all` tương ứng, hoặc null nếu không áp dụng.
 */
function coveringCode(code: string): string | null {
  const p = parsePermission(code);
  return p?.scope === 'own' ? `${p.domain}.${p.action}.all` : null;
}

function Cell({
  code,
  baseline,
  value,
  disabled,
  onToggle,
  text,
}: {
  readonly code: string;
  readonly baseline: ReadonlySet<string>;
  readonly value: ReadonlySet<string>;
  readonly disabled: boolean;
  readonly onToggle: (code: string) => void;
  /** Tên quyền, hiện cùng hàng với ô tích (danh sách quyền không nằm trong bảng). */
  readonly text?: string | undefined;
}) {
  const source = permissionSource(code, baseline, value);
  // Đã có "Mọi hồ sơ" cho hành động này: ô "Hồ sơ do tôi tạo" mờ đi, không tích được. Chỉ hiển thị; dữ liệu cũ giữ nguyên.
  const wider = coveringCode(code);
  const covered = wider !== null && value.has(wider);
  return (
    <label
      className={cn(
        'perm-cell flex min-h-9 items-center gap-2 rounded-lg px-2 py-1',
        covered ? 'cursor-default opacity-50' : 'cursor-pointer',
        !covered && source === 'grant' && 'bg-brass-soft',
        !covered && source === 'revoke' && 'bg-danger-soft',
        !covered && disabled && 'cursor-not-allowed opacity-60',
      )}
      data-covered={covered ? 'true' : undefined}
    >
      <input
        type="checkbox"
        className="size-5 shrink-0 accent-[var(--accent)]"
        checked={value.has(code)}
        disabled={disabled || covered}
        onChange={() => onToggle(code)}
        aria-label={permissionLabel(code)}
      />
      {text ? <span className="min-w-0 flex-1 text-sm">{text}</span> : null}
      {covered ? (
        <span className="text-xs text-muted">Đã gồm trong “{SCOPE_LABEL.all}”</span>
      ) : (
        <SourcePill source={source} />
      )}
    </label>
  );
}

/**
 * Cây quyền chi tiết (Figma N11): mỗi nghiệp vụ một khối, hàng là hành động, hai cột là phạm vi (hồ sơ của mình / mọi hồ sơ).
 * Ô đã tick sẵn là quyền kế thừa từ các nhóm đã chọn. Tick thêm = "Thêm riêng", bỏ tick quyền của nhóm = "Bỏ riêng".
 * Quyền quản trị phân quyền (đề xuất, duyệt) chỉ theo nhóm nên hiện cố định, không tick được ở đây.
 */
export function PermissionTree({
  baseline,
  value,
  onChange,
  disabled = false,
  groupOnly = [],
}: {
  /** Quyền (cấp/thu riêng được) mà các nhóm cho. */
  readonly baseline: ReadonlySet<string>;
  /** Tập quyền đang tick. */
  readonly value: ReadonlySet<string>;
  readonly onChange: (next: Set<string>) => void;
  readonly disabled?: boolean;
  /** Quyền quản trị phân quyền mà nhóm cho: chỉ hiển thị. */
  readonly groupOnly?: readonly string[];
}) {
  const toggle = (code: string) => {
    if (disabled || !isOverridable(code)) return;
    const wider = coveringCode(code);
    if (wider && value.has(wider)) return;
    const next = new Set(value);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    onChange(next);
  };
  const setDomain = (domain: string, on: boolean) => {
    if (disabled) return;
    const next = new Set(value);
    // Chọn hết chỉ tick "Mọi hồ sơ" của các hành động đang hiện (đã gồm hồ sơ do chính người đó tạo, không tick thừa cột kia;
    // quyền "do tôi tạo" đã có sẵn thì giữ nguyên). Bỏ hết phải bỏ cả hai cột và cả hành động đã ẩn (vd. "Đề nghị sửa đổi")
    // mà nhóm còn cho, nếu không quyền ẩn đó vẫn còn trong tập quyền dù cột đếm báo 0.
    if (on) {
      for (const [action] of PERMISSION_ACTIONS_SHOWN) next.add(`${domain}.${action}.all`);
    } else {
      for (const [action] of PERMISSION_ACTIONS)
        for (const scope of ['own', 'all'] as const) next.delete(`${domain}.${action}.${scope}`);
    }
    onChange(next);
  };
  const specials = Object.keys(SPECIAL_PERMISSIONS).filter(isOverridable);
  // Mỗi nghiệp vụ gập lại cho gọn; lúc đầu chỉ mở những nghiệp vụ đã có quyền tick. Người dùng bấm thì theo người dùng.
  const initiallyOpen = useRef(
    new Set(
      PERMISSION_DOMAINS.map(([d]) => d).filter((d) =>
        [...value].some((c) => c.startsWith(`${d}.`)),
      ),
    ),
  );
  const [opened, setOpened] = useState<Readonly<Record<string, boolean>>>({});

  return (
    <div
      className="grid grid-cols-[minmax(0,1fr)] gap-4"
      role="group"
      aria-label="Cây quyền chi tiết theo nghiệp vụ"
    >
      {PERMISSION_DOMAINS.map(([domain, title]) => {
        // Đếm theo hành động: có "Mọi hồ sơ" hoặc "do tôi tạo" đều tính là đã có.
        const ticked = PERMISSION_ACTIONS_SHOWN.filter(([a]) =>
          (['own', 'all'] as const).some((s) => value.has(`${domain}.${a}.${s}`)),
        ).length;
        return (
          <details
            key={domain}
            className="tree-domain grid grid-cols-[minmax(0,1fr)] gap-2 rounded-xl border border-line p-4"
            open={opened[domain] ?? initiallyOpen.current.has(domain)}
            onToggle={(e) => {
              const isOpen = e.currentTarget.open;
              setOpened((o) => (o[domain] === isOpen ? o : { ...o, [domain]: isOpen }));
            }}
          >
            <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-1 font-serif text-base font-semibold">
              <span>{title}</span>
              <span className="font-sans text-sm font-normal text-muted">
                Đang có {ticked}/{PERMISSION_ACTIONS_SHOWN.length} hành động
              </span>
            </summary>
            <div className="flex flex-wrap items-center justify-end gap-2 text-sm text-muted">
              <span className="flex gap-3">
                <button
                  type="button"
                  className="btn-link"
                  disabled={disabled}
                  onClick={() => setDomain(domain, true)}
                >
                  Chọn hết
                </button>
                <button
                  type="button"
                  className="btn-link"
                  disabled={disabled}
                  onClick={() => setDomain(domain, false)}
                >
                  Bỏ hết
                </button>
              </span>
            </div>
            <p className="m-0 px-1 text-sm text-muted">
              Chọn “{SCOPE_LABEL.all}” thì đã gồm cả hồ sơ do chính người đó tạo, không cần tích
              thêm “{SCOPE_LABEL.own}”.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[440px] border-collapse text-sm">
                <thead>
                  <tr>
                    <th scope="col" className="py-1 text-left font-semibold text-muted">
                      Hành động
                    </th>
                    <th scope="col" className="w-[30%] py-1 text-left font-semibold text-muted">
                      {SCOPE_LABEL.own}
                    </th>
                    <th scope="col" className="w-[30%] py-1 text-left font-semibold text-muted">
                      {SCOPE_LABEL.all}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {PERMISSION_ACTIONS_SHOWN.map(([action, label]) => (
                    <tr key={action} className="border-t border-line">
                      <th scope="row" className="py-1 pr-2 text-left font-normal">
                        {label}
                      </th>
                      {(['own', 'all'] as const).map((scope) => (
                        <td key={scope} className="py-1">
                          <Cell
                            code={`${domain}.${action}.${scope}`}
                            baseline={baseline}
                            value={value}
                            disabled={disabled}
                            onToggle={toggle}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        );
      })}

      <fieldset className="grid gap-2 rounded-xl border border-line p-4">
        <legend className="px-1 font-serif text-base font-semibold">
          Kho, tài liệu cũ, nhật ký
        </legend>
        <ul className="m-0 grid list-none gap-1 p-0">
          {specials.map((code) => (
            <li key={code}>
              <Cell
                code={code}
                baseline={baseline}
                value={value}
                disabled={disabled}
                onToggle={toggle}
                text={SPECIAL_PERMISSIONS[code]}
              />
              {code === 'dms.book.export' ? (
                <p className="mt-1 ml-9 text-sm text-muted" data-testid="book-export-hint">
                  {BOOK_EXPORT_HINT}
                </p>
              ) : null}
              {code === 'dms.scan.delete' && value.has(code) && !baseline.has(code) ? (
                <p
                  role="status"
                  className="mt-1 ml-9 rounded-lg bg-brass-soft px-3 py-2 text-sm"
                  data-testid="scan-delete-warning"
                >
                  <strong>Cảnh báo: bạn đang cấp quyền xóa file scan.</strong> {SCAN_DELETE_WARNING}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      </fieldset>

      {groupOnly.length > 0 ? (
        <div
          className="grid gap-1 rounded-xl bg-surface-2 p-4 text-sm"
          aria-label="Quyền chỉ theo nhóm"
        >
          <strong>Quyền quản trị phân quyền (chỉ theo nhóm, không chỉnh riêng)</strong>
          <span className="flex flex-wrap gap-1.5">
            {groupOnly.map((c) => (
              <Pill key={c} tone="mute">
                {permissionLabel(c)}
              </Pill>
            ))}
          </span>
        </div>
      ) : null}
    </div>
  );
}
