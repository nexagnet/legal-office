-- Ngưng / mở lại địa điểm (chi nhánh) (chủ dự án chốt 17/12/2026: "ok").
-- Chi nhánh không xóa được (hồ sơ, sổ, nhật ký tham chiếu). Khi một chi nhánh đóng cửa, Admin NGƯNG nó:
--   * Chi nhánh ngưng không còn hiện trong ô chọn khi tạo hồ sơ mới, không cấp thêm cho ai, không gán hồ sơ chưa có chi nhánh vào,
--     không thêm thành viên vào. Ngưng không đụng dữ liệu: hồ sơ cũ, sổ, tệp, nhật ký giữ nguyên và vẫn xem được theo chi nhánh đó.
--   * Thu hồi chi nhánh đã cấp vẫn làm được. Mở lại được bất cứ lúc nào.
--   * Chỉ Admin; bắt buộc lý do (cả ngưng lẫn mở lại); ghi nhật ký; không ngưng được chi nhánh đang hoạt động cuối cùng
--     của văn phòng (văn phòng luôn có ít nhất 1 chi nhánh, xem 0168).
-- Mã lỗi mới: BRANCH_INACTIVE, BRANCH_LAST_ACTIVE.
-- Dữ liệu giả lập.

ALTER TABLE branches
  ADD COLUMN IF NOT EXISTS inactive_at timestamptz,
  ADD COLUMN IF NOT EXISTS inactive_by uuid,
  ADD COLUMN IF NOT EXISTS inactive_reason text;
ALTER TABLE branches DROP CONSTRAINT IF EXISTS branches_inactive_shape_chk;
ALTER TABLE branches ADD CONSTRAINT branches_inactive_shape_chk CHECK (
  (inactive_at IS NULL) = (inactive_by IS NULL) AND (inactive_at IS NULL) = (inactive_reason IS NULL)
  AND (inactive_reason IS NULL OR (btrim(inactive_reason) <> '' AND length(inactive_reason) <= 1000)));

