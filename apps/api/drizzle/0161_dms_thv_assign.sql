-- Gắn thừa hành viên (THV) phụ trách hồ sơ (chủ dự án chốt 17/12/2026).
--
-- Bối cảnh: THV chỉ xem/tải hồ sơ do chính mình tạo. Nay Văn thư được phép tạo vi bằng hộ THV, nhưng THV không thấy và không
-- tải bản scan lên hồ sơ đó được. Giải pháp: người tạo CHỌN THV phụ trách (chỉ chọn trong danh sách THV có Thẻ còn hiệu lực), và
-- THV phụ trách được cấp quyền hẹp trên đúng hồ sơ đó.
--
--   * Quyền THV phụ trách (đang ACTIVE): xem hồ sơ, xem/tải tệp, thêm tài liệu và tải scan lên, sửa bản nháp. KHÔNG có: xác nhận lưu
--     chính thức, hủy nháp, sửa hồ sơ đã ghi sổ (vẫn chỉ qua quyền sửa tạm thời 0149), xóa scan, khai báo eTHV, báo cáo.
--   * Công tắc theo văn phòng (Admin): AUTO = chọn xong có quyền ngay; MANUAL (mặc định) = tạo yêu cầu "Chờ Admin cấp", Admin duyệt
--     từng cái hoặc nhiều cái, hoặc từ chối kèm lý do. Chưa duyệt vẫn lưu và ghi sổ bình thường (không chặn). Admin tự gắn thì có ngay.
--   * Một hồ sơ tối đa một THV phụ trách đang mở (chờ hoặc đang có quyền). Đổi THV thì quyền THV cũ mất ngay.
--     Người đổi: người tạo (có quyền dms.thv.assign) hoặc Admin. Bắt buộc xác nhận "THV sẽ vào tải bản scan lên" (p_ack).
--   * Bảng dms_case_thv chỉ ghi thêm / đổi trạng thái theo chiều tiến, không xóa. Mọi bước có nhật ký (dms.thv.assign*).
--   * Không đụng cột thv_user_id cũ của dms_case_files (gắn với luồng "THV xác nhận" đã bỏ) và không đổi cột sổ S-0x.
--   * Quyền riêng mới `dms.thv.assign` ("Gắn thừa hành viên phụ trách") trong Nhóm quyền; nhóm nào đang có quyền tạo nháp
--     ở một trong bốn nghiệp vụ thì được cấp sẵn. Admin mặc nhiên có.
-- Dữ liệu giả lập.

-- ===== 1. Mã quyền mới =====
ALTER TABLE dms_group_permissions DROP CONSTRAINT dms_group_permissions_permission_check;
ALTER TABLE dms_group_permissions ADD CONSTRAINT dms_group_permissions_permission_check CHECK (
  permission ~ '^(vibang|tongdat|xacminh|tochuc|vtden|vtdi|vtnb)\.(read|draft|confirm|add_document|download|amend_request)\.(own|all)$'
  OR permission IN ('dms.permission.propose', 'dms.permission.approve', 'dms.amendment.approve', 'dms.stock.write', 'dms.legacy.import',
                    'dms.legacy.read', 'dms.audit.export', 'dms.thv.assign')
);
ALTER TABLE dms_permission_requests DROP CONSTRAINT dms_perm_req_permission_chk;
ALTER TABLE dms_permission_requests ADD CONSTRAINT dms_perm_req_permission_chk CHECK (
  permission IS NULL
  OR permission ~ '^(vibang|tongdat|xacminh|tochuc|vtden|vtdi|vtnb)\.(read|draft|confirm|add_document|download|amend_request)\.(own|all)$'
  OR permission IN ('dms.permission.propose', 'dms.permission.approve', 'dms.amendment.approve', 'dms.stock.write', 'dms.legacy.import',
                    'dms.legacy.read', 'dms.audit.export', 'dms.thv.assign')
);

DO $do$
DECLARE
  edits text[][] := ARRAY[
    ARRAY['dms_permission_propose', $q$'dms.amendment.approve', 'dms.audit.export', 'dms.stock.write'$q$, $q$'dms.amendment.approve', 'dms.audit.export', 'dms.thv.assign', 'dms.stock.write'$q$],
    ARRAY['dms_my_permissions', $q$'dms.audit.export', 'dms.scan.delete'$q$, $q$'dms.audit.export', 'dms.thv.assign', 'dms.scan.delete'$q$],
    ARRAY['dms_user_overridable', $q$'dms.audit.export', 'dms.scan.delete'$q$, $q$'dms.audit.export', 'dms.thv.assign', 'dms.scan.delete'$q$],
    ARRAY['dms_admin_group_ensure', $q$'dms.legacy.read','dms.audit.export'$q$, $q$'dms.legacy.read','dms.audit.export','dms.thv.assign'$q$],
    -- Nhóm mẫu "Thừa hành viên" và "Thư ký / Trợ lý hồ sơ" (có quyền tạo nháp) được cấp sẵn quyền gắn THV khi tạo văn phòng mới.
    ARRAY['dms_seed_template_groups', $q$unnest(ARRAY['read', 'draft', 'confirm', 'add_document', 'download', 'amend_request']) a)),$q$,
          $q$unnest(ARRAY['read', 'draft', 'confirm', 'add_document', 'download', 'amend_request']) a) || ARRAY['dms.thv.assign']),$q$],
    ARRAY['dms_seed_template_groups', $q$unnest(ARRAY['read', 'draft', 'add_document', 'amend_request']) a)),$q$,
          $q$unnest(ARRAY['read', 'draft', 'add_document', 'amend_request']) a) || ARRAY['dms.thv.assign']),$q$]
  ];
  i integer; r record; def text; patched text;
BEGIN
  FOR i IN 1 .. array_length(edits, 1) LOOP
    SELECT p.oid INTO r FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = current_schema() AND p.proname = edits[i][1];
    def := pg_get_functiondef(r.oid);
    patched := replace(def, edits[i][2], edits[i][3]);
    IF patched = def THEN RAISE EXCEPTION '0161: % không có gì để vá (%)', edits[i][1], edits[i][2]; END IF;
    EXECUTE patched;
  END LOOP;
END $do$;

