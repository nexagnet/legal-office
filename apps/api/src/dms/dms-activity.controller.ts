import { Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import type { AuthenticatedActor } from '../http/actor';
import { ActorGuard, CurrentActor } from '../http/actor.guard';
import { VibangRepo } from '../vibang/vibang.repo';
import { parse, uuid } from './dms-http';

export const ACCESS_KINDS = ['login', 'password', 'other'] as const;

/** 00:00 giờ Việt Nam của ngày sau `day` (YYYY-MM-DD). */
export function nextDayStart(day: string): string {
  const d = new Date(`${day}T00:00:00+07:00`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString();
}

/**
 * Lịch sử hoạt động của DMS (Figma "Lịch sử hoạt động"): ai làm gì, lúc nào, trên hồ sơ/tài liệu/file/bản trình nào. Đọc từ
 * nhật ký chỉ-thêm-không-sửa. CHỈ ADMIN của văn phòng đọc được; người khác nhận danh sách rỗng (DB quyết định, không phải
 * controller). Chỉ đọc: không có đường ghi hay xóa nhật ký.
 */
@Controller('dms')
@UseGuards(ActorGuard)
export class DmsActivityController {
  constructor(@Inject(VibangRepo) private readonly repo: VibangRepo) {}

  @Get('activity')
  list(@CurrentActor() a: AuthenticatedActor, @Query() query: unknown) {
    const q = parse(
      z
        .object({
          officeId: uuid,
          group: z
            .enum([
              'case',
              'document',
              'file',
              'submission',
              'permission',
              'export',
              'edit',
              'legacy',
              'ethv',
            ])
            .optional(),
          q: z.string().max(200).optional(),
          limit: z.coerce.number().int().min(1).max(200).default(50),
          offset: z.coerce.number().int().min(0).default(0),
        })
        .strict(),
      query,
    );
    return this.repo
      .rows<{ total: string | number }>(a.tenantId, 'dms_activity_list', [
        a.tenantId,
        a.userId,
        q.officeId,
        q.group ?? null,
        q.q?.trim() || null,
        q.limit,
        q.offset,
      ])
      .then((rows) => ({
        rows: rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'total'))),
        total: rows[0] ? Number(rows[0].total) : 0,
      }));
  }

  /**
   * Nhật ký truy cập (đăng nhập, đăng nhập sai, khóa, đăng xuất, đặt/đổi/quên mật khẩu). Đọc từ audit_log qua hàm DB; CHỈ Admin
   * (vai ADMIN) của văn phòng, người khác nhận danh sách rỗng. Ngày tính theo giờ Việt Nam, `to` gồm cả ngày đó.
   */
  @Get('access-log')
  accessLog(@CurrentActor() a: AuthenticatedActor, @Query() query: unknown) {
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
    const q = parse(
      z
        .object({
          officeId: uuid,
          kind: z.enum(ACCESS_KINDS).optional(),
          outcome: z.enum(['allow', 'deny']).optional(),
          userId: uuid.optional(),
          from: day.optional(),
          to: day.optional(),
          q: z.string().max(200).optional(),
          limit: z.coerce.number().int().min(1).max(200).default(50),
          offset: z.coerce.number().int().min(0).default(0),
        })
        .strict(),
      query,
    );
    return this.repo
      .rows<{ total: string | number }>(a.tenantId, 'ad_access_log', [
        a.tenantId,
        a.userId,
        q.officeId,
        q.kind ?? null,
        q.outcome ?? null,
        q.userId ?? null,
        q.from ? `${q.from}T00:00:00+07:00` : null,
        q.to ? nextDayStart(q.to) : null,
        q.q?.trim() || null,
        q.limit,
        q.offset,
      ])
      .then((rows) => ({
        rows: rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'total'))),
        total: rows[0] ? Number(rows[0].total) : 0,
      }));
  }
}