CREATE OR REPLACE FUNCTION ad_branch_set_active(p_tenant uuid, p_actor uuid, p_office uuid, p_branch uuid, p_active boolean, p_reason text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE act text := CASE WHEN p_active THEN 'ad.branch.reopen' ELSE 'ad.branch.deactivate' END; b branches%ROWTYPE;
BEGIN
  IF NOT of_is_office_admin(p_tenant, p_actor, p_office) THEN
    RETURN vibang_audit(p_tenant, p_actor, act, false, 'ADMIN_ONLY', p_office, NULL, NULL);
  END IF;
  IF p_active IS NULL OR btrim(coalesce(p_reason, '')) = '' OR length(p_reason) > 1000 THEN
    RETURN vibang_audit(p_tenant, p_actor, act, false, 'REASON_REQUIRED', p_office, p_branch, NULL);
  END IF;
  -- Khóa mọi chi nhánh của văn phòng (theo thứ tự id) trước khi đếm: hai Admin ngưng cùng lúc hai chi nhánh cuối thì
  -- người sau phải đợi và thấy đúng trạng thái, văn phòng không bao giờ còn 0 chi nhánh hoạt động.
  PERFORM 1 FROM branches x WHERE x.tenant_id = p_tenant AND x.office_id = p_office ORDER BY x.id FOR UPDATE;
  SELECT * INTO b FROM branches x WHERE x.id = p_branch AND x.tenant_id = p_tenant AND x.office_id = p_office;
  IF NOT FOUND THEN
    RETURN vibang_audit(p_tenant, p_actor, act, false, 'BRANCH_NOT_FOUND', p_office, NULL, NULL);
  END IF;
  IF p_active THEN
    IF b.inactive_at IS NULL THEN RETURN vibang_audit(p_tenant, p_actor, act, false, 'NO_CHANGE', p_office, p_branch, NULL); END IF;
    UPDATE branches SET inactive_at = NULL, inactive_by = NULL, inactive_reason = NULL WHERE id = p_branch AND tenant_id = p_tenant;
  ELSE
    IF b.inactive_at IS NOT NULL THEN RETURN vibang_audit(p_tenant, p_actor, act, false, 'NO_CHANGE', p_office, p_branch, NULL); END IF;
    IF NOT EXISTS (SELECT 1 FROM branches x WHERE x.tenant_id = p_tenant AND x.office_id = p_office AND x.id <> p_branch AND x.inactive_at IS NULL) THEN
      RETURN vibang_audit(p_tenant, p_actor, act, false, 'BRANCH_LAST_ACTIVE', p_office, p_branch, NULL);
    END IF;
    UPDATE branches SET inactive_at = now(), inactive_by = p_actor, inactive_reason = btrim(p_reason) WHERE id = p_branch AND tenant_id = p_tenant;
  END IF;
  PERFORM dms_audit_rec(p_tenant, p_office, p_actor, act, 'branch', p_branch,
                        jsonb_build_object('branch_name', b.name, 'reason', btrim(p_reason)));
  RETURN vibang_audit(p_tenant, p_actor, act, true, CASE WHEN p_active THEN 'BRANCH_REOPENED' ELSE 'BRANCH_DEACTIVATED' END,
                      p_office, p_branch, p_branch::text);
END $$;

-- Các hàm kiểm tra / chọn chi nhánh: chi nhánh ngưng không dùng cho việc mới.
CREATE OR REPLACE FUNCTION public.ad_access_check(p_tenant uuid, p_office uuid, p_user uuid, p_kind text, p_role text, p_flag boolean, p_branch uuid)
 RETURNS text
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users u WHERE u.id = p_user AND u.tenant_id = p_tenant) THEN RETURN 'USER_NOT_FOUND'; END IF;
  IF p_branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM branches b WHERE b.id = p_branch AND b.tenant_id = p_tenant AND b.office_id = p_office) THEN
    RETURN 'BRANCH_NOT_FOUND';
  END IF;
  IF p_branch IS NOT NULL AND p_kind IS DISTINCT FROM 'REVOKE_BRANCH'
     AND EXISTS (SELECT 1 FROM branches b WHERE b.id = p_branch AND b.tenant_id = p_tenant AND b.inactive_at IS NOT NULL) THEN
    RETURN 'BRANCH_INACTIVE';
  END IF;
  IF p_kind = 'ADD_MEMBER' THEN
    IF EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.office_id = p_office AND m.user_id = p_user) THEN RETURN 'ROLE_ALREADY_GRANTED'; END IF;
    IF p_flag IS TRUE AND p_role NOT IN ('ADMIN', 'TRUONG_VP') THEN RETURN 'SIGNER_ROLE_INVALID'; END IF;
    IF p_branch IS NOT NULL AND p_role NOT IN ('VAN_THU', 'KE_TOAN') THEN RETURN 'BRANCH_ROLE_INVALID'; END IF;
  ELSIF p_kind = 'GRANT_ROLE' THEN
    IF EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.office_id = p_office AND m.user_id = p_user AND m.role = p_role) THEN RETURN 'ROLE_ALREADY_GRANTED'; END IF;
  ELSIF p_kind = 'REVOKE_ROLE' THEN
    IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.office_id = p_office AND m.user_id = p_user AND m.role = p_role) THEN RETURN 'ROLE_NOT_HELD'; END IF;
    IF p_role = 'ADMIN' AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.office_id = p_office AND m.role = 'ADMIN' AND m.user_id <> p_user) THEN
      RETURN 'LAST_ADMIN';
    END IF;
  ELSIF p_kind = 'SET_LEGAL_SIGNER' THEN
    IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.office_id = p_office AND m.user_id = p_user AND m.role IN ('ADMIN', 'TRUONG_VP')) THEN
      RETURN 'SIGNER_ROLE_INVALID';
    END IF;
  ELSIF p_kind IN ('GRANT_BRANCH', 'REVOKE_BRANCH') THEN
    IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.office_id = p_office AND m.user_id = p_user AND m.role IN ('VAN_THU', 'KE_TOAN')) THEN
      RETURN 'BRANCH_ROLE_INVALID';
    END IF;
  ELSE
    RETURN 'INVALID_REQUEST';
  END IF;
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.ad_member_add(p_tenant uuid, p_actor uuid, p_office uuid, p_email text, p_full_name text, p_role text, p_flag boolean, p_branch uuid, p_hash text, p_reason text)
 RETURNS vibang_op
 LANGUAGE plpgsql
