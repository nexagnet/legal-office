-- Gộp cấp chi nhánh về MỘT cách (chủ dự án chốt 17/12/2026: "ok, làm"): bảng dms_branch_access (theo người, có lý do, giữ lịch sử).
-- Cách cũ (branch_grants, cấp theo vai Văn thư / Kế toán qua đề xuất của Trưởng VP) không còn được đọc ở đâu nữa.
--   * Mọi dòng branch_grants hiện có được chép sang dms_branch_access (không ai mất quyền xem; người cấp = một Admin của văn phòng,
--     không có thì chính người đó; lý do "Chuyển từ cách cũ (cấp theo vai)"; có nhật ký `by: LEGACY_MIGRATION`). Dòng đã có thì bỏ qua.
--   * Hàm kiểm tra theo vai (of_can_read, of_ledger_can_read, td_authorize, vb_list_cases, vibang_authorize, vibang_actor_check) dùng
--     dms_branch_granted(); dms_branch_ids / dms_user_branch_names / dms_branch_access_list / of_search_members chỉ đọc dms_branch_access.
--   * Đề xuất cấp / thu hồi chi nhánh và thêm thành viên có chi nhánh (ad_access_decide) ghi thẳng vào dms_branch_access. Gỡ vai
--     (REVOKE_ROLE) không tự thu chi nhánh: chi nhánh do Admin thu hồi riêng, có lý do.
--   * Bảng branch_grants KHÔNG xóa (không xóa dữ liệu đã lưu) và không còn được đọc. Trigger tương thích: ghi thêm dòng vào branch_grants
--     thì tự cấp bên dms_branch_access (để mã cũ / test cũ vẫn chạy); sẽ bỏ khi không còn nơi nào ghi.
-- Dữ liệu giả lập.

-- ===== 1. Hàm trợ giúp =====
CREATE OR REPLACE FUNCTION dms_branch_granted(p_tenant uuid, p_user uuid, p_office uuid, p_branch uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM dms_branch_access a
                  WHERE a.tenant_id = p_tenant AND a.user_id = p_user AND a.office_id = p_office
                    AND a.branch_id = p_branch AND a.revoked_at IS NULL)
$$;