-- Nhóm đang có quyền tạo nháp ở một trong bốn nghiệp vụ được cấp sẵn quyền mới (Admin chỉnh lại được ở Nhóm quyền).
-- Nhóm Admin hệ thống bị khóa quyền trực tiếp; cho phép riêng bước bù này như các lần gieo trước.
SELECT set_config('app.admin_group_seed', '1', true);
INSERT INTO dms_group_permissions (tenant_id, group_id, permission)
SELECT DISTINCT gp.tenant_id, gp.group_id, 'dms.thv.assign'
  FROM dms_group_permissions gp
 WHERE gp.permission ~ '^(vibang|tongdat|xacminh|tochuc)\.draft\.(own|all)$'
ON CONFLICT DO NOTHING;
SELECT set_config('app.admin_group_seed', '', true);

-- ===== 2. THV hợp lệ: có Thẻ THV đang hiệu lực, là thành viên văn phòng, tài khoản không khóa/nghỉ việc =====
CREATE FUNCTION dms_thv_valid(p_tenant uuid, p_office uuid, p_thv uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM of_thv_cards k
      JOIN memberships m ON m.tenant_id = k.tenant_id AND m.office_id = k.office_id AND m.user_id = k.user_id
     WHERE k.tenant_id = p_tenant AND k.office_id = p_office AND k.user_id = p_thv AND k.status = 'ACTIVE'
       AND (k.effective_from IS NULL OR k.effective_from <= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)
       AND (k.effective_to IS NULL OR k.effective_to >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)
  ) AND NOT dms_user_suspended(p_tenant, p_thv)
$$;

-- Danh sách THV để chọn: CHỈ THV có Thẻ còn hiệu lực (trước đây còn gồm cả tài khoản vai THV chưa khai thẻ). Chữ ghi sổ giữ nguyên
-- "Họ tên (số thẻ: N)". Chữ ký hàm không đổi.
-- Tên các chi nhánh người này được cấp trong văn phòng (cách nhau dấu phẩy); rỗng nếu chưa được cấp chi nhánh nào.
CREATE FUNCTION dms_user_branch_names(p_tenant uuid, p_user uuid, p_office uuid) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT coalesce(string_agg(b.name, ', ' ORDER BY b.name), '')
    FROM branches b
   WHERE b.tenant_id = p_tenant AND b.office_id = p_office
     AND (EXISTS (SELECT 1 FROM dms_branch_access a
                   WHERE a.tenant_id = p_tenant AND a.user_id = p_user AND a.branch_id = b.id AND a.revoked_at IS NULL)
       OR EXISTS (SELECT 1 FROM branch_grants g JOIN memberships m ON m.id = g.membership_id AND m.tenant_id = g.tenant_id
                   WHERE g.tenant_id = p_tenant AND g.branch_id = b.id AND m.user_id = p_user AND m.office_id = p_office))
$$;

-- Văn phòng có từ 2 chi nhánh trở lên thì giao diện mới hiện chi nhánh dưới tên (cho gọn).
CREATE FUNCTION dms_office_branch_count(p_tenant uuid, p_office uuid) RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT count(*)::integer FROM branches b WHERE b.tenant_id = p_tenant AND b.office_id = p_office
$$;

DROP FUNCTION dms_list_thv_options(uuid, uuid);
CREATE FUNCTION dms_list_thv_options(p_tenant uuid, p_actor uuid)
RETURNS TABLE (user_id uuid, office_id uuid, label text, ledger_text text, branch_names text, office_branch_count integer)
LANGUAGE sql STABLE AS $$
  SELECT x.user_id, x.office_id, x.label, x.ledger_text, dms_user_branch_names(p_tenant, x.user_id, x.office_id),
         dms_office_branch_count(p_tenant, x.office_id)
  FROM (
    SELECT DISTINCT u.id AS user_id, m.office_id,
           ad_user_label(u.full_name, ac.email, u.external_ref) AS label,
           coalesce(nullif(btrim(k.full_name), ''), nullif(btrim(u.full_name), ''), ad_user_label(u.full_name, ac.email, u.external_ref))
             || ' (số thẻ: ' || btrim(k.card_no) || ')' AS ledger_text
    FROM memberships m
    JOIN users u ON u.id = m.user_id AND u.tenant_id = m.tenant_id
    JOIN of_thv_cards k ON k.tenant_id = m.tenant_id AND k.office_id = m.office_id AND k.user_id = m.user_id
    LEFT JOIN auth_credentials ac ON ac.user_id = u.id AND ac.tenant_id = u.tenant_id
    WHERE m.tenant_id = p_tenant
      AND EXISTS (SELECT 1 FROM memberships a WHERE a.tenant_id = p_tenant AND a.user_id = p_actor AND a.office_id = m.office_id)
      AND dms_thv_valid(p_tenant, m.office_id, u.id)
  ) x
  ORDER BY x.label, x.user_id
$$;

-- ===== 3. Công tắc Tự động / Cấp tay theo văn phòng (mặc định Cấp tay). Lịch sử chỉ ghi thêm. =====
CREATE TABLE dms_thv_assign_mode (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL,
  office_id uuid NOT NULL,
  mode text NOT NULL CHECK (mode IN ('AUTO', 'MANUAL')),
  actor_id uuid NOT NULL,
  reason text NOT NULL CHECK (btrim(reason) <> '' AND char_length(reason) <= 1000),
  at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT dms_thv_assign_mode_office_fk FOREIGN KEY (office_id, tenant_id) REFERENCES offices (id, tenant_id)
);
CREATE INDEX dms_thv_assign_mode_idx ON dms_thv_assign_mode (tenant_id, office_id, id DESC);
ALTER TABLE dms_thv_assign_mode ENABLE ROW LEVEL SECURITY;
ALTER TABLE dms_thv_assign_mode FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON dms_thv_assign_mode
  USING (tenant_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id::text = current_setting('app.tenant_id', true));
CREATE TRIGGER dms_thv_assign_mode_append_only BEFORE UPDATE OR DELETE ON dms_thv_assign_mode FOR EACH ROW EXECUTE FUNCTION vibang_append_only();
CREATE TRIGGER dms_thv_assign_mode_no_truncate BEFORE TRUNCATE ON dms_thv_assign_mode FOR EACH STATEMENT EXECUTE FUNCTION vibang_append_only();

