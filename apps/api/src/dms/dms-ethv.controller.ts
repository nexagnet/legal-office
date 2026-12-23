import { createHash, randomUUID } from 'node:crypto';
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
import type { AuthenticatedActor } from '../http/actor';
import { ActorGuard, CurrentActor } from '../http/actor.guard';
import { VibangRepo } from '../vibang/vibang.repo';
import { parse, respond, uuid } from './dms-http';
import { z } from 'zod';
import { mergeCaseExtras } from './dms-extras';
import {
  ETHV_MIN_EXTENSION,
  ETHV_RECEIPT_TTL_SECONDS,
  ETHV_TICKET_TTL_SECONDS,
  type EthvSigner,
} from './ethv-ticket';
import { compareEthvObserved } from './ethv-compare';
import { isEthvOverdue } from './ethv-deadline';
import { reconcileEthv, type OverviewCase } from './ethv-reconcile';
import {
  ETHV_NOTE_MAX,
  buildEthvVibang,
  type EthvThvCard,
  type EthvVibangFields,
} from './ethv-vibang';

interface CaseRow {
  readonly id: string;
  readonly office_id: string;
  readonly domain: string;
  readonly status: string;
  readonly attributes: Record<string, unknown> | null;
  readonly thv_user_id: string | null;
}
interface DocRow {
  readonly id: string;
  readonly is_official: boolean;
  readonly scan_count: number;
  readonly created_at: string | Date;
}
interface FileRow {
  readonly id: string;
  readonly is_scan: boolean;
  readonly version: number;
  readonly sha256: string;
  readonly mime: string;
  readonly size_bytes: string | number;
}
interface ThvCardRow {
  readonly user_id: string;
  readonly full_name: string;
  readonly card_no: string;
  readonly status: string;
  readonly effective_from: string | null;
  readonly effective_to: string | null;
}

export interface EthvScan {
  readonly fileId: string;
  readonly sha256: string;
  readonly mime: string;
  readonly sizeBytes: number;
  /** Đường tải có sẵn của Legal Office (cùng phiên người dùng). */
  readonly downloadPath: string;
}

/**
 * Tệp scan để đính kèm trên eTHV: ưu tiên tài liệu chính thức (is_official), trong đó lấy tệp scan có phiên bản cao nhất
 * (mới nhất). Không có tài liệu nào có scan thì null. Hàm thuần để kiểm thử.
 */
export function pickEthvScan(
  docs: ReadonlyArray<DocRow & { readonly files: readonly FileRow[] }>,
): EthvScan | null {
  const withScan = docs
    .filter((d) => d.scan_count > 0)
    .sort((a, b) => Number(b.is_official) - Number(a.is_official));
  for (const d of withScan) {
    const scans = d.files.filter((f) => f.is_scan);
    if (scans.length === 0) continue;
    const best = scans.reduce((x, y) => (y.version > x.version ? y : x));
    return {
      fileId: best.id,
      sha256: best.sha256,
      mime: best.mime,
      sizeBytes: Number(best.size_bytes),
      downloadPath: `/dms/files/${best.id}/download`,
    };
  }
  return null;
}

/** Băm nội dung các ô sẽ điền (dùng làm dấu vết, không phải bằng chứng pháp lý). Thứ tự khóa cố định. */
export function ethvPayloadHash(f: EthvVibangFields): string {
  const canon = JSON.stringify([f.soVibang, f.ngayLap, f.thvHoTen, f.thvSoThe, f.thongTinSuKien]);
  return createHash('sha256').update(canon, 'utf8').digest('hex');
}

/** Kết quả tính 5 ô eTHV của một hồ sơ ở thời điểm hiện tại (dùng chung cho xuất, phát phiếu và về sau kiểm lại). */
export interface EthvComputed {
  readonly caseId: string;
  readonly officeId: string;
  readonly ready: boolean;
  readonly fields: EthvVibangFields;
  readonly issues: ReturnType<typeof buildEthvVibang>['issues'];
  readonly contentLength: number;
  readonly payloadSha256: string;
  readonly scan: EthvScan | null;
}

