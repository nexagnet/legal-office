import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { PgService } from '../db/pg.service';
import type { Mailer } from '../reminders/mailer';
import { resolveMailBrand, type MailBrand } from '../brand/brand';
import { renderLoginLinkMail } from '../mail/login-link';
import { renderPasswordResetMail } from '../mail/password-reset';
import { redact } from '../notify/mail-queue';
import type { Op } from '../vibang/vibang.repo';
import { dummyHash, hashPassword, verifyPassword } from './password';

export const AUTH_CONFIG = Symbol('AUTH_CONFIG');
export interface AuthConfig {
  readonly sessionTtlMinutes: number;
  readonly secureCookie: boolean;
  /** Các Origin được phép gọi thao tác ghi bằng cookie (CSRF). */
  readonly allowedOrigins: readonly string[];
  /** Địa chỉ web để dựng link trong email xác thực Admin; trống thì lấy Origin đầu tiên. */
  readonly publicWebUrl?: string;
}

/** Mailer của một tenant (null = chưa cấu hình). Tách ra để test thay bằng mailer giả. */
export type TenantMailerResolver = (tenantId: string) => Promise<Mailer | null>;
export const TENANT_MAILER = Symbol('TENANT_MAILER');

export const CHALLENGE_COOKIE = 'lo_challenge';
const LINK_TTL_MINUTES = 15;
/** Luồng cũ "đăng nhập bằng link email" đã tắt; xóa cùng đợt dọn mã sau. */
const LEGACY_EMAIL_LOGIN_ENABLED = false;
const RESET_TTL_MINUTES = 30;

export const SESSION_COOKIE = 'lo_session';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const hashToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

export type LoginResult =
  | {
      readonly status: 'ok';
      readonly cookieValue: string;
      readonly userId: string;
      /** Mật khẩu do Admin đặt: người dùng phải đổi ngay ở lần đăng nhập này. */
      readonly mustChange: boolean;
    }
  | { readonly status: 'invalid' }
  | { readonly status: 'locked' };

type ChallengeResult =
  | { readonly status: 'sent'; readonly challengeCookie: string }
  | { readonly status: 'rate_limited' | 'mail_failed' | 'unavailable' };

export type LinkResult =
  | { readonly status: 'ok'; readonly code: string; readonly validMinutes: number }
  | { readonly status: 'invalid' };

export type CodeResult =
  | { readonly status: 'ok'; readonly cookieValue: string }
  | {
      readonly status:
        | 'INVALID_CODE'
        | 'CODE_NOT_ISSUED'
        | 'CHALLENGE_INVALID'
        | 'CHALLENGE_EXPIRED'
        | 'CHALLENGE_LOCKED';
    };

export interface Membership {
  readonly officeId: string;
  readonly role: string;
  readonly legalSigner: boolean;
}

export interface BranchInfo {
  readonly id: string;
  readonly officeId: string;
  readonly name: string;
  /** Địa điểm đã ngưng: không dùng cho hồ sơ mới, dữ liệu cũ vẫn xem được. */
  readonly inactive: boolean;
}

@Injectable()
export class AuthService {
  private readonly log = new Logger(AuthService.name);

  constructor(
    @Inject(PgService) private readonly pg: PgService,
    @Inject(AUTH_CONFIG) readonly config: AuthConfig,
    @Inject(TENANT_MAILER) private readonly mailerFor: TenantMailerResolver,
  ) {}

  /** Tên và logo văn phòng cho khung thư; không bao giờ ném lỗi (thư vẫn phải gửi được). */
  private brandFor(tenantId: string, base: string): Promise<MailBrand> {
    return resolveMailBrand((t, fn) => this.pg.withTenant(t, fn), tenantId, base);
  }

