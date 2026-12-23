'use client';

import Link from 'next/link';
import { AdminBannerContext, type BannerOverride } from './admin-banner';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import {
  Archive,
  Bell,
  BookOpen,
  Building2,
  ChartColumn,
  ChevronLeft,
  ChevronRight,
  CircleCheckBig,
  FileText,
  FolderOpen,
  Gavel,
  History,
  House,
  Mail,
  Menu,
  Package,
  Scale,
  Search,
  Send,
  Settings,
  Trash2,
  Users,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { hrefOf, NAV, OVERVIEW, type NavItem } from '../app/nav';
import { NavPending } from './NavPending';
import { OfficeLogo } from './OfficeLogo';
import { Avatar } from './ui/avatar';
import { ProfileMenu } from './ProfileMenu';
import { SearchPalette } from './SearchPalette';

interface Props {
  readonly items: readonly NavItem[];
  readonly tenantName: string | null;
  readonly signedIn?: boolean;
  /** Số hiện ở huy hiệu cạnh mục menu, theo `slug`; thiếu hoặc 0 thì không hiện. */
  readonly badges?: Readonly<Record<string, number>>;
  /** Số thông báo trong ứng dụng chưa đọc (chấm trên chuông). */
  readonly unreadNotifications?: number;
  /** Có giá trị thì huy hiệu Hộp duyệt được nạp ở trình duyệt sau khi trang đã hiện, không chặn khung. */
  /** Vai hiển thị ở thẻ người dùng cuối thanh bên (không phải nguồn quyền). */
  readonly roleLabel?: string | null;
  /** Họ tên và mã người đăng nhập, để hiện avatar và tên ở thẻ người dùng; thiếu thì hiện theo vai. */
  readonly userName?: string | null;
  readonly userId?: string | null;
  /** Phiên bản ảnh đại diện của người đăng nhập; null = chưa có ảnh. */
  readonly avatarVersion?: number | null;
  /** Logo tùy chỉnh của văn phòng; null = logo mặc định. */
  readonly logo?: { readonly officeId: string; readonly version: number } | null;
  /** Văn phòng của người đăng nhập, để hộp tìm kiếm tìm được trong nội dung tài liệu. */
  readonly officeId?: string | null;
  /** Nghiệp vụ chưa tìm được chữ trong tệp vì thiếu quyền (báo ở ô tìm kiếm). */
  readonly contentLocked?: readonly string[];
  /** Màn chưa đăng nhập: tên và logo văn phòng đã cấu hình (công khai). Thiếu thì dùng tên và biểu tượng mặc định. */
  readonly authBrand?: { readonly name: string; readonly logoHref: string | null } | null;
  readonly children: ReactNode;
}

const COLLAPSE_KEY = 'lo.side.collapsed';

const initials = (label: string) =>
  label
    .split(/\s+/)
    .map((w) => w.charAt(0))
    .join('')
    .slice(0, 2)
    .toUpperCase();

/** Trang con có đầu trang riêng trong Figma (3:54). */
const SUBPAGE_HEAD: Record<string, { title: string; sub: string }> = {
  '/dms/cua-toi': {
    title: 'Hồ sơ do tôi tạo',
    sub: 'Hồ sơ bạn đã tạo, kể cả bản nháp.',
  },
  '/dms/van-phong': {
    title: 'Mọi hồ sơ của văn phòng',
    sub: 'Hồ sơ của cả văn phòng, trong phạm vi quyền của bạn.',
  },
  '/dms/thv': {
    title: 'Hồ sơ nháp chờ tôi lưu',
    sub: 'Bản nháp ghi tên bạn, chờ bạn xác nhận.',
  },
  '/dms/lich-su': { title: 'Lịch sử hoạt động', sub: 'Ai làm gì, lúc nào. Chỉ Admin xem.' },
  '/quan-tri/lich-su': { title: 'Lịch sử hoạt động', sub: 'Ai làm gì, lúc nào. Chỉ Admin xem.' },
  '/quan-tri/nhat-ky-truy-cap': {
    title: 'Nhật ký truy cập',
    sub: 'Đăng nhập, đăng nhập sai, khóa và mật khẩu. Chỉ Admin xem.',
  },
  '/dms/scan-da-xoa': {
    title: 'Scan đã xóa',
    sub: 'Scan đã xóa trong 30 ngày qua; chỉ Admin xem và tải.',
  },
  '/quan-tri/scan-da-xoa': {
    title: 'Scan đã xóa',
    sub: 'Scan đã xóa trong 30 ngày qua; chỉ Admin xem và tải.',
  },
  '/dms/xac-minh': {
    title: 'Xác minh THA',
    sub: 'Hồ sơ xác minh điều kiện thi hành án (Sổ S-04).',
  },
  '/dms/tim-kiem': {
    title: 'Tìm trong nội dung scan',
    sub: 'Tìm chữ trong bản scan đã nhận dạng.',
  },
  '/dms/to-chuc-tha': {
    title: 'Tổ chức thi hành án',
    sub: 'Hồ sơ tổ chức thi hành án (Sổ S-05).',
  },
  '/': { title: 'Tổng quan', sub: 'Hồ sơ, tài liệu, bản scan và bản trình chờ duyệt.' },
  '/quan-tri/nhan-su': {
    title: 'Tài khoản',
    sub: 'Tài khoản thành viên văn phòng. Quyền nằm ở mục Nhóm quyền.',
  },
  '/quan-tri/nhan-su/them': {
    title: 'Thêm thành viên',
    sub: 'Tạo tài khoản và xếp vào nhóm quyền.',
  },
  '/quan-tri/chi-nhanh': {
    title: 'Chi nhánh',
    sub: 'Địa điểm hoạt động của văn phòng.',
  },
  '/quan-tri/phan-quyen': {
    title: 'Nhóm quyền',
    sub: 'Ai được làm gì, ở đâu.',
  },
  '/quan-tri/phan-quyen/de-xuat': {
    title: 'Đổi nhóm hoặc quyền',
    sub: 'Chọn nhóm và loại thay đổi. Áp dụng ngay và ghi nhật ký.',
  },
  '/quan-tri/the-thv': {
    title: 'Thẻ thừa hành viên',
    sub: 'Số thẻ, quyết định và bản scan của từng thừa hành viên.',
  },
  '/quan-tri/email': {
    title: 'Email gửi thư',
    sub: 'Máy chủ gửi thư đặt lại mật khẩu và nhắc hạn.',
  },
  '/quan-tri/lich': {
    title: 'Lịch làm việc',
    sub: 'Ngày làm việc và ngày nghỉ, dùng để tính hạn.',
  },
  '/vat-tu': {
    title: 'Vật tư văn phòng',
    sub: 'Tồn kho, nhập và xuất vật tư.',
  },
  '/dms/so/s-01': {
    title: 'Xuất sổ S-01 · Xem trước',
    sub: 'Xem trước sổ theo đúng mẫu để xuất in.',
  },
  '/dms/so/s-02': {
    title: 'Xuất sổ S-02 · Xem trước',
    sub: 'Xem trước sổ theo đúng mẫu để xuất in.',
  },
  '/dms/so/s-04': {
    title: 'Xuất sổ S-04 · Xem trước',
    sub: 'Xem trước sổ theo đúng mẫu để xuất in.',
  },
  '/dms/so/s-05': {
    title: 'Xuất sổ S-05 · Xem trước',
    sub: 'Xem trước sổ theo đúng mẫu để xuất in.',
  },
  '/quan-tri/cai-dat': {
    title: 'Cài đặt văn phòng',
    sub: 'Thông tin pháp lý và thiết lập toàn văn phòng',
  },
};

/** Trang chi tiết của mục Phân quyền: tên nhóm/người nằm trong thân trang nên đầu trang dùng tên chung. */
const PERMISSION_DETAIL_HEAD: readonly [RegExp, { title: string; sub: string }][] = [
  [
    /^\/quan-tri\/phan-quyen\/yeu-cau\/[^/]+$/,
    {
      title: 'Yêu cầu đổi quyền (cũ)',
      sub: 'Yêu cầu lập theo cách cũ. Nay Admin đổi quyền trực tiếp.',
    },
  ],
  [
    /^\/quan-tri\/phan-quyen\/nhom\/[^/]+$/,
    {
      title: 'Nhóm quyền',
      sub: 'Thay đổi có hiệu lực ngay và được ghi nhật ký.',
    },
  ],
  [
    /^\/quan-tri\/phan-quyen\/nguoi-dung\/[^/]+$/,
    {
      title: 'Quyền hiệu lực',
      sub: 'Tổng hợp từ các nhóm quyền của người này.',
    },
  ],
];

const CASE_PATH = /^\/vi-bang\/(?!tao-moi$)[^/]+$/;
/** Trang dùng khung hồ sơ: banner do trang đổ vào (`CaseBanner`), không lấy tên từ đường dẫn. */
const CASE_FRAME_PATH =
  /^\/(?:vi-bang\/(?!tao-moi(?:\/|$))[^/]+(?:\/[a-z0-9-]+)?|(?:tong-dat|xac-minh|to-chuc-tha|cong-van)\/[^/]+)$/;
const STAGE_HEAD: Record<string, { title: string; sub: string }> = {
  'duyet-sua': {
    title: 'Yêu cầu sửa hồ sơ sau 48 giờ',
    sub: 'Sửa dữ liệu nội bộ phải duyệt; không áp dụng cho Vi bằng đã phát hành.',
  },
  'phan-cong': {
    title: 'Admin phân công Thừa hành viên',
    sub: 'Chỉ Admin phân công, mỗi Vi bằng có một THV phụ trách.',
  },
  'cap-so': {
    title: 'Xác nhận MISA và cấp số',
    sub: 'Kiểm tra điều kiện cấp số và cấp số Vi bằng',
  },
  'ky-dong-dau': {
    title: 'Ký, đóng dấu và bản scan',
    sub: 'Hoàn tất Vi bằng trên bản giấy và lưu bản scan',
  },
  'tai-lieu': {
    title: 'Kho hồ sơ, chứng cứ và bản scan cuối',
    sub: 'Quản lý phiên bản tài liệu; bản scan giấy cuối phải hoàn chỉnh trước khi trả.',
  },
  'kiem-tra-ban-giao': {
    title: 'Kiểm tra bàn giao & kết quả liên hệ khách',
    sub: 'Đã thông báo không đồng nghĩa đã bàn giao; phải đạt đủ các điều kiện trước khi trả.',
  },
  'cap-nhat-so': {
    title: 'Theo dõi cập nhật CSDL / Sở Tư pháp',
    sub: 'Thời hạn 3 ngày làm việc từ lúc kết thúc việc lập Vi bằng; xử lý ngoại lệ riêng.',
  },
  'thu-hoi-misa': {
    title: 'Thu hồi xác nhận thanh toán trên MISA',
    sub: 'Giữ nguyên số Vi bằng đã cấp; tạm chặn trả nếu xác nhận thanh toán bị thu hồi.',
  },
  'sua-loi-n11': {
    title: 'Sửa lỗi kỹ thuật Vi bằng · N-11',
    sub: 'Áp dụng quy trình pháp lý riêng; không dùng quyền sửa hồ sơ nội bộ 48 giờ.',
  },
  'phap-ly': {
    title: 'Thông tin pháp lý của hồ sơ',
    sub: 'Hợp đồng, khách hàng, số Vi bằng, xác nhận và chứng cứ',
  },
  'lich-su': {
    title: 'Lịch sử xử lý hồ sơ',
    sub: 'Các mốc xử lý theo thời gian, mới nhất trước',
  },
  'cap-ban-sao': {
    title: 'Tiếp nhận yêu cầu cấp bản sao Vi bằng',
    sub: 'Cấp bản sao theo yêu cầu phù hợp quy định; tài chính xử lý tại MISA.',
  },
  'tra-ket-qua': {
    title: 'Trả kết quả và liên hệ khách',
    sub: 'Ghi nhận liên hệ, bàn giao Vi bằng cho khách',
  },
};
const STAGE_PATH = /^\/vi-bang\/[^/]+\/([a-z0-9-]+)$/;
const CASE_HEAD = { title: 'Chi tiết và tiến độ Vi bằng', sub: 'Theo dõi tiến độ và xử lý hồ sơ' };

/** Màn đăng nhập/xác thực: không thanh bên, nền một khối có panel thương hiệu. */
const AUTH_PATHS: ReadonlySet<string> = new Set([
  '/login',
  '/quen-mat-khau',
  '/dat-lai-mat-khau',
  '/doi-mat-khau',
]);
/** Lối tắt trên thanh dưới (điện thoại): hồ sơ do tôi tạo, Trình / Duyệt, hai nghiệp vụ dùng nhiều nhất. */
const QUICK_SLUGS = ['dms', 'dms-trinh-duyet', 'dms-vi-bang', 'dms-tong-dat'] as const;

function AuthStage({
  children,
  brand = null,
}: {
  readonly children: ReactNode;
  readonly brand?: Props['authBrand'];
}) {
  return (
    <div className="auth-stage">
      <aside className="auth-brand" aria-hidden="true">
        <span
          data-testid="auth-logo"
          className={brand?.logoHref ? 'auth-mark auth-mark--custom' : 'auth-mark'}
        >
          {brand?.logoHref ? <img src={brand.logoHref} alt="" /> : <Scale aria-hidden="true" />}
        </span>
        <p className="auth-title">{brand?.name ?? 'Quản lý văn phòng thừa hành viên'}</p>
        <p className="auth-sub">Vi bằng · Tống đạt · Xác minh · Tổ chức thi hành án</p>
      </aside>
      <main id="main" className="auth-main" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}

const NAV_ICON: Readonly<Record<string, LucideIcon>> = {
  '': House,
  'viec-cua-toi': UserRound,
  'hop-duyet': CircleCheckBig,
  'vi-bang': FileText,
  'tong-dat': Send,
  'xac-minh': Search,
  'to-chuc-tha': Gavel,
  'hop-dong': Users,
  'so-sach': BookOpen,
  'bieu-mau': FolderOpen,
  'cong-van': Mail,
  'vat-tu': Package,
  dms: FolderOpen,
  'dms-van-phong': Building2,
  'dms-vi-bang': FileText,
  'dms-tong-dat': Send,
  'dms-xac-minh': Search,
  'dms-to-chuc-tha': Gavel,
  'dms-thv': CircleCheckBig,
  'dms-trinh-duyet': FileText,
  'dms-scan-da-xoa': Trash2,
  'dms-lich-su': History,
  'dms-tai-lieu-cu': Archive,
  'dms-van-thu': Mail,
  'dms-xuat-so': BookOpen,
  'dms-bao-cao': ChartColumn,
  'bao-cao': ChartColumn,
  'quan-tri': Building2,
  'cai-dat': Settings,
};

/** Màu miền: banner đầu trang và thẻ đổi tông theo nghiệp vụ đang mở (CSS đọc `data-domain`). */
const DOMAIN_SLUGS: ReadonlySet<string> = new Set([
  'vi-bang',
  'tong-dat',
  'xac-minh',
  'to-chuc-tha',
]);

function NavIcon({ slug }: { readonly slug: string }) {
  const Icon = NAV_ICON[slug];
  return Icon ? <Icon className="nav-icon" aria-hidden="true" /> : null;
}

const GROUPS: readonly { group: NavItem['group']; title: string }[] = [
  { group: 'work', title: 'Công việc' },
  { group: 'domain', title: 'Nghiệp vụ' },
  { group: 'office', title: 'Văn phòng' },
  { group: 'admin', title: 'Quản trị' },
];

/** Mục đang mở: khớp chính xác, hoặc trang con (`/vi-bang/123`) của một mục không phải Tổng quan. */
/** Ba sổ Văn thư dùng chung một mục menu: Văn bản đi / nội bộ cũng sáng mục Văn thư (menu chỉ trỏ vào Văn bản đến). */
const VAN_THU_PATH = /^\/dms\/van-ban-(di|noi-bo)(\/|$)/;

/** Trang đã gộp vào mục khác: sáng đúng mục chứa nó (Hồ sơ, Trình / Duyệt, Quản trị). */
const MERGED_PATHS: readonly (readonly [RegExp, string])[] = [
  [/^\/dms\/van-phong(\/|$)/, 'dms'],
  [/^\/dms\/thv(\/|$)/, 'dms-trinh-duyet'],
  [/^\/dms\/(lich-su|scan-da-xoa)(\/|$)/, 'quan-tri'],
];

function currentItem(items: readonly NavItem[], pathname: string): NavItem | undefined {
  for (const [re, slug] of MERGED_PATHS) {
    if (re.test(pathname)) return items.find((i) => i.slug === slug);
  }
  if (VAN_THU_PATH.test(pathname)) {
    const vanThu = items.find((i) => i.slug === 'dms-van-thu');
    if (vanThu) return vanThu;
  }
  const hits = items.filter(
    (i) => pathname === hrefOf(i) || (i.slug !== '' && pathname.startsWith(`${hrefOf(i)}/`)),
  );
  // Mục có đường dẫn dài nhất thắng (vd `/dms/sua-doi` thắng `/dms`).
  return hits.sort((a, b) => hrefOf(b).length - hrefOf(a).length)[0];
}

/** Mục menu khớp đường dẫn nhưng vai hiện tại không có (và khớp sát hơn mục cha đang có), hoặc không có. */
function hiddenFromRole(
  items: readonly NavItem[],
  pathname: string,
  visible: NavItem | undefined,
): NavItem | undefined {
  const shown = new Set(items.map((i) => i.slug));
  const all = [OVERVIEW, ...NAV].filter((n) => !n.hidden && !shown.has(n.slug));
  const match = currentItem(all, pathname);
  if (!match) return undefined;
  return hrefOf(match).length > (visible ? hrefOf(visible).length : -1) ? match : undefined;
}

/**
 * Khung chung theo Figma "Full UX": thanh bên tối 248px (logo chờ, nhãn không gian làm việc, menu, thẻ người dùng)
 * và đầu trang trắng 92px (tên trang + mô tả). Dưới 900px thanh bên thu thành menu bật/tắt.
 */
export function AppShell({
  items,
  tenantName,
  signedIn = false,
  badges: initialBadges = {},
  unreadNotifications = 0,
  roleLabel = null,
  userName = null,
  userId = null,
  avatarVersion = null,
  logo = null,
  officeId = null,
  contentLocked,
  authBrand = null,
  children,
}: Props) {
  const router = useRouter();
  const pathname = usePathname() ?? '/';
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [banner, setBanner] = useState<BannerOverride | undefined>();
  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(COLLAPSE_KEY) === '1');
    } catch {
      /* không có localStorage thì giữ mặc định mở rộng */
    }
  }, []);
  const toggleCollapsed = () => {
    setCollapsed((v) => {
      try {
        window.localStorage.setItem(COLLAPSE_KEY, v ? '0' : '1');
      } catch {
        /* chỉ là tiện ích riêng của người xem */
      }
      return !v;
    });
  };
  const badges = initialBadges;
  const visibleCurrent = currentItem(items, pathname);
  // Người không có mục này trong menu (vd. `/dms/lich-su` với THV): tiêu đề theo đúng trang, không sáng nhầm mục cha.
  const hiddenMatch = hiddenFromRole(items, pathname, visibleCurrent);
  const current = hiddenMatch ? undefined : visibleCurrent;
  const titled = hiddenMatch ?? current;
  if (AUTH_PATHS.has(pathname)) return <AuthStage brand={authBrand}>{children}</AuthStage>;
  const quick = QUICK_SLUGS.map((slug) => items.find((i) => i.slug === slug)).filter(
    (i): i is NavItem => i !== undefined,
  );
  const currentDomain = (current?.slug ?? '').replace(/^dms-/, '');
  const domain = DOMAIN_SLUGS.has(currentDomain) ? currentDomain : undefined;
  const caseFrame = CASE_FRAME_PATH.test(pathname);
  const head =
    SUBPAGE_HEAD[pathname] ??
    PERMISSION_DETAIL_HEAD.find(([re]) => re.test(pathname))?.[1] ??
    STAGE_HEAD[STAGE_PATH.exec(pathname)?.[1] ?? ''] ??
    (CASE_PATH.test(pathname) ? CASE_HEAD : undefined);
  return (
    <AdminBannerContext.Provider value={setBanner}>
      <div
        className="shell"
        data-domain={domain}
        data-area={pathname.startsWith('/quan-tri') ? 'admin' : undefined}
        data-collapsed={collapsed ? 'true' : undefined}
      >
        <a className="skip" href="#main">
          Bỏ qua điều hướng
        </a>
        <aside className="side" data-open={open}>
          <div className="brand">
            <div
              data-testid="tenant-logo-slot"
              className={logo ? 'logo-slot logo-slot--custom' : 'logo-slot'}
              aria-hidden="true"
            >
              <OfficeLogo officeId={logo?.officeId ?? null} version={logo?.version} />
            </div>
            <span className="brand-name">{tenantName ?? 'Quản lý văn phòng'}</span>
          </div>
          <nav id="primary-nav" aria-label="Điều hướng chính" className="nav" data-open={open}>
            {GROUPS.map(({ group, title }) => {
              const inGroup = items.filter((i) => i.group === group);
              if (inGroup.length === 0) return null;
              return (
                <div key={group} className="nav-group">
                  <h2 className="nav-title">{title}</h2>
                  <ul>
                    {inGroup.map((i) => (
                      <li key={i.slug}>
                        <Link
                          href={hrefOf(i)}
                          aria-current={current === i ? 'page' : undefined}
                          onClick={() => setOpen(false)}
                        >
                          <NavIcon slug={i.slug} />
                          <span className="nav-label">{i.label}</span>
                          {badges[i.slug] ? (
                            <span className="nav-badge">
                              <span className="sr-only">Đang chờ: </span>
                              {badges[i.slug]}
                            </span>
                          ) : null}
                          <NavPending />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </nav>
          {signedIn ? (
            <div className="profile">
              {userName ? (
                <Avatar name={userName} id={userId} size="lg" photoVersion={avatarVersion} />
              ) : (
                <span className="avatar" aria-hidden="true">
                  {initials(roleLabel ?? 'Nhân viên')}
                </span>
              )}
              <span className="profile-text">
                <strong>{userName ?? roleLabel ?? 'Nhân viên văn phòng'}</strong>
                <small>
                  {userName ? (roleLabel ?? 'Nhân viên văn phòng') : 'Xem quyền theo tài khoản'}
                </small>
              </span>
              <button
                type="button"
                className="link-btn"
                onClick={async () => {
                  await fetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
                  router.push('/login');
                  router.refresh();
                }}
              >
                Đăng xuất
              </button>
            </div>
          ) : null}
          <button
            type="button"
            className="side-collapse"
            aria-pressed={collapsed}
            aria-label={collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
            onClick={toggleCollapsed}
          >
            {collapsed ? <ChevronRight aria-hidden="true" /> : <ChevronLeft aria-hidden="true" />}
            <span className="nav-label">Thu gọn</span>
          </button>
        </aside>
        <div className="content">
          {signedIn ? (
            <div className="appbar">
              <SearchPalette items={items} officeId={officeId} contentLocked={contentLocked} />
              <span className="appbar-gap" />
              <Link
                href="/thong-bao"
                className="appbar-icon"
                aria-label={
                  badges['dms-trinh-duyet'] || unreadNotifications
                    ? 'Thông báo: có việc đang chờ'
                    : 'Thông báo'
                }
              >
                <Bell aria-hidden="true" />
                {badges['dms-trinh-duyet'] || unreadNotifications ? (
                  <span className="appbar-dot" aria-hidden="true" />
                ) : null}
              </Link>
              <span className="appbar-divider" aria-hidden="true" />
              <ProfileMenu
                initials={initials(roleLabel ?? 'Nhân viên')}
                roleLabel={roleLabel ?? 'Nhân viên văn phòng'}
                userName={userName}
                userId={userId}
                avatarVersion={avatarVersion}
              />
            </div>
          ) : null}
          <header className="topbar">
            <button
              type="button"
              className="menu-btn"
              aria-expanded={open}
              aria-controls="primary-nav"
              onClick={() => setOpen((v) => !v)}
            >
              {open ? 'Đóng menu' : 'Menu'}
            </button>
            <div className="topbar-title" data-case={caseFrame ? 'true' : undefined}>
              {caseFrame ? <div id="case-banner" className="case-banner" /> : null}
              {!caseFrame && banner?.crumb ? (
                <nav className="topbar-crumb" aria-label="Đường dẫn">
                  {banner.crumb.map(([label, href], i, all) => (
                    <span key={label}>
                      {i > 0 ? ' › ' : ''}
                      {href && i < all.length - 1 ? <Link href={href}>{label}</Link> : label}
                    </span>
                  ))}
                </nav>
              ) : null}
              <p className="topbar-h" hidden={caseFrame}>
                {banner?.title ?? head?.title ?? titled?.label ?? tenantName ?? 'Quản lý văn phòng'}
              </p>
              {!caseFrame && (head || titled) ? (
                <p className="topbar-sub">{banner?.sub ?? head?.sub ?? titled?.summary}</p>
              ) : null}
            </div>
          </header>
          <main id="main" className="main" tabIndex={-1}>
            {children}
          </main>
        </div>
        {quick.length > 0 ? (
          <nav className="bottom-nav" aria-label="Truy cập nhanh">
            {quick.map((i) => (
              <Link key={i.slug} href={hrefOf(i)} aria-current={current === i ? 'page' : undefined}>
                <NavIcon slug={i.slug} />
                <span>{i.label}</span>
              </Link>
            ))}
            <button
              type="button"
              aria-expanded={open}
              aria-controls="primary-nav"
              onClick={() => setOpen((v) => !v)}
            >
              <Menu className="nav-icon" aria-hidden="true" />
              <span>Thêm</span>
            </button>
          </nav>
        ) : null}
      </div>
    </AdminBannerContext.Provider>
  );
}