export async function computeEthvExport(
  repo: VibangRepo,
  a: AuthenticatedActor,
  id: string,
): Promise<EthvComputed> {
  const rows = await repo.rows<CaseRow>(a.tenantId, 'dms_get_case', [a.tenantId, a.userId, id]);
  if (!rows[0])
    throw new HttpException({ code: 'CASE_NOT_FOUND', label: null }, HttpStatus.NOT_FOUND);
  const [c] = await mergeCaseExtras(repo, a, rows);
  if (!c) throw new HttpException({ code: 'CASE_NOT_FOUND', label: null }, HttpStatus.NOT_FOUND);
  if (c.domain !== 'vibang')
    throw new HttpException(
      { code: 'ETHV_EXPORT_VIBANG_ONLY', label: null },
      HttpStatus.UNPROCESSABLE_ENTITY,
    );

  let thv: EthvThvCard | null = null;
  if (c.thv_user_id) {
    const cards = await repo.rows<ThvCardRow>(a.tenantId, 'of_search_thv_cards', [
      a.tenantId,
      a.userId,
      c.office_id,
    ]);
    const k = cards.find((x) => x.user_id === c.thv_user_id);
    if (k)
      thv = {
        fullName: k.full_name,
        cardNo: k.card_no,
        status: k.status,
        effectiveFrom: k.effective_from,
        effectiveTo: k.effective_to,
      };
  }

  const docs = await repo.rows<DocRow>(a.tenantId, 'dms_list_documents', [
    a.tenantId,
    a.userId,
    id,
  ]);
  const withFiles = await Promise.all(
    docs
      .filter((d) => d.scan_count > 0)
      .map(async (d) => ({
        ...d,
        files: await repo.rows<FileRow>(a.tenantId, 'dms_list_files', [a.tenantId, a.userId, d.id]),
      })),
  );
  const scan = pickEthvScan(withFiles);

  const attrs = c.attributes ?? {};
  const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
  const result = buildEthvVibang({
    status: c.status,
    voided: c.voided,
    caseNumber: c.case_number,
    dateText: str(attrs.so_ngay_vi_bang),
    content: str(attrs.noi_dung_yeu_cau),
    thv,
    // Theo số lượng, không theo danh sách tệp: người chưa có "Tải tệp, in" không nhận được danh sách (scan = null).
    hasScan: docs.some((d) => d.scan_count > 0),
    today: new Date().toISOString().slice(0, 10),
  });
  return {
    caseId: c.id,
    officeId: c.office_id,
    ready: result.ready,
    fields: result.fields,
    issues: result.issues,
    contentLength: result.contentLength,
    payloadSha256: ethvPayloadHash(result.fields),
    scan,
  };
}

interface TicketRow {
  readonly ticket_id: string;
  readonly case_id: string;
  readonly office_id: string;
  readonly actor_id: string;
  readonly payload_sha256: string;
  readonly scan_sha256: string | null;
  readonly expires_at: string | Date;
  readonly state: string | null;
}

/** Lịch làm việc của văn phòng để tính hạn 3 ngày làm việc (mặc định thứ Hai đến thứ Sáu, không ngày lễ). */
export async function loadWorkingCalendar(
  repo: VibangRepo,
  a: AuthenticatedActor,
  officeId: string,
) {
  const rows = await repo.rows<{
    kind: string;
    day: string | null;
    weekdays: number[] | null;
  }>(a.tenantId, 'of_search_calendar', [a.tenantId, a.userId, officeId]);
  return {
    workingWeekdays: rows.find((r) => r.kind === 'WEEKDAYS')?.weekdays ?? [1, 2, 3, 4, 5],
    holidays: rows
      .filter((r) => r.kind === 'HOLIDAY' && r.day !== null)
      .map((r) => r.day as string),
  };
}

