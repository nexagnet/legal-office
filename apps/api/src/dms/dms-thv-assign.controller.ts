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
 * THV phụ trách hồ sơ (văn thư tạo hộ). Quyền do hàm `dms_thv_assign*` quyết định: người tạo có quyền "gắn THV" hoặc Admin;
 * công tắc Tự động / Cấp tay theo văn phòng; Admin duyệt, chuyển, gán hàng loạt. THV chỉ được quyền hẹp trên hồ sơ được gắn.
 */
@Controller('dms')
@UseGuards(ActorGuard)
export class DmsThvAssignController {
  constructor(@Inject(VibangRepo) private readonly repo: VibangRepo) {}

  /** THV phụ trách hiện tại của một hồ sơ (đang chờ hoặc đang có quyền). null nếu chưa gắn. */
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

  /** Công tắc Tự động / Cấp tay của văn phòng; mọi thành viên đọc được. */
  @Get('thv/assign-mode')
  async mode(@CurrentActor() a: AuthenticatedActor, @Query() query: unknown) {
    const q = parse(officeQuery, query);
    const rows = await this.repo.rows<{
      mode: string;
      changed_at: string | null;
      changed_by_label: string | null;
      reason: string | null;
    }>(a.tenantId, 'dms_thv_assign_mode_get', [a.tenantId, a.userId, q.officeId]);
    const r = rows[0];
    return r
      ? {
          mode: r.mode,
          changedAt: r.changed_at,
          changedByLabel: r.changed_by_label,
          reason: r.reason,
        }
      : { mode: 'MANUAL', changedAt: null, changedByLabel: null, reason: null };
  }

  @Put('thv/assign-mode')
  setMode(@CurrentActor() a: AuthenticatedActor, @Body() body: unknown) {
    const b = parse(
      z.object({ officeId: uuid, mode: z.enum(['AUTO', 'MANUAL']), reason: note }).strict(),
      body,
    );
    return this.repo
      .call(a.tenantId, 'dms_thv_assign_mode_set', [
        a.tenantId,
        a.userId,
        b.officeId,
        b.mode,
        b.reason,
      ])
      .then(respond);
  }

  /** Hàng đợi của Admin: PENDING (chờ cấp) hoặc HISTORY (đã xử lý). */
  @Get('thv/assign-queue')
  async queue(@CurrentActor() a: AuthenticatedActor, @Query() query: unknown) {
    const q = parse(
      z
        .object({ officeId: uuid, status: z.enum(['PENDING', 'HISTORY']).default('PENDING') })
        .strict(),
      query,
    );
    const rows = await this.repo.rows(a.tenantId, 'dms_thv_assign_queue', [
      a.tenantId,
      a.userId,
      q.officeId,
      q.status,
    ]);
    return { rows };
  }

  @Post('thv/assign-decide')
  @HttpCode(HttpStatus.OK)
  decide(@CurrentActor() a: AuthenticatedActor, @Body() body: unknown) {
    const b = parse(
      z
        .object({
          ids: z.array(uuid).min(1).max(200),
          approve: z.boolean(),
          note: note.nullish(),
        })
        .strict(),
      body,
    );
    return this.repo
      .call(a.tenantId, 'dms_thv_assign_decide', [
        a.tenantId,
        a.userId,
        b.ids,
        b.approve,
        b.note ?? null,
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

  /** Bản nháp chưa có THV phụ trách, kèm gợi ý ghép theo số thẻ trong chữ cột THV. */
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

  /** Gán / chuyển một THV cho nhiều bản nháp một lần (Admin). */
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