AS $function$
DECLARE em text := lower(btrim(coalesce(p_email, ''))); uid uuid; rid uuid;
BEGIN
  IF NOT of_is_office_admin(p_tenant, p_actor, p_office) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.add', false, 'ADMIN_ONLY', p_office, NULL, NULL);
  END IF;
  IF em !~ '^[^@\s]+@[^@\s]+$' OR length(em) > 254 OR p_hash IS NULL OR btrim(p_hash) = ''
     OR btrim(coalesce(p_full_name, '')) = '' OR length(p_full_name) > 200
     OR p_role IS NULL OR p_role NOT IN ('ADMIN', 'TRUONG_VP', 'THV', 'THU_KY', 'VAN_THU', 'KE_TOAN') OR p_flag IS NULL THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.add', false, 'INVALID_REQUEST', p_office, NULL, NULL);
  END IF;
  IF btrim(coalesce(p_reason, '')) = '' THEN RETURN vibang_audit(p_tenant, p_actor, 'ad.member.add', false, 'REASON_REQUIRED', p_office, NULL, NULL); END IF;
  IF p_flag AND p_role NOT IN ('ADMIN', 'TRUONG_VP') THEN RETURN vibang_audit(p_tenant, p_actor, 'ad.member.add', false, 'SIGNER_ROLE_INVALID', p_office, NULL, NULL); END IF;
  IF p_branch IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM branches b WHERE b.id = p_branch AND b.tenant_id = p_tenant AND b.office_id = p_office) THEN
      RETURN vibang_audit(p_tenant, p_actor, 'ad.member.add', false, 'BRANCH_NOT_FOUND', p_office, NULL, NULL);
    END IF;
    IF EXISTS (SELECT 1 FROM branches b WHERE b.id = p_branch AND b.tenant_id = p_tenant AND b.inactive_at IS NOT NULL) THEN
      RETURN vibang_audit(p_tenant, p_actor, 'ad.member.add', false, 'BRANCH_INACTIVE', p_office, p_branch, NULL);
    END IF;
    IF p_role NOT IN ('VAN_THU', 'KE_TOAN') THEN RETURN vibang_audit(p_tenant, p_actor, 'ad.member.add', false, 'BRANCH_ROLE_INVALID', p_office, NULL, NULL); END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM auth_credentials c WHERE c.tenant_id = p_tenant AND c.email = em) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.add', false, 'EMAIL_IN_USE', p_office, NULL, NULL);
  END IF;
  INSERT INTO users (tenant_id, external_ref, full_name) VALUES (p_tenant, em, btrim(p_full_name)) RETURNING id INTO uid;
  INSERT INTO auth_credentials (tenant_id, user_id, email, password_hash) VALUES (p_tenant, uid, em, p_hash);
  INSERT INTO ad_access_requests (tenant_id, office_id, target_user_id, kind, role, flag, branch_id, reason, proposed_by)
  VALUES (p_tenant, p_office, uid, 'ADD_MEMBER', p_role, p_flag, p_branch, btrim(p_reason), p_actor) RETURNING id INTO rid;
  RETURN vibang_audit(p_tenant, p_actor, 'ad.member.add', true, 'ALLOWED', p_office, NULL, rid::text);
END $function$;

CREATE OR REPLACE FUNCTION public.dms_cases_assign_branch(p_tenant uuid, p_actor uuid, p_office uuid, p_cases uuid[], p_branch uuid)
 RETURNS vibang_op
 LANGUAGE plpgsql
AS $function$
DECLARE n integer; cid uuid; bname text;
BEGIN
  IF NOT dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.case.assign_branch', false, 'ADMIN_ONLY', p_office, NULL, NULL);
  END IF;
  IF p_cases IS NULL OR cardinality(p_cases) = 0 OR cardinality(p_cases) > 500 THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.case.assign_branch', false, 'INVALID_INPUT', p_office, NULL, NULL);
  END IF;
  SELECT b.name INTO bname FROM branches b WHERE b.id = p_branch AND b.tenant_id = p_tenant AND b.office_id = p_office;
  IF NOT FOUND THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.case.assign_branch', false, 'BRANCH_NOT_FOUND', p_office, NULL, NULL);
  END IF;
  IF EXISTS (SELECT 1 FROM branches b WHERE b.id = p_branch AND b.tenant_id = p_tenant AND b.inactive_at IS NOT NULL) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.case.assign_branch', false, 'BRANCH_INACTIVE', p_office, p_branch, NULL);
  END IF;
  SELECT count(*) INTO n FROM dms_case_files c
   WHERE c.tenant_id = p_tenant AND c.office_id = p_office AND c.id = ANY (p_cases) AND c.branch_id IS NULL;
  IF n <> (SELECT count(DISTINCT x) FROM unnest(p_cases) x) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.case.assign_branch', false, 'CASE_NOT_UNASSIGNED', p_office, p_branch, NULL);
  END IF;
  FOR cid IN SELECT DISTINCT x FROM unnest(p_cases) x LOOP
    UPDATE dms_case_files SET branch_id = p_branch WHERE id = cid AND tenant_id = p_tenant;
    PERFORM dms_audit_rec(p_tenant, p_office, p_actor, 'dms.case.set_branch', 'case', cid,
                          jsonb_build_object('branch', p_branch, 'branch_name', bname, 'by', 'ADMIN_BACKFILL'));
  END LOOP;
  PERFORM dms_audit_rec(p_tenant, p_office, p_actor, 'ad.case.assign_branch', 'branch', p_branch,
                        jsonb_build_object('count', n, 'branch_name', bname));
  RETURN vibang_audit(p_tenant, p_actor, 'ad.case.assign_branch', true, 'BRANCH_ASSIGNED', p_office, p_branch, n::text);
