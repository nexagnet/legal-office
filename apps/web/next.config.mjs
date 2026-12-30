/* global process */
const apiUrl = process.env.API_URL ?? 'http://localhost:3001';

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Trình duyệt chỉ nói chuyện với web (cùng origin) nên cookie phiên SameSite=Strict hoạt động.
  poweredByHeader: false,
  // Bản lưu tệp trên ổ đĩa: trình duyệt PUT tệp (tới 200MB) qua /api; mặc định Next cắt yêu cầu proxy sau 30 giây.
  // Trên production, Caddy đưa đường tải tệp thẳng tới API nên không đi qua đây.
  // Next chỉ giữ 10MB đầu của thân yêu cầu khi chuyển tiếp /api, phần sau bị cắt (tệp treo mãi). API nhận tới
  // 25MB (apps/api/src/storage/upload.ts) nên để dư một chút.
  experimental: { proxyTimeout: 15 * 60 * 1000, middlewareClientMaxBodySize: '26mb' },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
        ],
      },
    ];
  },
  // Lịch sử hoạt động nằm trong Quản trị (cùng khung và thanh điều hướng Quản trị); đường dẫn cũ chuyển sang đó, giữ nguyên ?group=...&q=...
  async redirects() {
    return [{ source: '/dms/lich-su', destination: '/quan-tri/lich-su', permanent: false }];
  },
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/:path*` }];
  },
};

export default nextConfig;
