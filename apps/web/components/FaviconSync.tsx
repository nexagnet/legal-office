const DEFAULT_ICONS = [
  { rel: 'icon', href: '/favicon.ico?v=2', sizes: 'any' },
  { rel: 'icon', href: '/icon.svg?v=2', type: 'image/svg+xml' },
  { rel: 'icon', href: '/favicon-16x16.png?v=2', type: 'image/png', sizes: '16x16' },
  { rel: 'icon', href: '/favicon-32x32.png?v=2', type: 'image/png', sizes: '32x32' },
  {
    rel: 'apple-touch-icon',
    href: '/apple-touch-icon.png?v=2',
    type: 'image/png',
    sizes: '180x180',
  },
] as const;

/** React đưa các thẻ link vào head và tự cập nhật chúng khi logo của phiên thay đổi. */
export function FaviconSync({
  officeId,
  version,
  publicHref = null,
}: {
  readonly officeId: string | null;
  readonly version: number | null;
  /** Màn chưa đăng nhập: địa chỉ logo công khai của văn phòng (thay cho logo cần phiên). */
  readonly publicHref?: string | null;
}) {
  if (publicHref || (officeId && version !== null)) {
    const href =
      publicHref ?? `/api/office/logo?officeId=${encodeURIComponent(officeId!)}&v=${version}`;
    return ['icon', 'shortcut icon', 'apple-touch-icon'].map((rel) => (
      <link key={`${rel}:${href}`} rel={rel} href={href} />
    ));
  }

  return DEFAULT_ICONS.map((icon) => <link key={icon.href} {...icon} />);
}
