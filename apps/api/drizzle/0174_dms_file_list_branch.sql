-- Quyền xem tệp của hồ sơ (chủ dự án chốt 23/12/2026):
--   * Số lượng tệp/scan: ai xem được hồ sơ cũng thấy (dms_list_documents / dms_get_case, không đổi).
--   * Tên, nội dung, trạng thái OCR: người có "Tải tệp, in" hoặc THV phụ trách thấy mọi tệp; người chỉ có quyền tải tệp lên
--     (add_document) thấy đúng những tệp do chính mình tải lên.
--   * Tìm trong nội dung scan: chỉ người có "Tải tệp, in" hoặc THV phụ trách.
-- Kèm sửa lỗi "Tài liệu (0)": 0124 tạo lại dms_list_files và thêm dms_ocr_status, 0155 thêm dms_ocr_boxes_get nhưng gọi
-- dms_case_visible không kèm chi nhánh của hồ sơ; 0161 sau đó điền NULL vào chỗ đó. Chi nhánh NULL = "hồ sơ chưa gắn chi
-- nhánh" (chỉ Admin thấy), trong khi từ 0168 văn phòng nào cũng có chi nhánh. Nay truyền c.branch_id như các hàm đọc khác.
-- Số 0173 do việc khác giữ.

-- Được mở MỘT tệp không. Chỉ dùng sau khi đã kiểm thấy được hồ sơ (dms_case_visible).
CREATE OR REPLACE FUNCTION dms_file_access(p_tenant uuid, p_actor uuid, p_office uuid, p_domain text, p_case_created_by uuid,
                                           p_case uuid, p_file_created_by uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT dms_thv_has_access(p_tenant, p_actor, p_case)
      OR dms_authorize(p_tenant, p_actor, p_office, p_domain, 'download', p_case_created_by) IS NULL
      OR (p_file_created_by = p_actor
          AND dms_authorize(p_tenant, p_actor, p_office, p_domain, 'add_document', p_case_created_by) IS NULL);
$$;

-- Cùng điều kiện, viết thành mảnh SQL trên dms_case_index (bí danh ci) cho tìm toàn văn: nối sau dms_ci_where.
CREATE OR REPLACE FUNCTION dms_ci_file_sql(p_tenant uuid, p_actor uuid, p_office uuid)
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT format(
    ' AND (ci.domain = ANY(%L::text[]) OR (ci.created_by = %L AND ci.domain = ANY(%L::text[])) OR EXISTS ('
    'SELECT 1 FROM dms_case_thv t WHERE t.tenant_id = ci.tenant_id AND t.case_id = ci.case_id AND t.thv_user_id = %L AND t.status = ''ACTIVE''))',
    ARRAY(SELECT d FROM unnest(ds.v) d WHERE dms_has_permission(p_tenant, p_actor, p_office, d || '.download.all')),
    p_actor,
    ARRAY(SELECT d FROM unnest(ds.v) d WHERE dms_has_permission(p_tenant, p_actor, p_office, d || '.download.own')),
    p_actor)
  FROM (SELECT ARRAY['vibang', 'tongdat', 'xacminh', 'tochuc', 'vtden', 'vtdi', 'vtnb'] AS v) ds;
$$;

DO $do$
DECLARE
  edits text[][] := ARRAY[
    -- 1. Truyền chi nhánh của hồ sơ.
    ARRAY['dms_list_files', 'c.created_by, NULL, c.id)', 'c.created_by, c.branch_id, c.id)'],
    ARRAY['dms_ocr_status', 'c.created_by, NULL, c.id)', 'c.created_by, c.branch_id, c.id)'],
    ARRAY['dms_ocr_boxes_get', 'c.created_by, NULL, c.id)', 'c.created_by, c.branch_id, c.id)'],
    -- 2. Chỉ trả / mở tệp mà người gọi được xem.
    ARRAY['dms_list_files', 'f.document_id = p_document AND f.deleted_at IS NULL',
          'f.document_id = p_document AND f.deleted_at IS NULL AND dms_file_access(p_tenant, p_actor, c.office_id, c.domain, c.created_by, c.id, f.created_by)'],
    ARRAY['dms_ocr_status', 'c.created_by, c.branch_id, c.id)',
          'c.created_by, c.branch_id, c.id) AND dms_file_access(p_tenant, p_actor, c.office_id, c.domain, c.created_by, c.id, f.created_by)'],
    ARRAY['dms_file_download', 'dms_thv_has_access(p_tenant, p_actor, c.id) THEN NULL',
          'dms_file_access(p_tenant, p_actor, c.office_id, c.domain, c.created_by, c.id, f.created_by) THEN NULL'],
    ARRAY['dms_ocr_boxes_get',
          E'OR (dms_authorize(p_tenant, p_actor, c.office_id, c.domain, \'download\', c.created_by) IS NOT NULL\n              AND NOT dms_thv_has_access(p_tenant, p_actor, c.id)) THEN',
          'OR NOT dms_file_access(p_tenant, p_actor, c.office_id, c.domain, c.created_by, c.id, f.created_by) THEN'],
    -- 3. Tìm trong nội dung scan chỉ trả hồ sơ mà người tìm mở được tệp.
    ARRAY['dms_search_content', 'p_creator, p_kind, NULL, NULL);',
          'p_creator, p_kind, NULL, NULL) || dms_ci_file_sql(p_tenant, p_actor, p_office);']
  ];
  i integer; r record; def text; patched text; n integer;
BEGIN
  FOR i IN 1 .. array_length(edits, 1) LOOP
    n := 0;
    FOR r IN
      SELECT p.oid FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
       WHERE ns.nspname = current_schema() AND p.proname = edits[i][1]
    LOOP
      def := pg_get_functiondef(r.oid);
      patched := replace(def, edits[i][2], edits[i][3]);
      IF patched = def THEN RAISE EXCEPTION '0174: % không có gì để vá (bước %)', edits[i][1], i; END IF;
      EXECUTE patched;
      n := n + 1;
    END LOOP;
    IF n <> 1 THEN RAISE EXCEPTION '0174: % có % hàm, cần 1', edits[i][1], n; END IF;
  END LOOP;
END $do$;
