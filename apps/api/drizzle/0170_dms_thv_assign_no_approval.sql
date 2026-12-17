-- Bỏ bước duyệt gắn THV phụ trách (chủ dự án chốt 17/12/2026): gắn THV xong là THV có quyền hẹp ngay, không còn công tắc
-- Tự động / Cấp tay, không còn hàng chờ Admin, không còn duyệt / từ chối.
--   * Yêu cầu đang chờ (nếu có) chuyển thành ĐÃ CẤP (ghi người cấp = người gắn, nhật ký `by: NO_APPROVAL_MIGRATION`), THV được báo.
--   * Lịch sử giữ nguyên: bảng dms_thv_assign_mode (lịch sử công tắc), các dòng REJECTED / REPLACED / REVOKED, cột decided_*, và
--     nhật ký dms_audit_records không bị xóa hay sửa. Ràng buộc trạng thái của dms_case_thv giữ nguyên để các dòng cũ còn hợp lệ.
--   * Xóa hàm: dms_thv_assign_mode_get / _set / _of, dms_thv_assign_decide, dms_thv_assign_queue. Bỏ chỉ mục hàng chờ.
--   * dms_thv_assign luôn tạo dòng ACTIVE; các hàm đọc chỉ xét ACTIVE. Quyền "Gắn THV phụ trách", đổi / gỡ THV, danh sách cần chuyển,
--     gán hàng loạt giữ nguyên.
-- Dữ liệu giả lập.

-- ===== 1. Yêu cầu đang chờ -> đã cấp =====
DO $do$
DECLARE t uuid; r record;
BEGIN
  FOR t IN SELECT DISTINCT tenant_id FROM dms_case_thv WHERE status = 'PENDING' LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    FOR r IN
      SELECT x.id, x.tenant_id, x.office_id, x.case_id, x.thv_user_id, x.assigned_by, c.domain, c.case_number
        FROM dms_case_thv x JOIN dms_case_files c ON c.id = x.case_id AND c.tenant_id = x.tenant_id
       WHERE x.tenant_id = t AND x.status = 'PENDING'
       ORDER BY x.assigned_at, x.id
       FOR UPDATE OF x
    LOOP
      UPDATE dms_case_thv
         SET status = 'ACTIVE', decided_by = r.assigned_by, decided_at = now(),
             decision_note = 'Chuyển thành đã cấp khi bỏ bước duyệt gắn THV'
       WHERE id = r.id;
      PERFORM dms_audit_rec(r.tenant_id, r.office_id, r.assigned_by, 'dms.thv.assign', 'case', r.case_id,
                            jsonb_build_object('thv_user_id', r.thv_user_id, 'status', 'ACTIVE', 'assign_id', r.id,
                                               'by', 'NO_APPROVAL_MIGRATION'));
      IF dms_thv_valid(r.tenant_id, r.office_id, r.thv_user_id) THEN
        PERFORM app_notify(r.tenant_id, r.thv_user_id, r.office_id, 'case.thv_assigned',
                           'Bạn được gắn phụ trách ' || dms_case_ref_label(r.domain, r.case_number),
                           E'Bạn đã được gắn phụ trách hồ sơ này.\nBạn xem được hồ sơ, tải tệp xuống và tải bản scan lên được. Mở hồ sơ để làm việc.',
                           dms_case_link(r.domain, r.case_id), r.case_id, 'work');
      END IF;
    END LOOP;
  END LOOP;
END $do$;

-- ===== 2. Chỉ mục: một THV mở cho mỗi hồ sơ nay chỉ xét ACTIVE; bỏ chỉ mục hàng chờ =====
DROP INDEX IF EXISTS dms_case_thv_queue_idx;
DROP INDEX IF EXISTS dms_case_thv_one_open;
CREATE UNIQUE INDEX dms_case_thv_one_open ON dms_case_thv (tenant_id, case_id) WHERE status = 'ACTIVE';

-- ===== 3. Bỏ công tắc và duyệt =====
DROP FUNCTION dms_thv_assign_mode_get(uuid, uuid, uuid);
DROP FUNCTION dms_thv_assign_mode_set(uuid, uuid, uuid, text, text);
DROP FUNCTION dms_thv_assign_decide(uuid, uuid, uuid[], boolean, text);
DROP FUNCTION dms_thv_assign_queue(uuid, uuid, uuid, text);

-- ===== 4. Gắn THV luôn có quyền ngay =====
CREATE OR REPLACE FUNCTION dms_thv_assign(p_tenant uuid, p_actor uuid, p_case uuid, p_thv uuid, p_ack boolean, p_reason text DEFAULT NULL::text)
 RETURNS vibang_op
 LANGUAGE plpgsql