CREATE FUNCTION dms_thv_assign_mode_of(p_tenant uuid, p_office uuid) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT s.mode FROM dms_thv_assign_mode s WHERE s.tenant_id = p_tenant AND s.office_id = p_office ORDER BY s.id DESC LIMIT 1), 'MANUAL')
$$;

-- Mọi thành viên văn phòng đọc được (người tạo cần biết sẽ "có quyền ngay" hay "chờ Admin cấp").
CREATE FUNCTION dms_thv_assign_mode_get(p_tenant uuid, p_actor uuid, p_office uuid)
RETURNS TABLE (mode text, changed_at timestamptz, changed_by_label text, reason text)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.user_id = p_actor AND m.office_id = p_office) THEN RETURN; END IF;
  RETURN QUERY
    SELECT dms_thv_assign_mode_of(p_tenant, p_office), s.at,
           (SELECT ad_user_label(u.full_name, ac.email, u.external_ref) FROM users u
              LEFT JOIN auth_credentials ac ON ac.user_id = u.id AND ac.tenant_id = u.tenant_id
             WHERE u.id = s.actor_id AND u.tenant_id = p_tenant),
           s.reason
      FROM (SELECT 1) one
      LEFT JOIN LATERAL (SELECT * FROM dms_thv_assign_mode w WHERE w.tenant_id = p_tenant AND w.office_id = p_office ORDER BY w.id DESC LIMIT 1) s ON true;
END $$;

CREATE FUNCTION dms_thv_assign_mode_set(p_tenant uuid, p_actor uuid, p_office uuid, p_mode text, p_reason text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
BEGIN
  IF p_mode IS NULL OR p_mode NOT IN ('AUTO', 'MANUAL') OR btrim(coalesce(p_reason, '')) = '' OR char_length(p_reason) > 1000 THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign_mode', false, 'INVALID_INPUT', p_office, NULL, NULL);
  END IF;
  IF NOT dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign_mode', false, 'ADMIN_ONLY', p_office, NULL, NULL);
  END IF;
  IF dms_thv_assign_mode_of(p_tenant, p_office) = p_mode THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign_mode', false, 'NO_CHANGE', p_office, NULL, NULL);
  END IF;
  INSERT INTO dms_thv_assign_mode (tenant_id, office_id, mode, actor_id, reason) VALUES (p_tenant, p_office, p_mode, p_actor, btrim(p_reason));
  PERFORM dms_audit_rec(p_tenant, p_office, p_actor, 'dms.thv.assign_mode', 'office', p_office, jsonb_build_object('mode', p_mode, 'reason', btrim(p_reason)));
  RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign_mode', true, CASE WHEN p_mode = 'AUTO' THEN 'THV_ASSIGN_AUTO' ELSE 'THV_ASSIGN_MANUAL' END,
                      p_office, NULL, NULL);
END $$;

-- ===== 4. Bảng gắn THV theo hồ sơ =====
CREATE TABLE dms_case_thv (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  office_id uuid NOT NULL,
  case_id uuid NOT NULL,
  thv_user_id uuid NOT NULL,
  assigned_by uuid NOT NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  -- PENDING: chờ Admin cấp. ACTIVE: đang có quyền. REJECTED: Admin từ chối. REPLACED: đã đổi sang THV khác. REVOKED: người tạo/Admin gỡ.
  status text NOT NULL CHECK (status IN ('PENDING', 'ACTIVE', 'REJECTED', 'REPLACED', 'REVOKED')),
  -- true = công tắc Tự động (hoặc Admin tự gắn) nên có quyền ngay, không qua duyệt.
  auto_applied boolean NOT NULL DEFAULT false,
  decided_by uuid,
  decided_at timestamptz,
  decision_note text CHECK (decision_note IS NULL OR char_length(decision_note) <= 1000),
  ended_by uuid,
  ended_at timestamptz,
  CONSTRAINT dms_case_thv_case_fk FOREIGN KEY (case_id, tenant_id) REFERENCES dms_case_files (id, tenant_id),
  CONSTRAINT dms_case_thv_thv_fk FOREIGN KEY (thv_user_id, tenant_id) REFERENCES users (id, tenant_id),
  CONSTRAINT dms_case_thv_active_chk CHECK (status NOT IN ('ACTIVE') OR (decided_by IS NOT NULL AND decided_at IS NOT NULL)),
  CONSTRAINT dms_case_thv_reject_chk CHECK (status <> 'REJECTED' OR (decided_by IS NOT NULL AND btrim(coalesce(decision_note, '')) <> ''))
);
CREATE UNIQUE INDEX dms_case_thv_one_open ON dms_case_thv (tenant_id, case_id) WHERE status IN ('PENDING', 'ACTIVE');
CREATE INDEX dms_case_thv_case_idx ON dms_case_thv (tenant_id, case_id, assigned_at DESC);
CREATE INDEX dms_case_thv_thv_idx ON dms_case_thv (tenant_id, thv_user_id) WHERE status = 'ACTIVE';
CREATE INDEX dms_case_thv_queue_idx ON dms_case_thv (tenant_id, office_id, assigned_at) WHERE status = 'PENDING';
ALTER TABLE dms_case_thv ENABLE ROW LEVEL SECURITY;
ALTER TABLE dms_case_thv FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON dms_case_thv
  USING (tenant_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id::text = current_setting('app.tenant_id', true));
CREATE TRIGGER dms_case_thv_no_delete BEFORE DELETE ON dms_case_thv FOR EACH ROW EXECUTE FUNCTION vibang_append_only();
CREATE TRIGGER dms_case_thv_no_truncate BEFORE TRUNCATE ON dms_case_thv FOR EACH STATEMENT EXECUTE FUNCTION vibang_append_only();