END $function$;

CREATE OR REPLACE FUNCTION public.dms_branch_access_set(p_tenant uuid, p_actor uuid, p_office uuid, p_user uuid, p_branch uuid, p_grant boolean, p_reason text)
 RETURNS vibang_op
 LANGUAGE plpgsql
AS $function$
DECLARE act text := CASE WHEN p_grant THEN 'ad.branch_access.grant' ELSE 'ad.branch_access.revoke' END; row_id uuid;
BEGIN
  IF NOT dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve') THEN
    RETURN vibang_audit(p_tenant, p_actor, act, false, 'ADMIN_ONLY', p_office, NULL, NULL);
  END IF;
  IF p_grant IS NULL OR btrim(coalesce(p_reason, '')) = '' OR length(p_reason) > 1000 THEN
    RETURN vibang_audit(p_tenant, p_actor, act, false, 'REASON_REQUIRED', p_office, NULL, NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.user_id = p_user AND m.office_id = p_office) THEN
    RETURN vibang_audit(p_tenant, p_actor, act, false, 'USER_NOT_FOUND', p_office, NULL, NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM branches b WHERE b.id = p_branch AND b.tenant_id = p_tenant AND b.office_id = p_office) THEN
    RETURN vibang_audit(p_tenant, p_actor, act, false, 'BRANCH_NOT_FOUND', p_office, NULL, NULL);
  END IF;
  IF p_grant AND EXISTS (SELECT 1 FROM branches b WHERE b.id = p_branch AND b.tenant_id = p_tenant AND b.inactive_at IS NOT NULL) THEN
    RETURN vibang_audit(p_tenant, p_actor, act, false, 'BRANCH_INACTIVE', p_office, p_branch, NULL);
  END IF;
  SELECT a.id INTO row_id FROM dms_branch_access a
   WHERE a.tenant_id = p_tenant AND a.user_id = p_user AND a.branch_id = p_branch AND a.revoked_at IS NULL FOR UPDATE;
  IF p_grant THEN
    IF row_id IS NOT NULL THEN RETURN vibang_audit(p_tenant, p_actor, act, false, 'NO_CHANGE', p_office, p_branch, p_user::text); END IF;
    INSERT INTO dms_branch_access (tenant_id, office_id, user_id, branch_id, granted_by, grant_reason)
    VALUES (p_tenant, p_office, p_user, p_branch, p_actor, btrim(p_reason));
  ELSE
    IF row_id IS NULL THEN RETURN vibang_audit(p_tenant, p_actor, act, false, 'NO_CHANGE', p_office, p_branch, p_user::text); END IF;
    UPDATE dms_branch_access SET revoked_by = p_actor, revoked_at = now(), revoke_reason = btrim(p_reason) WHERE id = row_id;
  END IF;
  PERFORM dms_audit_rec(p_tenant, p_office, p_actor, act, 'user', p_user, jsonb_build_object('branch', p_branch, 'reason', btrim(p_reason)));
  RETURN vibang_audit(p_tenant, p_actor, act, true, CASE WHEN p_grant THEN 'BRANCH_ACCESS_GRANTED' ELSE 'BRANCH_ACCESS_REVOKED' END,
                      p_office, p_branch, p_user::text);
END $function$;

CREATE OR REPLACE FUNCTION public.dms_case_create_draft(p_tenant uuid, p_actor uuid, p_office uuid, p_domain text, p_title text, p_attributes jsonb, p_branch uuid DEFAULT NULL::uuid)
 RETURNS vibang_op
 LANGUAGE plpgsql
