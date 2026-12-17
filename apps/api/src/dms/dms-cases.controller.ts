import { randomUUID } from 'node:crypto';
import {
  Body,
  Controller,
  Get,
  Headers,
  ForbiddenException,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Optional,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import type { AuthenticatedActor } from '../http/actor';
import { ActorGuard, CurrentActor } from '../http/actor.guard';
import { highlightsFor } from '../ocr/boxes';
import { recordWithUpload } from '../storage/evidence';
import { FILE_STORE, type FileStore } from '../storage/file-store';
import type { RawBody } from '../storage/upload';
import { VibangRepo } from '../vibang/vibang.repo';
import { BOOK_CODES, VANTHU_CODES, bookOf, toCsv, type BookRowRaw, type BookSpec } from './books';
import {
  INCOMPLETE_PREVIEW_NOTICE,
  bookColumnKeys,
  checkBook,
  checkLogFilters,
  type BookCheckDb,
} from './book-completeness';
import { BOOK_DOCX_MIME, buildBookDocx } from './book-docx';
import { BOOK_PDF_MIME, buildBookPdf } from './book-pdf';
import { mergeBookCaseNumbers, mergeCaseExtras } from './dms-extras';
import { domain, parse, respond, uuid } from './dms-http';
import { attributePhoneCheck } from './dms-phone';
import { logExport } from './dms-export-log';

const attributes = z.record(z.string(), z.unknown());
/** Thuộc tính của hồ sơ: như `attributes` nhưng `so_dien_thoai` (nếu có) phải đúng dạng số điện thoại. */
const caseAttributes = attributes.superRefine(attributePhoneCheck());
/** Khi Admin sửa: null nghĩa là xóa khóa đó, nên cho phép null ở `so_dien_thoai`. */
const editAttributes = attributes.superRefine(attributePhoneCheck(true));
/** Cụm chủ dự án yêu cầu gõ trước khi hủy hồ sơ đã ghi sổ. */
export const VOID_CONFIRM_PHRASE = 'xac nhan xoa';

const status = z.enum(['DRAFT', 'RECORDED', 'CANCELLED']);
/** Trần số dòng của một bản PDF (một sổ cả năm ở 10-20 đơn/ngày còn xa mức này). */
const MAX_PDF_ROWS = 50_000;

/**
 * Hồ sơ DMS (4 nghiệp vụ). Quyền do hàm `dms_*` trong DB quyết định theo Nhóm quyền và ghi nhật ký; controller không
 * tự phán quyền. Cố ý KHÔNG có DELETE hồ sơ/tài liệu, và PUT chỉ có trên bản nháp. Sau khi ghi sổ chỉ ADMIN sửa được nội
 * dung (POST .../admin-edit, bắt buộc lý do, thêm một phiên bản mới chứ không ghi đè bản gốc); nhân viên chỉ tải thêm scan
 * và tích "đã trả kết quả". Tệp luôn là tệp MỚI, không ghi đè.
 */
@Controller('dms')
@UseGuards(ActorGuard)
export class DmsCasesController {
  constructor(
    @Inject(VibangRepo) private readonly repo: VibangRepo,
    @Optional() @Inject(FILE_STORE) private readonly store: FileStore | null,
  ) {}

  private run(a: AuthenticatedActor, fn: string, args: readonly unknown[]) {
    return this.repo.call(a.tenantId, fn, [a.tenantId, a.userId, ...args]).then(respond);
  }

  @Get('cases')
  list(@CurrentActor() a: AuthenticatedActor, @Query() query: unknown) {
    const q = parse(
      z
        .object({
          officeId: uuid,
          domain: domain.optional(),
          status: status.optional(),
          limit: z.coerce.number().int().min(1).max(200).default(50),
          offset: z.coerce.number().int().min(0).default(0),
        })
        .strict(),
      query,
    );
    return this.repo
      .rows<{ id: string }>(a.tenantId, 'dms_list_cases', [
        a.tenantId,
        a.userId,
        q.officeId,
        q.domain ?? null,
        q.status ?? null,
        q.limit,
        q.offset,
      ])
      .then((rows) => mergeCaseExtras(this.repo, a, rows))
      .then((rows) => ({ rows }));
  }

  /** Dữ liệu phụ cho bộ lọc danh sách: người tạo, chi nhánh, loại tài liệu của từng hồ sơ. Cùng phạm vi hiển thị với danh sách. */
  @Get('case-facets')
  facets(@CurrentActor() a: AuthenticatedActor, @Query() query: unknown) {
    const q = parse(z.object({ officeId: uuid, domain: domain.optional() }).strict(), query);
    return this.repo
      .rows(a.tenantId, 'dms_case_facets', [a.tenantId, a.userId, q.officeId, q.domain ?? null])
      .then((rows) => ({ rows }));
  }

  /** Các phiên bản của hồ sơ (bản gốc + sửa đổi đã duyệt) để so sánh trước/sau. Cùng phạm vi hiển thị với danh sách. */
  @Get('cases/:id/revisions')
  revisions(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.repo
      .rows(a.tenantId, 'dms_case_revision_list', [a.tenantId, a.userId, id])
      .then((rows) => ({ rows }));
  }

  /**
   * Lịch sử hồ sơ: ai làm gì, lúc nào, trên hồ sơ này (kể cả tài liệu, tệp và các bản trình của nó), mới nhất trước, có phân
   * trang (`limit` mặc định 100, `offset`; `total` là tổng số dòng). Ai xem được hồ sơ thì xem được lịch sử; người khác nhận
   * danh sách rỗng (DB quyết định). Chỉ đọc.
   */
  @Get('cases/:id/history')
  history(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: unknown,
  ) {
    const q = parse(
      z
        .object({
          limit: z.coerce.number().int().min(1).max(200).default(100),
          offset: z.coerce.number().int().min(0).default(0),
        })
        .strict(),
      query,
    );
    return this.repo
      .rows<{ total: string | number }>(a.tenantId, 'dms_case_history', [
        a.tenantId,
        a.userId,
        id,
        q.limit,
        q.offset,
      ])
      .then((rows) => ({
        rows: rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'total'))),
        total: rows[0] ? Number(rows[0].total) : 0,
      }));
  }

  /** Định nghĩa các sổ (tiêu đề + cột đúng mẫu) để giao diện dựng form nhập và bản xem trước. */
  @Get('books')
  books() {
    return {
      books: BOOK_CODES.map((c) => bookOf(c)),
      vanthu: VANTHU_CODES.map((c) => bookOf(c)),
    };
  }

  /**
   * Dòng sổ của một văn phòng/năm.
   *  - `format=json` (mặc định): các dòng người gọi được XEM theo quyền xem hồ sơ (dùng cho trang chi tiết hồ sơ), không phải bản xuất.
   *  - `format=pdf&preview=1`: bản xem trước. Có quyền "Xuất sổ nghiệp vụ" thì ĐỦ mọi dòng của văn phòng (không ghi nhật ký xuất);
   *    không có quyền thì chỉ các dòng được xem, kèm cảnh báo "chưa đầy đủ, không dùng để nộp" in trên mọi trang.
   *  - `format=pdf|docx|csv` (không preview): bản XUẤT để in nộp. Bắt buộc có quyền "Xuất sổ nghiệp vụ" (kiểm ở đây, không chỉ ẩn nút),
   *    luôn ĐỦ mọi dòng của năm, mọi chi nhánh; ghi nhật ký xuất kèm kết quả tự kiểm tra (đủ dòng hay không).
   */
  @Get('books/:book')
  async bookRows(
    @CurrentActor() a: AuthenticatedActor,
    @Param('book') bookCode: string,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: { set(headers: Record<string, string>): unknown },
  ) {
    const spec = bookOf(bookCode);
    if (!spec)
      throw new HttpException({ code: 'INVALID_INPUT', label: null }, HttpStatus.BAD_REQUEST);
    const q = parse(
      z
        .object({
          officeId: uuid,
          year: z.coerce.number().int().min(2000).max(2100),
          format: z.enum(['json', 'csv', 'pdf', 'docx']).default('json'),
          preview: z.enum(['1']).optional(),
          limit: z.coerce.number().int().min(1).max(2000).default(500),
          offset: z.coerce.number().int().min(0).default(0),
        })
        .strict()
        .refine((v) => v.preview === undefined || v.format === 'pdf', {
          message: 'preview chỉ dùng với format=pdf',
        }),
      query,
    );
    if (q.format === 'json') {
      const rows = await mergeBookCaseNumbers(
        this.repo,
        a,
        await this.repo.rows<BookRowRaw & { case_id: string }>(a.tenantId, 'dms_book_rows', [
          a.tenantId,
          a.userId,
          q.officeId,
          spec.code,
          q.year,
          q.limit,
          q.offset,
        ]),
      );
      return { book: spec, year: q.year, rows };
    }

    if (q.preview) {
      // Xem trước: ai cũng xem được phần mình được xem; chỉ người có quyền xuất mới thấy đủ. Không ghi nhật ký xuất.
      const allowed = await this.canExportBook(a, q.officeId);
      const [rows, officeName] = await Promise.all([
        this.allBookRows(a, q.officeId, spec, q.year, allowed),
        this.officeLegalName(a, q.officeId),
      ]);
      const file = await buildBookPdf({
        spec,
        rows,
        year: q.year,
        officeName,
        ...(allowed ? {} : { incompleteNotice: INCOMPLETE_PREVIEW_NOTICE }),
      });
      res.set({
        'content-type': BOOK_PDF_MIME,
        'cache-control': 'private, no-store',
      });
      return new StreamableFile(file);
    }

    // Xuất để in nộp: chặn ở máy chủ khi không có quyền, rồi lấy ĐỦ dòng.
    const gate = await this.repo.call(a.tenantId, 'dms_book_export_gate', [
      a.tenantId,
      a.userId,
      q.officeId,
      spec.code,
    ]);
    if (!gate.ok) throw new ForbiddenException({ code: gate.code, label: null });
    const [rows, check] = await Promise.all([
      this.allBookRows(a, q.officeId, spec, q.year, true),
      this.bookCheck(a, q.officeId, spec.code, q.year),
    ]);
    const verdict = checkBook(rows, check);
    const logIt = () =>
      logExport(this.repo, a, {
        kind: 'book',
        officeId: q.officeId,
        book: spec.code,
        year: q.year,
        format: q.format as 'pdf' | 'docx' | 'csv',
        rows: rows.length,
        filters: checkLogFilters(verdict),
      });
    if (q.format === 'pdf' || q.format === 'docx') {
      const officeName = await this.officeLegalName(a, q.officeId);
      const input = { spec, rows, year: q.year, officeName };
      const file = q.format === 'pdf' ? await buildBookPdf(input) : await buildBookDocx(input);
      await logIt();
      res.set({
        'content-type': q.format === 'pdf' ? BOOK_PDF_MIME : BOOK_DOCX_MIME,
        'content-disposition': `attachment; filename="${spec.form}-${q.year}.${q.format}"`,
        'cache-control': 'private, no-store',
      });
      return new StreamableFile(file);
    }
    await logIt();
    res.set({
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${spec.form}-${q.year}.csv"`,
      'cache-control': 'private, no-store',
    });
    return new StreamableFile(Buffer.from(toCsv(spec, rows), 'utf8'));
  }

  /**
   * Trạng thái xuất sổ để giao diện báo trước khi in: người này có quyền "Xuất sổ nghiệp vụ" không và (nếu có) sổ có đủ dòng không.
   * Không ghi nhật ký (chỉ đọc). Người không có quyền chỉ nhận `allowed: false`.
   */
  @Get('books/:book/check')
  async bookExportCheck(
    @CurrentActor() a: AuthenticatedActor,
    @Param('book') bookCode: string,
    @Query() query: unknown,
  ) {
    const spec = bookOf(bookCode);
    if (!spec)
      throw new HttpException({ code: 'INVALID_INPUT', label: null }, HttpStatus.BAD_REQUEST);
    const q = parse(
      z.object({ officeId: uuid, year: z.coerce.number().int().min(2000).max(2100) }).strict(),
      query,
    );
    if (!(await this.canExportBook(a, q.officeId))) return { allowed: false, check: null };
    const [rows, db] = await Promise.all([
      this.allBookRows(a, q.officeId, spec, q.year, true),
      this.bookCheck(a, q.officeId, spec.code, q.year),
    ]);
    return { allowed: true, check: checkBook(rows, db) };
  }

  /** Người này có quyền "Xuất sổ nghiệp vụ" ở văn phòng không (Admin mặc nhiên có). Không ghi nhật ký. */
  private async canExportBook(a: AuthenticatedActor, officeId: string): Promise<boolean> {
    const r = await this.repo.rows<{ dms_book_export_allowed: boolean }>(
      a.tenantId,
      'dms_book_export_allowed',
      [a.tenantId, a.userId, officeId],
    );
    return r[0]?.dms_book_export_allowed === true;
  }

  private async bookCheck(a: AuthenticatedActor, officeId: string, code: string, year: number) {
    const r = await this.repo.rows<BookCheckDb>(a.tenantId, 'dms_book_export_check', [
      a.tenantId,
      a.userId,
      officeId,
      code,
      year,
    ]);
    return r[0];
  }

  /**
   * Mọi dòng sổ của năm, đọc từng lô để một sổ dài không bị cắt ở giới hạn của một lần gọi.
   * `full` (có quyền xuất sổ): ĐỦ mọi dòng của văn phòng, chỉ các cột của sổ. Ngược lại: chỉ dòng người gọi được xem.
   */
  private async allBookRows(
    a: AuthenticatedActor,
    officeId: string,
    spec: BookSpec,
    year: number,
    full: boolean,
  ) {
    const batch = 2000;
    const keys = bookColumnKeys(spec);
    const out: BookRowRaw[] = [];
    for (let offset = 0; offset < MAX_PDF_ROWS; offset += batch) {
      const rows = full
        ? await this.repo.rows<BookRowRaw & { case_id: string }>(a.tenantId, 'dms_book_rows_full', [
            a.tenantId,
            a.userId,
            officeId,
            spec.code,
            year,
            batch,
            offset,
            keys,
          ])
        : await mergeBookCaseNumbers(
            this.repo,
            a,
            await this.repo.rows<BookRowRaw & { case_id: string }>(a.tenantId, 'dms_book_rows', [
              a.tenantId,
              a.userId,
              officeId,
              spec.code,
              year,
              batch,
              offset,
            ]),
          );
      out.push(...rows);
      if (rows.length < batch) return out;
    }
    throw new HttpException(
      { code: 'BOOK_TOO_LARGE', label: null },
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }

  /** Tên pháp lý của văn phòng để in ở bìa; không đọc được thì để chấm chấm như mẫu giấy. */
  private async officeLegalName(a: AuthenticatedActor, officeId: string): Promise<string | null> {
    try {
      const rows = await this.repo.rows<{ legal_name: string | null }>(
        a.tenantId,
        'of_search_office_settings',
        [a.tenantId, a.userId, officeId],
      );
      return rows[0]?.legal_name ?? null;
    } catch {
      return null;
    }
  }

  /** Báo cáo tổng hợp số liệu theo miền và năm (không phải mẫu N-09/N-10 chính thức). Chỉ phần người xem được quyền đọc. */
  @Get('report')
  async report(@CurrentActor() a: AuthenticatedActor, @Query() query: unknown) {
    const q = parse(
      z
        .object({
          officeId: uuid,
          year: z.coerce.number().int().min(2000).max(2100),
          branchId: uuid.optional(),
          half: z.enum(['1']).optional(),
        })
        .strict(),
      query,
    );
    const rows = await this.repo.rows(a.tenantId, 'dms_report_summary', [
      a.tenantId,
      a.userId,
      q.officeId,
      q.year,
      q.branchId ?? null,
      q.half === '1',
    ]);
    // Thẻ số "việc còn dở" của Tống đạt, Xác minh, Tổ chức (Figma DMS v2): domain -> số còn dở.
    // Thiếu hàm này (chưa chạy migration 0102) thì không được làm hỏng cả báo cáo.
    const pending = await this.repo
      .rows(a.tenantId, 'dms_domain_pending_counts', [a.tenantId, a.userId, q.officeId, q.year])
      .catch(() => []);
    // Thẻ số "Đã trả kết quả" (N2): domain -> số hồ sơ đã tích. Cùng cách xử lý như `pending`.
    const returned = await this.repo
      .rows(a.tenantId, 'dms_domain_returned_counts', [a.tenantId, a.userId, q.officeId, q.year])
      .catch(() => []);
    return { year: q.year, rows, pending, returned };
  }

  /** Tổng hợp số liệu theo ngày hoặc tháng ghi sổ (giờ Việt Nam) trong một khoảng ngày, theo nghiệp vụ. Chỉ phần người xem được quyền đọc. */
  @Get('report/by-period')
  async reportByPeriod(@CurrentActor() a: AuthenticatedActor, @Query() query: unknown) {
    const isoDate = z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .refine((s) => {
        const d = new Date(`${s}T00:00:00Z`);
        return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
      });
    const q = parse(
      z
        .object({
          officeId: uuid,
          from: isoDate,
          to: isoDate,
          unit: z.enum(['day', 'month']).default('day'),
          branchId: uuid.optional(),
        })
        .strict()
        .refine((v) => v.to >= v.from, { message: 'to < from' })
        .refine((v) => (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 <= 3660, {
          message: 'range too long',
        }),
      query,
    );
    const rows = await this.repo.rows(a.tenantId, 'dms_report_by_period', [
      a.tenantId,
      a.userId,
      q.officeId,
      q.from,
      q.to,
      q.unit,
      q.branchId ?? null,
    ]);
    return { from: q.from, to: q.to, unit: q.unit, rows };
  }

  @Get('cases/:id')
  async one(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    const rows = await this.repo.rows<{ id: string }>(a.tenantId, 'dms_get_case', [
      a.tenantId,
      a.userId,
      id,
    ]);
    if (!rows[0])
      throw new HttpException({ code: 'CASE_NOT_FOUND', label: null }, HttpStatus.NOT_FOUND);
    const [merged] = await mergeCaseExtras(this.repo, a, rows);
    // Vị trí trong sổ (newest | middle | noted | removed | replaced): giao diện báo trước hậu quả khi xóa và giải thích sau khi xóa.
    const slot = await this.repo.rows<{ dms_case_book_slot: string | null }>(
      a.tenantId,
      'dms_case_book_slot',
      [a.tenantId, a.userId, id],
    );
    const br = await this.repo.rows<{ branch_id: string | null; branch_name: string | null }>(
      a.tenantId,
      'dms_case_branch',
      [a.tenantId, a.userId, id],
    );
    return {
      ...merged!,
      book_slot: slot[0]?.dms_case_book_slot ?? null,
      branch_id: br[0]?.branch_id ?? null,
      branch_name: br[0]?.branch_name ?? null,
    };
  }

  @Post('cases')
  create(@CurrentActor() a: AuthenticatedActor, @Body() body: unknown) {
    const b = parse(
      z
        .object({
          officeId: uuid,
          domain,
          title: z.string().min(1).max(500),
          attributes: caseAttributes.default({}),
          /** Chi nhánh của hồ sơ. Bỏ trống: có đúng một chi nhánh được cấp thì tự chọn; nhiều thì DB đòi chọn (BRANCH_REQUIRED). */
          branchId: uuid.optional(),
        })
        .strict(),
      body,
    );
    return this.run(a, 'dms_case_create_draft', [
      b.officeId,
      b.domain,
      b.title,
      JSON.stringify(b.attributes),
      b.branchId ?? null,
    ]);
  }

  @Put('cases/:id/draft')
  updateDraft(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(
      z
        .object({ title: z.string().min(1).max(500), attributes: caseAttributes.default({}) })
        .strict(),
      body,
    );
    return this.run(a, 'dms_case_update_draft', [id, b.title, JSON.stringify(b.attributes)]);
  }

  /**
   * Tích / bỏ tích "Đã trả kết quả" (N2): chỉ là dấu hiệu nhìn, không đổi trạng thái hồ sơ, không chặn bước nào.
   * Chỉ hồ sơ đã ghi sổ; cần quyền thêm tài liệu. Mỗi lần đổi giá trị đều có nhật ký.
   */
  @Post('cases/:id/returned')
  @HttpCode(HttpStatus.OK)
  setReturned(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(z.object({ returned: z.boolean() }).strict(), body);
    return this.run(a, 'dms_case_set_returned', [id, b.returned]);
  }

  /**
   * Admin sửa hồ sơ đã ghi sổ (N5). Thuộc tính gửi lên được gộp vào giá trị hiện hành (null = xóa khóa); bắt buộc lý do.
   * Thêm một phiên bản mới, bản gốc giữ nguyên. Người khác Admin nhận 403 ADMIN_ONLY.
   */
  @Post('cases/:id/admin-edit')
  @HttpCode(HttpStatus.OK)
  adminEdit(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(
      z
        .object({
          title: z.string().min(1).max(500).optional(),
          attributes: editAttributes.optional(),
          reason: z.string().trim().min(1).max(1000),
        })
        .strict(),
      body,
    );
    return this.run(a, 'dms_case_admin_edit', [
      id,
      b.title ?? null,
      b.attributes ? JSON.stringify(b.attributes) : null,
      b.reason,
    ]);
  }

  /**
   * Quyền sửa tạm thời. Nhân viên (có quyền thêm tài liệu) xin sửa một hồ sơ đã ghi sổ, Admin duyệt hoặc từ chối; được duyệt thì
   * người xin sửa được bằng chính `.../admin-edit` trong thời hạn (cùng luật: bắt buộc lý do, thêm phiên bản mới). Quyền do DB kiểm.
   */
  @Post('cases/:id/edit-grants')
  @HttpCode(HttpStatus.OK)
  requestEditGrant(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(z.object({ reason: z.string().trim().min(1).max(1000) }).strict(), body);
    return this.run(a, 'dms_edit_grant_request', [id, b.reason]);
  }

  /** Admin duyệt (kèm số giờ, 1 đến 72) hoặc từ chối một yêu cầu sửa tạm thời. */
  @Post('edit-grants/:id/decision')
  @HttpCode(HttpStatus.OK)
  decideEditGrant(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(
      z
        .object({
          approve: z.boolean(),
          hours: z.number().int().min(1).max(72).optional(),
          note: z.string().trim().max(1000).optional(),
        })
        .strict(),
      body,
    );
    if (b.approve && b.hours === undefined)
      throw new HttpException(
        { code: 'INVALID_INPUT', label: null },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    return this.run(a, 'dms_edit_grant_decide', [id, b.approve, b.hours ?? null, b.note ?? null]);
  }

  /** Người xin rút yêu cầu đang chờ, hoặc kết thúc quyền đang có; Admin thu hồi quyền đang có. */
  @Post('edit-grants/:id/end')
  @HttpCode(HttpStatus.OK)
  endEditGrant(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.run(a, 'dms_edit_grant_end', [id]);
  }

  /** Admin sửa thuộc tính của một tài liệu đã ghi sổ. Cùng luật với `cases/:id/admin-edit`. */
  @Post('documents/:id/admin-edit')
  @HttpCode(HttpStatus.OK)
  adminEditDocument(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(
      z.object({ attributes: editAttributes, reason: z.string().trim().min(1).max(1000) }).strict(),
      body,
    );
    return this.run(a, 'dms_document_admin_edit', [id, JSON.stringify(b.attributes), b.reason]);
  }

  /** Xem trước khi ghi sổ: cột bắt buộc còn thiếu hoặc ngày không có thật (cùng luật với `dms_case_record`). */
  @Get('cases/:id/record-check')
  async recordCheck(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    const rows = await this.repo.rows<{ key: string; problem: string }>(
      a.tenantId,
      'dms_case_record_problems',
      [a.tenantId, a.userId, id],
    );
    return { problems: rows };
  }

  /**
   * Số hồ sơ dự kiến sẽ ghi sổ khi bấm "Xác nhận lưu chính thức" (không tăng bộ đếm). Chỉ là dự kiến:
   * người khác ghi sổ trước thì số đổi. `next` là null nếu hồ sơ không phải bản nháp, không xem được hoặc không có sổ.
   */
  @Get('cases/:id/next-number')
  async nextNumber(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    const rows = await this.repo.rows<{
      book: string;
      year: number;
      stt: number;
      case_number: string;
      reuse: boolean;
    }>(a.tenantId, 'dms_case_next_number', [a.tenantId, a.userId, id]);
    const r = rows[0];
    return {
      next: r
        ? { book: r.book, year: r.year, stt: r.stt, caseNumber: r.case_number, reuse: r.reuse }
        : null,
    };
  }

  /** "Xác nhận lưu chính thức": từ đây hồ sơ và tài liệu của nó bất biến. */
  @Post('cases/:id/record')
  @HttpCode(HttpStatus.OK)
  async record(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    // Thiếu cột bắt buộc hoặc ngày không có thật thì không ghi sổ (hồ sơ đã ghi sổ không sửa trực tiếp được).
    const problems = await this.repo.rows(a.tenantId, 'dms_case_record_problems', [
      a.tenantId,
      a.userId,
      id,
    ]);
    if (problems.length > 0)
      throw new HttpException(
        { code: 'REQUIRED_COLUMNS_MISSING', label: null },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    return this.run(a, 'dms_case_record', [id]);
  }

  /** "Hủy nháp": giữ lịch sử, không xoá. */
  @Post('cases/:id/cancel-draft')
  @HttpCode(HttpStatus.OK)
  cancelDraft(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(z.object({ reason: z.string().min(1).max(1000) }).strict(), body);
    return this.run(a, 'dms_case_cancel_draft', [id, b.reason]);
  }

  /**
   * Admin XÓA hồ sơ đã ghi sổ. Dữ liệu vẫn được giữ (đánh dấu "đã xóa", có lý do, nhật ký). Trong sổ: hồ sơ mới nhất thì gỡ dòng
   * và dùng lại STT; hồ sơ ở giữa thì dòng ghi "hủy" cho đến khi hồ sơ ghi sổ kế tiếp ghi chèn vào (migration 0148).
   * Phải gõ đúng cụm xác nhận (máy chủ kiểm lại, không chỉ ở giao diện).
   */
  @Post('cases/:id/void')
  @HttpCode(HttpStatus.OK)
  voidCase(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(
      z.object({ reason: z.string().min(1).max(1000), confirm: z.string().max(100) }).strict(),
      body,
    );
    if (b.confirm.trim().toLowerCase() !== VOID_CONFIRM_PHRASE)
      throw new HttpException(
        { code: 'CONFIRM_PHRASE_MISMATCH', label: null },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    return this.run(a, 'dms_case_void', [id, b.reason]);
  }

  @Get('cases/:id/documents')
  documents(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.repo
      .rows(a.tenantId, 'dms_list_documents', [a.tenantId, a.userId, id])
      .then((rows) => ({ rows }));
  }

  @Post('cases/:id/documents')
  addDocument(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(
      z
        .object({
          kind: z.string().min(1).max(100),
          title: z.string().min(1).max(500),
          isOfficial: z.boolean().default(false),
          attributes: attributes.optional(),
        })
        .strict(),
      body,
    );
    return this.run(a, 'dms_document_add', [
      id,
      b.kind,
      b.title,
      b.isOfficial,
      b.attributes ? JSON.stringify(b.attributes) : null,
    ]);
  }

  /**
   * Ô "Tài liệu khác" dùng chung cho cả 4 nghiệp vụ: trả tài liệu loại này của hồ sơ (chưa có thì tạo). Dùng được cả khi
   * hồ sơ đã ghi sổ, vì lúc đó chỉ tải thêm tệp được, không thêm tài liệu thủ công. Không vào Sổ S-01 của tống đạt.
   */
  @Post('cases/:id/other-document')
  otherDocument(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.run(a, 'dms_document_other_ensure', [id]);
  }

  @Put('documents/:id/draft')
  updateDocumentDraft(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(
      z
        .object({
          kind: z.string().min(1).max(100),
          title: z.string().min(1).max(500),
          isOfficial: z.boolean().default(false),
          attributes: attributes.optional(),
        })
        .strict(),
      body,
    );
    return this.run(a, 'dms_document_update_draft', [
      id,
      b.kind,
      b.title,
      b.isOfficial,
      b.attributes ? JSON.stringify(b.attributes) : null,
    ]);
  }

  @Get('documents/:id/files')
  files(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.repo
      .rows(a.tenantId, 'dms_list_files', [a.tenantId, a.userId, id])
      .then((rows) => ({ rows }));
  }

  /** Tiến độ OCR của vài tệp (polling nhẹ, không ghi nhật ký). Chỉ trả tệp người gọi xem được. */
  @Get('files/ocr-status')
  ocrStatus(@CurrentActor() a: AuthenticatedActor, @Query() query: unknown) {
    const q = parse(
      z
        .object({
          ids: z
            .string()
            .transform((v) => v.split(',').filter(Boolean))
            .pipe(z.array(z.string().uuid()).min(1).max(50)),
        })
        .strict(),
      query,
    );
    return this.repo
      .rows(a.tenantId, 'dms_ocr_status', [a.tenantId, a.userId, q.ids])
      .then((rows) => ({ rows }));
  }

  /** Thử lại OCR cho tệp mà OCR đã lỗi: chỉ đặt lại hàng đợi OCR, không đụng tệp/phiên bản. Cùng quyền thêm tài liệu. */
  @Post('files/:id/ocr-retry')
  @HttpCode(HttpStatus.OK)
  ocrRetry(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.run(a, 'dms_ocr_retry', [id]);
  }

  /** Tải lên một tệp MỚI (PDF/JPEG/PNG). Máy chủ tự tính hash và khoá đối tượng; không có đường ghi đè. */
  @Post('documents/:id/files')
  @HttpCode(HttpStatus.OK)
  attachFile(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: unknown,
    @Headers('content-type') contentType: string | undefined,
    @Headers('content-length') contentLength: string | undefined,
    @Req() req: RawBody,
  ) {
    const q = parse(
      z
        .object({
          label: z.string().min(1).max(200),
          isScan: z.enum(['true', 'false']).default('false'),
        })
        .strict(),
      query,
    );
    return recordWithUpload(
      this.store,
      { contentType, contentLength, body: req },
      (f) => `t/${a.tenantId}/dms/${id}/${randomUUID()}.${f.extension}`,
      (key, f) =>
        this.run(a, 'dms_file_attach', [
          id,
          q.label,
          q.isScan === 'true',
          key,
          f.sha256,
          f.mime,
          f.bytes.length,
        ]),
    );
  }

  /**
   * Vị trí các chữ khớp từ khoá trong bản scan đã OCR (phiên bản mới nhất), để trình xem tô sáng.
   * DB kiểm quyền xem hồ sơ và quyền tải như khi tải tệp; không có quyền hoặc chưa có khung chữ thì `indexed: false`.
   */
  @Get('files/:id/highlights')
  async highlights(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: unknown,
  ) {
    const q = parse(z.object({ q: z.string().max(200) }).strict(), query);
    const rows = await this.repo.rows<{ page: number; words: string }>(
      a.tenantId,
      'dms_ocr_boxes_get',
      [a.tenantId, a.userId, 'case', id],
    );
    return highlightsFor(rows, q.q);
  }

  /** Tải/xem một tệp: DB kiểm quyền tải theo Nhóm quyền và ghi nhật ký; máy chủ đọc tệp từ kho. */
  @Get('files/:id/download')
  async download(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: { set(headers: Record<string, string>): unknown },
    @Query('inline') inline?: string,
  ) {
    if (!this.store)
      throw new HttpException(
        { code: 'FILE_STORE_NOT_CONFIGURED', label: null },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    const rows = await this.repo.rows<{
      object_key: string;
      mime: string;
      label: string;
    }>(a.tenantId, 'dms_file_download', [a.tenantId, a.userId, id]);
    const file = rows[0];
    const bytes =
      file && file.object_key.startsWith(`t/${a.tenantId}/`)
        ? await this.store.get(file.object_key)
        : null;
    if (!file || !bytes)
      throw new HttpException({ code: 'FILE_NOT_FOUND', label: null }, HttpStatus.NOT_FOUND);
    // `?inline=1` cho xem trước PDF/ảnh ngay trong trang; loại khác luôn tải về.
    const previewable = inline === '1' && /^(application\/pdf|image\/(png|jpeg))$/.test(file.mime);
    res.set({
      'content-type': file.mime,
      'content-disposition': `${previewable ? 'inline' : 'attachment'}; filename="${file.label.replace(/[^A-Za-z0-9._-]/g, '_')}"`,
      'cache-control': 'private, no-store',
      ...(previewable
        ? {
            'x-content-type-options': 'nosniff',
            // Chỉ cho chính trang của mình nhúng bản xem trước (mặc định API cấm mọi khung).
            'x-frame-options': 'SAMEORIGIN',
            'content-security-policy': "frame-ancestors 'self'",
          }
        : {}),
    });
    return new StreamableFile(bytes);
  }
}