-- Thông tin gắn (hồ sơ, THV, người gắn, giờ gắn) không bao giờ đổi; trạng thái chỉ đi theo chiều tiến.
CREATE FUNCTION dms_case_thv_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.office_id <> OLD.office_id OR NEW.case_id <> OLD.case_id
     OR NEW.thv_user_id <> OLD.thv_user_id OR NEW.assigned_by <> OLD.assigned_by OR NEW.assigned_at <> OLD.assigned_at
     OR NEW.auto_applied <> OLD.auto_applied THEN
    RAISE EXCEPTION 'dms_case_thv: không được đổi thông tin gắn' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status IN ('REJECTED', 'REPLACED', 'REVOKED') THEN
    RAISE EXCEPTION 'dms_case_thv: bản ghi đã đóng' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'ACTIVE' AND NEW.status NOT IN ('ACTIVE', 'REPLACED', 'REVOKED') THEN
    RAISE EXCEPTION 'dms_case_thv: chuyển trạng thái không hợp lệ' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'PENDING' AND NEW.status NOT IN ('PENDING', 'ACTIVE', 'REJECTED', 'REPLACED', 'REVOKED') THEN
    RAISE EXCEPTION 'dms_case_thv: chuyển trạng thái không hợp lệ' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER dms_case_thv_guard_trg BEFORE UPDATE ON dms_case_thv FOR EACH ROW EXECUTE FUNCTION dms_case_thv_guard();

