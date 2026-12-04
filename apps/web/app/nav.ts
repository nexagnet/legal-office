export type Role = 'ADMIN' | 'TRUONG_VP' | 'THU_KY' | 'THV' | 'VAN_THU' | 'KE_TOAN' | 'THANH_VIEN';

export interface NavItem {
  readonly slug: string;
  readonly label: string;
  readonly group: 'work' | 'domain' | 'office' | 'admin';
  /** Vai được hiển thị mục này. Chỉ để gợi ý menu; quyền thật do API/DB quyết định. */
  readonly roles: readonly Role[];
  readonly summary: string;
  /** Đường dẫn nếu khác `/<slug>` (các trang DMS nằm dưới `/dms`). */
  readonly href?: string;
  /** Không hiện ở menu bên (owner 2026-10-31: ẩn menu quy trình cũ); trang và dữ liệu vẫn còn, truy cập được bằng đường dẫn. */
  readonly hidden?: boolean;
}

/** THANH_VIEN không có quyền từ vai; menu chỉ là gợi ý, quyền thật theo nhóm quyền do API/DB ép. */
const ALL: readonly Role[] = ['ADMIN', 'TRUONG_VP', 'THU_KY', 'THV', 'VAN_THU', 'THANH_VIEN'];
const MANAGE: readonly Role[] = ['ADMIN', 'TRUONG_VP', 'THU_KY'];
/** Kế toán chỉ làm bước xác nhận MISA trên hồ sơ Vi bằng; không thấy ba nghiệp vụ còn lại hay mục văn phòng. */
const WITH_ACCOUNTANT: readonly Role[] = [...ALL, 'KE_TOAN'];

export const OVERVIEW: NavItem = {
  slug: '',
  label: 'Tổng quan',
  group: 'work',
  roles: WITH_ACCOUNTANT,
  summary: 'Công việc đang chờ theo vai trò.',
};

