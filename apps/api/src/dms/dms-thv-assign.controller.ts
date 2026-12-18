import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import type { AuthenticatedActor } from '../http/actor';
import { ActorGuard, CurrentActor } from '../http/actor.guard';
import { VibangRepo } from '../vibang/vibang.repo';
import { parse, respond, uuid } from './dms-http';

const note = z.string().max(1000);
const officeQuery = z.object({ officeId: uuid }).strict();

/**
 * THV phụ trách hồ sơ (văn thư tạo hộ). Quyền do hàm `dms_thv_assign*` quyết định: người tạo có quyền "gắn THV" hoặc Admin.
 * Gắn xong THV có quyền hẹp ngay (không còn bước duyệt); Admin chuyển THV, gán hàng loạt.
 */
@Controller('dms')
@UseGuards(ActorGuard)
export class DmsThvAssignController {
  constructor(@Inject(VibangRepo) private readonly repo: VibangRepo) {}

  /** THV phụ trách hiện tại của một hồ sơ. null nếu chưa gắn. */
  @Get('cases/:id/thv-assignee')
  async current(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    const rows = await this.repo.rows<{
      assign_id: string;
      status: string;
      thv_user_id: string;
      thv_label: string | null;
      assigned_by_label: string | null;
      assigned_at: string;
      valid: boolean;
    }>(a.tenantId, 'dms_thv_assign_for', [a.tenantId, a.userId, [id]]);
    const r = rows[0];
    return {
      assignee: r
        ? {
            assignId: r.assign_id,
            status: r.status,
            thvUserId: r.thv_user_id,
            thvLabel: r.thv_label,
            assignedByLabel: r.assigned_by_label,
            assignedAt: r.assigned_at,
            valid: r.valid,
          }
        : null,
    };
  }

  /** Gắn / đổi / gỡ (thvUserId = null) THV phụ trách. `ack` = người chọn đã bấm đồng ý hộp xác nhận. */
  @Put('cases/:id/thv-assignee')
  assign(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(
      z
        .object({
          thvUserId: uuid.nullable(),
          ack: z.boolean().default(false),
          reason: note.optional(),
        })
        .strict(),
      body,
    );
    return this.repo
      .call(a.tenantId, 'dms_thv_assign', [
        a.tenantId,
        a.userId,
        id,
        b.thvUserId,
        b.ack,
        b.reason ?? null,
      ])
      .then(respond);
  }

  /** Hồ sơ đang gắn THV không còn hợp lệ (thẻ hết hạn, nghỉ việc, khóa): Admin chuyển sang THV khác. */
  @Get('thv/assign-stale')
  async stale(@CurrentActor() a: AuthenticatedActor, @Query() query: unknown) {
    const q = parse(officeQuery, query);
    const rows = await this.repo.rows(a.tenantId, 'dms_thv_assign_stale', [
      a.tenantId,
      a.userId,
      q.officeId,
    ]);
    return { rows };
  }

  /** Hồ sơ (nháp và đã ghi sổ) chưa có THV phụ trách, kèm tình trạng và gợi ý ghép theo số thẻ trong chữ cột THV. */
  @Get('thv/assign-unassigned')
  async unassigned(@CurrentActor() a: AuthenticatedActor, @Query() query: unknown) {
    const q = parse(officeQuery, query);
    const rows = await this.repo.rows(a.tenantId, 'dms_thv_assign_unassigned', [
      a.tenantId,
      a.userId,
      q.officeId,
    ]);
    return { rows };
  }

  /** Gán / chuyển một THV cho nhiều hồ sơ một lần (Admin). Hồ sơ đã ghi sổ cần lý do. */
  @Post('thv/assign-bulk')
  @HttpCode(HttpStatus.OK)
  bulk(@CurrentActor() a: AuthenticatedActor, @Body() body: unknown) {
    const b = parse(
      z
        .object({
          officeId: uuid,
          caseIds: z.array(uuid).min(1).max(200),
          thvUserId: uuid,
          reason: note.nullish(),
        })
        .strict(),
      body,
    );
    return this.repo
      .call(a.tenantId, 'dms_thv_assign_bulk', [
        a.tenantId,
        a.userId,
        b.officeId,
        b.caseIds,
        b.thvUserId,
        b.reason ?? null,
      ])
      .then(respond);
  }
}
