import type { AuthenticatedActor } from '../http/actor';
import type { VibangRepo } from '../vibang/vibang.repo';

/** Yêu cầu sửa tạm thời đang mở của hồ sơ (chờ duyệt, hoặc đã duyệt còn hạn). `requested_by` để hiện avatar. */
export interface EditGrantInfo {
  readonly grant_id: string;
  readonly status: 'PENDING' | 'APPROVED';
  readonly requested_by: string;
  readonly requested_by_name: string | null;
  readonly requested_at: string;
  readonly reason: string;
  readonly expires_at: string | null;
}

interface EditGrantRow extends EditGrantInfo {
  readonly case_id: string;
}

/** Yêu cầu sửa tạm thời đang mở theo hồ sơ (một truy vấn cho cả danh sách). */
async function editGrantsOf(
  repo: VibangRepo,
  a: AuthenticatedActor,
  ids: readonly string[],
): Promise<Map<string, EditGrantInfo>> {
  const rows = await repo.rows<EditGrantRow>(a.tenantId, 'dms_edit_grants_for', [
    a.tenantId,
    a.userId,
    ids,
  ]);
  return new Map(rows.map((r) => [r.case_id, r]));
}

export interface CaseExtras {
  readonly case_id: string;
  readonly case_number: string | null;
  readonly returned: boolean;
  readonly phone: string | null;
  readonly created_by_name: string | null;
  readonly voided: boolean;
  readonly void_note: string | null;
  readonly void_reason: string | null;
}

/**
 * Gắn số hồ sơ, cờ "đã trả kết quả" và SĐT vào các dòng hồ sơ (danh sách, tìm kiếm, chi tiết) bằng MỘT truy vấn
 * `dms_case_extras`. Hàm đó dùng cùng luật hiển thị như danh sách nên dòng nào không có kết quả thì để trống, không lộ thêm gì.
 */
/** Gắn `case_number` vào dòng sổ (theo `case_id`) để cột "số, ngày" của sổ hiện số hồ sơ tự cấp. Cùng luật hiển thị như `dms_case_extras`. */
export async function mergeBookCaseNumbers<R extends { readonly case_id: string }>(
  repo: VibangRepo,
  a: AuthenticatedActor,
  rows: readonly R[],
): Promise<Array<R & { case_number: string | null; void_note: string | null }>> {
  if (rows.length === 0) return [];
  const ids = [...new Set(rows.map((r) => r.case_id))];
  const extras = await repo.rows<CaseExtras>(a.tenantId, 'dms_case_extras', [
    a.tenantId,
    a.userId,
    ids,
  ]);
  const byId = new Map(extras.map((e) => [e.case_id, e]));
  return rows.map((r) => ({
    ...r,
    case_number: byId.get(r.case_id)?.case_number ?? null,
    void_note: byId.get(r.case_id)?.void_note ?? null,
  }));
}

export async function mergeCaseExtras<R extends { readonly id: string }>(
  repo: VibangRepo,
  a: AuthenticatedActor,
  rows: readonly R[],
): Promise<
  Array<
    R & {
      case_number: string | null;
      returned: boolean;
      phone: string | null;
      created_by_name: string | null;
      voided: boolean;
      void_note: string | null;
      void_reason: string | null;
      edit_grant: EditGrantInfo | null;
    }
  >
> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [extras, grants] = await Promise.all([
    repo.rows<CaseExtras>(a.tenantId, 'dms_case_extras', [a.tenantId, a.userId, ids]),
    editGrantsOf(repo, a, ids),
  ]);
  const byId = new Map(extras.map((e) => [e.case_id, e]));
  return rows.map((r) => {
    const e = byId.get(r.id);
    return {
      ...r,
      case_number: e?.case_number ?? null,
      returned: e?.returned ?? false,
      phone: e?.phone ?? null,
      created_by_name: e?.created_by_name ?? null,
      voided: e?.voided ?? false,
      void_note: e?.void_note ?? null,
      void_reason: e?.void_reason ?? null,
      edit_grant: grants.get(r.id) ?? null,
    };
  });
}
