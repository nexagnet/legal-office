import { ForbiddenException } from '@nestjs/common';
import type { AuthenticatedActor } from '../http/actor';
import type { VibangRepo } from '../vibang/vibang.repo';

export interface ExportLogInput {
  readonly kind: 'case_list' | 'book';
  readonly officeId: string;
  /** Mã sổ: S-01, S-02, S-04, S-05, VT-DEN, VT-DI, VT-NB. */
  readonly book: string;
  readonly year?: number | null;
  readonly format: 'xlsx' | 'csv' | 'pdf' | 'docx';
  readonly rows: number;
  readonly filters?: Readonly<Record<string, string | number | boolean>>;
}

/**
 * Ghi việc xuất dữ liệu vào Lịch sử hoạt động (dms.case.export / dms.book.export). Gọi SAU khi đã dựng xong dữ liệu và TRƯỚC khi
 * trả tệp: ghi lỗi thì không trả tệp (không có bản xuất nào mà không để lại dấu vết).
 */
export async function logExport(
  repo: VibangRepo,
  a: AuthenticatedActor,
  p: ExportLogInput,
): Promise<void> {
  const op = await repo.call(a.tenantId, 'dms_export_log', [
    a.tenantId,
    a.userId,
    p.officeId,
    p.kind,
    p.book,
    p.year ?? null,
    p.format,
    p.rows,
    JSON.stringify(p.filters ?? {}),
  ]);
  if (!op.ok) throw new ForbiddenException({ code: op.code });
}

/**
 * Tên các bộ lọc đã dùng, KHÔNG kèm từ khóa tìm hay giá trị lọc theo cột (có thể chứa tên khách hàng, số giấy tờ):
 * chỉ ghi "có dùng" hoặc số lượng. Ngày, năm, trạng thái và các cờ nghiệp vụ thì ghi nguyên giá trị.
 */
export function exportFilterSummary(f: {
  year?: number;
  from?: string;
  to?: string;
  status?: string;
  branch?: string;
  creator?: string;
  scan?: string;
  thv?: readonly string[];
  open?: boolean;
  returned?: boolean;
  overdue?: boolean;
  q?: string;
  fa?: string;
  fb?: string;
  cols?: Readonly<Record<string, unknown>>;
}): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (f.year !== undefined) out.year = f.year;
  if (f.from) out.from = f.from;
  if (f.to) out.to = f.to;
  if (f.status) out.status = f.status;
  if (f.branch) out.branch = f.branch;
  if (f.creator) out.creator = f.creator;
  if (f.scan) out.scan = f.scan;
  if (f.thv?.length) out.thv = f.thv.length;
  if (f.open !== undefined) out.open = f.open;
  if (f.returned !== undefined) out.returned = f.returned;
  if (f.overdue !== undefined) out.overdue = f.overdue;
  if (f.q?.trim()) out.keyword = true;
  if (f.fa) out.fa = true;
  if (f.fb) out.fb = true;
  const cols = f.cols ? Object.keys(f.cols).length : 0;
  if (cols > 0) out.cols = cols;
  return out;
}