-- Cấp chi nhánh (đã có thì bỏ qua) + nhật ký.
CREATE OR REPLACE FUNCTION ad_branch_access_put(p_tenant uuid, p_office uuid, p_user uuid, p_branch uuid, p_by uuid, p_reason text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  INSERT INTO dms_branch_access (tenant_id, office_id, user_id, branch_id, granted_by, grant_reason)
  VALUES (p_tenant, p_office, p_user, p_branch, p_by, p_reason)
  ON CONFLICT (tenant_id, user_id, branch_id) WHERE revoked_at IS NULL DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN
    PERFORM dms_audit_rec(p_tenant, p_office, p_by, 'ad.branch_access.grant', 'user', p_user,
                          jsonb_build_object('branch', p_branch, 'reason', p_reason));
  END IF;
END $$;

-- Thu hồi chi nhánh (không có thì bỏ qua) + nhật ký.
CREATE OR REPLACE FUNCTION ad_branch_access_drop(p_tenant uuid, p_office uuid, p_user uuid, p_branch uuid, p_by uuid, p_reason text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  UPDATE dms_branch_access
     SET revoked_by = p_by, revoked_at = now(), revoke_reason = p_reason
   WHERE tenant_id = p_tenant AND office_id = p_office AND user_id = p_user AND branch_id = p_branch AND revoked_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN
    PERFORM dms_audit_rec(p_tenant, p_office, p_by, 'ad.branch_access.revoke', 'user', p_user,
                          jsonb_build_object('branch', p_branch, 'reason', p_reason));
  END IF;
END $$;

-- ===== 2. Chép dữ liệu cũ =====
DO $do$
DECLARE t uuid; r record; by_user uuid;
BEGIN
  FOR t IN SELECT DISTINCT tenant_id FROM branch_grants LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    FOR r IN
      SELECT DISTINCT ON (m.office_id, m.user_id, g.branch_id) m.office_id, m.user_id, g.branch_id
        FROM branch_grants g JOIN memberships m ON m.id = g.membership_id AND m.tenant_id = g.tenant_id
       WHERE g.tenant_id = t
       ORDER BY m.office_id, m.user_id, g.branch_id
    LOOP
      SELECT a.user_id INTO by_user FROM memberships a
       WHERE a.tenant_id = t AND a.office_id = r.office_id AND a.role = 'ADMIN'
       ORDER BY a.id LIMIT 1;
      by_user := coalesce(by_user, r.user_id);
      IF NOT dms_branch_granted(t, r.user_id, r.office_id, r.branch_id) THEN
        INSERT INTO dms_branch_access (tenant_id, office_id, user_id, branch_id, granted_by, grant_reason)
        VALUES (t, r.office_id, r.user_id, r.branch_id, by_user, 'Chuyển từ cách cũ (cấp theo vai)');
        PERFORM dms_audit_rec(t, r.office_id, by_user, 'ad.branch_access.grant', 'user', r.user_id,
                              jsonb_build_object('branch', r.branch_id, 'reason', 'Chuyển từ cách cũ (cấp theo vai)',
                                                 'by', 'LEGACY_MIGRATION'));
      END IF;
    END LOOP;
  END LOOP;
END $do$;

-- ===== 3. Trigger tương thích: ghi branch_grants thì tự cấp bên dms_branch_access =====
CREATE OR REPLACE FUNCTION branch_grants_mirror() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE m memberships%ROWTYPE; by_user uuid;
BEGIN
  SELECT * INTO m FROM memberships WHERE id = NEW.membership_id AND tenant_id = NEW.tenant_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT a.user_id INTO by_user FROM memberships a
   WHERE a.tenant_id = m.tenant_id AND a.office_id = m.office_id AND a.role = 'ADMIN' ORDER BY a.id LIMIT 1;
  PERFORM ad_branch_access_put(m.tenant_id, m.office_id, m.user_id, NEW.branch_id, coalesce(by_user, m.user_id),
                               'Cấp theo cách cũ (branch_grants)');
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS branch_grants_mirror_trg ON branch_grants;
CREATE TRIGGER branch_grants_mirror_trg AFTER INSERT ON branch_grants FOR EACH ROW EXECUTE FUNCTION branch_grants_mirror();
COMMENT ON TABLE branch_grants IS 'CŨ: không còn được đọc (từ 0171). Giữ làm lịch sử; ghi vào đây chỉ để tự cấp sang dms_branch_access.';

-- ===== 4. Các hàm đọc / ghi chuyển sang dms_branch_access =====
CREATE OR REPLACE FUNCTION public.of_can_read(p_tenant uuid, p_user uuid, p_office uuid, p_branch uuid, p_handler uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM memberships m
    WHERE m.tenant_id = p_tenant AND m.user_id = p_user AND m.office_id = p_office
      AND (m.role IN ('ADMIN', 'TRUONG_VP', 'THU_KY')
        OR (m.role IN ('VAN_THU', 'KE_TOAN') AND dms_branch_granted(p_tenant, m.user_id, m.office_id, p_branch))
        OR (m.role = 'THV' AND p_handler IS NOT NULL AND p_handler = p_user))
  );
$function$;

CREATE OR REPLACE FUNCTION public.of_ledger_can_read(p_tenant uuid, p_actor uuid, p_office uuid, p_branch uuid, p_handler uuid, p_thv_all boolean)
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM memberships m
    WHERE m.tenant_id = p_tenant AND m.user_id = p_actor AND m.office_id = p_office
      AND (m.role IN ('ADMIN', 'TRUONG_VP', 'THU_KY')
        OR (m.role = 'THV' AND (p_thv_all OR p_handler = p_actor))
        OR (m.role = 'VAN_THU' AND dms_branch_granted(p_tenant, m.user_id, m.office_id, p_branch)))
  )
$function$;

CREATE OR REPLACE FUNCTION public.td_authorize(p_tenant uuid, p_user uuid, p_office uuid, p_branch uuid, p_roles text[], p_handler uuid)
 RETURNS text
 LANGUAGE plpgsql
AS $function$
DECLARE has_role boolean; has_thv boolean;
BEGIN
  SELECT bool_or(true), coalesce(bool_or(m.role = 'THV'), false) INTO has_role, has_thv
  FROM memberships m
  WHERE m.tenant_id = p_tenant AND m.user_id = p_user AND m.office_id = p_office AND m.role = ANY (p_roles);
  IF has_role IS NULL THEN RETURN 'ROLE_LACKS_PERMISSION'; END IF;
  IF EXISTS (
    SELECT 1 FROM memberships m
    WHERE m.tenant_id = p_tenant AND m.user_id = p_user AND m.office_id = p_office AND m.role = ANY (p_roles)
      AND ((m.role = 'THV' AND p_handler IS NOT NULL AND p_handler = p_user)
        OR (m.role IN ('VAN_THU', 'KE_TOAN') AND dms_branch_granted(p_tenant, m.user_id, m.office_id, p_branch))
        OR m.role IN ('ADMIN', 'THU_KY', 'TRUONG_VP'))
  ) THEN RETURN NULL; END IF;
  RETURN CASE WHEN has_thv THEN 'NOT_ASSIGNED_HANDLER' ELSE 'BRANCH_NOT_GRANTED' END;
END $function$;

CREATE OR REPLACE FUNCTION public.vb_list_cases(p_tenant uuid, p_actor uuid, p_case uuid, p_limit integer)
 RETURNS TABLE(id uuid, office_id uuid, branch_id uuid, customer_id uuid, contract_id uuid, status text, title text, description text, responsible_thv_user_id uuid, created_at timestamp with time zone, version integer)
 LANGUAGE sql
 STABLE
AS $function$
  SELECT c.id, c.office_id, c.branch_id, c.customer_id, c.contract_id, c.status, c.title, c.description,
         c.responsible_thv_user_id, c.created_at, c.version
  FROM vibang_cases c
  WHERE c.tenant_id = p_tenant AND (p_case IS NULL OR c.id = p_case)
    AND EXISTS (
      SELECT 1 FROM memberships m
      WHERE m.tenant_id = p_tenant AND m.user_id = p_actor AND m.office_id = c.office_id
        AND (m.role IN ('ADMIN', 'TRUONG_VP', 'THU_KY', 'THV')
          OR (m.role IN ('VAN_THU', 'KE_TOAN') AND dms_branch_granted(p_tenant, m.user_id, m.office_id, c.branch_id))))
  ORDER BY c.created_at DESC, c.id
  LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)
