import { createHash } from 'node:crypto';
import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedActor } from '../http/actor';
import { ActorGuard, CurrentActor } from '../http/actor.guard';
import { VibangRepo } from '../vibang/vibang.repo';
import { mergeCaseExtras } from './dms-extras';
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

/**
 * Xuất dữ liệu hồ sơ Vi bằng đã ghi sổ theo đúng 5 ô của form "Khai báo Vi bằng" trên eTHV (đã chuẩn hóa và kiểm tra), để nhân
 * viên sao chép hoặc để tiện ích trình duyệt điền sẵn. Chỉ đọc: không ghi gì vào hồ sơ. Quyền xem do các hàm `dms_*` quyết định
 * (cùng luật hiển thị với chi tiết hồ sơ); không trả CCCD hay ngày sinh vì Legal Office không lưu.
 */
@Controller('dms')
@UseGuards(ActorGuard)
export class DmsEthvController {
  constructor(@Inject(VibangRepo) private readonly repo: VibangRepo) {}

  @Get('cases/:id/ethv-export')
  async ethvExport(@CurrentActor() a: AuthenticatedActor, @Param('id', ParseUUIDPipe) id: string) {
    const rows = await this.repo.rows<CaseRow>(a.tenantId, 'dms_get_case', [
      a.tenantId,
      a.userId,
      id,
    ]);
    if (!rows[0])
      throw new HttpException({ code: 'CASE_NOT_FOUND', label: null }, HttpStatus.NOT_FOUND);
    const [c] = await mergeCaseExtras(this.repo, a, rows);
    if (!c) throw new HttpException({ code: 'CASE_NOT_FOUND', label: null }, HttpStatus.NOT_FOUND);
    if (c.domain !== 'vibang')
      throw new HttpException(
        { code: 'ETHV_EXPORT_VIBANG_ONLY', label: null },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );

    let thv: EthvThvCard | null = null;
    if (c.thv_user_id) {
      const cards = await this.repo.rows<ThvCardRow>(a.tenantId, 'of_search_thv_cards', [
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

    const docs = await this.repo.rows<DocRow>(a.tenantId, 'dms_list_documents', [
      a.tenantId,
      a.userId,
      id,
    ]);
    const withFiles = await Promise.all(
      docs
        .filter((d) => d.scan_count > 0)
        .map(async (d) => ({
          ...d,
          files: await this.repo.rows<FileRow>(a.tenantId, 'dms_list_files', [
            a.tenantId,
            a.userId,
            d.id,
          ]),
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
      hasScan: scan !== null,
      today: new Date().toISOString().slice(0, 10),
    });

    return {
      caseId: c.id,
      officeId: c.office_id,
      ready: result.ready,
      fields: result.fields,
      issues: result.issues,
      contentLength: result.contentLength,
      noteMax: ETHV_NOTE_MAX,
      payloadSha256: ethvPayloadHash(result.fields),
      scan,
    };
  }
}
