import { FilterChips } from '../ui/filter-chips';

export type PermissionTab = 'nguoi-dung' | 'nhom' | 'nhat-ky';

const BASE = '/quan-tri/phan-quyen';
export function activePermissionTab(raw: string | undefined): PermissionTab {
  return raw === 'nhom' || raw === 'nhat-ky' ? raw : 'nguoi-dung';
}

export const tabHref = (tab: PermissionTab, extra = ''): string =>
  `${BASE}${tab === 'nguoi-dung' ? '' : `?tab=${tab}`}${extra}`;

/**
 * Các tab của mục Phân quyền (Figma P1/P3/Q4/P10). Chạy ở máy chủ, đổi tab bằng liên kết.
 * Admin quản người ở mục Tài khoản nên không có tab người dùng; người chỉ được cấp quyền phân quyền thì vẫn có.
 */
export function PermissionTabs({
  active,
  hideUsers = false,
}: {
  readonly active: PermissionTab | null;
  readonly hideUsers?: boolean;
}) {
  const chips = [
    { key: 'nguoi-dung', label: 'Người dùng & quyền hiệu lực', href: tabHref('nguoi-dung') },
    { key: 'nhom', label: 'Nhóm quyền', href: tabHref('nhom') },
    { key: 'nhat-ky', label: 'Nhật ký phân quyền', href: tabHref('nhat-ky') },
  ];
  return (
    <FilterChips
      label="Các tab phân quyền"
      active={active ?? ''}
      chips={hideUsers ? chips.slice(1) : chips}
    />
  );
}