$function$;

CREATE OR REPLACE FUNCTION public.vibang_authorize(p_tenant uuid, p_user uuid, c vibang_cases, p_roles text[])
 RETURNS text
 LANGUAGE plpgsql
AS $function$
DECLARE has_role boolean; has_thv boolean;
BEGIN
  SELECT bool_or(true), coalesce(bool_or(m.role = 'THV'), false) INTO has_role, has_thv
  FROM memberships m
  WHERE m.tenant_id = p_tenant AND m.user_id = p_user AND m.office_id = c.office_id AND m.role = ANY (p_roles);
  IF has_role IS NULL THEN RETURN 'ROLE_LACKS_PERMISSION'; END IF;
  IF EXISTS (
    SELECT 1 FROM memberships m
    WHERE m.tenant_id = p_tenant AND m.user_id = p_user AND m.office_id = c.office_id AND m.role = ANY (p_roles)
      AND ((m.role = 'THV' AND c.responsible_thv_user_id = p_user)
        OR (m.role IN ('VAN_THU', 'KE_TOAN') AND dms_branch_granted(p_tenant, m.user_id, m.office_id, c.branch_id))
        OR m.role IN ('ADMIN', 'THU_KY', 'TRUONG_VP'))
  ) THEN RETURN NULL; END IF;
  RETURN CASE WHEN has_thv THEN 'NOT_RESPONSIBLE_THV' ELSE 'BRANCH_NOT_GRANTED' END;
END $function$;

CREATE OR REPLACE FUNCTION public.vibang_actor_check(p_tenant uuid, p_user uuid, p_office uuid, p_branch uuid, p_role text, p_need_branch boolean)
 RETURNS text
 LANGUAGE plpgsql
