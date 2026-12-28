import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { IncomingHttpHeaders } from 'node:http';
import { z } from 'zod';
import type { AuthenticatedActor } from '../http/actor';
import { ActorGuard, AllowPendingPasswordChange, CurrentActor } from '../http/actor.guard';
import { clientIp } from '../http/client-ip';
import { statusFor } from '../vibang/status';
import { AuthService, CHALLENGE_COOKIE, SESSION_COOKIE } from './auth.service';
import { hashPassword, MAX_PASSWORD_LENGTH, passwordPolicyError } from './password';
import { readCookie } from './session.resolver';

interface HeaderSink {
  setHeader(name: string, value: string | string[]): unknown;
}
interface HeaderSource {
  headers: IncomingHttpHeaders;
}

/** `email` là định danh đăng nhập: email hoặc số CCCD 12 chữ số (tên trường giữ nguyên để không vỡ máy khách cũ). */
const loginBody = z
  .object({
    tenantId: z.string().uuid(),
    email: z.string().min(3).max(254),
    password: z.string().min(1).max(MAX_PASSWORD_LENGTH),
  })
  .strict();
const forgotBody = z
  .object({ tenantId: z.string().uuid(), identifier: z.string().trim().min(3).max(254) })
  .strict();
const resetBody = z
  .object({
    tenantId: z.string().uuid(),
    token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    password: z.string().max(MAX_PASSWORD_LENGTH),
  })
  .strict();
const changeBody = z
  .object({
    currentPassword: z.string().min(1).max(MAX_PASSWORD_LENGTH),
    newPassword: z.string().max(MAX_PASSWORD_LENGTH),
  })
  .strict();
const emailLoginBody = z
  .object({ tenantId: z.string().uuid(), email: z.string().min(3).max(254) })
  .strict();
