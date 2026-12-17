import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Inject,
  Optional,
  ParseUUIDPipe,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { PgService } from '../db/pg.service';
import { FILE_STORE, type FileStore } from '../storage/file-store';
import { loadBrandRow } from './brand';

const notFound = (): never => {
  throw new HttpException({ code: 'FILE_NOT_FOUND', label: null }, HttpStatus.NOT_FOUND);
};

/**
 * Tên và logo công khai của văn phòng (KHÔNG cần đăng nhập): trang đăng nhập và thư điện tử cần hiện đúng tên/logo đã cấu hình
 * khi chưa có phiên. Chỉ trả tên hiển thị và ảnh logo; không có dữ liệu nào khác của văn phòng. Logo chỉ nhận jpeg/png/webp
 * (không SVG) và luôn trả kèm `nosniff`. Không biết mã tenant thì không tra được gì (404).
 */
@Controller('public/brand')
export class PublicBrandController {
  constructor(
    @Inject(PgService) private readonly pg: PgService,
    @Optional() @Inject(FILE_STORE) private readonly store: FileStore | null,
  ) {}

  @Get()
  async brand(@Query('tenantId', ParseUUIDPipe) tenantId: string) {
    const row = await loadBrandRow((t, fn) => this.pg.withTenant(t, fn), tenantId);
    if (!row) return notFound();
    return {
      name: row.name,
      logo:
        row.logoKey && row.logoVersion !== null
          ? { officeId: row.officeId, version: row.logoVersion }
          : null,
    };
  }

  @Get('logo')
  async logo(
    @Query('tenantId', ParseUUIDPipe) tenantId: string,
    @Query('officeId', ParseUUIDPipe) officeId: string,
    @Res({ passthrough: true }) res: { set(h: Record<string, string>): unknown },
  ) {
    const row = await loadBrandRow((t, fn) => this.pg.withTenant(t, fn), tenantId, officeId);
    if (
      !row ||
      row.officeId !== officeId ||
      !row.logoKey ||
      !row.logoMime ||
      !row.logoKey.startsWith(`t/${tenantId}/logos/${officeId}/`) ||
      !this.store
    )
      return notFound();
    const bytes = await this.store.get(row.logoKey);
    if (!bytes) return notFound();
    // Địa chỉ có tham số `v` (đổi logo thì đổi địa chỉ) nên được lưu đệm lâu, kể cả ở máy chủ ảnh của dịch vụ thư.
    res.set({
      'content-type': row.logoMime,
      'content-disposition': 'inline',
      'x-content-type-options': 'nosniff',
      'cache-control': 'public, max-age=86400',
    });
    return new StreamableFile(bytes);
  }
}
