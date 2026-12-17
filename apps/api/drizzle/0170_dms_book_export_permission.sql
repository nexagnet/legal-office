-- Sổ nghiệp vụ S-0x (S-01, S-02, S-04, S-05) và ba sổ Văn thư là để IN NỘP SỞ: nội dung sổ không được phụ thuộc quyền của người xuất
-- (chủ dự án chốt 17/12/2026). Trước đây dòng sổ lấy từ hàm chỉ trả các dòng người xuất được XEM theo quyền xem hồ sơ và chi nhánh,
-- nên người ít quyền xuất ra sổ thiếu dòng mà không hề được báo.
--
--   1) Quyền riêng mới `dms.book.export` ("Xuất sổ nghiệp vụ") trong Nhóm quyền. Ai có quyền thì xem trước và xuất (PDF, Word, CSV)
--      ĐỦ MỌI DÒNG của cả văn phòng, mọi chi nhánh, bất kể quyền xem hồ sơ. Chỉ trả các cột của sổ (khóa cột do API truyền vào),
--      KHÔNG trả nội dung khác của hồ sơ và không trả tệp, nên không lộ thêm dữ liệu. Admin mặc nhiên có.
--   2) Người KHÔNG có quyền: chỉ xem trước theo quyền xem (có cảnh báo "chưa đầy đủ, không dùng để nộp"), KHÔNG tải được PDF/Word/CSV.
--      Chặn ở máy chủ: dms_book_export_gate ghi một dòng từ chối vào nhật ký kỹ thuật.
--   3) Mặc định cấp cho: nhóm mẫu "Văn thư" (và mọi nhóm đang giữ quyền ghi ở ba sổ Văn thư), nhóm Admin hệ thống; văn phòng mới được cấp
--      sẵn qua nhóm mẫu. Thừa hành viên, thư ký không có. Admin cấp thêm cho nhóm bất kỳ ở Nhóm quyền.
--   4) Tự kiểm tra khi xuất: dms_book_export_check trả STT cuối của bộ đếm và số dòng hiện hành; API đối chiếu để báo STT bị thiếu.
--      Nhật ký xuất sổ ghi thêm "đủ dòng hay không" và số STT thiếu.
--
-- Không đổi dms_book_rows (xem trước theo quyền xem, đọc ở trang chi tiết hồ sơ). Dòng hồ sơ hủy giữa sổ vẫn hiện chữ "hủy" như cũ.
-- Tương thích ngược: thêm hàm, thêm một mã quyền, vá vài hàm cùng chữ ký. Dữ liệu giả lập.

-- ===== 1. Mã quyền mới =====
ALTER TABLE dms_group_permissions DROP CONSTRAINT dms_group_permissions_permission_check;
ALTER TABLE dms_group_permissions ADD CONSTRAINT dms_group_permissions_permission_check CHECK (
  permission ~ '^(vibang|tongdat|xacminh|tochuc|vtden|vtdi|vtnb)\.(read|draft|confirm|add_document|download|amend_request)\.(own|all)$'
  OR permission IN ('dms.permission.propose', 'dms.permission.approve', 'dms.amendment.approve', 'dms.stock.write', 'dms.legacy.import',
                    'dms.legacy.read', 'dms.audit.export', 'dms.thv.assign', 'dms.book.export')
);
ALTER TABLE dms_permission_requests DROP CONSTRAINT dms_perm_req_permission_chk;
ALTER TABLE dms_permission_requests ADD CONSTRAINT dms_perm_req_permission_chk CHECK (
  permission IS NULL
  OR permission ~ '^(vibang|tongdat|xacminh|tochuc|vtden|vtdi|vtnb)\.(read|draft|confirm|add_document|download|amend_request)\.(own|all)$'
  OR permission IN ('dms.permission.propose', 'dms.permission.approve', 'dms.amendment.approve', 'dms.stock.write', 'dms.legacy.import',
                    'dms.legacy.read', 'dms.audit.export', 'dms.thv.assign', 'dms.book.export')
);