  /** `email` là định danh đăng nhập: email hoặc số CCCD 12 chữ số (DB tự phân biệt). */
  async login(
    tenantId: string,
    email: string,
    password: string,
    ip: string | null = null,
  ): Promise<LoginResult> {
    const state = await this.pg.withTenant(
      tenantId,
      async (c) => {
        const { rows } = await c.query<{
          user_id: string;
          password_hash: string;
          locked: boolean;
          must_change: boolean;
        }>('SELECT * FROM au_login_state($1,$2)', [tenantId, email]);
        return rows[0];
      },
      ip,
    );
    // Luôn tốn một lần băm, kể cả khi email lạ hoặc đang khoá.
    const matches = await verifyPassword(password, state?.password_hash ?? (await dummyHash()));
    if (state?.locked) {
      // Thử đăng nhập khi đang bị khóa: để lại dấu vết (không tăng bộ đếm sai).
      await this.pg.withTenant(
        tenantId,
        (c) => c.query('SELECT * FROM au_login_locked_attempt($1,$2)', [tenantId, state.user_id]),
        ip,
      );
      return { status: 'locked' };
    }
    if (!state || !matches) {
      const op = await this.pg.withTenant(
        tenantId,
        async (c) => {
          const { rows } = await c.query<Op>('SELECT * FROM au_login_failed($1,$2)', [
            tenantId,
            email,
          ]);
          return rows[0]!;
        },
        ip,
      );
      return op.code === 'ACCOUNT_LOCKED' ? { status: 'locked' } : { status: 'invalid' };
    }
    return this.openSession(tenantId, state.user_id, state.must_change, ip);
  }