AS $function$
DECLARE m_id uuid;
BEGIN
  SELECT m.id INTO m_id FROM memberships m
  WHERE m.tenant_id = p_tenant AND m.user_id = p_user AND m.office_id = p_office AND m.role = p_role
  LIMIT 1;
  IF m_id IS NULL THEN RETURN 'ROLE_LACKS_PERMISSION'; END IF;
  IF p_need_branch AND NOT dms_branch_granted(p_tenant, p_user, p_office, p_branch) THEN RETURN 'BRANCH_NOT_GRANTED'; END IF;
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.dms_branch_ids(p_tenant uuid, p_actor uuid, p_office uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE
AS $function$
  SELECT b.id FROM branches b
  WHERE b.tenant_id = p_tenant AND b.office_id = p_office AND NOT dms_user_suspended(p_tenant, p_actor)
    AND (
      dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve')
      OR EXISTS (SELECT 1 FROM dms_branch_access a
                 WHERE a.tenant_id = p_tenant AND a.user_id = p_actor AND a.branch_id = b.id AND a.revoked_at IS NULL)
    )
$function$;

CREATE OR REPLACE FUNCTION public.dms_user_branch_names(p_tenant uuid, p_user uuid, p_office uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
AS $function$
  SELECT coalesce(string_agg(b.name, ', ' ORDER BY b.name), '')
    FROM branches b
   WHERE b.tenant_id = p_tenant AND b.office_id = p_office
     AND (EXISTS (SELECT 1 FROM dms_branch_access a
                   WHERE a.tenant_id = p_tenant AND a.user_id = p_user AND a.branch_id = b.id AND a.revoked_at IS NULL))
$function$;

CREATE OR REPLACE FUNCTION public.dms_branch_access_list(p_tenant uuid, p_actor uuid, p_office uuid)
 RETURNS TABLE(user_id uuid, branch_id uuid, branch_name text, source text)
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF NOT (dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve')
          OR dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.propose')) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT a.user_id, a.branch_id, b.name, 'DMS'::text
    FROM dms_branch_access a JOIN branches b ON b.id = a.branch_id AND b.tenant_id = a.tenant_id
    WHERE a.tenant_id = p_tenant AND a.office_id = p_office AND a.revoked_at IS NULL
    ORDER BY 3, 1;
END $function$;

CREATE OR REPLACE FUNCTION public.of_search_members(p_tenant uuid, p_actor uuid, p_office uuid)
 RETURNS TABLE(user_id uuid, label text, role text, legal_signer boolean, has_login boolean, branches text[], suspended boolean, offboarded boolean)
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM memberships a WHERE a.tenant_id = p_tenant AND a.user_id = p_actor AND a.office_id = p_office AND a.role = 'ADMIN') THEN
    PERFORM vibang_audit(p_tenant, p_actor, 'of.members.search', false, 'ADMIN_ONLY', p_office, NULL, NULL);
    RETURN;
  END IF;
  PERFORM vibang_audit(p_tenant, p_actor, 'of.members.search', true, 'ALLOWED', p_office, NULL, NULL);
  RETURN QUERY
    SELECT m.user_id, ad_user_label(u.full_name, ac.email, u.external_ref), m.role, m.legal_signer, ac.user_id IS NOT NULL,
           coalesce((SELECT array_agg(DISTINCT b.name ORDER BY b.name) FROM branches b
                     WHERE b.tenant_id = p_tenant AND b.id IN (
                       SELECT a.branch_id FROM dms_branch_access a
                       WHERE a.tenant_id = p_tenant AND a.user_id = m.user_id AND a.office_id = p_office AND a.revoked_at IS NULL)),
                   ARRAY[]::text[]),
           u.suspended_at IS NOT NULL, u.offboarded_at IS NOT NULL
    FROM memberships m
    JOIN users u ON u.id = m.user_id AND u.tenant_id = m.tenant_id
    LEFT JOIN auth_credentials ac ON ac.user_id = m.user_id AND ac.tenant_id = m.tenant_id
    WHERE m.tenant_id = p_tenant AND m.office_id = p_office
    UNION ALL
    SELECT u.id, ad_user_label(u.full_name, ac.email, u.external_ref), NULL::text, false, ac.user_id IS NOT NULL, ARRAY[]::text[],
           u.suspended_at IS NOT NULL, u.offboarded_at IS NOT NULL
    FROM users u
    LEFT JOIN auth_credentials ac ON ac.user_id = u.id AND ac.tenant_id = u.tenant_id
    WHERE u.tenant_id = p_tenant
      AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.user_id = u.id AND m.office_id = p_office)
    ORDER BY 3 NULLS LAST, 2, 1;
END $function$;

CREATE OR REPLACE FUNCTION public.ad_access_decide(p_tenant uuid, p_actor uuid, p_request uuid, p_approve boolean, p_note text)
 RETURNS vibang_op
 LANGUAGE plpgsql
AS $function$
DECLARE r ad_access_requests%ROWTYPE; denied text; mid uuid;
BEGIN
  SELECT * INTO r FROM ad_access_requests WHERE id = p_request AND tenant_id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN RETURN vibang_audit(p_tenant, p_actor, 'ad.access.decide', false, 'REQUEST_NOT_FOUND', NULL, NULL, NULL); END IF;
  IF NOT EXISTS (SELECT 1 FROM memberships a WHERE a.tenant_id = p_tenant AND a.user_id = p_actor AND a.office_id = r.office_id AND a.role = 'TRUONG_VP') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.access.decide', false, 'HEAD_ONLY', r.office_id, NULL, NULL);
  END IF;
  IF r.proposed_by = p_actor THEN RETURN vibang_audit(p_tenant, p_actor, 'ad.access.decide', false, 'SEPARATE_APPROVER_REQUIRED', r.office_id, NULL, NULL); END IF;
  IF r.target_user_id = p_actor AND r.kind <> 'SET_LEGAL_SIGNER' THEN RETURN vibang_audit(p_tenant, p_actor, 'ad.access.decide', false, 'SELF_TARGET_NOT_ALLOWED', r.office_id, NULL, NULL); END IF;
  IF r.status <> 'PENDING' THEN RETURN vibang_audit(p_tenant, p_actor, 'ad.access.decide', false, 'REQUEST_FINAL', r.office_id, NULL, NULL); END IF;
  IF p_approve IS NULL THEN RETURN vibang_audit(p_tenant, p_actor, 'ad.access.decide', false, 'INVALID_REQUEST', r.office_id, NULL, NULL); END IF;
  IF NOT p_approve THEN
    IF btrim(coalesce(p_note, '')) = '' THEN RETURN vibang_audit(p_tenant, p_actor, 'ad.access.decide', false, 'REASON_REQUIRED', r.office_id, NULL, NULL); END IF;
    UPDATE ad_access_requests SET status = 'REJECTED', decided_by = p_actor, decided_at = now(), decision_note = btrim(p_note) WHERE id = r.id AND tenant_id = p_tenant;
    RETURN vibang_audit(p_tenant, p_actor, 'ad.access.decide', true, 'ALLOWED', r.office_id, NULL, 'REJECTED');
  END IF;
  denied := ad_access_check(p_tenant, r.office_id, r.target_user_id, r.kind, r.role, r.flag, r.branch_id);
  IF denied IS NOT NULL THEN RETURN vibang_audit(p_tenant, p_actor, 'ad.access.decide', false, denied, r.office_id, NULL, NULL); END IF;
  IF r.kind = 'ADD_MEMBER' THEN
    INSERT INTO memberships (tenant_id, user_id, office_id, role, legal_signer)
    VALUES (p_tenant, r.target_user_id, r.office_id, r.role, coalesce(r.flag, false)) RETURNING id INTO mid;
    IF r.branch_id IS NOT NULL THEN
      PERFORM ad_branch_access_put(p_tenant, r.office_id, r.target_user_id, r.branch_id, p_actor, 'Cấp khi thêm thành viên (đề xuất được duyệt)');
    END IF;
  ELSIF r.kind = 'GRANT_ROLE' THEN
    INSERT INTO memberships (tenant_id, user_id, office_id, role) VALUES (p_tenant, r.target_user_id, r.office_id, r.role);
  ELSIF r.kind = 'REVOKE_ROLE' THEN
    DELETE FROM memberships m WHERE m.tenant_id = p_tenant AND m.user_id = r.target_user_id AND m.office_id = r.office_id AND m.role = r.role;
  ELSIF r.kind = 'SET_LEGAL_SIGNER' THEN
    UPDATE memberships m SET legal_signer = r.flag
    WHERE m.tenant_id = p_tenant AND m.user_id = r.target_user_id AND m.office_id = r.office_id AND m.role IN ('ADMIN', 'TRUONG_VP');
  ELSIF r.kind = 'GRANT_BRANCH' THEN
    IF EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.user_id = r.target_user_id AND m.office_id = r.office_id AND m.role IN ('VAN_THU', 'KE_TOAN')) THEN
      PERFORM ad_branch_access_put(p_tenant, r.office_id, r.target_user_id, r.branch_id, p_actor, 'Cấp chi nhánh (đề xuất được duyệt)');
    END IF;
  ELSE
    PERFORM ad_branch_access_drop(p_tenant, r.office_id, r.target_user_id, r.branch_id, p_actor, 'Thu hồi chi nhánh (đề xuất được duyệt)');
  END IF;
  UPDATE ad_access_requests SET status = 'APPROVED', decided_by = p_actor, decided_at = now(), decision_note = nullif(btrim(coalesce(p_note, '')), '')
  WHERE id = r.id AND tenant_id = p_tenant;
  RETURN vibang_audit(p_tenant, p_actor, 'ad.access.decide', true, 'ALLOWED', r.office_id, NULL, 'APPROVED');
END $function$;
