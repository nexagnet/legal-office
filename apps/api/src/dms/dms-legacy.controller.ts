import {
  Body,
  Controller,
  Get,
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
import type { Readable } from 'node:stream';
import {
  FILE_STORE,
  isDirectTransferStore,
  isStreamTransferStore,
  StreamStoreError,
  type FileStore,
} from '../storage/file-store';
import { VibangRepo } from '../vibang/vibang.repo';
import { parse, respond, uuid } from './dms-http';
import {
  LEGACY_LOCAL_MAX_BYTES,
  LEGACY_MAX_BYTES,
  legacyObjectKey,
  legacyOcrEnabled,
  legacySearchEnabled,
} from './legacy';
import { highlightsFor } from '../ocr/boxes';
import { searchTerms, snippetAround, toTsQuery } from '../ocr/text';

const MIME = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,60}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,60}$/i;
const SHA256 = /^[0-9a-f]{64}$/;
const UPLOAD_TTL_SECONDS = 3600;
const DOWNLOAD_TTL_SECONDS = 300;

const fileBody = z
  .object({
    relPath: z
      .string()
      .min(1)
      .max(1000)
      .refine(
        (p) => !p.startsWith('/') && !p.endsWith('/') && !p.includes('\\') && !p.includes('\0'),
        'relPath',
      )
      .refine((p) => !p.split('/').some((seg) => seg === '..' || seg === ''), 'relPath'),
    size: z.number().int().min(0),
    sha256: z.string().regex(SHA256),
    mime: z.string().regex(MIME).default('application/octet-stream'),
    mtime: z.string().datetime({ offset: true }).optional(),
  })
  .strict();

interface BatchRow {
  readonly id: string;
  readonly office_id: string;
  readonly label: string;
  readonly status: 'OPEN' | 'CLOSED';
  readonly created_at: string;
  readonly closed_at: string | null;
  readonly file_count: string;
  readonly total_bytes: string;
  readonly unique_objects: string;
}

const fail = (status: HttpStatus, code: string): never => {
  throw new HttpException({ code, label: null }, status);
};

/**
 * Nhập hàng loạt TÀI LIỆU CŨ (chỉ lưu tệp + đánh dấu "tài liệu cũ", không tạo hồ sơ nghiệp vụ). Quyền do DB quyết định theo
 * Nhóm quyền (dms.legacy.import / dms.legacy.read). Tệp không đi qua API: client xin liên kết tải lên có thời hạn, tải thẳng
 * lên kho (kho tự kiểm tra sha256 và kích thước), rồi gọi `complete` để API kiểm tra tệp đã tới nơi và đăng ký bản ghi.
 * Cố ý KHÔNG có DELETE, và PUT chỉ để tạo tệp mới (kho đĩa; không ghi đè): bản ghi và tệp tài liệu cũ không xoá, không ghi đè, không sửa.
 */
@Controller('dms/legacy')
@UseGuards(ActorGuard)
export class DmsLegacyController {
  constructor(
    @Inject(VibangRepo) private readonly repo: VibangRepo,
    @Optional() @Inject(FILE_STORE) private readonly store: FileStore | null,
  ) {}

  private async batch(a: AuthenticatedActor, id: string): Promise<BatchRow> {
    const rows = await this.repo.rows<BatchRow>(a.tenantId, 'dms_legacy_batch_report', [
      a.tenantId,
      a.userId,
      id,
    ]);
    return rows[0] ?? fail(HttpStatus.NOT_FOUND, 'BATCH_NOT_FOUND');
  }

  @Post('batches')
  open(@CurrentActor() a: AuthenticatedActor, @Body() body: unknown) {
    const b = parse(
      z
        .object({
          officeId: uuid,
          label: z.string().trim().min(1).max(200),
          sourceRoot: z.string().max(300).optional(),
          // Đợt tải từ giao diện xin OCR (vào hàng đợi); worker chỉ chạy khi LEGACY_OCR_ENABLED bật, bật sau vẫn xử lý phần tồn.
          ocr: z.boolean().optional(),
        })
        .strict(),
      body,
    );
    return this.repo
      .call(a.tenantId, 'dms_legacy_batch_open', [
        a.tenantId,
        a.userId,
        b.officeId,
        b.label,
        b.sourceRoot ?? null,
        b.ocr ?? false,
      ])
      .then(respond);
  }

  /** Giao diện hỏi để biết có hiện cột trạng thái OCR (ocr) và ô tìm theo nội dung (search) hay không. Hai công tắc độc lập. */
  @Get('features')
  features() {
    return { ocr: legacyOcrEnabled(), search: legacySearchEnabled() };
  }

