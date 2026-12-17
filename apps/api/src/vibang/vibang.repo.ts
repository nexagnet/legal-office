import { Inject, Injectable } from '@nestjs/common';
import { PgService } from '../db/pg.service';

/** Kết quả một hàm nghiệp vụ trong DB (kiểu `vibang_op`). Từ chối là kết quả, không phải lỗi. */
export interface Op {
  readonly ok: boolean;
  readonly code: string;
  readonly label: string | null;
}

/** Hàm DB được phép gọi qua `rows()` (hàm trả nhiều dòng). Có test quét mọi chỗ gọi `.rows(` để không sót tên. */
export const ROWS_FN_ALLOWED =
  /^of_(search|s06)_[a-z0-9_]+$|^of_list_correspondence$|^of_get_correspondence$|^of_s06_read$|^of_personnel_(for_user|unlinked)$|^of_list_signers$|^of_ledger_s0[1245]$|^vb_list_(cases|case_view|changes|thv|customers|contracts|revokes|n11|documents|registrations|contacts)$|^vb_case_(progress|misa|evidence|legal|history|plan)$|^vb_list_contract_(addenda|attachments)$|^vb_list_customer_numbers$|^vb_number_preview$|^of_mail_settings_get$|^of_login_link_enabled$|^vb_document_file$|^as_list_(transfers|assets)$|^td_list_(documents|attempts|result_notices)$|^of_people_names$|^of_avatar_(get|versions)$|^vx_list_(cases|sources|delegations)$|^vx_get_decision$|^th_list_cases$|^th_get_termination$|^dms_(activity_list|domain_pending_counts|domain_returned_counts|case_revision_list|case_history|case_extras|edit_grants_for|submission_(list|get|files_list|file_download|pending_count)|deleted_scans_list|deleted_scan_download|case_facets|book_rows_for_cases|book_rows_full|book_export_(allowed|check)|list_user_overrides|search_cases|case_facet_counts|col_values|search_content|saved_filter_list|list_thv_pending|thv_review_case|book_rows|get_case|list_cases|list_documents|list_files|file_download|list_amendments|report_summary|report_by_period|ocr_search|ocr_boxes_get|legacy_(can_import|known_hashes|batch_report|list|open|ocr_status|search)|amendment_evidence|amendment_window|list_permission_requests|list_groups|my_permissions|my_branches|branch_access_list|cases_without_branch(_count)?|audit_export_rows|number_status|ocr_status|list_thv_options|thv_assign_(for|queue|stale|unassigned|mode_get)|case_record_problems|case_book_slot|case_branch|case_next_number|ethv_(events_for_case|ticket_get|overview|batches_list|batch_(peek|switch_get|items_list|events_list)))$|^of_thv_card_(history_list|scan)$|^au_(cccd_in_use|get_cccd)$|^ad_access_log$/;

/**
 * Gọi các hàm `vibang_*` (0002/0003). Quyền (vai, chi nhánh, THV phụ trách) do DB quyết định và audit.
 * Luôn dùng `SELECT * FROM fn(...)`: `SELECT (fn(...)).*` chạy hàm một lần cho mỗi cột.
 */
@Injectable()
export class VibangRepo {
  constructor(@Inject(PgService) private readonly pg: PgService) {}

  call(tenantId: string, fn: string, args: readonly unknown[]): Promise<Op> {
    if (!/^(vibang|td|vx|th|as|of|ap|vb|ad|dms)_[a-z0-9_]+$|^au_set_cccd$/.test(fn))
      throw new Error(`unsafe function name: ${fn}`);
    const placeholders = args.map((_, i) => `$${i + 1}`).join(',');
    return this.pg.withTenant(tenantId, async (client) => {
      const { rows } = await client.query(`SELECT * FROM ${fn}(${placeholders})`, [...args]);
      return rows[0] as Op;
    });
  }

  /** Như `call` nhưng cho hàm trả nhiều dòng (tìm kiếm/đọc sổ). Quyền đọc do DB quyết định và audit. */
  rows<T = Record<string, unknown>>(
    tenantId: string,
    fn: string,
    args: readonly unknown[],
  ): Promise<T[]> {
    if (!ROWS_FN_ALLOWED.test(fn)) throw new Error(`unsafe function name: ${fn}`);
    const placeholders = args.map((_, i) => `$${i + 1}`).join(',');
    return this.pg.withTenant(tenantId, async (client) => {
      const { rows } = await client.query(`SELECT * FROM ${fn}(${placeholders})`, [...args]);
      return rows as T[];
    });
  }
}
