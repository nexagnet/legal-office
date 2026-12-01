import { randomUUID } from 'node:crypto';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Optional,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import type { AuthenticatedActor } from '../http/actor';
import { ActorGuard, CurrentActor } from '../http/actor.guard';
import { VibangRepo } from '../vibang/vibang.repo';
import { respond } from '../vibang/vibang.controller';
import { parse } from './dms-http';
import {
  ETHV_SIGNER,
  computeEthvExport,
  loadWorkingCalendar,
  signEthvTicketFor,
  type EthvComputed,
} from './dms-ethv.controller';
import { ETHV_TICKET_TTL_SECONDS, type EthvSigner } from './ethv-ticket';
import { ethvDeclareDue, vnToday } from './ethv-deadline';

/** Hạn mức an toàn của chế độ lô (giai đoạn 1: người vẫn có mặt và bấm Gửi). Đổi bằng biến môi trường, trần cứng 20 ở DB. */
export interface EthvBatchLimits {
  readonly perBatch: number;
  readonly perDay: number;
}
export function ethvBatchLimits(env: NodeJS.ProcessEnv): EthvBatchLimits {
  const num = (v: string | undefined, d: number, max: number) => {
    const n = Number.parseInt(v ?? '', 10);
    return Number.isFinite(n) && n >= 1 ? Math.min(n, max) : d;
  };
  return {
    perBatch: num(env.ETHV_BATCH_CAP, 5, 20),
    perDay: num(env.ETHV_BATCH_DAILY_CAP, 20, 200),
  };
}

const createBody = z
  .object({
    officeId: z.string().uuid(),
    caseIds: z.array(z.string().uuid()).min(1).max(20),
  })
  .strict();
const previewBody = z.object({ caseIds: z.array(z.string().uuid()).min(1).max(20) }).strict();
const controlBody = z
  .object({
    action: z.enum(['PAUSE', 'RESUME', 'STOP', 'REVIEW']),
    reason: z.string().trim().min(1).max(1000),
  })
  .strict();
const switchBody = z
  .object({ enabled: z.boolean(), reason: z.string().trim().min(1).max(1000) })
  .strict();

interface PeekRow {
  readonly status: string | null;
  readonly case_id: string | null;
  readonly seq: number | null;
  readonly total: number;
  readonly done: number;
  readonly payload_sha256: string | null;
  readonly scan_sha256: string | null;
  readonly blocker: string | null;
}
interface BatchRow {
  readonly id: string;
  readonly office_id: string;
  readonly created_by: string;
  readonly created_at: string | Date;
  readonly cap: number;
  readonly status: string;
  readonly total: number;
  readonly done: number;
  readonly needs_review: number;
  readonly enabled: boolean;
}
interface ItemRow {
  readonly seq: number;
  readonly case_id: string;
  readonly case_number: string | null;
  readonly status: string;
  readonly attempts: number;
  readonly visible: boolean;
}
interface EventRow {
  readonly id: string | number;
  readonly event: string;
  readonly case_id: string | null;
  readonly actor_id: string;
  readonly at: string | Date;
  readonly detail: Record<string, unknown>;
}
interface SwitchRow {
  readonly enabled: boolean;
  readonly actor_id: string | null;
  readonly at: string | Date | null;
  readonly reason: string | null;
}

const BATCH_STATUS_CODE: Record<string, string> = {
  STOPPED: 'ETHV_BATCH_STOPPED',
  FINISHED: 'ETHV_BATCH_FINISHED',
  SWITCHED_OFF: 'ETHV_BATCH_SWITCHED_OFF',
  PAUSED: 'ETHV_BATCH_PAUSED',
  NEEDS_REVIEW: 'ETHV_BATCH_NEEDS_REVIEW',
};

const num = (v: unknown): number => Number(v);

