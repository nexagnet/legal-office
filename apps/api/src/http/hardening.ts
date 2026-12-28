/** Phần tối thiểu của Express mà các middleware này dùng (tránh phụ thuộc kiểu của Express). */
interface Req {
  readonly path: string;
  readonly method?: string;
  readonly ip?: string;
}
interface Res {
  setHeader(name: string, value: string): unknown;
  removeHeader(name: string): unknown;
  status(code: number): Res;
  json(body: unknown): unknown;
}
type Next = () => void;

/** Header an toàn cho một API chỉ trả JSON: không đoán kiểu, không nhúng khung, không lưu đệm, không lộ referrer. */
export function securityHeaders(): (req: Req, res: Res, next: Next) => void {
  return (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    res.removeHeader('X-Powered-By');
    next();
  };
}

export interface RateLimitRule {
  /** Áp cho đường dẫn bắt đầu bằng tiền tố này. */
  readonly prefix: string;
  readonly limit: number;
  readonly windowMs: number;
  /** Chỉ áp cho các phương thức HTTP này (viết hoa). Bỏ trống = mọi phương thức. */
  readonly methods?: readonly string[];
}

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Giới hạn tần suất theo (địa chỉ, quy tắc) trong cửa sổ cố định. Bộ đếm nằm trong bộ nhớ của MỘT tiến trình:
 * đủ chống dò mật khẩu/spam đơn giản; chạy nhiều bản cần thay bằng kho dùng chung (xem docs/architecture/http-hardening.md).
 * Quy tắc đầu tiên khớp tiền tố được dùng; quy tắc cuối thường là tiền tố rỗng (mặc định).
 */
export function rateLimit(
  rules: readonly RateLimitRule[],
  now: () => number = Date.now,
): (req: Req, res: Res, next: Next) => void {
  const buckets = new Map<string, Bucket>();
  return (req, res, next) => {
    // Express định tuyến không phân biệt hoa thường (`/Auth/Login` vẫn vào đăng nhập), nên so tiền tố cũng vậy.
    const path = req.path.toLowerCase();
    const rule = rules.find(
      (r) =>
        path.startsWith(r.prefix) &&
        (!r.methods || r.methods.includes((req.method ?? '').toUpperCase())),
    );
    if (!rule) return next();
    const t = now();
    if (buckets.size > 10_000) {
      for (const [k, b] of buckets) if (b.resetAt <= t) buckets.delete(k);
    }
    const key = `${rule.prefix}|${rule.methods?.join(',') ?? '*'}|${req.ip ?? 'unknown'}`;
    let b = buckets.get(key);
    if (!b || b.resetAt <= t) {
      b = { count: 0, resetAt: t + rule.windowMs };
      buckets.set(key, b);
    }
    b.count += 1;
    if (b.count > rule.limit) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((b.resetAt - t) / 1000))));
      res.status(429).json({ code: 'RATE_LIMITED', label: null });
      return;
    }
    next();
  };
}

const READ_METHODS = ['GET', 'HEAD', 'OPTIONS'] as const;

function positiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/**
 * Quy tắc mặc định, đặt được bằng biến môi trường (số lần mỗi phút mỗi địa chỉ):
 * - `RATE_LIMIT_AUTH_PER_MIN` (mặc định 20): đăng nhập và liên kết xác thực, chống dò mật khẩu.
 * - `RATE_LIMIT_READ_PER_MIN` (mặc định 3000): GET/HEAD/OPTIONS. Cả văn phòng thường ra Internet chung MỘT địa chỉ
 *   (NAT), nên mức đọc phải đủ cho khoảng 20-50 người; đo thật: 20 người dùng nặng ~30 yêu cầu/giây = 1800/phút.
 * - `RATE_LIMIT_WRITE_PER_MIN` (mặc định 600): các phương thức ghi còn lại.
 */
export function rateRulesFromEnv(env: NodeJS.ProcessEnv = process.env): readonly RateLimitRule[] {
  const auth = positiveInt(env.RATE_LIMIT_AUTH_PER_MIN, 20);
  return [
    { prefix: '/auth/login', limit: auth, windowMs: 60_000 },
    { prefix: '/auth/verify-link', limit: auth, windowMs: 60_000 },
    {
      prefix: '',
      limit: positiveInt(env.RATE_LIMIT_READ_PER_MIN, 3000),
      windowMs: 60_000,
      methods: READ_METHODS,
    },
    { prefix: '', limit: positiveInt(env.RATE_LIMIT_WRITE_PER_MIN, 600), windowMs: 60_000 },
  ];
}

export const DEFAULT_RATE_RULES: readonly RateLimitRule[] = rateRulesFromEnv({});