  @Get('batches/:id')
  async report(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    const b = await this.batch(a, id);
    return {
      id: b.id,
      officeId: b.office_id,
      label: b.label,
      status: b.status,
      createdAt: b.created_at,
      closedAt: b.closed_at,
      fileCount: Number(b.file_count),
      totalBytes: Number(b.total_bytes),
      uniqueObjects: Number(b.unique_objects),
    };
  }

  @Post('batches/:id/close')
  close(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    return this.repo
      .call(a.tenantId, 'dms_legacy_batch_close', [a.tenantId, a.userId, id])
      .then(respond);
  }

  /**
   * Bước 1 cho từng tệp. Nội dung này đã có trong văn phòng (cùng sha256) thì đăng ký ngay, KHÔNG tải lại;
   * ngược lại trả liên kết tải lên có thời hạn.
   */
  @Post('batches/:id/files/prepare')
  async prepare(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const f = parse(fileBody, body);
    const b = await this.batch(a, id);
    if (b.status !== 'OPEN') return fail(HttpStatus.CONFLICT, 'BATCH_CLOSED');
    const key = legacyObjectKey(a.tenantId, b.office_id, f.sha256);

    const known = await this.repo.rows(a.tenantId, 'dms_legacy_known_hashes', [
      a.tenantId,
      a.userId,
      b.office_id,
      [f.sha256],
    ]);
    if (known.length > 0) {
      const r = await this.register(a, id, f, key).then(respond);
      return { status: 'REGISTERED', deduplicated: true, fileId: r.label ?? null, code: r.code };
    }

    if (!this.store) return fail(HttpStatus.SERVICE_UNAVAILABLE, 'FILE_STORE_NOT_CONFIGURED');
    const direct = isDirectTransferStore(this.store);
    if (!direct && !isStreamTransferStore(this.store))
      return fail(HttpStatus.NOT_IMPLEMENTED, 'DIRECT_UPLOAD_NOT_SUPPORTED');
    if (f.size > (direct ? LEGACY_MAX_BYTES : LEGACY_LOCAL_MAX_BYTES))
      return fail(HttpStatus.PAYLOAD_TOO_LARGE, 'FILE_TOO_LARGE');
    // Khóa đã có đúng kích thước (lần nhập trước đã PUT xong nhưng chưa đăng ký): không cấp liên kết PUT nữa,
    // vì kho có Bucket Lock sẽ từ chối ghi đè (409). Client gọi thẳng `complete`.
    const existing = await this.store.head(key);
    if (existing && existing.size === f.size) return { status: 'UPLOADED', deduplicated: false };
    if (!isDirectTransferStore(this.store)) {
      // Kho đĩa: không có liên kết ký sẵn, client PUT nội dung tới chính API (cùng origin, cùng cookie phiên).
      const q = new URLSearchParams({ sha256: f.sha256, size: String(f.size) });
      return {
        status: 'UPLOAD',
        deduplicated: false,
        url: `/api/dms/legacy/batches/${id}/files/content?${q.toString()}`,
        headers: { 'content-type': 'application/octet-stream' },
        expiresAt: new Date(Date.now() + UPLOAD_TTL_SECONDS * 1000).toISOString(),
      };
    }
    const up = await this.store.presignPut(key, {
      sha256Hex: f.sha256,
      size: f.size,
      mime: f.mime,
      ttlSeconds: UPLOAD_TTL_SECONDS,
    });
    return {
      status: 'UPLOAD',
      deduplicated: false,
      url: up.url,
      headers: up.headers,
      expiresAt: up.expiresAt.toISOString(),
    };
  }

  /** Bước 2: kiểm tra tệp đã nằm trong kho với đúng kích thước rồi đăng ký bản ghi "tài liệu cũ". Gọi lại an toàn. */
  @Post('batches/:id/files/complete')
  async complete(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const f = parse(fileBody, body);
    const b = await this.batch(a, id);
    if (b.status !== 'OPEN') return fail(HttpStatus.CONFLICT, 'BATCH_CLOSED');
    if (!this.store) return fail(HttpStatus.SERVICE_UNAVAILABLE, 'FILE_STORE_NOT_CONFIGURED');
    if (!isDirectTransferStore(this.store) && !isStreamTransferStore(this.store))
      return fail(HttpStatus.NOT_IMPLEMENTED, 'DIRECT_UPLOAD_NOT_SUPPORTED');
    const key = legacyObjectKey(a.tenantId, b.office_id, f.sha256);
    const head = await this.store.head(key);
    if (!head) return fail(HttpStatus.CONFLICT, 'UPLOAD_NOT_COMPLETE');
    if (head.size !== f.size) return fail(HttpStatus.UNPROCESSABLE_ENTITY, 'UPLOAD_SIZE_MISMATCH');
    const r = await this.register(a, id, f, key).then(respond);
    return { status: 'REGISTERED', fileId: r.label ?? null, code: r.code };
  }

