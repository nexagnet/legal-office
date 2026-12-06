-- Nhật ký truy cập (Admin xem trên web): đăng nhập, đăng nhập sai, khóa tài khoản, đăng xuất, đặt/đổi/quên mật khẩu.
-- Các việc này đã ghi ở audit_log (nhật ký kỹ thuật, chỉ thêm) nhưng không trang nào đọc và dòng không có đối tượng.
--   1) audit_log thêm cột target_id: vibang_audit lưu mã đối tượng khi nhãn của việc là một mã (uuid). Ví dụ Admin đặt mật khẩu cho
--      ai, ai đổi mật khẩu của chính mình. Cột này NULL với các dòng cũ; không sửa dòng đã ghi (bảng vẫn chỉ-thêm).
--   2) Đăng nhập khi tài khoản đang bị khóa (sai quá 5 lần) trước đây KHÔNG để lại dấu vết: nay ghi một dòng từ chối.
--   3) ad_access_log: Admin của văn phòng đọc các dòng auth.* của người thuộc văn phòng đó (làm hoặc bị làm); lọc theo loại, kết quả,
--      người, ngày, tên. Không có thông tin nhạy cảm: nhật ký không chứa mật khẩu, mã đặt lại, CCCD hay tên đăng nhập đã gõ.
-- Tương thích ngược: chỉ thêm cột NULL, thêm hàm, đổi định nghĩa hàm ghi nhật ký (cùng chữ ký).

ALTER TABLE audit_log ADD COLUMN target_id uuid;

CREATE OR REPLACE FUNCTION vibang_audit(p_tenant uuid, p_actor uuid, p_action text, p_ok boolean, p_reason text, p_office uuid, p_branch uuid, p_label text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO audit_log (tenant_id, actor_id, action, outcome, reason, office_id, branch_id, target_id)
  VALUES (p_tenant, p_actor::text, p_action, CASE WHEN p_ok THEN 'allow' ELSE 'deny' END, p_reason, p_office, p_branch,
          CASE WHEN p_label ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN p_label::uuid END);
  RETURN ROW(p_ok, p_reason, p_label)::vibang_op;
END $$;

-- Truy vấn nhật ký truy cập của một văn phòng: chỉ các dòng auth.* (đăng nhập, mật khẩu, CCCD...).
CREATE INDEX audit_log_auth_idx ON audit_log (tenant_id, at DESC, id DESC) WHERE action LIKE 'auth.%';

-- Đăng nhập khi tài khoản đang bị khóa: ghi một dòng từ chối, KHÔNG tăng bộ đếm sai (tránh bị lợi dụng để khóa dài hơn).
-- Tối đa một dòng cho mỗi tài khoản trong 5 phút để người ngoài gọi lặp lại không làm bảng chỉ-thêm phình ra.
CREATE FUNCTION au_login_locked_attempt(p_tenant uuid, p_user uuid)
RETURNS vibang_op LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM audit_log l
              WHERE l.tenant_id = p_tenant AND l.action = 'auth.login' AND l.reason = 'LOCKED_ATTEMPT'
                AND l.actor_id = p_user::text AND l.at > now() - interval '5 minutes') THEN
    RETURN ROW(false, 'LOCKED_ATTEMPT', NULL)::vibang_op;
  END IF;
  RETURN vibang_audit(p_tenant, p_user, 'auth.login', false, 'LOCKED_ATTEMPT', NULL, NULL, NULL);
END $$;

-- p_kind: login (đăng nhập, đăng xuất) | password (đặt, đổi, quên mật khẩu) | other (còn lại); NULL = tất cả.
-- p_outcome: allow | deny; NULL = tất cả. p_user lọc theo người làm hoặc người bị làm. p_q tìm theo tên hoặc email.
-- Chỉ Admin (vai ADMIN) của văn phòng; người khác nhận danh sách rỗng. Dòng của tài khoản không tồn tại (đoán định danh) hiện cho
-- mọi Admin trong hệ thống vì không thuộc văn phòng nào.
CREATE FUNCTION ad_access_log(p_tenant uuid, p_actor uuid, p_office uuid, p_kind text, p_outcome text, p_user uuid,
                              p_from timestamptz, p_to timestamptz, p_q text, p_limit integer, p_offset integer)
RETURNS TABLE (id bigint, at timestamptz, action text, outcome text, reason text, subject_id uuid, subject_label text,
               target_id uuid, target_label text, total bigint)
LANGUAGE sql STABLE AS $$
  WITH base AS (
    SELECT l.id, l.at, l.action, l.outcome, l.reason,
           CASE WHEN l.actor_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN l.actor_id::uuid END AS subj,
           l.target_id AS tgt
      FROM audit_log l
     WHERE l.tenant_id = p_tenant AND l.action LIKE 'auth.%'
       AND p_office IS NOT NULL AND dms_office_admin(p_tenant, p_actor, p_office)
       AND (p_from IS NULL OR l.at >= p_from) AND (p_to IS NULL OR l.at < p_to)
       AND (p_outcome IS NULL OR l.outcome = p_outcome)
       AND (p_kind IS NULL
            OR (p_kind = 'login' AND l.action IN ('auth.login', 'auth.logout'))
            OR (p_kind = 'password' AND (l.action IN ('auth.set_password', 'auth.change_password') OR l.action LIKE 'auth.reset.%'))
            OR (p_kind = 'other' AND l.action NOT IN ('auth.login', 'auth.logout', 'auth.set_password', 'auth.change_password')
                AND l.action NOT LIKE 'auth.reset.%'))
  ), scoped AS (
    SELECT b.* FROM base b
     WHERE (p_user IS NULL OR b.subj = p_user OR b.tgt = p_user)
       AND (EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.office_id = p_office AND m.user_id = b.subj)
            OR EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.office_id = p_office AND m.user_id = b.tgt)
            OR NOT EXISTS (SELECT 1 FROM users u WHERE u.tenant_id = p_tenant AND u.id = b.subj))
  ), named AS (
    SELECT s.id, s.at, s.action, s.outcome, s.reason, s.subj, s.tgt,
           (SELECT ad_user_label(u.full_name, ac.email, u.external_ref) FROM users u
              LEFT JOIN auth_credentials ac ON ac.user_id = u.id AND ac.tenant_id = u.tenant_id
             WHERE u.tenant_id = p_tenant AND u.id = s.subj) AS subj_label,
           (SELECT ad_user_label(u.full_name, ac.email, u.external_ref) FROM users u
              LEFT JOIN auth_credentials ac ON ac.user_id = u.id AND ac.tenant_id = u.tenant_id
             WHERE u.tenant_id = p_tenant AND u.id = s.tgt) AS tgt_label
      FROM scoped s
  )
  SELECT n.id, n.at, n.action, n.outcome, n.reason, n.subj, n.subj_label, n.tgt, n.tgt_label, count(*) OVER ()
    FROM named n
   WHERE nullif(btrim(coalesce(p_q, '')), '') IS NULL
      OR n.subj_label ILIKE '%' || btrim(p_q) || '%' OR n.tgt_label ILIKE '%' || btrim(p_q) || '%'
   ORDER BY n.at DESC, n.id DESC
   LIMIT greatest(1, least(coalesce(p_limit, 50), 200)) OFFSET greatest(0, coalesce(p_offset, 0))
$$;