/** Ký phiếu đẩy cho một hồ sơ đã tính xong 5 ô (dùng chung cho phát phiếu thường và phát phiếu theo lô). */
export function signEthvTicketFor(
  signer: EthvSigner,
  a: AuthenticatedActor,
  r: EthvComputed,
  ticketId: string,
  iat: number,
  exp: number,
): string {
  return signer.sign({
    v: 1,
    kid: signer.kid,
    tid: ticketId,
    tenant: a.tenantId,
    office: r.officeId,
    case: r.caseId,
    actor: a.userId,
    iat,
    exp,
    fields: r.fields,
    fh: r.payloadSha256,
    scan: r.scan
      ? {
          sha256: r.scan.sha256,
          size: r.scan.sizeBytes,
          mime: r.scan.mime,
          path: r.scan.downloadPath,
        }
      : null,
    minExt: ETHV_MIN_EXTENSION,
  });
}

const observedField = z.string().max(5000).nullable().optional();
const beginBody = z.object({ overdueAck: z.boolean().optional() }).strict();
const completeBody = z
  .object({
    ethvCode: z.string().trim().min(1).max(100),
    ethvStatus: z.string().trim().max(100).nullable().optional(),
    observed: z
      .object({
        soVibang: observedField,
        ngayLap: observedField,
        thvHoTen: observedField,
        thvSoThe: observedField,
        thongTinSuKien: observedField,
      })
      .strict(),
  })
  .strict();
const reconcileBody = z
  .object({
    items: z
      .array(
        z
          .object({
            soVibang: z.string().trim().min(1).max(100),
            ngayLap: z.string().trim().max(100).nullable().optional(),
            code: z.string().trim().max(100).nullable().optional(),
            status: z.string().trim().max(100).nullable().optional(),
          })
          .strict(),
      )
      .max(500),
  })
  .strict();
const reopenBody = z.object({ reason: z.string().trim().min(1).max(1000) }).strict();

export const ETHV_SIGNER = Symbol('ETHV_SIGNER');

/**
 * Dữ liệu hồ sơ Vi bằng đã ghi sổ theo đúng 5 ô của form "Khai báo Vi bằng" trên eTHV (đã chuẩn hóa và kiểm tra), để nhân viên
 * sao chép (xuất, chỉ đọc) hoặc để tiện ích trình duyệt điền sẵn (phiếu có chữ ký). Quyền xem do các hàm `dms_*` quyết định (cùng
 * luật hiển thị với chi tiết hồ sơ); không trả CCCD hay ngày sinh vì Legal Office không lưu.
 */
@Controller('dms')
@UseGuards(ActorGuard)
export class DmsEthvController {
  constructor(
    @Inject(VibangRepo) private readonly repo: VibangRepo,
    @Optional() @Inject(ETHV_SIGNER) private readonly signer: EthvSigner | null,
  ) {}

  @Get('cases/:id/ethv-export')
  async ethvExport(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    const r = await computeEthvExport(this.repo, a, id);
    return {
      caseId: r.caseId,
      officeId: r.officeId,
      ready: r.ready,
      fields: r.fields,
      issues: r.issues,
      contentLength: r.contentLength,
      noteMax: ETHV_NOTE_MAX,
      payloadSha256: r.payloadSha256,
      scan: r.scan,
    };
  }

