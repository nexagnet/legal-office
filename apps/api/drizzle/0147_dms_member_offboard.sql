-- Nhân viên nghỉ việc: Admin "xóa tài khoản" = cho nghỉ việc (xóa mềm), chặn truy cập ngay, GIỮ NGUYÊN lịch sử.
--   * Không xóa dòng nào: người dùng, thành viên nhóm, hồ sơ, tài liệu và nhật ký do người đó tạo vẫn còn và vẫn hiện đúng tên
--     (hồ sơ, tệp và nhật ký là bất biến; xóa cứng người dùng sẽ làm đứt khóa ngoại và mất dấu vết người thực hiện).
--   * Nghỉ việc khác "Tạm khóa" (0089): tạm khóa là tạm thời, nghỉ việc là kết thúc làm việc; danh sách thành viên mặc định chỉ hiện người đang hoạt động.
--   * Chặn có hiệu lực ngay, kể cả phiên đang đăng nhập: mọi cổng chặn của 0089 đều đi qua dms_user_suspended(), nay trả true cho cả
--     tài khoản đã nghỉ việc (au_session không trả phiên, au_login_ok từ chối, đăng nhập qua email bị chặn, mọi hàm quyền trả "không có quyền").
--     Hàm này còn thu hồi mọi phiên đang mở.
--   * Chỉ người có quyền duyệt phân quyền (Admin) thực hiện, luôn có lý do và nhật ký. Không tự cho mình nghỉ việc; không cho người
--     duyệt cuối cùng của văn phòng nghỉ việc.
--   * Khôi phục (nhân viên quay lại): Admin mở lại cũng có lý do và nhật ký; quyền theo nhóm hiện có trở lại.
-- Tương thích ngược: chỉ thêm cột (NULL), thêm hàm, đổi định nghĩa hàm; không động đến dữ liệu hiện có.

ALTER TABLE users
  ADD COLUMN offboarded_at timestamptz,
  ADD COLUMN offboarded_by uuid,
  ADD COLUMN offboard_reason text CHECK (offboard_reason IS NULL OR (btrim(offboard_reason) <> '' AND length(offboard_reason) <= 1000)),
  ADD CONSTRAINT users_offboard_shape_chk CHECK ((offboarded_at IS NULL) = (offboard_reason IS NULL));

-- "Bị chặn truy cập" = tạm khóa HOẶC đã nghỉ việc.
CREATE OR REPLACE FUNCTION dms_user_suspended(p_tenant uuid, p_user uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM users u
                 WHERE u.tenant_id = p_tenant AND u.id = p_user AND (u.suspended_at IS NOT NULL OR u.offboarded_at IS NOT NULL))
$$;

-- Cho nghỉ việc / khôi phục. label = 'OFFBOARDED' | 'RESTORED'.
CREATE FUNCTION ad_member_offboard(p_tenant uuid, p_actor uuid, p_office uuid, p_user uuid, p_offboard boolean, p_reason text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE remaining integer; was boolean;
BEGIN
  IF NOT dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.offboard', false, 'ADMIN_ONLY', p_office, NULL, NULL);
  END IF;
  IF p_offboard IS NULL OR btrim(coalesce(p_reason, '')) = '' OR length(p_reason) > 1000 THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.offboard', false, 'REASON_REQUIRED', p_office, NULL, NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.user_id = p_user AND m.office_id = p_office) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.offboard', false, 'USER_NOT_FOUND', p_office, NULL, NULL);
  END IF;
  IF p_offboard AND p_user = p_actor THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.offboard', false, 'SELF_TARGET_NOT_ALLOWED', p_office, NULL, p_user::text);
  END IF;
  SELECT u.offboarded_at IS NOT NULL INTO was FROM users u WHERE u.id = p_user AND u.tenant_id = p_tenant FOR UPDATE;
  IF was = p_offboard THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.offboard', false, 'NO_CHANGE', p_office, NULL, p_user::text);
  END IF;
  IF p_offboard THEN
    SELECT count(DISTINCT a.user_id)::integer INTO remaining FROM (
      SELECT ms.user_id FROM memberships ms WHERE ms.tenant_id = p_tenant AND ms.office_id = p_office AND ms.role = 'ADMIN'
      UNION
      SELECT m.user_id FROM dms_group_members m
        JOIN dms_permission_groups g ON g.id = m.group_id AND g.tenant_id = m.tenant_id
        JOIN dms_group_permissions gp ON gp.group_id = m.group_id AND gp.tenant_id = m.tenant_id
       WHERE m.tenant_id = p_tenant AND g.office_id = p_office AND g.status = 'ACTIVE' AND gp.permission = 'dms.permission.approve'
    ) a
    WHERE a.user_id <> p_user AND NOT dms_user_suspended(p_tenant, a.user_id);
    IF remaining = 0 THEN
      RETURN vibang_audit(p_tenant, p_actor, 'ad.member.offboard', false, 'WOULD_REMOVE_LAST_APPROVER', p_office, NULL, p_user::text);
    END IF;
    UPDATE users SET offboarded_at = now(), offboarded_by = p_actor, offboard_reason = btrim(p_reason)
     WHERE id = p_user AND tenant_id = p_tenant;
    UPDATE auth_sessions SET revoked_at = now() WHERE tenant_id = p_tenant AND user_id = p_user AND revoked_at IS NULL;
  ELSE
    -- Khôi phục là quay lại làm việc bình thường: gỡ cả nghỉ việc lẫn tạm khóa còn sót.
    UPDATE users SET offboarded_at = NULL, offboarded_by = NULL, offboard_reason = NULL,
                     suspended_at = NULL, suspended_by = NULL, suspend_reason = NULL
     WHERE id = p_user AND tenant_id = p_tenant;
  END IF;
  PERFORM dms_audit_rec(p_tenant, p_office, p_actor, CASE WHEN p_offboard THEN 'ad.member.offboard' ELSE 'ad.member.restore' END,
                        'user', p_user, jsonb_build_object('reason', btrim(p_reason)));
  RETURN vibang_audit(p_tenant, p_actor, CASE WHEN p_offboard THEN 'ad.member.offboard' ELSE 'ad.member.restore' END, true,
                      CASE WHEN p_offboard THEN 'MEMBER_OFFBOARDED' ELSE 'MEMBER_RESTORED' END, p_office, NULL, p_user::text);