AS $function$
DECLARE
  c dms_case_files; cur dms_case_thv; is_admin boolean; st text; new_id uuid;
  ref text; link text; me text;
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
                         me || E' đã gỡ bạn khỏi việc phụ trách hồ sơ này.\nBạn không còn xem được hồ sơ này nữa. Cần xem lại, hãy liên hệ quản trị viên của văn phòng.', NULL, p_case, 'work');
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
                         me || E' đã chuyển hồ sơ này cho THV khác.\nBạn không còn xem được hồ sơ này nữa. Cần xem lại, hãy liên hệ quản trị viên của văn phòng.', NULL, p_case, 'work');
    END IF;
  END IF;

  st := 'ACTIVE';
  INSERT INTO dms_case_thv (tenant_id, office_id, case_id, thv_user_id, assigned_by, status, auto_applied, decided_by, decided_at)
  VALUES (p_tenant, c.office_id, p_case, p_thv, p_actor, st, st = 'ACTIVE', CASE WHEN st = 'ACTIVE' THEN p_actor END,
          CASE WHEN st = 'ACTIVE' THEN now() END)
  RETURNING id INTO new_id;
  PERFORM dms_audit_rec(p_tenant, c.office_id, p_actor, 'dms.thv.assign', 'case', p_case,
                        jsonb_build_object('thv_user_id', p_thv, 'status', st, 'assign_id', new_id,
                                           'replaced_thv', CASE WHEN cur.id IS NOT NULL THEN cur.thv_user_id END,
                                           'reason', nullif(btrim(coalesce(p_reason, '')), '')));
  PERFORM app_notify(p_tenant, p_thv, c.office_id, 'case.thv_assigned', 'Bạn được gắn phụ trách ' || ref,
                       me || E' đã gắn bạn phụ trách hồ sơ này.\nBạn xem được hồ sơ, tải tệp xuống và tải bản scan lên được. Mở hồ sơ để làm việc.', link, p_case, 'work');
  RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign', true,
                      'CASE_THV_ASSIGNED', c.office_id, NULL, p_case::text);
END $function$;

DROP FUNCTION dms_thv_assign_mode_of(uuid, uuid);

-- ===== 5. Hàm đọc chỉ xét ACTIVE =====
CREATE OR REPLACE FUNCTION dms_thv_assign_for(p_tenant uuid, p_actor uuid, p_cases uuid[])
 RETURNS TABLE(case_id uuid, assign_id uuid, status text, thv_user_id uuid, thv_label text, assigned_by uuid, assigned_by_label text, assigned_at timestamp with time zone, valid boolean)
 LANGUAGE sql
 STABLE
AS $function$
  SELECT t.case_id, t.id, t.status, t.thv_user_id, dms_user_label(t.tenant_id, t.thv_user_id), t.assigned_by,
         dms_user_label(t.tenant_id, t.assigned_by), t.assigned_at, dms_thv_valid(t.tenant_id, t.office_id, t.thv_user_id)
    FROM dms_case_thv t
    JOIN dms_case_files c ON c.id = t.case_id AND c.tenant_id = t.tenant_id
   WHERE t.tenant_id = p_tenant AND t.case_id = ANY (p_cases) AND t.status = 'ACTIVE'
     AND dms_case_visible(p_tenant, p_actor, c.office_id, c.domain, c.status, c.created_by, c.branch_id, c.id)
$function$;

CREATE OR REPLACE FUNCTION dms_thv_assign_stale(p_tenant uuid, p_actor uuid, p_office uuid)
 RETURNS TABLE(id uuid, case_id uuid, domain text, case_number text, case_status text, thv_user_id uuid, thv_label text, status text)
 LANGUAGE plpgsql
 STABLE
AS $function$
BEGIN
  IF NOT dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve') THEN RETURN; END IF;
  RETURN QUERY
    SELECT t.id, t.case_id, c.domain, c.case_number, c.status, t.thv_user_id, dms_user_label(p_tenant, t.thv_user_id), t.status
      FROM dms_case_thv t JOIN dms_case_files c ON c.id = t.case_id AND c.tenant_id = t.tenant_id
     WHERE t.tenant_id = p_tenant AND t.office_id = p_office AND t.status = 'ACTIVE'
       AND NOT dms_thv_valid(p_tenant, t.office_id, t.thv_user_id)
       AND c.status <> 'CANCELLED'
     ORDER BY t.assigned_at, t.id
     LIMIT 200;
END $function$;

CREATE OR REPLACE FUNCTION dms_thv_assign_unassigned(p_tenant uuid, p_actor uuid, p_office uuid)
 RETURNS TABLE(case_id uuid, domain text, title text, created_by uuid, created_by_label text, created_at timestamp with time zone, ledger_text text, suggested_thv uuid, suggested_label text)
 LANGUAGE plpgsql
 STABLE
AS $function$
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
       AND NOT EXISTS (SELECT 1 FROM dms_case_thv t WHERE t.tenant_id = c.tenant_id AND t.case_id = c.id AND t.status = 'ACTIVE')
     ORDER BY c.created_at DESC, c.id
     LIMIT 500;
END $function$;