/**
 * Lô khai báo eTHV (mức 3, giai đoạn 1). Admin văn phòng duyệt một lần danh sách tối đa N hồ sơ vi bằng đã ghi sổ; từng hồ sơ được phát
 * phiếu lần lượt, người vẫn điền sẵn và bấm Gửi trên eTHV. Mọi quyết định (đúng hồ sơ kế tiếp, hạn mức, nội dung chưa đổi so với lúc
 * duyệt, dừng khi lệch/không rõ) nằm ở DB và API; công tắc theo văn phòng mặc định TẮT và tắt là dừng khẩn cấp.
 */
@Controller('dms')
@UseGuards(ActorGuard)
export class DmsEthvBatchController {
  private readonly limits = ethvBatchLimits(process.env);

  constructor(
    @Inject(VibangRepo) private readonly repo: VibangRepo,
    @Optional() @Inject(ETHV_SIGNER) private readonly signer: EthvSigner | null,
  ) {}

  /** Tính 5 ô, hạn và cờ quá hạn của các hồ sơ, sắp theo hạn gần nhất trước. */
  private async prepare(a: AuthenticatedActor, caseIds: readonly string[]) {
    if (new Set(caseIds).size !== caseIds.length)
      throw new HttpException(
        { code: 'INVALID_INPUT', label: null },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    const computed: EthvComputed[] = [];
    for (const id of caseIds) computed.push(await computeEthvExport(this.repo, a, id));
    const cals = new Map<string, Awaited<ReturnType<typeof loadWorkingCalendar>>>();
    for (const office of new Set(computed.map((c) => c.officeId)))
      cals.set(office, await loadWorkingCalendar(this.repo, a, office));
    const today = vnToday(new Date());
    const rows = computed.map((r) => {
      const dueDate = ethvDeclareDue(r.fields.ngayLap, cals.get(r.officeId)!);
      return { r, dueDate, overdue: dueDate !== null && today > dueDate };
    });
    return rows.sort(
      (x, y) =>
        (x.dueDate ?? '9999').localeCompare(y.dueDate ?? '9999') ||
        x.r.fields.soVibang.localeCompare(y.r.fields.soVibang),
    );
  }

  private view(p: Awaited<ReturnType<DmsEthvBatchController['prepare']>>[number]) {
    return {
      caseId: p.r.caseId,
      officeId: p.r.officeId,
      soVibang: p.r.fields.soVibang,
      ngayLap: p.r.fields.ngayLap,
      ready: p.r.ready,
      issues: p.r.issues,
      dueDate: p.dueDate,
      overdue: p.overdue,
      hasScan: p.r.scan !== null,
    };
  }

  /** Xem trước: hồ sơ nào sẵn sàng, hạn, quá hạn, có scan; thứ tự chạy dự kiến (hạn gần nhất trước). Không ghi gì. */
  @Post('ethv/batches/preview')
  @HttpCode(HttpStatus.OK)
  async preview(@CurrentActor() a: AuthenticatedActor, @Body() body: unknown) {
    const b = parse(previewBody, body);
    const items = (await this.prepare(a, b.caseIds)).map((p) => this.view(p));
    return { cap: this.limits.perBatch, perDay: this.limits.perDay, items };
  }

  /** Duyệt lô MỘT LẦN (Admin văn phòng, công tắc phải bật). Có hồ sơ chưa sẵn sàng thì không tạo gì (422 kèm lỗi từng hồ sơ). */
  @Post('ethv/batches')
  @HttpCode(HttpStatus.CREATED)
  async create(@CurrentActor() a: AuthenticatedActor, @Body() body: unknown) {
    const b = parse(createBody, body);
    if (b.caseIds.length > this.limits.perBatch)
      throw new HttpException(
        { code: 'ETHV_BATCH_TOO_LARGE', label: null, cap: this.limits.perBatch },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    const prepared = await this.prepare(a, b.caseIds);
    const bad = prepared.filter((p) => !p.r.ready);
    if (bad.length > 0)
      throw new HttpException(
        { code: 'ETHV_NOT_READY', label: null, items: bad.map((p) => this.view(p)) },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    const batchId = randomUUID();
    const op = await this.repo.call(a.tenantId, 'dms_ethv_batch_create', [
      a.tenantId,
      a.userId,
      batchId,
      b.officeId,
      prepared.map((p) => p.r.caseId),
      prepared.map((p) => p.r.payloadSha256),
      prepared.map((p) => p.r.scan?.sha256 ?? null),
      this.limits.perBatch,
    ]);
    return { ...respond(op), batchId, count: prepared.length };
  }

  @Get('ethv/batches')
  async list(@CurrentActor() a: AuthenticatedActor) {
    const rows = await this.repo.rows<BatchRow>(a.tenantId, 'dms_ethv_batches_list', [
      a.tenantId,
      a.userId,
    ]);
    return { items: rows.map((r) => this.batchView(r)) };
  }

  @Get('ethv/batches/:id')
  async detail(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    const list = await this.repo.rows<BatchRow>(a.tenantId, 'dms_ethv_batches_list', [
      a.tenantId,
      a.userId,
    ]);
    const row = list.find((r) => r.id === id);
    if (!row)
      throw new HttpException({ code: 'ETHV_BATCH_NOT_FOUND', label: null }, HttpStatus.NOT_FOUND);
    const args = [a.tenantId, a.userId, id];
    const [items, events, peek] = await Promise.all([
      this.repo.rows<ItemRow>(a.tenantId, 'dms_ethv_batch_items_list', args),
      this.repo.rows<EventRow>(a.tenantId, 'dms_ethv_batch_events_list', args),
      this.repo.rows<PeekRow>(a.tenantId, 'dms_ethv_batch_peek', args),
    ]);
    return {
      batch: this.batchView(row),
      blocker: peek[0]?.blocker ?? null,
      nextSeq: peek[0]?.seq ?? null,
      items: items.map((i) => ({
        seq: num(i.seq),
        caseId: i.case_id,
        caseNumber: i.case_number,
        status: i.status,
        attempts: num(i.attempts),
        visible: i.visible,
      })),
      events: events.map((e) => ({
        id: num(e.id),
        event: e.event,
        caseId: e.case_id,
        actorId: e.actor_id,
        at: new Date(e.at).toISOString(),
        detail: e.detail,
      })),
    };
  }

  private batchView(r: BatchRow) {
    return {
      id: r.id,
      officeId: r.office_id,
      createdBy: r.created_by,
      createdAt: new Date(r.created_at).toISOString(),
      cap: num(r.cap),
      status: r.status,
      total: num(r.total),
      done: num(r.done),
      needsReview: num(r.needs_review),
      switchOn: r.enabled,
    };
  }

  /**
   * Phát phiếu cho hồ sơ kế tiếp của lô. Chỉ khi lô RUNNING, hồ sơ trước đã xong, chưa quá hạn mức trong ngày và nội dung hiện hành
   * trùng bản đã duyệt. Phát qua cùng đường phiếu thường nên mọi kiểm tra của phiếu vẫn áp dụng. Trả phiếu để chuyển cho tiện ích.
   */
  @Post('ethv/batches/:id/next')
  @HttpCode(HttpStatus.CREATED)
  async next(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    if (!this.signer)
      throw new HttpException(
        { code: 'ETHV_SIGNING_NOT_CONFIGURED', label: null },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    const peeked = await this.repo.rows<PeekRow>(a.tenantId, 'dms_ethv_batch_peek', [
      a.tenantId,
      a.userId,
      id,
    ]);
    const pk = peeked[0];
    if (!pk)
      throw new HttpException({ code: 'ETHV_BATCH_NOT_FOUND', label: null }, HttpStatus.NOT_FOUND);
    if (!pk.case_id) {
      // Không có hồ sơ để phát: để DB trả đúng mã theo trạng thái (đã dừng, tạm dừng, cần xem lại, đang làm dở...).
      if (pk.status && pk.status !== 'RUNNING')
        throw new HttpException(
          { code: BATCH_STATUS_CODE[pk.status] ?? 'ETHV_BATCH_NEEDS_REVIEW', label: null },
          HttpStatus.CONFLICT,
        );
      throw new HttpException(
        {
          code:
            pk.blocker === 'ITEM_IN_PROGRESS'
              ? 'ETHV_BATCH_ITEM_IN_PROGRESS'
              : 'ETHV_BATCH_NEEDS_REVIEW',
          label: null,
        },
        HttpStatus.CONFLICT,
      );
    }
    const r = await computeEthvExport(this.repo, a, pk.case_id);
    if (!r.ready) {
      // Điều kiện đổi sau khi duyệt (ví dụ thẻ THV hết hạn): dừng lô chờ Admin xem, không phát phiếu.
      respond(
        await this.repo.call(a.tenantId, 'dms_ethv_batch_block', [
          a.tenantId,
          a.userId,
          id,
          pk.case_id,
          'NOT_READY',
        ]),
      );
      throw new HttpException(
        { code: 'ETHV_BATCH_NEEDS_REVIEW', label: null, issues: r.issues },
        HttpStatus.CONFLICT,
      );
    }
    const ticketId = randomUUID();
    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + ETHV_TICKET_TTL_SECONDS;
    const op = await this.repo.call(a.tenantId, 'dms_ethv_batch_issue', [
      a.tenantId,
      a.userId,
      id,
      pk.case_id,
      ticketId,
      r.payloadSha256,
      r.scan?.sha256 ?? null,
      new Date(exp * 1000).toISOString(),
      this.limits.perDay,
    ]);
    respond(op);
    return {
      batchId: id,
      caseId: pk.case_id,
      seq: num(pk.seq),
      total: num(pk.total),
      ticketId,
      ticket: signEthvTicketFor(this.signer, a, r, ticketId, iat, exp),
      expiresAt: new Date(exp * 1000).toISOString(),
    };
  }

  /** Tạm dừng, tiếp tục, dừng hẳn, hoặc xác nhận đã xem các hồ sơ cần xem lại. Chỉ Admin văn phòng, bắt buộc lý do. */
  @Post('ethv/batches/:id/control')
  @HttpCode(HttpStatus.OK)
  async control(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(controlBody, body);
    return respond(
      await this.repo.call(a.tenantId, 'dms_ethv_batch_control', [
        a.tenantId,
        a.userId,
        id,
        b.action,
        b.reason,
      ]),
    );
  }

  /** Công tắc của văn phòng (mặc định TẮT). */
  @Get('offices/:officeId/ethv-switch')
  async switchGet(
    @CurrentActor() a: AuthenticatedActor,
    @Param('officeId', ParseUUIDPipe) officeId: string,
  ) {
    const rows = await this.repo.rows<SwitchRow>(a.tenantId, 'dms_ethv_batch_switch_get', [
      a.tenantId,
      a.userId,
      officeId,
    ]);
    const r = rows[0];
    if (!r)
      throw new HttpException({ code: 'ROLE_LACKS_PERMISSION', label: null }, HttpStatus.FORBIDDEN);
    return {
      enabled: r.enabled,
      by: r.actor_id,
      at: r.at ? new Date(r.at).toISOString() : null,
      reason: r.reason,
      limits: this.limits,
    };
  }

  /** Bật/tắt chế độ lô cho văn phòng. Tắt là dừng khẩn cấp mọi lô của văn phòng. Chỉ Admin, bắt buộc lý do. */
  @Post('offices/:officeId/ethv-switch')
  @HttpCode(HttpStatus.OK)
  async switchSet(
    @CurrentActor() a: AuthenticatedActor,
    @Param('officeId', ParseUUIDPipe) officeId: string,
    @Body() body: unknown,
  ) {
    const b = parse(switchBody, body);
    return respond(
      await this.repo.call(a.tenantId, 'dms_ethv_batch_switch_set', [
        a.tenantId,
        a.userId,
        officeId,
        b.enabled,
        b.reason,
      ]),
    );
  }
}
