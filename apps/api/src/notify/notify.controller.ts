import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import type { AuthenticatedActor } from '../http/actor';
import { ActorGuard, CurrentActor } from '../http/actor.guard';
import { statusFor } from '../vibang/status';
import { VibangRepo } from '../vibang/vibang.repo';

const uuid = z.string().uuid();

function parse<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new BadRequestException(
      result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    );
  }
  return result.data;
}

interface MailLogRow {
  id: string;
  created_at: Date;
  sent_at: Date | null;
  status: string;
  mail_class: string;
  kind: string;
  subject: string;
  attempts: number;
  last_error: string | null;
  user_label: string;
  other_address: boolean;
  user_id: string;
}

interface InboxRow {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  case_id: string | null;
  created_at: Date;
  read_at: Date | null;
  unread_total: string | number;
}

/**
 * Thông báo trong ứng dụng của CHÍNH người đăng nhập (mọi sự kiện: hồ sơ, tài khoản, quyền...) và tùy chọn nhận thư.
 * Khác với `/office/notifications` (nhắc hạn sinh lười). Dữ liệu chỉ chứa số hồ sơ và tên nhân viên, không chứa nội dung vi bằng.
 */
@Controller('office')
@UseGuards(ActorGuard)
export class NotifyController {
  constructor(@Inject(VibangRepo) private readonly repo: VibangRepo) {}

  @Get('inbox')
  async inbox(
    @CurrentActor() a: AuthenticatedActor,
    @Query('officeId', ParseUUIDPipe) officeId: string,
    @Query('unread') unread?: string,
    @Query('limit') limit?: string,
  ) {
    const lim = parse(z.coerce.number().int().min(1).max(200), limit ?? '50');
    const rows = await this.repo.rows<InboxRow>(a.tenantId, 'of_search_app_notifications', [
      a.tenantId,
      a.userId,
      officeId,
      unread === 'true',
      lim,
    ]);
    return {
      unreadCount: rows.length > 0 ? Number(rows[0]!.unread_total) : 0,
      items: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        title: r.title,
        body: r.body,
        link: r.link,
        caseId: r.case_id,
        createdAt: r.created_at,
        readAt: r.read_at,
      })),
    };
  }

  /** Đánh dấu đã đọc một thông báo (`id`) hoặc tất cả (bỏ `id`). */
  @Post('inbox/read')
  @HttpCode(HttpStatus.OK)
  async markRead(@CurrentActor() a: AuthenticatedActor, @Body() body: unknown) {
    const b = parse(z.object({ officeId: uuid, id: uuid.optional() }).strict(), body);
    return this.run(a, 'of_app_notifications_read', [b.officeId, b.id ?? null]);
  }

  @Get('mail-prefs')
  async mailPrefs(
    @CurrentActor() a: AuthenticatedActor,
    @Query('officeId', ParseUUIDPipe) officeId: string,
  ) {
    const rows = await this.repo.rows<{ work_mail: boolean; has_email: boolean }>(
      a.tenantId,
      'of_search_mail_prefs',
      [a.tenantId, a.userId, officeId],
    );
    const r = rows[0];
    if (!r) throw new HttpException({ code: 'ROLE_LACKS_PERMISSION', label: null }, 403);
    return { workMail: r.work_mail, hasEmail: r.has_email };
  }

  @Put('mail-prefs')
  async setMailPrefs(@CurrentActor() a: AuthenticatedActor, @Body() body: unknown) {
    const b = parse(z.object({ officeId: uuid, workMail: z.boolean() }).strict(), body);
    return this.run(a, 'of_mail_prefs_set', [b.officeId, b.workMail]);
  }

  /** Nhật ký thư của văn phòng (chỉ Admin): trạng thái, số lần thử, lỗi đã bỏ địa chỉ email. Không có nội dung thư. */
  @Get('mail-log')
  async mailLog(
    @CurrentActor() a: AuthenticatedActor,
    @Query('officeId', ParseUUIDPipe) officeId: string,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
  ) {
    const st = parse(
      z.enum(['PENDING', 'SENT', 'FAILED', 'SKIPPED']).optional(),
      status || undefined,
    );
    const lim = parse(z.coerce.number().int().min(1).max(500), limit ?? '100');
    await this.requireAdmin(a, officeId);
    const [rows, stats, missing] = await Promise.all([
      this.repo.rows<MailLogRow>(a.tenantId, 'of_search_mail_log', [
        a.tenantId,
        a.userId,
        officeId,
        st ?? null,
        lim,
      ]),
      this.repo.rows<{ status: string; n: string | number }>(a.tenantId, 'of_search_mail_stats', [
        a.tenantId,
        a.userId,
        officeId,
      ]),
      this.repo.rows<{ user_id: string; label: string }>(
        a.tenantId,
        'of_search_mail_missing_email',
        [a.tenantId, a.userId, officeId],
      ),
    ]);
    return {
      stats: stats.map((r) => ({ status: r.status, count: Number(r.n) })),
      missingEmail: missing.map((r) => ({ userId: r.user_id, label: r.label })),
      items: rows.map((r) => ({
        id: r.id,
        createdAt: r.created_at,
        sentAt: r.sent_at,
        status: r.status,
        mailClass: r.mail_class,
        kind: r.kind,
        subject: r.subject,
        attempts: r.attempts,
        lastError: r.last_error,
        userId: r.user_id,
        userLabel: r.user_label,
        otherAddress: r.other_address,
      })),
    };
  }

  /** Xếp lại một thư lỗi / bị bỏ qua vào hàng đợi. */
  @Post('mail-log/retry')
  @HttpCode(HttpStatus.OK)
  async mailRetry(@CurrentActor() a: AuthenticatedActor, @Body() body: unknown) {
    const b = parse(z.object({ officeId: uuid, id: uuid }).strict(), body);
    return this.run(a, 'ad_mail_retry', [b.officeId, b.id]);
  }

  /** Người không phải Admin không có gì để xem: trả 403 thay vì danh sách rỗng gây hiểu nhầm "chưa có thư". */
  private async requireAdmin(a: AuthenticatedActor, officeId: string) {
    const rows = await this.repo.rows<{ permission: string }>(a.tenantId, 'dms_my_permissions', [
      a.tenantId,
      a.userId,
      officeId,
    ]);
    if (!rows.some((r) => r.permission === 'dms.permission.approve'))
      throw new HttpException({ code: 'ADMIN_ONLY', label: null }, HttpStatus.FORBIDDEN);
  }

  private async run(actor: AuthenticatedActor, fn: string, args: readonly unknown[]) {
    const op = await this.repo.call(actor.tenantId, fn, [actor.tenantId, actor.userId, ...args]);
    const reply = { code: op.code, label: op.label };
    if (statusFor(op) >= 400) throw new HttpException(reply, statusFor(op));
    return reply;
  }
}