  /** Khóa công khai để cấu hình tiện ích (chỉ khóa công khai; khóa riêng không rời server). 503 khi tính năng tắt (chưa đặt khóa ký). */
  @Get('ethv/public-keys')
  publicKeys() {
    if (!this.signer)
      throw new HttpException(
        { code: 'ETHV_SIGNING_NOT_CONFIGURED', label: null },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    return { keys: [{ kid: this.signer.kid, alg: 'Ed25519', spki: this.signer.publicKeyBase64 }] };
  }

  /**
   * Phát phiếu đẩy có chữ ký cho tiện ích. Chỉ khi hồ sơ sẵn sàng (không lỗi chặn): 422 kèm danh sách lỗi. DB kiểm quyền
   * (như tích "đã trả kết quả"), hồ sơ đã ghi sổ, chưa hủy, chưa khai báo; phiếu cũ còn mở của hồ sơ bị thay thế.
   */
  @Post('cases/:id/ethv-tickets')
  @HttpCode(HttpStatus.CREATED)
  async issueTicket(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    if (!this.signer)
      throw new HttpException(
        { code: 'ETHV_SIGNING_NOT_CONFIGURED', label: null },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    const r = await computeEthvExport(this.repo, a, id);
    if (!r.ready)
      throw new HttpException(
        { code: 'ETHV_NOT_READY', label: null, issues: r.issues },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    const ticketId = randomUUID();
    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + ETHV_TICKET_TTL_SECONDS;
    const op = await this.repo.call(a.tenantId, 'dms_ethv_ticket_issue', [
      a.tenantId,
      a.userId,
      id,
      ticketId,
      r.payloadSha256,
      r.scan?.sha256 ?? null,
      new Date(exp * 1000).toISOString(),
    ]);
    respond(op);
    const ticket = signEthvTicketFor(this.signer, a, r, ticketId, iat, exp);
    return { ticketId, ticket, expiresAt: new Date(exp * 1000).toISOString() };
  }

  /**
   * "Bắt đầu" (ngay trước khi tiện ích điền form): kiểm lại toàn bộ điều kiện nghiệp vụ theo dữ liệu hiện hành, không tin phiếu
   * đã phát trước đó. Phiếu phải còn mở, của chính người bấm, nội dung và scan chưa đổi, số không trùng, chưa khai báo. Quá hạn
   * 3 ngày làm việc không chặn cứng nhưng phải có `overdueAck` và được ghi lại. Trả biên nhận có chữ ký cho tiện ích.
   */
  @Post('ethv-tickets/:ticketId/begin')
  @HttpCode(HttpStatus.OK)
  async beginTicket(
    @CurrentActor() a: AuthenticatedActor,
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
    @Body() body: unknown,
  ) {
    if (!this.signer)
      throw new HttpException(
        { code: 'ETHV_SIGNING_NOT_CONFIGURED', label: null },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    const b = parse(beginBody, body ?? {});
    const t = await this.ownTicket(a, ticketId);
    const r = await computeEthvExport(this.repo, a, t.case_id);
    if (!r.ready)
      throw new HttpException(
        { code: 'ETHV_NOT_READY', label: null, issues: r.issues },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    const cal = await loadWorkingCalendar(this.repo, a, r.officeId);
    const overdue = isEthvOverdue(r.fields.ngayLap, new Date(), cal);
    const op = await this.repo.call(a.tenantId, 'dms_ethv_ticket_begin', [
      a.tenantId,
      a.userId,
      ticketId,
      r.payloadSha256,
      r.scan?.sha256 ?? null,
      overdue,
      b.overdueAck === true,
    ]);
    respond(op);
    const at = Math.floor(Date.now() / 1000);
    const receipt = this.signer.signReceipt({
      v: 1,
      kid: this.signer.kid,
      tid: ticketId,
      case: t.case_id,
      actor: a.userId,
      fh: r.payloadSha256,
      at,
      exp: at + ETHV_RECEIPT_TTL_SECONDS,
    });
    return {
      receipt,
      overdue,
      expiresAt: new Date((at + ETHV_RECEIPT_TTL_SECONDS) * 1000).toISOString(),
    };
  }

  /**
   * Hoàn tất sau khi gửi: tiện ích báo mã khai báo/trạng thái và giá trị đọc lại từ eTHV. Server so với 5 ô hiện hành của hồ
   * sơ rồi ghi sự kiện (khớp hoặc lệch, chỉ lưu tên ô lệch). Ô không đọc lại được không tính là khớp.
   */
  @Post('ethv-tickets/:ticketId/complete')
  @HttpCode(HttpStatus.OK)
  async completeTicket(
    @CurrentActor() a: AuthenticatedActor,
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
    @Body() body: unknown,
  ) {
    const b = parse(completeBody, body);
    const t = await this.ownTicket(a, ticketId);
    const r = await computeEthvExport(this.repo, a, t.case_id);
    const cmp = compareEthvObserved(r.fields, b.observed);
    const contentChanged = r.payloadSha256 !== t.payload_sha256;
    const match = cmp.match && !contentChanged;
    const op = await this.repo.call(a.tenantId, 'dms_ethv_ticket_complete', [
      a.tenantId,
      a.userId,
      ticketId,
      b.ethvCode,
      b.ethvStatus ?? null,
      match,
      JSON.stringify({
        mismatch: cmp.mismatch,
        unobserved: cmp.unobserved,
        contentChanged,
      }),
    ]);
    const reply = respond(op);
    return { ...reply, match, mismatch: cmp.mismatch, unobserved: cmp.unobserved, contentChanged };
  }

  /** Mở lại hồ sơ đã khai báo để khai báo lần nữa. Chỉ Admin văn phòng, bắt buộc có lý do; không xóa gì. */
  @Post('cases/:id/ethv-reopen')
  @HttpCode(HttpStatus.OK)
  async reopen(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(reopenBody, body);
    const op = await this.repo.call(a.tenantId, 'dms_ethv_allow_redeclare', [
      a.tenantId,
      a.userId,
      id,
      b.reason,
    ]);
    return respond(op);
  }

  private async ownTicket(a: AuthenticatedActor, ticketId: string): Promise<TicketRow> {
    parse(uuid, ticketId);
    const rows = await this.repo.rows<TicketRow>(a.tenantId, 'dms_ethv_ticket_get', [
      a.tenantId,
      a.userId,
      ticketId,
    ]);
    if (!rows[0])
      throw new HttpException({ code: 'ETHV_TICKET_NOT_FOUND', label: null }, HttpStatus.NOT_FOUND);
    return rows[0];
  }

  /**
   * Đối chiếu hai chiều: nhận danh sách đã khai báo mà tiện ích đọc được trên eTHV, so với hồ sơ vi bằng người gọi xem được.
   * Chỉ đọc, không ghi gì. Cảnh báo "thiếu trên eTHV" chỉ đúng khi danh sách đã hiện đủ (không lọc, không phân trang).
   */
  @Post('ethv/reconcile')
  @HttpCode(HttpStatus.OK)
  async reconcile(@CurrentActor() a: AuthenticatedActor, @Body() body: unknown) {
    const b = parse(reconcileBody, body);
    const cases = await this.repo.rows<OverviewCase>(a.tenantId, 'dms_ethv_overview', [
      a.tenantId,
      a.userId,
    ]);
    const cals = new Map<string, Awaited<ReturnType<typeof loadWorkingCalendar>>>();
    for (const office of new Set(cases.map((c) => c.office_id)))
      cals.set(office, await loadWorkingCalendar(this.repo, a, office));
    const fallback = { workingWeekdays: [1, 2, 3, 4, 5], holidays: [] as string[] };
    return reconcileEthv(
      cases,
      b.items.map((i) => ({
        soVibang: i.soVibang,
        ngayLap: i.ngayLap ?? null,
        code: i.code ?? null,
        status: i.status ?? null,
      })),
      (office) => cals.get(office) ?? fallback,
      new Date(),
    );
  }

  /** Các sự kiện khai báo eTHV của một hồ sơ (mới nhất trước); người xem được hồ sơ mới thấy. */
  @Get('cases/:id/ethv-events')
  async events(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    const rows = await this.repo.rows(a.tenantId, 'dms_ethv_events_for_case', [
      a.tenantId,
      a.userId,
      id,
    ]);
    return { rows };
  }
}