const linkBody = z
  .object({ tenantId: z.string().uuid(), token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
  .strict();
const codeBody = z.object({ code: z.string().regex(/^\d{6}$/) }).strict();
const passwordBody = z
  .object({
    email: z.string().min(3).max(254),
    password: z.string().max(MAX_PASSWORD_LENGTH),
    // Bỏ trống thì DB trả REASON_REQUIRED (422).
    reason: z.string().max(1000).default(''),
  })
  .strict();

const LOCK_SECONDS = 15 * 60;
const CHALLENGE_COOKIE_SECONDS = 25 * 60;

@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  private cookie(value: string, maxAgeSeconds: number): string {
    const secure = this.auth.config.secureCookie ? '; Secure' : '';
    return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${secure}`;
  }

  private challengeCookie(value: string, maxAgeSeconds: number): string {
    const secure = this.auth.config.secureCookie ? '; Secure' : '';
    return `${CHALLENGE_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${secure}`;
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() raw: unknown, @Res({ passthrough: true }) res: HeaderSink, @Ip() ip: string) {
    const parsed = loginBody.safeParse(raw);
    if (!parsed.success) throw new BadRequestException('Dữ liệu đăng nhập không hợp lệ');
    const { tenantId, email, password } = parsed.data;
    const result = await this.auth.login(tenantId, email, password, clientIp(ip));
    if (result.status === 'locked') {
      res.setHeader('Retry-After', String(LOCK_SECONDS));
      throw new HttpException(
        { code: 'ACCOUNT_LOCKED', label: null },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (result.status === 'invalid') {
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', label: null });
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
      'Set-Cookie',
      this.cookie(result.cookieValue, this.auth.config.sessionTtlMinutes * 60),
    );
    return { code: 'ALLOWED', label: null, mustChangePassword: result.mustChange };
  }

  /**
   * Quên mật khẩu: nhận email hoặc CCCD, gửi link đặt lại vào email của tài khoản. LUÔN trả cùng một phản hồi, bất kể
   * tài khoản có tồn tại, tenant có SMTP hay không, để không dò được tài khoản.
   */
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  async forgotPassword(
    @Body() raw: unknown,
    @Res({ passthrough: true }) res: HeaderSink,
    @Ip() ip: string,
  ) {
    const parsed = forgotBody.safeParse(raw);
    if (!parsed.success) throw new BadRequestException('Dữ liệu không hợp lệ');
    await this.auth.forgotPassword(parsed.data.tenantId, parsed.data.identifier, clientIp(ip));
    res.setHeader('Cache-Control', 'no-store');
    return { code: 'RESET_REQUESTED', label: null };
  }

  /** Đặt mật khẩu mới bằng mã trong email (dùng một lần, có hạn). Đúng thì mọi phiên cũ bị thu hồi. */
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  async resetPassword(
    @Body() raw: unknown,
    @Res({ passthrough: true }) res: HeaderSink,
    @Ip() ip: string,
  ) {
    const parsed = resetBody.safeParse(raw);
    if (!parsed.success) throw new BadRequestException('Dữ liệu không hợp lệ');
    const weak = passwordPolicyError(parsed.data.password);
    if (weak)
      throw new HttpException(
        { code: 'WEAK_PASSWORD', label: weak },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    res.setHeader('Cache-Control', 'no-store');
    const ok = await this.auth.resetPassword(
      parsed.data.tenantId,
      parsed.data.token,
      parsed.data.password,
      clientIp(ip),
    );
    if (!ok)
      throw new HttpException(
        { code: 'RESET_INVALID', label: null },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    return { code: 'ALLOWED', label: null };
  }

  /** Tự đổi mật khẩu (bắt buộc ở lần đăng nhập đầu hoặc sau khi Admin đặt lại). Cần mật khẩu hiện tại. */
  @Post('change-password')
  @UseGuards(ActorGuard)
  @AllowPendingPasswordChange()
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @CurrentActor() a: AuthenticatedActor,
    @Body() raw: unknown,
    @Req() req: HeaderSource,
    @Res({ passthrough: true }) res: HeaderSink,
    @Ip() ip: string,
  ) {
    const parsed = changeBody.safeParse(raw);
    if (!parsed.success) throw new BadRequestException('Dữ liệu không hợp lệ');
    const weak = passwordPolicyError(parsed.data.newPassword);
    if (weak)
      throw new HttpException(
        { code: 'WEAK_PASSWORD', label: weak },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    if (parsed.data.newPassword === parsed.data.currentPassword)
      throw new HttpException(
        { code: 'PASSWORD_UNCHANGED', label: null },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    const session = AuthService.parseCookieValue(readCookie(req.headers, SESSION_COOKIE));
    if (!session) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', label: null });
    res.setHeader('Cache-Control', 'no-store');
    const result = await this.auth.changePassword(
      a.tenantId,
      a.userId,
      session.token,
      parsed.data.currentPassword,
      parsed.data.newPassword,
      clientIp(ip),
    );
    if (result !== 'ok')
      throw new HttpException(
        { code: 'WRONG_PASSWORD', label: null },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    return { code: 'ALLOWED', label: null };
  }

  /**
   * Mọi tài khoản đăng nhập bằng email, không cần mật khẩu: gửi link (xem `AuthService.loginByEmail`). Luôn trả cùng một
   * phản hồi và cùng loại cookie, bất kể email có hợp lệ hay không.
   */
  @Post('login/email')
  @HttpCode(HttpStatus.OK)
  async loginByEmail(@Body() raw: unknown, @Res({ passthrough: true }) res: HeaderSink) {
    const parsed = emailLoginBody.safeParse(raw);
    if (!parsed.success) throw new BadRequestException('Dữ liệu đăng nhập không hợp lệ');
    const { challengeCookie } = await this.auth.loginByEmail(
      parsed.data.tenantId,
      parsed.data.email,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Set-Cookie', this.challengeCookie(challengeCookie, CHALLENGE_COOKIE_SECONDS));
    return { code: 'VERIFICATION_REQUIRED', label: null };
  }

  /** Bấm link trong email: trả mã 6 số một lần (không cần phiên). */
  @Post('verify-link')
  @HttpCode(HttpStatus.OK)
  async verifyLink(@Body() raw: unknown, @Res({ passthrough: true }) res: HeaderSink) {
    const parsed = linkBody.safeParse(raw);
    if (!parsed.success) throw new BadRequestException('Link không hợp lệ');
    const result = await this.auth.redeemLink(parsed.data.tenantId, parsed.data.token);
    res.setHeader('Cache-Control', 'no-store');
    if (result.status !== 'ok') {
      throw new HttpException(
        { code: 'LINK_INVALID', label: null },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    return {
      code: 'ALLOWED',
      label: null,
      verificationCode: result.code,
      validMinutes: result.validMinutes,
    };
  }

  /** Nhập mã 6 số ở trình duyệt đã yêu cầu link qua email; đúng thì mở phiên. */
  @Post('login/verify')
  @HttpCode(HttpStatus.OK)
  async verifyLogin(
    @Body() raw: unknown,
    @Req() req: HeaderSource,
    @Res({ passthrough: true }) res: HeaderSink,
    @Ip() ip: string,
  ) {
    const parsed = codeBody.safeParse(raw);
    if (!parsed.success) throw new BadRequestException('Mã xác thực không hợp lệ');
    const cookie = AuthService.parseCookieValue(readCookie(req.headers, CHALLENGE_COOKIE));
    res.setHeader('Cache-Control', 'no-store');
    if (!cookie) {
      throw new UnauthorizedException({ code: 'CHALLENGE_INVALID', label: null });
    }
    const result = await this.auth.verifyCode(
      cookie.tenantId,
      cookie.token,
      parsed.data.code,
      clientIp(ip),
    );
    if (result.status === 'ok') {
      res.setHeader('Set-Cookie', [
        this.cookie(result.cookieValue, this.auth.config.sessionTtlMinutes * 60),
        this.challengeCookie('', 0),
      ]);
      return { code: 'ALLOWED', label: null };
    }
    const status =
      result.status === 'CODE_NOT_ISSUED' ? HttpStatus.CONFLICT : HttpStatus.UNAUTHORIZED;
    throw new HttpException({ code: result.status, label: null }, status);
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(
    @Req() req: HeaderSource,
    @Res({ passthrough: true }) res: HeaderSink,
    @Ip() ip: string,
  ) {
    const parsed = AuthService.parseCookieValue(readCookie(req.headers, SESSION_COOKIE));
    if (parsed) await this.auth.logout(parsed.tenantId, parsed.token, clientIp(ip));
    res.setHeader('Set-Cookie', this.cookie('', 0));
    return { code: 'ALLOWED', label: null };
  }

  /** Người dùng hiện tại và các vai ở từng văn phòng (để web chọn menu; quyền thật vẫn do DB kiểm). */
  @Get('me')
  @UseGuards(ActorGuard)
  @AllowPendingPasswordChange()
  async me(@CurrentActor() a: AuthenticatedActor, @Res({ passthrough: true }) res: HeaderSink) {
    res.setHeader('Cache-Control', 'no-store');
    return {
      userId: a.userId,
      tenantId: a.tenantId,
      displayName: await this.auth.displayName(a.tenantId, a.userId),
      avatarVersion: await this.auth.avatarVersion(a.tenantId, a.userId),
      logo: await this.auth.officeLogo(a.tenantId, a.userId),
      mustChangePassword: await this.auth.mustChangePassword(a.tenantId, a.userId),
      memberships: await this.auth.memberships(a.tenantId, a.userId),
      branches: await this.auth.branches(a.tenantId, a.userId),
    };
  }

  /** Chỉ Admin: gửi lại thư đặt mật khẩu tới email của một tài khoản (không đổi mật khẩu, không thu hồi phiên). */
  @Post('users/:id/reset-mail')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ActorGuard)
  async sendResetMail(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
    @Ip() ip: string,
  ) {
    const parsed = z.object({ officeId: z.string().uuid() }).strict().safeParse(raw);
    if (!parsed.success) throw new BadRequestException('Dữ liệu không hợp lệ');
    const op = await this.auth.adminSendResetMail(
      a.tenantId,
      a.userId,
      parsed.data.officeId,
      id,
      clientIp(ip),
    );
    const reply = { code: op.code, label: op.label };
    const status = statusFor(op);
    if (status >= 400) throw new HttpException(reply, status);
    return reply;
  }

  /**
   * Chỉ Admin: đặt lại mật khẩu cho một người cùng văn phòng (không đổi được email, phải có lý do); thu hồi các phiên cũ, báo chủ
   * tài khoản và Admin khác.
   */
  @Put('users/:id/password')
  @UseGuards(ActorGuard)
  async setPassword(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
    @Ip() ip: string,
  ) {
    const parsed = passwordBody.safeParse(raw);
    if (!parsed.success) throw new BadRequestException('Dữ liệu không hợp lệ');
    const weak = passwordPolicyError(parsed.data.password);
    if (weak)
      throw new HttpException(
        { code: 'WEAK_PASSWORD', label: weak },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    const op = await this.auth.setPassword(
      a.tenantId,
      a.userId,
      id,
      parsed.data.email,
      await hashPassword(parsed.data.password),
      parsed.data.reason,
      clientIp(ip),
    );
    const reply = { code: op.code, label: op.label };
    const status = statusFor(op);
    if (status >= 400) throw new HttpException(reply, status);
    return reply;
  }
}