-- Người này đang là THV phụ trách (đã được cấp quyền) của hồ sơ này không. Tài khoản khóa/nghỉ việc thì không.
CREATE FUNCTION dms_thv_has_access(p_tenant uuid, p_actor uuid, p_case uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT p_case IS NOT NULL
     AND EXISTS (SELECT 1 FROM dms_case_thv t
                  WHERE t.tenant_id = p_tenant AND t.case_id = p_case AND t.thv_user_id = p_actor AND t.status = 'ACTIVE')
     AND NOT dms_user_suspended(p_tenant, p_actor)
$$;

-- 8a. Thấy hồ sơ: thêm tham số thứ 8 (mã hồ sơ, mặc định NULL) cho dms_case_visible. Thay bản 7 tham số.
DROP FUNCTION dms_case_visible(uuid, uuid, uuid, text, text, uuid, uuid);
CREATE FUNCTION dms_case_visible(p_tenant uuid, p_actor uuid, p_office uuid, p_domain text, p_status text, p_created_by uuid,
                                 p_branch uuid DEFAULT NULL, p_case uuid DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT (p_created_by = p_actor AND NOT dms_user_suspended(p_tenant, p_actor))
      OR dms_thv_has_access(p_tenant, p_actor, p_case)
      OR (CASE WHEN p_status = 'RECORDED' THEN dms_authorize(p_tenant, p_actor, p_office, p_domain, 'read', p_created_by) IS NULL
               ELSE p_created_by = p_actor
                    AND (dms_has_permission(p_tenant, p_actor, p_office, p_domain || '.read.own')
                      OR dms_has_permission(p_tenant, p_actor, p_office, p_domain || '.read.all')) END
          AND dms_user_in_branch(p_tenant, p_actor, p_office, p_branch));
$$;


-- Chữ dùng trong thông báo: tên nghiệp vụ + số hồ sơ (hoặc "bản nháp"). KHÔNG dùng tiêu đề hồ sơ vì có thể chứa tên khách hàng.
CREATE FUNCTION dms_case_ref_label(p_domain text, p_case_number text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_domain WHEN 'vibang' THEN 'Vi bằng' WHEN 'tongdat' THEN 'Tống đạt' WHEN 'xacminh' THEN 'Xác minh THA'
                       WHEN 'tochuc' THEN 'Tổ chức THA' ELSE 'Hồ sơ' END
         || CASE WHEN p_case_number IS NULL THEN ' (bản nháp)' ELSE ' số ' || p_case_number END
$$;

CREATE FUNCTION dms_case_link(p_domain text, p_case uuid) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT '/dms/' || CASE p_domain WHEN 'vibang' THEN 'vi-bang' WHEN 'tongdat' THEN 'tong-dat' WHEN 'xacminh' THEN 'xac-minh'
                                  WHEN 'tochuc' THEN 'to-chuc-tha' ELSE 'tim-kiem' END || '/' || p_case::text
$$;

CREATE FUNCTION dms_user_label(p_tenant uuid, p_user uuid) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT ad_user_label(u.full_name, ac.email, u.external_ref) FROM users u
    LEFT JOIN auth_credentials ac ON ac.user_id = u.id AND ac.tenant_id = u.tenant_id
   WHERE u.id = p_user AND u.tenant_id = p_tenant
$$;

-- ===== 5. Gắn / đổi / gỡ THV =====
-- p_thv NULL = gỡ THV phụ trách. p_ack = người chọn đã bấm đồng ý hộp xác nhận "THV sẽ vào tải bản scan lên hồ sơ này nếu có quyền".
CREATE FUNCTION dms_thv_assign(p_tenant uuid, p_actor uuid, p_case uuid, p_thv uuid, p_ack boolean, p_reason text DEFAULT NULL)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE
  c dms_case_files; cur dms_case_thv; is_admin boolean; mode text; st text; new_id uuid;
  ref text; link text; me text; who text;
BEGIN
  SELECT * INTO c FROM dms_case_files WHERE id = p_case AND tenant_id = p_tenant FOR UPDATE;
  IF c.id IS NULL THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign', false, 'CASE_NOT_FOUND', NULL, NULL, NULL);
  END IF;
  is_admin := dms_has_permission(p_tenant, p_actor, c.office_id, 'dms.permission.approve');
  -- Admin không xem được bản nháp của người khác nhưng vẫn được đổi THV phụ trách của nó.
  IF NOT is_admin AND NOT dms_case_visible(p_tenant, p_actor, c.office_id, c.domain, c.status, c.created_by, c.branch_id, c.id) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign', false, 'CASE_NOT_FOUND', NULL, NULL, NULL);
  END IF;
  IF c.domain NOT IN ('vibang', 'tongdat', 'xacminh', 'tochuc') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign', false, 'INVALID_DOMAIN', c.office_id, NULL, p_case::text);
  END IF;
  IF char_length(coalesce(p_reason, '')) > 1000 THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign', false, 'INVALID_INPUT', c.office_id, NULL, p_case::text);
  END IF;
  -- Còn nháp: người tạo (có quyền gắn THV) hoặc Admin. Đã ghi sổ: chỉ Admin, kèm lý do.
  IF c.status = 'RECORDED' THEN
    IF NOT is_admin THEN
      RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign', false, 'ADMIN_ONLY', c.office_id, NULL, p_case::text);
    END IF;
    IF btrim(coalesce(p_reason, '')) = '' THEN
      RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign', false, 'REASON_REQUIRED', c.office_id, NULL, p_case::text);
    END IF;
  ELSIF NOT is_admin AND NOT (c.created_by = p_actor AND dms_has_permission(p_tenant, p_actor, c.office_id, 'dms.thv.assign')) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign', false, 'PERMISSION_DENIED', c.office_id, NULL, p_case::text);
  END IF;
  IF c.status = 'CANCELLED' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign', false, 'CASE_CANCELLED', c.office_id, NULL, p_case::text);
  END IF;
  IF EXISTS (SELECT 1 FROM dms_case_voids v WHERE v.tenant_id = p_tenant AND v.case_id = p_case) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign', false, 'CASE_VOIDED', c.office_id, NULL, p_case::text);
  END IF;
  SELECT * INTO cur FROM dms_case_thv WHERE tenant_id = p_tenant AND case_id = p_case AND status IN ('PENDING', 'ACTIVE') FOR UPDATE;
  ref := dms_case_ref_label(c.domain, c.case_number);
  link := dms_case_link(c.domain, c.id);
  me := coalesce(dms_user_label(p_tenant, p_actor), 'Một nhân viên');

  IF p_thv IS NULL THEN
    IF cur.id IS NULL THEN
      RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign', false, 'NO_CHANGE', c.office_id, NULL, p_case::text);
    END IF;
    UPDATE dms_case_thv SET status = 'REVOKED', ended_by = p_actor, ended_at = now() WHERE id = cur.id;
    PERFORM dms_audit_rec(p_tenant, c.office_id, p_actor, 'dms.thv.assign', 'case', p_case,
                          jsonb_build_object('removed_thv', cur.thv_user_id, 'was', cur.status, 'reason', nullif(btrim(coalesce(p_reason, '')), '')));
    IF cur.status = 'ACTIVE' THEN
      PERFORM app_notify(p_tenant, cur.thv_user_id, c.office_id, 'case.thv_removed', 'Bạn không còn phụ trách ' || ref,
                         me || ' đã gỡ bạn khỏi việc phụ trách hồ sơ này; bạn không còn xem được hồ sơ.', NULL, p_case, 'work');
    END IF;
    RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign', true, 'CASE_THV_REMOVED', c.office_id, NULL, p_case::text);
  END IF;

  IF NOT coalesce(p_ack, false) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign', false, 'ACK_REQUIRED', c.office_id, NULL, p_case::text);
  END IF;
  IF NOT dms_thv_valid(p_tenant, c.office_id, p_thv) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign', false, 'THV_NOT_AVAILABLE', c.office_id, NULL, p_case::text);
  END IF;
  -- Chọn được THV ở MỌI chi nhánh của văn phòng (owner 17/12/2026); THV chỉ thấy đúng hồ sơ được gắn, không thấy cả chi nhánh.
  IF cur.id IS NOT NULL AND cur.thv_user_id = p_thv THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign', false, 'NO_CHANGE', c.office_id, NULL, p_case::text);
  END IF;

  IF cur.id IS NOT NULL THEN
    UPDATE dms_case_thv SET status = 'REPLACED', ended_by = p_actor, ended_at = now() WHERE id = cur.id;
    IF cur.status = 'ACTIVE' THEN
      PERFORM app_notify(p_tenant, cur.thv_user_id, c.office_id, 'case.thv_removed', 'Bạn không còn phụ trách ' || ref,
                         me || ' đã chuyển hồ sơ này cho THV khác; bạn không còn xem được hồ sơ.', NULL, p_case, 'work');
    END IF;
  END IF;

  mode := dms_thv_assign_mode_of(p_tenant, c.office_id);
  st := CASE WHEN mode = 'AUTO' OR is_admin THEN 'ACTIVE' ELSE 'PENDING' END;
  INSERT INTO dms_case_thv (tenant_id, office_id, case_id, thv_user_id, assigned_by, status, auto_applied, decided_by, decided_at)
  VALUES (p_tenant, c.office_id, p_case, p_thv, p_actor, st, st = 'ACTIVE', CASE WHEN st = 'ACTIVE' THEN p_actor END,
          CASE WHEN st = 'ACTIVE' THEN now() END)
  RETURNING id INTO new_id;
  who := coalesce(dms_user_label(p_tenant, p_thv), 'một THV');
  PERFORM dms_audit_rec(p_tenant, c.office_id, p_actor, 'dms.thv.assign', 'case', p_case,
                        jsonb_build_object('thv_user_id', p_thv, 'status', st, 'mode', mode, 'assign_id', new_id,
                                           'replaced_thv', CASE WHEN cur.id IS NOT NULL THEN cur.thv_user_id END,
                                           'reason', nullif(btrim(coalesce(p_reason, '')), '')));
  IF st = 'ACTIVE' THEN
    PERFORM app_notify(p_tenant, p_thv, c.office_id, 'case.thv_assigned', 'Bạn được gắn phụ trách ' || ref,
                       me || ' đã gắn bạn phụ trách hồ sơ này. Bạn xem, tải tệp và tải bản scan lên được.', link, p_case, 'work');
  ELSE
    PERFORM app_notify_admins(p_tenant, c.office_id, 'case.thv_pending', 'Có yêu cầu cấp quyền THV phụ trách hồ sơ',
                              me || ' gắn ' || who || ' phụ trách ' || ref || '. Vào Quản trị, mục Gắn THV để duyệt.',
                              '/quan-tri/gan-thv', p_case, 'work', p_actor);
  END IF;
  RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign', true,
                      CASE WHEN st = 'ACTIVE' THEN 'CASE_THV_ASSIGNED' ELSE 'CASE_THV_PENDING' END, c.office_id, NULL, p_case::text);
END $$;

-- ===== 6. Admin duyệt / từ chối (một hoặc nhiều yêu cầu) =====
-- label = "đã xử lý:bỏ qua" (bỏ qua = yêu cầu không còn chờ hoặc THV không còn hợp lệ). Từ chối bắt buộc có lý do.
CREATE FUNCTION dms_thv_assign_decide(p_tenant uuid, p_actor uuid, p_ids uuid[], p_approve boolean, p_note text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE
  r dms_case_thv; c dms_case_files; done integer := 0; skipped integer := 0; i uuid; ids uuid[]; ref text; link text; me text;
BEGIN
  SELECT coalesce(array_agg(DISTINCT x ORDER BY x), ARRAY[]::uuid[]) INTO ids FROM unnest(coalesce(p_ids, ARRAY[]::uuid[])) x;
  IF p_approve IS NULL OR cardinality(ids) = 0 OR cardinality(ids) > 200 OR char_length(coalesce(p_note, '')) > 1000
     OR (NOT p_approve AND btrim(coalesce(p_note, '')) = '') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign_decide', false, CASE WHEN p_approve = false AND btrim(coalesce(p_note, '')) = '' THEN 'REASON_REQUIRED' ELSE 'INVALID_INPUT' END,
                        NULL, NULL, NULL);
  END IF;
  me := coalesce(dms_user_label(p_tenant, p_actor), 'Admin');
  -- Phải là Admin ở MỌI văn phòng có yêu cầu được chọn; sai một cái thì không làm gì cả.
  FOR r IN SELECT * FROM dms_case_thv WHERE tenant_id = p_tenant AND id = ANY (ids) LOOP
    IF NOT dms_has_permission(p_tenant, p_actor, r.office_id, 'dms.permission.approve') THEN
      RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign_decide', false, 'ADMIN_ONLY', r.office_id, NULL, NULL);
    END IF;
  END LOOP;
  FOREACH i IN ARRAY ids LOOP
    SELECT * INTO r FROM dms_case_thv WHERE id = i AND tenant_id = p_tenant FOR UPDATE;
    IF r.id IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    IF r.status <> 'PENDING' THEN skipped := skipped + 1; CONTINUE; END IF;
    SELECT * INTO c FROM dms_case_files WHERE id = r.case_id AND tenant_id = p_tenant;
    IF p_approve AND NOT dms_thv_valid(p_tenant, r.office_id, r.thv_user_id) THEN skipped := skipped + 1; CONTINUE; END IF;
    ref := dms_case_ref_label(c.domain, c.case_number);
    link := dms_case_link(c.domain, c.id);
    IF p_approve THEN
      UPDATE dms_case_thv SET status = 'ACTIVE', decided_by = p_actor, decided_at = now(), decision_note = nullif(btrim(coalesce(p_note, '')), '') WHERE id = i;
      PERFORM app_notify(p_tenant, r.thv_user_id, r.office_id, 'case.thv_assigned', 'Bạn được gắn phụ trách ' || ref,
                         'Admin ' || me || ' đã cấp quyền cho bạn. Bạn xem, tải tệp và tải bản scan lên được.', link, r.case_id, 'work');
      PERFORM app_notify(p_tenant, r.assigned_by, r.office_id, 'case.thv_approved', 'Admin đã cấp quyền THV phụ trách ' || ref,
                         'THV ' || coalesce(dms_user_label(p_tenant, r.thv_user_id), '') || ' đã được cấp quyền.', link, r.case_id, 'work');
    ELSE
      UPDATE dms_case_thv SET status = 'REJECTED', decided_by = p_actor, decided_at = now(), decision_note = btrim(p_note) WHERE id = i;
      PERFORM app_notify(p_tenant, r.assigned_by, r.office_id, 'case.thv_rejected', 'Admin từ chối cấp quyền THV phụ trách ' || ref,
                         'Lý do: ' || btrim(p_note), link, r.case_id, 'work');
      PERFORM app_notify(p_tenant, r.thv_user_id, r.office_id, 'case.thv_rejected', 'Việc gắn bạn phụ trách ' || ref || ' không được duyệt',
                         'Bạn không được cấp quyền trên hồ sơ này.', NULL, r.case_id, 'work');
    END IF;
    PERFORM dms_audit_rec(p_tenant, r.office_id, p_actor, 'dms.thv.assign_decide', 'case', r.case_id,
                          jsonb_build_object('assign_id', i, 'approved', p_approve, 'thv_user_id', r.thv_user_id, 'assigned_by', r.assigned_by,
                                             'note', nullif(btrim(coalesce(p_note, '')), '')));
    done := done + 1;
  END LOOP;
  RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign_decide', true, CASE WHEN p_approve THEN 'THV_ASSIGN_APPROVED' ELSE 'THV_ASSIGN_REJECTED' END,
                      NULL, NULL, done::text || ':' || skipped::text);
END $$;

-- ===== 7. Đọc =====
-- THV phụ trách hiện tại (đang chờ hoặc đang có quyền) của các hồ sơ người gọi xem được.
CREATE FUNCTION dms_thv_assign_for(p_tenant uuid, p_actor uuid, p_cases uuid[])
RETURNS TABLE (case_id uuid, assign_id uuid, status text, thv_user_id uuid, thv_label text, assigned_by uuid, assigned_by_label text,
               assigned_at timestamptz, valid boolean)
LANGUAGE sql STABLE AS $$
  SELECT t.case_id, t.id, t.status, t.thv_user_id, dms_user_label(t.tenant_id, t.thv_user_id), t.assigned_by,
         dms_user_label(t.tenant_id, t.assigned_by), t.assigned_at, dms_thv_valid(t.tenant_id, t.office_id, t.thv_user_id)
    FROM dms_case_thv t
    JOIN dms_case_files c ON c.id = t.case_id AND c.tenant_id = t.tenant_id
   WHERE t.tenant_id = p_tenant AND t.case_id = ANY (p_cases) AND t.status IN ('PENDING', 'ACTIVE')
     AND dms_case_visible(p_tenant, p_actor, c.office_id, c.domain, c.status, c.created_by, c.branch_id, c.id)
$$;

-- Hàng đợi cho Admin: p_status 'PENDING' (đang chờ) hoặc 'HISTORY' (đã xử lý/đã đổi, 200 dòng gần nhất).
CREATE FUNCTION dms_thv_assign_queue(p_tenant uuid, p_actor uuid, p_office uuid, p_status text)
RETURNS TABLE (id uuid, case_id uuid, domain text, case_number text, case_status text, title text, thv_user_id uuid, thv_label text,
               assigned_by uuid, assigned_by_label text, assigned_at timestamptz, status text, auto_applied boolean,
               decided_by_label text, decided_at timestamptz, decision_note text, valid boolean)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF NOT dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve') THEN RETURN; END IF;
  IF p_status IS NULL OR p_status NOT IN ('PENDING', 'HISTORY') THEN RETURN; END IF;
  RETURN QUERY
    SELECT t.id, t.case_id, c.domain, c.case_number, c.status, c.title, t.thv_user_id, dms_user_label(p_tenant, t.thv_user_id),
           t.assigned_by, dms_user_label(p_tenant, t.assigned_by), t.assigned_at, t.status, t.auto_applied,
           dms_user_label(p_tenant, t.decided_by), t.decided_at, t.decision_note, dms_thv_valid(p_tenant, t.office_id, t.thv_user_id)
      FROM dms_case_thv t JOIN dms_case_files c ON c.id = t.case_id AND c.tenant_id = t.tenant_id
     WHERE t.tenant_id = p_tenant AND t.office_id = p_office
       AND ((p_status = 'PENDING' AND t.status = 'PENDING') OR (p_status = 'HISTORY' AND t.status <> 'PENDING'))
     ORDER BY CASE WHEN p_status = 'PENDING' THEN t.assigned_at END ASC, t.assigned_at DESC, t.id
     LIMIT 200;
END $$;

-- Hồ sơ đang gắn THV nhưng THV đó không còn hợp lệ (Thẻ hết hạn/ngừng, nghỉ việc, khóa): Admin chuyển sang THV khác.
CREATE FUNCTION dms_thv_assign_stale(p_tenant uuid, p_actor uuid, p_office uuid)
RETURNS TABLE (id uuid, case_id uuid, domain text, case_number text, case_status text, thv_user_id uuid, thv_label text, status text)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF NOT dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve') THEN RETURN; END IF;
  RETURN QUERY
    SELECT t.id, t.case_id, c.domain, c.case_number, c.status, t.thv_user_id, dms_user_label(p_tenant, t.thv_user_id), t.status
      FROM dms_case_thv t JOIN dms_case_files c ON c.id = t.case_id AND c.tenant_id = t.tenant_id
     WHERE t.tenant_id = p_tenant AND t.office_id = p_office AND t.status IN ('PENDING', 'ACTIVE')
       AND NOT dms_thv_valid(p_tenant, t.office_id, t.thv_user_id)
       AND c.status <> 'CANCELLED'
     ORDER BY t.assigned_at, t.id
     LIMIT 200;
END $$;

-- Admin: hồ sơ NHÁP chưa có THV phụ trách (kể cả hồ sơ cũ của văn thư), kèm gợi ý ghép theo số thẻ trong chữ cột THV của sổ.
-- Chỉ trả id, nghiệp vụ, tiêu đề, người tạo, chữ THV gõ tay và gợi ý; Admin xác nhận rồi mới gán.
CREATE FUNCTION dms_thv_assign_unassigned(p_tenant uuid, p_actor uuid, p_office uuid)
RETURNS TABLE (case_id uuid, domain text, title text, created_by uuid, created_by_label text, created_at timestamptz,
               ledger_text text, suggested_thv uuid, suggested_label text)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF NOT dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve') THEN RETURN; END IF;
  RETURN QUERY
    SELECT c.id, c.domain, c.title, c.created_by, dms_user_label(p_tenant, c.created_by), c.created_at,
           nullif(btrim(coalesce(c.attributes ->> 'thua_hanh_vien', '')), ''), k.user_id, dms_user_label(p_tenant, k.user_id)
      FROM dms_case_files c
      LEFT JOIN LATERAL (
        SELECT tc.user_id FROM of_thv_cards tc
         WHERE tc.tenant_id = p_tenant AND tc.office_id = p_office
           AND dms_thv_valid(p_tenant, p_office, tc.user_id)
           AND c.attributes ->> 'thua_hanh_vien' ~ '\(số thẻ: *[^)]+\)'
           AND lower(btrim((regexp_match(c.attributes ->> 'thua_hanh_vien', '\(số thẻ: *([^)]+)\)'))[1])) = lower(btrim(tc.card_no))
         LIMIT 1) k ON true
     WHERE c.tenant_id = p_tenant AND c.office_id = p_office AND c.status = 'DRAFT'
       AND c.domain IN ('vibang', 'tongdat', 'xacminh', 'tochuc')
       AND NOT EXISTS (SELECT 1 FROM dms_case_thv t WHERE t.tenant_id = c.tenant_id AND t.case_id = c.id AND t.status IN ('PENDING', 'ACTIVE'))
     ORDER BY c.created_at DESC, c.id
     LIMIT 500;
END $$;

-- Admin gán/chuyển một THV cho nhiều hồ sơ NHÁP một lần (hồ sơ đã ghi sổ không đổi qua đường này). label "đã làm:bỏ qua".
CREATE FUNCTION dms_thv_assign_bulk(p_tenant uuid, p_actor uuid, p_office uuid, p_cases uuid[], p_thv uuid, p_reason text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE
  ids uuid[]; i uuid; c dms_case_files; r vibang_op; done integer := 0; skipped integer := 0;
BEGIN
  IF NOT dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign_bulk', false, 'ADMIN_ONLY', p_office, NULL, NULL);
  END IF;
  SELECT coalesce(array_agg(DISTINCT x ORDER BY x), ARRAY[]::uuid[]) INTO ids FROM unnest(coalesce(p_cases, ARRAY[]::uuid[])) x;
  IF p_thv IS NULL OR cardinality(ids) = 0 OR cardinality(ids) > 200 OR char_length(coalesce(p_reason, '')) > 1000 THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign_bulk', false, 'INVALID_INPUT', p_office, NULL, NULL);
  END IF;
  IF NOT dms_thv_valid(p_tenant, p_office, p_thv) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign_bulk', false, 'THV_NOT_AVAILABLE', p_office, NULL, NULL);
  END IF;
  FOREACH i IN ARRAY ids LOOP
    SELECT * INTO c FROM dms_case_files WHERE id = i AND tenant_id = p_tenant AND office_id = p_office;
    IF c.id IS NULL OR c.status <> 'DRAFT' THEN skipped := skipped + 1; CONTINUE; END IF;
    r := dms_thv_assign(p_tenant, p_actor, i, p_thv, true, p_reason);
    IF r.ok THEN done := done + 1; ELSE skipped := skipped + 1; END IF;
  END LOOP;
  PERFORM dms_audit_rec(p_tenant, p_office, p_actor, 'dms.thv.assign_bulk', 'office', p_office,
                        jsonb_build_object('thv_user_id', p_thv, 'done', done, 'skipped', skipped, 'reason', nullif(btrim(coalesce(p_reason, '')), '')));
  RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign_bulk', true, 'THV_ASSIGN_BULK_DONE', p_office, NULL, done::text || ':' || skipped::text);
END $$;

-- ===== 8. Quyền hẹp của THV phụ trách =====
-- 8b. Danh sách / tìm kiếm (điều kiện SQL ghép sẵn, alias bảng = ci): thêm nhánh "là THV phụ trách đang có quyền".
CREATE OR REPLACE FUNCTION dms_ci_vis_sql(p_tenant uuid, p_actor uuid, p_office uuid) RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE s record;
BEGIN
  SELECT * INTO s FROM dms_visible_scope(p_tenant, p_actor, p_office);
  RETURN format(
    '(((ci.status = ''RECORDED'' AND (ci.domain = ANY(%1$L::text[]) OR (ci.created_by = %3$L AND ci.domain = ANY(%2$L::text[])))) '
    'OR (ci.status <> ''RECORDED'' AND ci.created_by = %3$L AND (ci.domain = ANY(%1$L::text[]) OR ci.domain = ANY(%2$L::text[])))) '
    'AND ((ci.branch_id IS NULL AND %5$L::boolean) OR ci.branch_id = ANY(%4$L::uuid[])) '
    'OR (ci.created_by = %3$L AND %6$L::boolean) '
    'OR (%6$L::boolean AND EXISTS (SELECT 1 FROM dms_case_thv t WHERE t.tenant_id = ci.tenant_id AND t.case_id = ci.case_id '
    'AND t.thv_user_id = %3$L AND t.status = ''ACTIVE'')))',
    s.all_domains, s.own_domains, p_actor, s.branch_ids, s.unassigned_ok, s.creator_ok);
END $$;

-- 8c. Các hàm đọc một hồ sơ (chi tiết, tài liệu, tệp, tải, OCR, lịch sử...) truyền thêm mã hồ sơ để thấy được hồ sơ được gắn.
-- Báo cáo, đếm, sổ, eTHV, hủy/ghi sổ... KHÔNG vá: THV phụ trách không có quyền ở đó.
DO $do$
DECLARE r record; def text; patched text; n integer := 0;
BEGIN
  FOR r IN
    SELECT p.oid, p.proname FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = current_schema() AND p.prokind = 'f'
       AND p.proname IN ('dms_get_case', 'dms_list_documents', 'dms_list_files', 'dms_file_download', 'dms_ocr_boxes_get', 'dms_ocr_status',
                         'dms_ocr_search', 'dms_case_extras', 'dms_case_revision_list', 'dms_case_history', 'dms_case_load',
                         'dms_case_returned_flags', 'dms_case_book_slot', 'dms_book_rows_for_cases', 'dms_edit_grants_for')
  LOOP
    def := pg_get_functiondef(r.oid);
    -- 7 tham số (có chi nhánh) -> thêm mã hồ sơ; 6 tham số (không chi nhánh) -> thêm NULL chi nhánh rồi mã hồ sơ.
    patched := regexp_replace(def, '(dms_case_visible\([^()]*?(\w+)\.branch_id)\)', '\1, \2.id)', 'g');
    patched := regexp_replace(patched, '(dms_case_visible\([^()]*?(\w+)\.created_by)\)', '\1, NULL, \2.id)', 'g');
    IF patched = def THEN RAISE EXCEPTION '0161: % không có chỗ gọi dms_case_visible để vá', r.proname; END IF;
    EXECUTE patched;
    n := n + 1;
  END LOOP;
  IF n <> 15 THEN RAISE EXCEPTION '0161: vá % hàm, cần 15', n; END IF;
END $do$;

-- 8d. Tải tệp / xem khung OCR: THV phụ trách được tải.
DO $do$
DECLARE
  edits text[][] := ARRAY[
    ARRAY['dms_file_download',
          $q$denied := dms_authorize(p_tenant, p_actor, c.office_id, c.domain, 'download', c.created_by);$q$,
          $q$denied := CASE WHEN dms_thv_has_access(p_tenant, p_actor, c.id) THEN NULL
                            ELSE dms_authorize(p_tenant, p_actor, c.office_id, c.domain, 'download', c.created_by) END;$q$],
    ARRAY['dms_ocr_boxes_get',
          $q$OR dms_authorize(p_tenant, p_actor, c.office_id, c.domain, 'download', c.created_by) IS NOT NULL THEN$q$,
          $q$OR (dms_authorize(p_tenant, p_actor, c.office_id, c.domain, 'download', c.created_by) IS NOT NULL
              AND NOT dms_thv_has_access(p_tenant, p_actor, c.id)) THEN$q$],
    -- Thao tác ghi: CHỈ các hành động dưới đây được mở cho THV phụ trách (xem + sửa nháp + tải scan/tài liệu lên). Danh sách trắng theo tên hành động.
    ARRAY['dms_case_load',
          $q$denied := dms_authorize(p_tenant, p_actor, c.office_id, c.domain, p_perm_action, c.created_by);$q$,
          $q$denied := dms_authorize(p_tenant, p_actor, c.office_id, c.domain, p_perm_action, c.created_by);
  IF denied IS NOT NULL
     AND p_action IN ('dms.document.add', 'dms.file.attach', 'dms.document.other', 'dms.case.update_draft', 'dms.document.update_draft')
     AND dms_thv_has_access(p_tenant, p_actor, p_case) THEN
    denied := NULL;
  END IF;$q$]
  ];
  i integer; r record; def text; patched text;
BEGIN
  FOR i IN 1 .. array_length(edits, 1) LOOP
    SELECT p.oid INTO r FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = current_schema() AND p.proname = edits[i][1];
    def := pg_get_functiondef(r.oid);
    patched := replace(def, edits[i][2], edits[i][3]);
    IF patched = def THEN RAISE EXCEPTION '0161: % không có gì để vá', edits[i][1]; END IF;
    EXECUTE patched;
  END LOOP;
END $do$;
