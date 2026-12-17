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

  private async run(actor: AuthenticatedActor, fn: string, args: readonly unknown[]) {
    const op = await this.repo.call(actor.tenantId, fn, [actor.tenantId, actor.userId, ...args]);
    const reply = { code: op.code, label: op.label };
    if (statusFor(op) >= 400) throw new HttpException(reply, statusFor(op));
    return reply;
  }
}
