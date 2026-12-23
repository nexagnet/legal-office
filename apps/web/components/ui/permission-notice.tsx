import { Lock } from 'lucide-react';
import { cn } from '../../lib/cn';

/** Tên quyền đúng như ô tick ở trang Phân quyền, để người dùng đọc lại cho Admin. */
export const VIEW_FILES_PERMISSION = 'Tải tệp, in';
export const ADD_FILES_PERMISSION = 'Thêm tài liệu và tải tệp lên';

export interface PermissionNeed {
  readonly permission: string;
  /** Có quyền này thì làm được gì. */
  readonly to: string;
}

/**
 * Thông báo thiếu quyền dùng chung: chỗ nào bị ẩn hoặc bị khóa vì quyền thì nói rõ, không để trống im lặng.
 * Gồm: đang bị hạn chế gì (title, detail) và cần Admin cấp quyền nào.
 */
export function PermissionNotice({
  title,
  detail,
  needs,
  className,
}: {
  readonly title: string;
  readonly detail?: string;
  readonly needs: readonly PermissionNeed[];
  readonly className?: string;
}) {
  return (
    <div
      role="note"
      aria-label={title}
      className={cn(
        'flex items-start gap-3 rounded-xl border border-warn/30 bg-warn-soft px-3.5 py-3 text-left text-[13px] leading-snug text-ink',
        className,
      )}
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-surface text-warn">
        <Lock size={16} aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="m-0 text-sm font-semibold">{title}</p>
        {detail ? <p className="m-0 mt-0.5">{detail}</p> : null}
        <p className="m-0 mt-2 text-xs text-muted">Nhờ Admin cấp quyền:</p>
        <ul className="m-0 mt-1 grid list-none gap-1 p-0">
          {needs.map((n) => (
            <li key={n.permission} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="rounded-full border border-warn/30 bg-surface px-2.5 py-0.5 text-xs font-semibold text-warn">
                {n.permission}
              </span>
              <span className="text-xs text-muted">{n.to}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