  /**
   * Bước 2 của kho ĐĨA (thay cho PUT tới R2): nhận nội dung tệp theo luồng, kiểm đúng kích thước và sha256 khi nhận, ghi vào khoá
   * `legacyObjectKey`. Không bao giờ ghi đè: khoá đã có thì 409. Cần quyền nhập tài liệu cũ vào đợt đang mở.
   */
  @Put('batches/:id/files/content')
  async content(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: unknown,
    @Req() req: Readable & { headers: Record<string, string | string[] | undefined> },
  ) {
    const q = parse(
      z.object({ sha256: z.string().regex(SHA256), size: z.coerce.number().int().min(0) }).strict(),
      query,
    );
    const store = this.store;
    if (!store) return fail(HttpStatus.SERVICE_UNAVAILABLE, 'FILE_STORE_NOT_CONFIGURED');
    if (isDirectTransferStore(store) || !isStreamTransferStore(store))
      return fail(HttpStatus.NOT_IMPLEMENTED, 'DIRECT_UPLOAD_NOT_SUPPORTED');
    if (q.size > LEGACY_LOCAL_MAX_BYTES)
      return fail(HttpStatus.PAYLOAD_TOO_LARGE, 'FILE_TOO_LARGE');
    const b = await this.batch(a, id);
    if (b.status !== 'OPEN') return fail(HttpStatus.CONFLICT, 'BATCH_CLOSED');
    const can = await this.repo.rows<{ ok: boolean }>(a.tenantId, 'dms_legacy_can_import', [
      a.tenantId,
      a.userId,
      id,
    ]);
    if (!can[0]?.ok) return fail(HttpStatus.FORBIDDEN, 'PERMISSION_DENIED');
    if (Number(req.headers['content-length']) !== q.size)
      return fail(HttpStatus.UNPROCESSABLE_ENTITY, 'UPLOAD_SIZE_MISMATCH');
    const key = legacyObjectKey(a.tenantId, b.office_id, q.sha256);
    try {
      await store.putStream(key, req, { sha256Hex: q.sha256, size: q.size });
    } catch (e) {
      if (!(e instanceof StreamStoreError)) throw e;
      const map = {
        EXISTS: [HttpStatus.CONFLICT, 'OBJECT_EXISTS'],
        SIZE_MISMATCH: [HttpStatus.UNPROCESSABLE_ENTITY, 'UPLOAD_SIZE_MISMATCH'],
        HASH_MISMATCH: [HttpStatus.UNPROCESSABLE_ENTITY, 'UPLOAD_HASH_MISMATCH'],
        DISK_FULL: [HttpStatus.INSUFFICIENT_STORAGE, 'STORAGE_FULL'],
      } as const;
      const [status, code] = map[e.code];
      return fail(status, code);
    }
    return { status: 'UPLOADED' };
  }

  private register(
    a: AuthenticatedActor,
    batchId: string,
    f: z.infer<typeof fileBody>,
    key: string,
  ) {
    return this.repo.call(a.tenantId, 'dms_legacy_register', [
      a.tenantId,
      a.userId,
      batchId,
      f.relPath,
      f.size,
      f.sha256,
      f.mime,
      f.mtime ?? null,
      key,
    ]);
  }

  @Get('files')
  async list(@CurrentActor() a: AuthenticatedActor, @Query() query: unknown) {
    const q = parse(
      z
        .object({
          officeId: uuid,
          prefix: z.string().max(1000).default(''),
          limit: z.coerce.number().int().min(1).max(200).default(50),
          offset: z.coerce.number().int().min(0).default(0),
        })
        .strict(),
      query,
    );
    const rows = await this.repo.rows(a.tenantId, 'dms_legacy_list', [
      a.tenantId,
      a.userId,
      q.officeId,
      q.prefix,
      q.limit,
      q.offset,
    ]);
    return { rows, limit: q.limit, offset: q.offset };
  }

  /** Trạng thái OCR của một nhóm tệp (tối đa 200 mã, cách nhau bằng dấu phẩy). OCR tắt thì trả 404 LEGACY_OCR_DISABLED. */
  @Get('ocr-status')
  async ocrStatus(@CurrentActor() a: AuthenticatedActor, @Query() query: unknown) {
    if (!legacyOcrEnabled()) return fail(HttpStatus.NOT_FOUND, 'LEGACY_OCR_DISABLED');
    const q = parse(z.object({ officeId: uuid, ids: z.string().max(8000) }).strict(), query);
    const ids = q.ids
      .split(',')
      .filter(Boolean)
      .slice(0, 200)
      .map((i) => parse(uuid, i));
    const rows = await this.repo.rows(a.tenantId, 'dms_legacy_ocr_status', [
      a.tenantId,
      a.userId,
      q.officeId,
      ids,
    ]);
    return { rows };
  }

