import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  StreamableFile,
} from '@nestjs/common';
import { z } from 'zod';
import type { AuthenticatedActor } from '../http/actor';
import { ActorGuard, CurrentActor } from '../http/actor.guard';
import { XLSX_MIME } from '../office/xlsx-export';
import { receiveFile, type RawBody } from '../storage/upload';
import { VibangRepo } from '../vibang/vibang.repo';
import { parse, uuid } from './dms-http';
import {
  ImportError,
  MAX_COMMIT_ROWS,
  MAX_IMPORT_BYTES,
  autoTitle,
  buildTongDatTemplate,
  checkRow,
  parseTongDatWorkbook,
} from './tongdat-import';

const commitBody = z
  .object({
    officeId: uuid,
    /** Chi nhánh của các hồ sơ. Bỏ trống: như tạo tay (một chi nhánh thì tự chọn; nhiều thì DB đòi chọn). */
    branchId: uuid.optional(),
    rows: z
      .array(
        z
          .object({
            line: z.number().int().min(1).max(1_000_000),
            title: z.string().max(500).nullish(),
            attributes: z.record(z.string(), z.string().max(2000)),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_COMMIT_ROWS),
  })
  .strict();

/** Đang đọc một tệp Excel (chỉ cho một tệp một lúc trên mỗi tiến trình API). */
let busy = false;

interface RowFailure {
  readonly line: number;
  readonly code: string;
  readonly errors: readonly string[];
}

/**
 * Nhập hồ sơ Tống đạt từ Excel. Chỉ tạo BẢN NHÁP, qua đúng hàm `dms_case_create_draft` như tạo tay nên quyền, chi nhánh và
 * nhật ký do DB quyết định cho từng hồ sơ; không có đường tắt ghi sổ. Xem trước không ghi gì.
 */
@Controller('dms/import/tongdat')
@UseGuards(ActorGuard)
export class DmsImportController {
  constructor(@Inject(VibangRepo) private readonly repo: VibangRepo) {}

  @Get('template')
  async template(@Res({ passthrough: true }) res: { set(h: Record<string, string>): unknown }) {
    res.set({
      'content-type': XLSX_MIME,
      'content-disposition': 'attachment; filename="mau-nhap-tong-dat.xlsx"',
      'cache-control': 'private, no-store',
    });
    return new StreamableFile(await buildTongDatTemplate());
  }

  /**
   * Đọc tệp .xlsx và kiểm từng dòng; không ghi gì vào DB. Chỉ người được tạo nháp Tống đạt ở văn phòng này mới được đọc tệp
   * (kiểm trước khi nhận thân yêu cầu), và chỉ xử lý một tệp một lúc: máy chủ nhỏ, một bản API.
   */
  @Post('preview')
  @HttpCode(HttpStatus.OK)
  async preview(
    @CurrentActor() a: AuthenticatedActor,
    @Query() query: unknown,
    @Headers('content-type') contentType: string | undefined,
    @Headers('content-length') contentLength: string | undefined,
    @Req() req: RawBody,
  ) {
    const q = parse(z.object({ officeId: uuid }).strict(), query);
    const perms = await this.repo.rows<{ permission: string }>(a.tenantId, 'dms_my_permissions', [
      a.tenantId,
      a.userId,
      q.officeId,
    ]);
    if (
      !perms.some(
        (p) => p.permission === 'tongdat.draft.own' || p.permission === 'tongdat.draft.all',
      )
    )
      throw new HttpException({ code: 'PERMISSION_DENIED', label: null }, HttpStatus.FORBIDDEN);
    // Nhận tệp (đã giới hạn 5 MB) trước, chỉ khóa phần đọc xlsx để một người tải chậm không chặn người khác.
    const file = await receiveFile(req, contentType, contentLength, [XLSX_MIME], MAX_IMPORT_BYTES);
    if (busy)
      throw new HttpException({ code: 'IMPORT_BUSY', label: null }, HttpStatus.TOO_MANY_REQUESTS);
    busy = true;
    try {
      return await parseTongDatWorkbook(file.bytes);
    } catch (e) {
      if (e instanceof ImportError)
        throw new HttpException({ code: e.code, label: null }, HttpStatus.UNPROCESSABLE_ENTITY);
      throw e;
    } finally {
      busy = false;
    }
  }

  /** Tạo bản nháp cho các dòng không lỗi (kiểm lại ở máy chủ). Dòng lỗi hoặc bị DB từ chối được trả riêng, không dừng cả lô. */
  @Post('commit')
  @HttpCode(HttpStatus.OK)
  async commit(@CurrentActor() a: AuthenticatedActor, @Body() body: unknown) {
    const b = parse(commitBody, body);
    const created: { line: number; id: string }[] = [];
    const failed: RowFailure[] = [];
    for (const raw of b.rows) {
      const row = checkRow(raw);
      if (!row) continue;
      if (row.errors.length > 0) {
        failed.push({ line: row.line, code: 'ROW_INVALID', errors: row.errors });
        continue;
      }
      const op = await this.repo.call(a.tenantId, 'dms_case_create_draft', [
        a.tenantId,
        a.userId,
        b.officeId,
        'tongdat',
        row.title ?? autoTitle(row.attributes, row.line),
        JSON.stringify(row.attributes),
        b.branchId ?? null,
      ]);
      if (op.ok && op.label) created.push({ line: row.line, id: op.label });
      else failed.push({ line: row.line, code: op.code, errors: [] });
    }
    return { created, failed };
  }
}