DO $do$
DECLARE
  edits text[][] := ARRAY[
    ARRAY['dms_permission_propose', $q$'dms.audit.export', 'dms.thv.assign', 'dms.stock.write'$q$, $q$'dms.audit.export', 'dms.thv.assign', 'dms.book.export', 'dms.stock.write'$q$],
    ARRAY['dms_my_permissions', $q$'dms.audit.export', 'dms.thv.assign', 'dms.scan.delete'$q$, $q$'dms.audit.export', 'dms.thv.assign', 'dms.book.export', 'dms.scan.delete'$q$],
    ARRAY['dms_user_overridable', $q$'dms.audit.export', 'dms.thv.assign', 'dms.scan.delete'$q$, $q$'dms.audit.export', 'dms.thv.assign', 'dms.book.export', 'dms.scan.delete'$q$],
    ARRAY['dms_admin_group_ensure', $q$'dms.audit.export','dms.thv.assign'$q$, $q$'dms.audit.export','dms.thv.assign','dms.book.export'$q$],
    -- Nhóm mẫu "Văn thư" (đang giữ ba sổ Văn thư) được cấp sẵn quyền xuất sổ khi tạo văn phòng mới.
    ARRAY['dms_seed_template_groups', $q$|| ARRAY(SELECT d || '.read.all' FROM unnest(nv) d)),$q$,
          $q$|| ARRAY(SELECT d || '.read.all' FROM unnest(nv) d) || ARRAY['dms.book.export']),$q$],
    ARRAY['dms_seed_template_groups', $q$toàn văn phòng.'$q$, $q$toàn văn phòng; xuất được đủ các sổ nghiệp vụ để in nộp.'$q$],
    -- Tên và tác dụng của quyền, dùng chung cho thông báo.
    ARRAY['dms_permission_label', $q$WHEN 'dms.thv.assign' THEN 'Gắn THV phụ trách hồ sơ mình tạo'$q$,
          $q$WHEN 'dms.thv.assign' THEN 'Gắn THV phụ trách hồ sơ mình tạo'
      WHEN 'dms.book.export' THEN 'Xuất sổ nghiệp vụ'$q$],
    ARRAY['dms_permission_effect', $q$WHEN 'dms.thv.assign' THEN 'gắn THV phụ trách cho hồ sơ do chính mình tạo'$q$,
          $q$WHEN 'dms.thv.assign' THEN 'gắn THV phụ trách cho hồ sơ do chính mình tạo'
      WHEN 'dms.book.export' THEN 'xem trước và xuất (PDF, Word, Excel) đủ mọi dòng của sổ S-01, S-02, S-04, S-05 và ba sổ Văn thư của cả văn phòng để in nộp, không phụ thuộc quyền xem từng hồ sơ'$q$],
    -- Nhật ký xuất sổ ghi thêm "đủ dòng hay không" (cờ) và số STT bị thiếu (số).
    ARRAY['dms_export_log', $q$(e.key IN ('keyword', 'fa', 'fb', 'open', 'returned', 'overdue')$q$, $q$(e.key IN ('keyword', 'fa', 'fb', 'open', 'returned', 'overdue', 'complete')$q$],
    ARRAY['dms_export_log', $q$(e.key IN ('year', 'thv', 'cols')$q$, $q$(e.key IN ('year', 'thv', 'cols', 'missing', 'last_stt')$q$]
  ];
  i integer; r record; def text; patched text;
BEGIN
  FOR i IN 1 .. array_length(edits, 1) LOOP
    SELECT p.oid INTO r FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = current_schema() AND p.proname = edits[i][1];
    def := pg_get_functiondef(r.oid);
    patched := replace(def, edits[i][2], edits[i][3]);
    IF patched = def THEN RAISE EXCEPTION '0170: % không có gì để vá (%)', edits[i][1], edits[i][2]; END IF;
    EXECUTE patched;
  END LOOP;
END $do$;

-- Nhóm đang giữ ba sổ Văn thư (ghi được ở một trong ba sổ), nhóm mẫu "Văn thư" và nhóm Admin hệ thống được cấp sẵn quyền mới.
-- Nhóm Admin hệ thống bị khóa quyền trực tiếp; cho phép riêng bước bù này như các lần gieo trước.
SELECT set_config('app.admin_group_seed', '1', true);
WITH target AS (
  SELECT DISTINCT gp.tenant_id, gp.group_id FROM dms_group_permissions gp
   WHERE gp.permission ~ '^vt(den|di|nb)\.(draft|confirm)\.all$' OR gp.permission = 'dms.permission.approve'
  UNION
  SELECT g.tenant_id, g.id FROM dms_permission_groups g WHERE g.kind = 'TEMPLATE' AND g.name IN ('Văn thư', 'Văn thư (mẫu)')
), added AS (
  INSERT INTO dms_group_permissions (tenant_id, group_id, permission)
  SELECT t.tenant_id, t.group_id, 'dms.book.export' FROM target t
  ON CONFLICT DO NOTHING
  RETURNING group_id
)
UPDATE dms_permission_groups g SET version = g.version + 1 WHERE g.id IN (SELECT group_id FROM added);
SELECT set_config('app.admin_group_seed', '', true);

UPDATE dms_permission_groups
   SET description = 'Ba sổ văn thư: đến, đi, nội bộ; xem được bốn nghiệp vụ Vi bằng, Tống đạt, Xác minh THA, Tổ chức THA toàn văn phòng; xuất được đủ các sổ nghiệp vụ để in nộp.'
 WHERE kind = 'TEMPLATE' AND name IN ('Văn thư', 'Văn thư (mẫu)')
   AND description = 'Ba sổ văn thư: đến, đi, nội bộ; xem được bốn nghiệp vụ Vi bằng, Tống đạt, Xác minh THA, Tổ chức THA toàn văn phòng.';

-- ===== 2. Quyền xuất sổ: hàm đọc (không ghi nhật ký) và chốt chặn tải (ghi nhật ký khi từ chối) =====
-- Người này có quyền xuất sổ ở văn phòng không (Admin mặc nhiên có; tài khoản khóa/nghỉ việc thì không).
CREATE FUNCTION dms_book_export_allowed(p_tenant uuid, p_actor uuid, p_office uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT dms_has_permission(p_tenant, p_actor, p_office, 'dms.book.export')
$$;

-- Chốt chặn của mọi lần TẢI sổ (PDF, Word, CSV). Từ chối thì ghi dòng deny vào nhật ký kỹ thuật (audit_log).
CREATE FUNCTION dms_book_export_gate(p_tenant uuid, p_actor uuid, p_office uuid, p_book text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
BEGIN
  IF p_book IS NULL OR p_book NOT IN ('S-01', 'S-02', 'S-04', 'S-05', 'VT-DEN', 'VT-DI', 'VT-NB') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.book.export', false, 'INVALID_INPUT', p_office, NULL, p_book);
  END IF;
  IF NOT dms_has_permission(p_tenant, p_actor, p_office, 'dms.book.export') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.book.export', false, 'BOOK_EXPORT_FORBIDDEN', p_office, NULL, p_book);
  END IF;
  RETURN ROW(true, 'ALLOWED', NULL)::vibang_op;
END $$;

-- ===== 3. Dòng sổ ĐỦ của cả văn phòng, chỉ các cột của sổ =====
-- Như dms_book_rows nhưng KHÔNG lọc theo quyền xem hồ sơ/chi nhánh; thay bằng quyền xuất sổ. Chỉ trả các khóa thuộc cột của sổ
-- (p_keys do API truyền vào từ định nghĩa sổ): thuộc tính khác của hồ sơ (SĐT, ghi chú nội bộ...) không ra khỏi hàm này.
-- Kèm số hồ sơ tự cấp và chữ "hủy" (cùng nguồn với dms_case_extras) để cột số/ghi chú giống bản xem theo quyền.
CREATE FUNCTION dms_book_rows_full(p_tenant uuid, p_actor uuid, p_office uuid, p_book text, p_year integer, p_limit integer,
                                   p_offset integer, p_keys text[])
RETURNS TABLE (stt integer, case_id uuid, document_id uuid, case_title text, case_attributes jsonb,
               doc_kind text, doc_attributes jsonb, recorded_at timestamptz, case_number text, void_note text)
LANGUAGE sql STABLE AS $$
  SELECT e.stt, e.case_id, e.document_id,
         CASE WHEN 'title' = ANY (coalesce(p_keys, ARRAY[]::text[])) THEN ce.title ELSE '' END,
         (SELECT coalesce(jsonb_object_agg(k.key, k.value), '{}'::jsonb)
            FROM jsonb_each(ce.attributes) k WHERE k.key = ANY (coalesce(p_keys, ARRAY[]::text[]))),
         CASE WHEN 'loai_van_ban' = ANY (coalesce(p_keys, ARRAY[]::text[])) THEN d.kind END,
         CASE WHEN d.id IS NULL THEN NULL
              ELSE (SELECT coalesce(jsonb_object_agg(k.key, k.value), '{}'::jsonb)
                      FROM jsonb_each(dms_doc_effective_attrs(d.tenant_id, d.id)) k WHERE k.key = ANY (coalesce(p_keys, ARRAY[]::text[]))) END,
         c.recorded_at, c.case_number,
         CASE WHEN v.case_id IS NOT NULL THEN dms_void_note(c.domain) END
    FROM dms_book_entries e
    JOIN dms_case_files c ON c.id = e.case_id AND c.tenant_id = e.tenant_id
    CROSS JOIN LATERAL dms_case_effective(c.tenant_id, c.id) ce
    LEFT JOIN dms_documents d ON d.id = e.document_id AND d.tenant_id = e.tenant_id
    LEFT JOIN dms_case_voids v ON v.tenant_id = c.tenant_id AND v.case_id = c.id
   WHERE e.tenant_id = p_tenant AND e.office_id = p_office AND e.book = p_book AND e.year = p_year
     AND p_book IN ('S-01', 'S-02', 'S-04', 'S-05', 'VT-DEN', 'VT-DI', 'VT-NB')
     AND dms_has_permission(p_tenant, p_actor, p_office, 'dms.book.export')
     AND dms_book_entry_shown(e.tenant_id, e.office_id, e.book, e.year, e.stt, e.gen, e.case_id)
   ORDER BY e.stt
   LIMIT greatest(1, least(coalesce(p_limit, 500), 2000)) OFFSET greatest(0, coalesce(p_offset, 0))
$$;

-- ===== 4. Tự kiểm tra: STT cuối của bộ đếm, số dòng hiện hành và STT đầu tiên của sổ năm đó =====
-- API đối chiếu với các dòng đã lấy: STT nào trong khoảng [đầu, cuối] không có dòng thì báo là thiếu. Phần trước STT đầu tiên
-- (sổ giấy khách đã dùng trước khi lên hệ thống, số nhập ở "Số cuối sổ giấy") không tính là thiếu.
CREATE FUNCTION dms_book_export_check(p_tenant uuid, p_actor uuid, p_office uuid, p_book text, p_year integer)
RETURNS TABLE (last_stt integer, expected_rows integer, first_stt integer)
LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT k.last_value FROM dms_book_counters k
                    WHERE k.tenant_id = p_tenant AND k.office_id = p_office AND k.book = p_book AND k.year = p_year), 0)::integer,
         count(*)::integer, min(e.stt)::integer
    FROM dms_book_entries e
   WHERE e.tenant_id = p_tenant AND e.office_id = p_office AND e.book = p_book AND e.year = p_year
     AND p_book IN ('S-01', 'S-02', 'S-04', 'S-05', 'VT-DEN', 'VT-DI', 'VT-NB')
     AND dms_has_permission(p_tenant, p_actor, p_office, 'dms.book.export')
     AND dms_book_entry_shown(e.tenant_id, e.office_id, e.book, e.year, e.stt, e.gen, e.case_id)
$$;