  /**
   * Quên mật khẩu: gửi link đặt lại vào email của tài khoản (nhận email hoặc CCCD). Phản hồi luôn như nhau, kể cả khi định danh
   * lạ, tenant chưa cấu hình SMTP, bị giới hạn số lần hay gửi thư lỗi, để không dò được ai có tài khoản. Lý do thật ghi vào log.
   */
  async forgotPassword(
    tenantId: string,
    identifier: string,
    ip: string | null = null,
  ): Promise<void> {
    try {
      await this.tryForgotPassword(tenantId, identifier, ip);
    } catch (err) {
      this.log.error(`Quên mật khẩu lỗi: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async tryForgotPassword(
    tenantId: string,
    identifier: string,
    ip: string | null,
  ): Promise<void> {
    const base = (this.config.publicWebUrl ?? this.config.allowedOrigins[0] ?? '').replace(
      /\/+$/,
      '',
    );
    if (!base) return;
    const state = await this.pg.withTenant(tenantId, async (c) => {
      const { rows } = await c.query<{ user_id: string }>('SELECT * FROM au_login_state($1,$2)', [
        tenantId,
        identifier,
      ]);
      return rows[0];
    });
    if (!state) return;
    const token = randomBytes(32).toString('base64url');
    const created = await this.pg.withTenant(
      tenantId,
      async (c) => {
        const { rows } = await c.query<Op>('SELECT * FROM au_reset_create($1,$2,$3,$4)', [
          tenantId,
          state.user_id,
          hashToken(token),
          RESET_TTL_MINUTES,
        ]);
        const email = (
          await c.query<{ email: string | null }>('SELECT au_login_email($1,$2) AS email', [
            tenantId,
            state.user_id,
          ])
        ).rows[0]?.email;
        return { op: rows[0]!, email };
      },
      ip,
    );
    if (!created.op.ok) {
      this.log.warn(`Quên mật khẩu không tạo được mã: ${created.op.code}`);
      return;
    }
    const mailer = await this.mailerFor(tenantId);
    if (!mailer || !created.email) {
      this.log.warn('Quên mật khẩu: tenant chưa cấu hình SMTP hoặc tài khoản chưa có email');
      return;
    }
    const url = `${base}/dat-lai-mat-khau?t=${tenantId}.${token}`;
    await mailer.send({
      to: created.email,
      ...(await renderPasswordResetMail({
        url,
        validMinutes: RESET_TTL_MINUTES,
        brand: await this.brandFor(tenantId, base),
      })),
    });
  }

  /**
   * Admin gửi lại thư đặt mật khẩu cho một tài khoản (người dùng không tự bấm "Quên mật khẩu" được). Kiểm quyền ở DB; mã đặt lại tạo
   * và gửi như luồng "Quên mật khẩu" (30 phút, dùng một lần, tối đa 3 mã mỗi 30 phút). Trả mã kết quả cho Admin biết vì sao chưa gửi.
   */
  async adminSendResetMail(
    tenantId: string,
    actorId: string,
    officeId: string,
    userId: string,
    ip: string | null = null,
  ): Promise<Op> {
    const check = await this.pg.withTenant(tenantId, async (c) => {
      const { rows } = await c.query<Op>('SELECT * FROM au_admin_reset_mail_check($1,$2,$3,$4)', [
        tenantId,
        actorId,
        officeId,
        userId,
      ]);
      return rows[0]!;
    });
    if (!check.ok) return check;
    const base = (this.config.publicWebUrl ?? this.config.allowedOrigins[0] ?? '').replace(
      /\/+$/,
      '',
    );
    if (!base) return { ok: false, code: 'NO_PUBLIC_URL', label: null };
    const mailer = await this.mailerFor(tenantId);
    if (!mailer) return { ok: false, code: 'NO_SMTP', label: null };
    const token = randomBytes(32).toString('base64url');
    const created = await this.pg.withTenant(
      tenantId,
      async (c) => {
        const { rows } = await c.query<Op>('SELECT * FROM au_reset_create($1,$2,$3,$4)', [
          tenantId,
          userId,
          hashToken(token),
          RESET_TTL_MINUTES,
        ]);
        const email = (
          await c.query<{ email: string | null }>('SELECT au_login_email($1,$2) AS email', [
            tenantId,
            userId,
          ])
        ).rows[0]?.email;
        return { op: rows[0]!, email };
      },
      ip,
    );
    if (!created.op.ok) return created.op;
    if (!created.email) return { ok: false, code: 'NO_EMAIL', label: null };
    try {
      await mailer.send({
        to: created.email,
        ...(await renderPasswordResetMail({
          url: `${base}/dat-lai-mat-khau?t=${tenantId}.${token}`,
          validMinutes: RESET_TTL_MINUTES,
          brand: await this.brandFor(tenantId, base),
        })),
      });
    } catch (err) {
      this.log.warn(
        `Admin gửi lại thư đặt mật khẩu lỗi: ${redact(err instanceof Error ? err.message : String(err))}`,
      );
      return { ok: false, code: 'MAIL_SEND_FAILED', label: null };
    }
    return { ok: true, code: 'RESET_MAIL_SENT', label: null };
  }

  /** Đặt mật khẩu mới bằng mã trong email (dùng một lần). Đúng thì thu hồi mọi phiên cũ; người dùng đăng nhập lại. */
  async resetPassword(
    tenantId: string,
    token: string,
    newPassword: string,
    ip: string | null = null,
  ): Promise<boolean> {
    const hash = await hashPassword(newPassword);
    const op = await this.pg.withTenant(
      tenantId,
      async (c) => {
        const { rows } = await c.query<Op>('SELECT * FROM au_reset_redeem($1,$2,$3)', [
          tenantId,
          hashToken(token),
          hash,
        ]);
        return rows[0]!;
      },
      ip,
    );
    return op.ok;
  }

  /** Tự đổi mật khẩu khi đã đăng nhập: cần mật khẩu hiện tại. Giữ phiên này, thu hồi các phiên khác. */
  async changePassword(
    tenantId: string,
    userId: string,
    sessionToken: string,
    current: string,
    next: string,
    ip: string | null = null,
  ): Promise<'ok' | 'wrong_password'> {
    const stored = await this.pg.withTenant(tenantId, async (c) => {
      const { rows } = await c.query<{ h: string | null }>(
        'SELECT au_credential_hash($1,$2) AS h',
        [tenantId, userId],
      );
      return rows[0]?.h ?? null;
    });
    const matches = await verifyPassword(current, stored ?? (await dummyHash()));
    if (!stored || !matches) return 'wrong_password';
    const hash = await hashPassword(next);
    const op = await this.pg.withTenant(
      tenantId,
      async (c) => {
        const { rows } = await c.query<Op>('SELECT * FROM au_change_password($1,$2,$3,$4)', [
          tenantId,
          userId,
          hash,
          hashToken(sessionToken),
        ]);
        return rows[0]!;
      },
      ip,
    );
    return op.ok ? 'ok' : 'wrong_password';
  }

  /** Tài khoản có đang phải đổi mật khẩu (mới tạo / Admin vừa đặt lại) không. */
  async mustChangePassword(tenantId: string, userId: string): Promise<boolean> {
    return this.pg.withTenant(tenantId, async (c) => {
      const { rows } = await c.query<{ m: boolean }>('SELECT au_must_change($1,$2) AS m', [
        tenantId,
        userId,
      ]);
      return rows[0]?.m === true;
    });
  }

  /**
   * Mọi tài khoản (mọi vai) đăng nhập không cần mật khẩu: nhập email, hệ thống gửi link, bấm link nhận mã 6 số, nhập
   * mã ở đúng trình duyệt này. Phản hồi luôn như nhau (kể cả email lạ, chưa có vai, chưa có SMTP, đang khoá, gửi thư
   * lỗi, quá số lần) để không dò được email nào có tài khoản; chỉ tài khoản của tenant đã lưu SMTP mới nhận được thư. Lý do thật
   * ghi vào log máy chủ. Cookie trả về với email không hợp lệ là mồi vô dụng.
   */
  async loginByEmail(
    tenantId: string,
    email: string,
  ): Promise<{ readonly challengeCookie: string }> {
    const decoy = { challengeCookie: `${tenantId}.${randomBytes(32).toString('base64url')}` };
    // Đăng nhập bằng link email đã bỏ khỏi màn đăng nhập (chủ dự án chốt 04/11/2026; thay bằng "Quên mật khẩu") và web không
    // còn trang nhận link. Endpoint giữ lại để máy khách cũ không vỡ nhưng KHÔNG gửi thư nữa, luôn trả mồi.
    if (!LEGACY_EMAIL_LOGIN_ENABLED) return decoy;
    try {
      return (await this.tryLoginByEmail(tenantId, email)) ?? decoy;
    } catch (err) {
      // Lỗi hạ tầng (DB, migration chưa áp, SMTP) không được lộ ra thành 500: người ngoài sẽ phân biệt được email có tài khoản.
      this.log.error(
        `Đăng nhập qua email lỗi: ${err instanceof Error ? err.message : String(err)}`,
      );
      return decoy;
    }
  }

  /** Trả `null` khi không đủ điều kiện hoặc không gửi được thư; ném lỗi khi hạ tầng hỏng. */
  private async tryLoginByEmail(
    tenantId: string,
    email: string,
  ): Promise<{ readonly challengeCookie: string } | null> {
    const state = await this.pg.withTenant(tenantId, async (c) => {
      const { rows } = await c.query<{ user_id: string; locked: boolean }>(
        'SELECT * FROM au_login_state($1,$2)',
        [tenantId, email],
      );
      return rows[0];
    });
    if (!state || state.locked) return null;
    const eligible = await this.pg.withTenant(tenantId, async (c) => {
      const { rows } = await c.query<{ ok: boolean }>(
        'SELECT au_email_login_allowed($1,$2) AS ok',
        [tenantId, state.user_id],
      );
      return rows[0]?.ok === true;
    });
    if (!eligible) return null;
    const result = await this.startChallenge(tenantId, state.user_id);
    if (result.status === 'sent') return { challengeCookie: result.challengeCookie };
    this.log.warn(`Đăng nhập qua email không gửi được thư: ${result.status}`);
    return null;
  }

  private async openSession(
    tenantId: string,
    userId: string,
    mustChange = false,
    ip: string | null = null,
  ): Promise<LoginResult> {
    const token = randomBytes(32).toString('base64url');
    const op = await this.pg.withTenant(
      tenantId,
      async (c) => {
        const { rows } = await c.query<Op>('SELECT * FROM au_login_ok($1,$2,$3,$4)', [
          tenantId,
          userId,
          hashToken(token),
          this.config.sessionTtlMinutes,
        ]);
        return rows[0]!;
      },
      ip,
    );
    if (!op.ok) return { status: op.code === 'LOCKED_ATTEMPT' ? 'locked' : 'invalid' };
    return { status: 'ok', cookieValue: `${tenantId}.${token}`, userId, mustChange };
  }

  /** Tạo thử thách và gửi link qua email; chưa có phiên cho tới khi bấm link và nhập đúng mã. */
  private async startChallenge(tenantId: string, userId: string): Promise<ChallengeResult> {
    const base = (this.config.publicWebUrl ?? this.config.allowedOrigins[0] ?? '').replace(
      /\/+$/,
      '',
    );
    if (!base) return { status: 'unavailable' };
    const secret = randomBytes(32).toString('base64url');
    const linkToken = randomBytes(32).toString('base64url');
    const created = await this.pg.withTenant(tenantId, async (c) => {
      const { rows } = await c.query<Op>('SELECT * FROM au_challenge_create($1,$2,$3,$4,$5)', [
        tenantId,
        userId,
        hashToken(secret),
        hashToken(linkToken),
        LINK_TTL_MINUTES,
      ]);
      const email = (
        await c.query<{ email: string | null }>('SELECT au_login_email($1,$2) AS email', [
          tenantId,
          userId,
        ])
      ).rows[0]?.email;
      return { op: rows[0]!, email };
    });
    if (!created.op.ok) {
      return {
        status: created.op.code === 'CHALLENGE_RATE_LIMITED' ? 'rate_limited' : 'unavailable',
      };
    }
    try {
      const mailer = await this.mailerFor(tenantId);
      if (!mailer || !created.email) return { status: 'mail_failed' };
      const url = `${base}/xac-thuc?t=${tenantId}.${linkToken}`;
      await mailer.send({
        to: created.email,
        ...(await renderLoginLinkMail({
          url,
          validMinutes: LINK_TTL_MINUTES,
          brand: await this.brandFor(tenantId, base),
        })),
      });
    } catch {
      return { status: 'mail_failed' };
    }
    return { status: 'sent', challengeCookie: `${tenantId}.${secret}` };
  }

  /** Bấm link trong email: sinh mã 6 số một lần. Không cần phiên; mã vô dụng nếu thiếu cookie của trình duyệt đang đăng nhập. */
  async redeemLink(tenantId: string, token: string): Promise<LinkResult> {
    const row = await this.pg.withTenant(tenantId, async (c) => {
      const { rows } = await c.query<{
        status: string;
        code: string | null;
        valid_minutes: number;
      }>('SELECT * FROM au_challenge_link($1,$2)', [tenantId, hashToken(token)]);
      return rows[0];
    });
    if (row?.status !== 'OK' || !row.code) return { status: 'invalid' };
    return { status: 'ok', code: row.code, validMinutes: row.valid_minutes };
  }

  /** Nhập mã ở trình duyệt đã qua bước mật khẩu; đúng thì mở phiên. */
  async verifyCode(
    tenantId: string,
    secret: string,
    code: string,
    ip: string | null = null,
  ): Promise<CodeResult> {
    const row = await this.pg.withTenant(tenantId, async (c) => {
      const { rows } = await c.query<{ status: string; user_id: string | null }>(
        'SELECT * FROM au_challenge_verify($1,$2,$3)',
        [tenantId, hashToken(secret), code],
      );
      return rows[0];
    });
    if (!row) return { status: 'CHALLENGE_INVALID' };
    if (row.status !== 'OK' || !row.user_id) return { status: row.status } as CodeResult;
    const session = await this.openSession(tenantId, row.user_id, false, ip);
    return session.status === 'ok'
      ? { status: 'ok', cookieValue: session.cookieValue }
      : { status: 'CHALLENGE_INVALID' };
  }

  /** Tách `tenantId.token` từ cookie; sai định dạng thì null. */
  static parseCookieValue(value: string | undefined): { tenantId: string; token: string } | null {
    if (!value) return null;
    const dot = value.indexOf('.');
    if (dot < 0) return null;
    const tenantId = value.slice(0, dot);
    const token = value.slice(dot + 1);
    if (!UUID.test(tenantId) || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    return { tenantId, token };
  }

  async sessionUser(
    tenantId: string,
    token: string,
  ): Promise<{ readonly userId: string; readonly mustChangePassword: boolean } | null> {
    return this.pg.withTenant(tenantId, async (c) => {
      const { rows } = await c.query<{ user_id: string; must_change: boolean }>(
        'SELECT * FROM au_session($1,$2)',
        [tenantId, hashToken(token)],
      );
      const row = rows[0];
      return row ? { userId: row.user_id, mustChangePassword: row.must_change } : null;
    });
  }

  async logout(tenantId: string, token: string, ip: string | null = null): Promise<void> {
    await this.pg.withTenant(
      tenantId,
      (c) => c.query('SELECT * FROM au_logout($1,$2)', [tenantId, hashToken(token)]),
      ip,
    );
  }

  /** Họ tên hiển thị của người đăng nhập (users.full_name, chưa có thì phần trước @ của email). */
  async displayName(tenantId: string, userId: string): Promise<string | null> {
    return this.pg.withTenant(tenantId, async (c) => {
      const { rows } = await c.query<{ name: string | null }>(
        `SELECT coalesce(u.full_name, nullif(split_part(coalesce(ac.email, u.external_ref), '@', 1), '')) AS name
           FROM users u LEFT JOIN auth_credentials ac ON ac.user_id = u.id AND ac.tenant_id = u.tenant_id
          WHERE u.tenant_id = $1 AND u.id = $2`,
        [tenantId, userId],
      );
      return rows[0]?.name ?? null;
    });
  }

  /** Phiên bản ảnh đại diện (mili giây của lần đổi gần nhất); null = chưa có ảnh. Dùng làm tham số bỏ cache. */
  async avatarVersion(tenantId: string, userId: string): Promise<number | null> {
    return this.pg.withTenant(tenantId, async (c) => {
      const { rows } = await c.query<{ v: string | null }>(
        `SELECT (extract(epoch FROM avatar_updated_at) * 1000)::bigint AS v FROM users WHERE tenant_id = $1 AND id = $2`,
        [tenantId, userId],
      );
      return rows[0]?.v ? Number(rows[0].v) : null;
    });
  }

  /** Logo của văn phòng đầu tiên (theo vai, mã) mà người này thuộc về và đã có logo; null = dùng logo mặc định. */
  async officeLogo(
    tenantId: string,
    userId: string,
  ): Promise<{ officeId: string; version: number } | null> {
    return this.pg.withTenant(tenantId, async (c) => {
      const { rows } = await c.query<{ office_id: string; v: string }>(
        `SELECT s.office_id, (extract(epoch FROM s.logo_updated_at) * 1000)::bigint AS v
           FROM memberships m JOIN office_settings s ON s.office_id = m.office_id AND s.tenant_id = m.tenant_id
          WHERE m.tenant_id = $1 AND m.user_id = $2 AND s.logo_key IS NOT NULL
          ORDER BY m.role, m.office_id LIMIT 1`,
        [tenantId, userId],
      );
      return rows[0] ? { officeId: rows[0].office_id, version: Number(rows[0].v) } : null;
    });
  }

  async memberships(tenantId: string, userId: string): Promise<Membership[]> {
    return this.pg.withTenant(tenantId, async (c) => {
      const { rows } = await c.query<{ office_id: string; role: string; legal_signer: boolean }>(
        'SELECT office_id, role, legal_signer FROM memberships WHERE tenant_id = $1 AND user_id = $2 ORDER BY role, office_id',
        [tenantId, userId],
      );
      return rows.map((r) => ({
        officeId: r.office_id,
        role: r.role,
        legalSigner: r.legal_signer,
      }));
    });
  }

  /** Chi nhánh của các văn phòng người dùng có vai (để chọn khi tạo hồ sơ); quyền thật vẫn do DB kiểm khi ghi. */
  async branches(tenantId: string, userId: string): Promise<BranchInfo[]> {
    return this.pg.withTenant(tenantId, async (c) => {
      const { rows } = await c.query<{
        id: string;
        office_id: string;
        name: string;
        inactive: boolean;
      }>(
        `SELECT b.id, b.office_id, b.name, (b.inactive_at IS NOT NULL) AS inactive FROM branches b
          WHERE b.tenant_id = $1 AND EXISTS (
            SELECT 1 FROM memberships m WHERE m.tenant_id = $1 AND m.user_id = $2 AND m.office_id = b.office_id)
          ORDER BY b.name`,
        [tenantId, userId],
      );
      return rows.map((r) => ({
        id: r.id,
        officeId: r.office_id,
        name: r.name,
        inactive: r.inactive,
      }));
    });
  }

  async setPassword(
    tenantId: string,
    actorId: string,
    userId: string,
    email: string,
    hash: string,
    reason: string,
    ip: string | null = null,
  ): Promise<Op> {
    return this.pg.withTenant(
      tenantId,
      async (c) => {
        const { rows } = await c.query<Op>('SELECT * FROM au_set_password($1,$2,$3,$4,$5,$6)', [
          tenantId,
          actorId,
          userId,
          email,
          hash,
          reason,
        ]);
        return rows[0]!;
      },
      ip,
    );
  }
}