  /** Tìm toàn văn trong nội dung OCR của tài liệu cũ. Tìm kiếm tắt thì 404 LEGACY_SEARCH_DISABLED (không trả rỗng giả). */
  @Get('search')
  async search(@CurrentActor() a: AuthenticatedActor, @Query() query: unknown) {
    if (!legacySearchEnabled()) return fail(HttpStatus.NOT_FOUND, 'LEGACY_SEARCH_DISABLED');
    const q = parse(
      z
        .object({
          officeId: uuid,
          q: z.string().max(200),
          limit: z.coerce.number().int().min(1).max(50).default(20),
          offset: z.coerce.number().int().min(0).default(0),
        })
        .strict(),
      query,
    );
    const rows = await this.repo.rows<{
      id: string;
      rel_path: string;
      file_name: string;
      size_bytes: string;
      mime: string;
      created_at: string;
      rank: number;
      page_count: number | null;
      ocr_text: string | null;
    }>(a.tenantId, 'dms_legacy_search', [
      a.tenantId,
      a.userId,
      q.officeId,
      toTsQuery(q.q),
      q.limit,
      q.offset,
    ]);
    const terms = searchTerms(q.q);
    return {
      rows: rows.map(({ ocr_text, ...r }) => ({
        ...r,
        snippet: snippetAround(ocr_text ?? '', terms),
      })),
      limit: q.limit,
      offset: q.offset,
    };
  }

  /**
   * Vị trí các chữ khớp từ khoá trong một tệp đã OCR, để trình xem tô sáng. Cùng công tắc và quyền với tìm kiếm
   * (dms.legacy.read, DB kiểm). Không có quyền hoặc chưa có khung chữ thì `indexed: false`.
   */
  @Get('files/:id/highlights')
  async highlights(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: unknown,
  ) {
    if (!legacySearchEnabled()) return fail(HttpStatus.NOT_FOUND, 'LEGACY_SEARCH_DISABLED');
    const q = parse(z.object({ q: z.string().max(200) }).strict(), query);
    const rows = await this.repo.rows<{ page: number; words: string }>(
      a.tenantId,
      'dms_ocr_boxes_get',
      [a.tenantId, a.userId, 'legacy', id],
    );
    return highlightsFor(rows, q.q);
  }

  /** Mở/tải một tệp: DB kiểm quyền xem và ghi nhật ký. Kho S3/R2 trả liên kết ngắn hạn; kho đĩa trả thẳng nội dung. */
  @Get('files/:id/download')
  async download(
    @CurrentActor() a: AuthenticatedActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: { set(headers: Record<string, string>): unknown },
  ) {
    if (!this.store) return fail(HttpStatus.SERVICE_UNAVAILABLE, 'FILE_STORE_NOT_CONFIGURED');
    const rows = await this.repo.rows<{
      ok: boolean;
      object_key: string | null;
      mime: string | null;
      file_name: string | null;
    }>(a.tenantId, 'dms_legacy_open', [a.tenantId, a.userId, id]);
    const file = rows[0];
    if (!file?.ok || !file.object_key || !file.mime || !file.file_name)
      return fail(HttpStatus.NOT_FOUND, 'FILE_NOT_FOUND');
    if (!file.object_key.startsWith(`t/${a.tenantId}/`))
      return fail(HttpStatus.NOT_FOUND, 'FILE_NOT_FOUND');
    res.set({ 'cache-control': 'private, no-store' });
    if (isDirectTransferStore(this.store)) {
      const url = await this.store.presignGet(file.object_key, {
        ttlSeconds: DOWNLOAD_TTL_SECONDS,
        fileName: file.file_name,
        mime: file.mime,
      });
      return {
        url,
        fileName: file.file_name,
        expiresAt: new Date(Date.now() + DOWNLOAD_TTL_SECONDS * 1000).toISOString(),
      };
    }
    const headers = {
      'content-type': file.mime,
      'content-disposition': `attachment; filename="${file.file_name.replace(/[^A-Za-z0-9._-]/g, '_')}"`,
    };
    if (isStreamTransferStore(this.store)) {
      // Kho đĩa: phát theo luồng, không đọc cả tệp vào RAM (API chỉ có 256MB).
      const s = await this.store.getStream(file.object_key);
      if (!s) return fail(HttpStatus.NOT_FOUND, 'FILE_NOT_FOUND');
      res.set({ ...headers, 'content-length': String(s.size) });
      return new StreamableFile(s.stream);
    }
    const bytes = await this.store.get(file.object_key);
    if (!bytes) return fail(HttpStatus.NOT_FOUND, 'FILE_NOT_FOUND');
    res.set(headers);
    return new StreamableFile(bytes);
  }
}