export const NAV: readonly NavItem[] = [
  {
    slug: 'vi-bang',
    hidden: true,
    label: 'Vi bằng',
    group: 'domain',
    roles: WITH_ACCOUNTANT,
    summary: 'Lập, ký và lưu trữ vi bằng theo đúng quy trình hai cổng kiểm soát.',
  },
  {
    slug: 'tong-dat',
    hidden: true,
    label: 'Tống đạt',
    group: 'domain',
    roles: ALL,
    summary: 'Theo dõi giao nhận văn bản, thông báo và chứng từ tống đạt.',
  },
  {
    slug: 'xac-minh',
    hidden: true,
    label: 'Xác minh điều kiện THA',
    group: 'domain',
    roles: ALL,
    summary: 'Thu thập chứng cứ và lập biên bản xác minh điều kiện thi hành án.',
  },
  {
    slug: 'to-chuc-tha',
    hidden: true,
    label: 'Tổ chức thi hành án',
    group: 'domain',
    roles: ALL,
    summary: 'Hồ sơ tổ chức thi hành án, tài sản và chuyển giao.',
  },
  {
    slug: 'dms',
    label: 'Hồ sơ',
    group: 'work',
    roles: ALL,
    href: '/dms/cua-toi',
    summary: 'Hồ sơ bạn đã tạo (kể cả bản nháp) và, nếu có quyền, hồ sơ cả văn phòng.',
  },
  {
    // Chỉ hiện với tài khoản có quyền xem toàn bộ (`*.read.all`): layout lọc theo quyền.
    slug: 'dms-van-phong',
    hidden: true,
    label: 'Mọi hồ sơ của văn phòng',
    group: 'work',
    roles: ALL,
    href: '/dms/van-phong',
    summary: 'Hồ sơ của cả văn phòng, trong phạm vi quyền của bạn.',
  },
  {
    slug: 'dms-vi-bang',
    label: 'Vi bằng',
    group: 'domain',
    roles: ALL,
    href: '/dms/vi-bang',
    summary: 'Hồ sơ Vi bằng theo Sổ S-02.',
  },
  {
    slug: 'dms-tong-dat',
    label: 'Tống đạt',
    group: 'domain',
    roles: ALL,
    href: '/dms/tong-dat',
    summary: 'Hồ sơ Tống đạt theo Sổ S-01.',
  },
  {
    slug: 'dms-xac-minh',
    label: 'Xác minh điều kiện THA',
    group: 'domain',
    roles: ALL,
    href: '/dms/xac-minh',
    summary: 'Hồ sơ xác minh điều kiện thi hành án (Sổ S-04).',
  },
  {
    slug: 'dms-to-chuc-tha',
    label: 'Tổ chức thi hành án',
    group: 'domain',
    roles: ALL,
    href: '/dms/to-chuc-tha',
    summary: 'Hồ sơ tổ chức thi hành án (Sổ S-05).',
  },
  {
    slug: 'dms-thv',
    hidden: true,
    label: 'Hồ sơ nháp chờ tôi lưu',
    group: 'work',
    roles: ALL,
    href: '/dms/thv',
    summary: 'Bản nháp ghi tên bạn, chờ bạn xác nhận.',
  },
  {
    slug: 'dms-trinh-duyet',
    label: 'Trình / Duyệt',
    group: 'work',
    roles: ALL,
    href: '/dms/trinh-duyet',
    summary: 'Gửi bản trình để Admin duyệt; kèm bản nháp chờ bạn xác nhận.',
  },
  {
    slug: 'dms-scan-da-xoa',
    hidden: true,
    label: 'Scan đã xóa',
    group: 'work',
    roles: ['ADMIN'],
    href: '/dms/scan-da-xoa',
    summary: 'Scan đã xóa trong 30 ngày qua; chỉ Admin xem và tải.',
  },
  {
    slug: 'dms-tai-lieu-cu',
    label: 'Tài liệu cũ',
    group: 'office',
    roles: ALL,
    href: '/dms/tai-lieu-cu',
    summary: 'Tài liệu nạp từ kho cũ; chỉ xem và tải.',
  },
  {
    slug: 'dms-lich-su',
    hidden: true,
    label: 'Lịch sử hoạt động',
    group: 'work',
    roles: ['ADMIN'],
    href: '/dms/lich-su',
    summary: 'Ai làm gì, lúc nào. Chỉ Admin xem.',
  },
  {
    slug: 'viec-cua-toi',
    hidden: true,
    label: 'Việc của tôi',
    group: 'work',
    roles: ALL,
    summary: 'Hồ sơ đang giao cho bạn ở bốn nghiệp vụ.',
  },
  {
    slug: 'hop-duyet',
    hidden: true,
    label: 'Hộp duyệt',
    group: 'work',
    roles: ['ADMIN', 'TRUONG_VP', 'THU_KY', 'THV'],
    summary: 'Đề xuất chuyển giao và uỷ quyền chờ duyệt, trả lại, nộp lại.',
  },
  {
    slug: 'hop-dong',
    hidden: true,
    label: 'Khách hàng & hợp đồng',
    group: 'office',
    roles: MANAGE,
    summary: 'Hợp đồng dịch vụ (không có số tiền kế toán).',
  },
  {
    slug: 'so-sach',
    hidden: true,
    label: 'Sổ sách',
    group: 'office',
    roles: MANAGE,
    summary: 'Sổ theo Thông tư 08 (nguồn chiếu từ dữ liệu).',
  },
  {
    slug: 'bieu-mau',
    label: 'Thư viện biểu mẫu',
    group: 'office',
    roles: ALL,
    summary: 'Biểu mẫu để tải về.',
  },
  {
    slug: 'cong-van',
    hidden: true,
    label: 'Công văn đi / đến',
    group: 'office',
    roles: ALL,
    summary: 'Công văn đi/đến, quyết định và tìm kiếm.',
  },
  {
    slug: 'vat-tu',
    label: 'Vật tư văn phòng',
    group: 'office',
    roles: [...MANAGE, 'VAN_THU', 'KE_TOAN'],
    summary: 'Tồn kho, nhập và xuất vật tư.',
  },
  {
    slug: 'dms-van-thu',
    label: 'Văn thư',
    group: 'office',
    roles: ALL,
    href: '/dms/van-ban-den',
    summary: 'Ba sổ đăng ký văn bản, kèm bản scan.',
  },
  {
    slug: 'dms-xuat-so',
    label: 'Xuất sổ nghiệp vụ',
    group: 'office',
    roles: ALL,
    href: '/dms/so',
    summary: 'Xem trước và xuất sổ S-01, S-02, S-04, S-05 theo mẫu.',
  },
  {
    slug: 'dms-bao-cao',
    label: 'Báo cáo tổng hợp',
    group: 'office',
    roles: MANAGE,
    href: '/dms/bao-cao',
    summary: 'Số liệu tổng hợp theo nghiệp vụ và năm.',
  },
  {
    slug: 'bao-cao',
    hidden: true,
    label: 'Báo cáo',
    group: 'office',
    roles: MANAGE,
    summary: 'Báo cáo tổng hợp từ dữ liệu nghiệp vụ.',
  },
  {
    slug: 'quan-tri',
    label: 'Quản trị',
    group: 'admin',
    roles: ['ADMIN', 'TRUONG_VP'],
    summary: 'Tài khoản, nhóm quyền, chi nhánh và cài đặt văn phòng.',
  },
  {
    slug: 'cai-dat',
    hidden: true,
    label: 'Cài đặt văn phòng',
    group: 'admin',
    roles: ['ADMIN', 'TRUONG_VP'],
    summary: 'Thông tin pháp lý và thiết lập toàn văn phòng.',
  },
];

/** `extraSlugs`: mục được hiện thêm nhờ mã quyền (Nhóm quyền), dù vai của người dùng không nằm trong `roles` của mục đó. */
export function visibleNav(
  roles: readonly Role[],
  extraSlugs: readonly string[] = [],
): readonly NavItem[] {
  return [OVERVIEW, ...NAV].filter(
    (n) => !n.hidden && (n.roles.some((r) => roles.includes(r)) || extraSlugs.includes(n.slug)),
  );
}

export const hrefOf = (i: Pick<NavItem, 'slug' | 'href'>): string => i.href ?? `/${i.slug}`;

export function findNav(slug: string): NavItem | undefined {
  return NAV.find((n) => n.slug === slug);
}

export const ROLE_LABEL: Record<Role, string> = {
  ADMIN: 'Quản trị viên',
  TRUONG_VP: 'Trưởng văn phòng',
  THU_KY: 'Thư ký',
  THV: 'Thừa hành viên',
  VAN_THU: 'Văn thư',
  KE_TOAN: 'Kế toán',
  THANH_VIEN: 'Thành viên',
};