AS $function$
DECLARE chosen uuid := p_branch; ids uuid[]; r vibang_op; has_branches boolean;
BEGIN
  -- Không đủ quyền tạo nháp / dữ liệu sai: để hàm lõi trả đúng mã như trước, không lộ gì về chi nhánh.
  IF dms_authorize(p_tenant, p_actor, p_office, p_domain, 'draft', p_actor) IS NOT NULL THEN
    RETURN dms_case_create_draft_core(p_tenant, p_actor, p_office, p_domain, p_title, p_attributes);
  END IF;
  SELECT EXISTS (SELECT 1 FROM branches b WHERE b.tenant_id = p_tenant AND b.office_id = p_office) INTO has_branches;
  IF p_branch IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM branches b WHERE b.id = p_branch AND b.tenant_id = p_tenant AND b.office_id = p_office) THEN
      RETURN vibang_audit(p_tenant, p_actor, 'dms.case.create', false, 'BRANCH_NOT_FOUND', p_office, NULL, p_domain);
    END IF;
    IF EXISTS (SELECT 1 FROM branches b WHERE b.id = p_branch AND b.tenant_id = p_tenant AND b.inactive_at IS NOT NULL) THEN
      RETURN vibang_audit(p_tenant, p_actor, 'dms.case.create', false, 'BRANCH_INACTIVE', p_office, p_branch, p_domain);
    END IF;
    IF NOT dms_user_in_branch(p_tenant, p_actor, p_office, p_branch) THEN
      RETURN vibang_audit(p_tenant, p_actor, 'dms.case.create', false, 'BRANCH_NOT_GRANTED', p_office, p_branch, p_domain);
    END IF;
  ELSIF has_branches THEN
    SELECT array_agg(i) INTO ids FROM dms_branch_ids(p_tenant, p_actor, p_office) i
     WHERE EXISTS (SELECT 1 FROM branches b WHERE b.id = i AND b.tenant_id = p_tenant AND b.inactive_at IS NULL);
    IF ids IS NULL THEN
      RETURN vibang_audit(p_tenant, p_actor, 'dms.case.create', false, 'BRANCH_NOT_GRANTED', p_office, NULL, p_domain);
    ELSIF cardinality(ids) = 1 THEN
      chosen := ids[1];
    ELSE
      RETURN vibang_audit(p_tenant, p_actor, 'dms.case.create', false, 'BRANCH_REQUIRED', p_office, NULL, p_domain);
    END IF;
  END IF;
  r := dms_case_create_draft_core(p_tenant, p_actor, p_office, p_domain, p_title, p_attributes);
  IF r.ok AND chosen IS NOT NULL THEN
    UPDATE dms_case_files SET branch_id = chosen WHERE id = r.label::uuid AND tenant_id = p_tenant;
    PERFORM dms_audit_rec(p_tenant, p_office, p_actor, 'dms.case.set_branch', 'case', r.label::uuid, jsonb_build_object('branch', chosen));
  END IF;
  RETURN r;
END $function$;

CREATE OR REPLACE FUNCTION public.dms_my_branches(p_tenant uuid, p_actor uuid, p_office uuid)
 RETURNS TABLE(branch_id uuid, branch_name text)
 LANGUAGE sql
 STABLE
AS $function$
  SELECT b.id, b.name FROM branches b
  WHERE b.tenant_id = p_tenant AND b.inactive_at IS NULL AND b.id IN (SELECT dms_branch_ids(p_tenant, p_actor, p_office))
  ORDER BY b.name
$function$;

CREATE OR REPLACE FUNCTION public.of_search_office_settings(p_tenant uuid, p_actor uuid, p_office uuid)
 RETURNS TABLE(office_name text, legal_name text, display_name text, number_rule text, branches jsonb)
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.user_id = p_actor AND m.office_id = p_office) THEN
    PERFORM vibang_audit(p_tenant, p_actor, 'of.settings.read', false, 'ROLE_LACKS_PERMISSION', p_office, NULL, NULL);
    RETURN;
  END IF;
  PERFORM vibang_audit(p_tenant, p_actor, 'of.settings.read', true, 'ALLOWED', p_office, NULL, NULL);
  RETURN QUERY
    SELECT o.name, coalesce(s.legal_name, o.name), coalesce(s.display_name, o.name), '<số>/<năm>/VB-THV'::text,
           coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'inactive', b.inactive_at IS NOT NULL) ORDER BY b.name, b.id)
                     FROM branches b WHERE b.tenant_id = p_tenant AND b.office_id = p_office), '[]'::jsonb)
    FROM offices o LEFT JOIN office_settings s ON s.office_id = o.id AND s.tenant_id = o.tenant_id
    WHERE o.id = p_office AND o.tenant_id = p_tenant;
END $function$;