END $$;

-- Tạm khóa không áp cho người đã nghỉ việc (trạng thái nghỉ việc đi trước); mở khóa người nghỉ việc phải dùng "Khôi phục".
CREATE OR REPLACE FUNCTION ad_member_suspend(p_tenant uuid, p_actor uuid, p_office uuid, p_user uuid, p_suspend boolean, p_reason text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE remaining integer; was boolean;
BEGIN
  IF NOT dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.suspend', false, 'ADMIN_ONLY', p_office, NULL, NULL);
  END IF;
  IF p_suspend IS NULL OR btrim(coalesce(p_reason, '')) = '' OR length(p_reason) > 1000 THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.suspend', false, 'REASON_REQUIRED', p_office, NULL, NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.user_id = p_user AND m.office_id = p_office) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.suspend', false, 'USER_NOT_FOUND', p_office, NULL, NULL);
  END IF;
  IF p_suspend AND p_user = p_actor THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.suspend', false, 'SELF_TARGET_NOT_ALLOWED', p_office, NULL, p_user::text);
  END IF;
  IF EXISTS (SELECT 1 FROM users u WHERE u.id = p_user AND u.tenant_id = p_tenant AND u.offboarded_at IS NOT NULL) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.suspend', false, 'MEMBER_OFFBOARDED', p_office, NULL, p_user::text);
  END IF;
  SELECT u.suspended_at IS NOT NULL INTO was FROM users u WHERE u.id = p_user AND u.tenant_id = p_tenant FOR UPDATE;
  IF was = p_suspend THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.suspend', false, 'NO_CHANGE', p_office, NULL, p_user::text);
  END IF;
  IF p_suspend THEN
    SELECT count(DISTINCT a.user_id)::integer INTO remaining FROM (
      SELECT ms.user_id FROM memberships ms WHERE ms.tenant_id = p_tenant AND ms.office_id = p_office AND ms.role = 'ADMIN'
      UNION
      SELECT m.user_id FROM dms_group_members m
        JOIN dms_permission_groups g ON g.id = m.group_id AND g.tenant_id = m.tenant_id
        JOIN dms_group_permissions gp ON gp.group_id = m.group_id AND gp.tenant_id = m.tenant_id
       WHERE m.tenant_id = p_tenant AND g.office_id = p_office AND g.status = 'ACTIVE' AND gp.permission = 'dms.permission.approve'
    ) a
    WHERE a.user_id <> p_user AND NOT dms_user_suspended(p_tenant, a.user_id);
    IF remaining = 0 THEN
      RETURN vibang_audit(p_tenant, p_actor, 'ad.member.suspend', false, 'WOULD_REMOVE_LAST_APPROVER', p_office, NULL, p_user::text);
    END IF;
    UPDATE users SET suspended_at = now(), suspended_by = p_actor, suspend_reason = btrim(p_reason)
     WHERE id = p_user AND tenant_id = p_tenant;
    UPDATE auth_sessions SET revoked_at = now() WHERE tenant_id = p_tenant AND user_id = p_user AND revoked_at IS NULL;
  ELSE
    UPDATE users SET suspended_at = NULL, suspended_by = NULL, suspend_reason = NULL
     WHERE id = p_user AND tenant_id = p_tenant;
  END IF;
  PERFORM dms_audit_rec(p_tenant, p_office, p_actor, CASE WHEN p_suspend THEN 'ad.member.suspend' ELSE 'ad.member.reactivate' END,
                        'user', p_user, jsonb_build_object('reason', btrim(p_reason)));
  RETURN vibang_audit(p_tenant, p_actor, CASE WHEN p_suspend THEN 'ad.member.suspend' ELSE 'ad.member.reactivate' END, true,
                      CASE WHEN p_suspend THEN 'MEMBER_SUSPENDED' ELSE 'MEMBER_REACTIVATED' END, p_office, NULL, p_user::text);
END $$;

-- Danh sách thành viên: thêm cờ offboarded (đổi kiểu trả về nên phải DROP rồi tạo lại). suspended chỉ là tạm khóa (không tính nghỉ việc).
DROP FUNCTION of_search_members(uuid, uuid, uuid);
CREATE FUNCTION of_search_members(p_tenant uuid, p_actor uuid, p_office uuid)
RETURNS TABLE (user_id uuid, label text, role text, legal_signer boolean, has_login boolean, branches text[], suspended boolean, offboarded boolean)
LANGUAGE plpgsql AS $$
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
                       SELECT g.branch_id FROM branch_grants g WHERE g.membership_id = m.id AND g.tenant_id = p_tenant
                       UNION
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
END $$;
