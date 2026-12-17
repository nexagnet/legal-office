-- Admin sửa email đăng nhập của một tài khoản (owner 17/12/2026).
--   * Email phải đúng định dạng, không trùng trong hệ thống (mỗi tenant một email một tài khoản), Admin không đổi email của chính mình
--     (tránh tự khóa mình ra ngoài; nhờ Admin khác), có lý do, ghi nhật ký "từ ... sang ...".
--   * Phiên đăng nhập cũ và thư đặt lại mật khẩu chưa dùng bị thu hồi; người dùng đăng nhập lại bằng email mới.
--   * Thư báo gửi vào CẢ địa chỉ cũ (báo đã đổi) lẫn địa chỉ mới (hướng dẫn đăng nhập/đặt lại mật khẩu); Admin khác được báo.
-- Thư tới địa chỉ cũ cần địa chỉ riêng: mail_outbox.to_email (rỗng = gửi tới email hiện tại của tài khoản như trước).
-- Dữ liệu giả lập.

ALTER TABLE mail_outbox ADD COLUMN to_email text CHECK (to_email IS NULL OR (char_length(to_email) <= 254 AND to_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'));

-- Thư gửi tới một địa chỉ cụ thể (vd. email cũ sau khi đổi), loại bảo mật, không có thông báo trong ứng dụng đi kèm.
CREATE FUNCTION mail_enqueue_to(p_tenant uuid, p_user uuid, p_to text, p_kind text, p_subject text, p_body text, p_link text)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE mid uuid;
BEGIN
  IF p_to IS NULL OR p_to !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR char_length(p_to) > 254 THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM users u WHERE u.id = p_user AND u.tenant_id = p_tenant) THEN RETURN NULL; END IF;
  INSERT INTO mail_outbox (tenant_id, user_id, mail_class, kind, subject, body, link, to_email)
  VALUES (p_tenant, p_user, 'security', p_kind, left(btrim(p_subject), 200), left(coalesce(p_body, ''), 1200), p_link, p_to)
  RETURNING id INTO mid;
  RETURN mid;
END $$;

-- Hàng đợi: thư có to_email gửi đúng địa chỉ đó (không cần tài khoản còn email), còn lại như cũ.
DO $do$
DECLARE def text; patched text;
BEGIN
  def := pg_get_functiondef('mail_outbox_claim(uuid, integer, integer, integer)'::regprocedure);
  patched := replace(def, E'AND NOT EXISTS (SELECT 1 FROM auth_credentials c WHERE c.tenant_id = o.tenant_id AND c.user_id = o.user_id',
                          E'AND o.to_email IS NULL AND NOT EXISTS (SELECT 1 FROM auth_credentials c WHERE c.tenant_id = o.tenant_id AND c.user_id = o.user_id');
  IF patched = def THEN RAISE EXCEPTION 'mail_outbox_claim: skip pattern not found'; END IF;
  def := patched;
  patched := replace(def, 'RETURNING o.id, o.user_id, o.mail_class, o.subject, o.body, o.link, o.created_at',
                          'RETURNING o.id, o.user_id, o.mail_class, o.subject, o.body, o.link, o.created_at, o.to_email');
  IF patched = def THEN RAISE EXCEPTION 'mail_outbox_claim: returning pattern not found'; END IF;
  def := patched;
  patched := replace(def, '(SELECT c.email FROM auth_credentials c WHERE c.tenant_id = p_tenant AND c.user_id = p.user_id LIMIT 1)',
                          'coalesce(p.to_email, (SELECT c.email FROM auth_credentials c WHERE c.tenant_id = p_tenant AND c.user_id = p.user_id LIMIT 1))');
  IF patched = def THEN RAISE EXCEPTION 'mail_outbox_claim: select pattern not found'; END IF;
  EXECUTE patched;
END $do$;

-- p_user = tài khoản cần đổi; p_new_email đã/ chưa chuẩn hóa (hàm tự bỏ khoảng trắng, đổi chữ thường).
CREATE FUNCTION ad_member_email_set(p_tenant uuid, p_actor uuid, p_office uuid, p_user uuid, p_new_email text, p_reason text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE em text := lower(btrim(coalesce(p_new_email, ''))); old text; nm text;
BEGIN
  IF NOT dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.email_set', false, 'ADMIN_ONLY', p_office, NULL, NULL);
  END IF;
  IF em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR char_length(em) > 254 THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.email_set', false, 'INVALID_EMAIL', p_office, NULL, NULL);
  END IF;
  IF btrim(coalesce(p_reason, '')) = '' OR char_length(p_reason) > 1000 THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.email_set', false, 'REASON_REQUIRED', p_office, NULL, NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.user_id = p_user AND m.office_id = p_office) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.email_set', false, 'USER_NOT_FOUND', p_office, NULL, NULL);
  END IF;
  IF p_user = p_actor THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.email_set', false, 'SELF_TARGET_NOT_ALLOWED', p_office, NULL, p_user::text);
  END IF;
  SELECT c.email INTO old FROM auth_credentials c WHERE c.tenant_id = p_tenant AND c.user_id = p_user FOR UPDATE;
  IF old IS NULL THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.email_set', false, 'USER_NOT_FOUND', p_office, NULL, NULL);
  END IF;
  IF old = em THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.email_set', false, 'NO_CHANGE', p_office, NULL, p_user::text);
  END IF;
  IF EXISTS (SELECT 1 FROM auth_credentials c WHERE c.tenant_id = p_tenant AND c.email = em) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.email_set', false, 'EMAIL_IN_USE', p_office, NULL, p_user::text);
  END IF;
  UPDATE auth_credentials SET email = em, updated_at = now() WHERE tenant_id = p_tenant AND user_id = p_user;
  -- Đăng nhập lại bằng email mới; liên kết đặt lại mật khẩu đã gửi tới địa chỉ cũ không còn dùng được.
  UPDATE auth_sessions SET revoked_at = now() WHERE tenant_id = p_tenant AND user_id = p_user AND revoked_at IS NULL;
  UPDATE auth_password_resets SET used_at = now() WHERE tenant_id = p_tenant AND user_id = p_user AND used_at IS NULL;
  SELECT coalesce(nullif(btrim(u.full_name), ''), em) INTO nm FROM users u WHERE u.id = p_user AND u.tenant_id = p_tenant;
  PERFORM dms_audit_rec(p_tenant, p_office, p_actor, 'ad.member.email_set', 'user', p_user,
                        jsonb_build_object('from', old, 'to', em, 'reason', btrim(p_reason)));
  -- Địa chỉ cũ: báo đã đổi. Địa chỉ mới (app_notify gửi tới email hiện tại): hướng dẫn đăng nhập, quên mật khẩu thì tự đặt lại.
  PERFORM mail_enqueue_to(p_tenant, p_user, old, 'account.email_changed_old', 'Email đăng nhập của bạn đã được đổi',
    'Quản trị viên đã đổi email đăng nhập của tài khoản của bạn sang địa chỉ khác. Nếu bạn không biết về việc này, hãy báo ngay cho quản trị viên văn phòng.',
    NULL);
  PERFORM app_notify(p_tenant, p_user, p_office, 'account.email_changed', 'Email đăng nhập của bạn đã đổi',
    'Từ giờ đăng nhập bằng email này (' || em || '). Mật khẩu giữ nguyên; nếu chưa nhớ, dùng mục "Quên mật khẩu" ở trang đăng nhập để đặt lại. '
    || 'Nếu bạn không biết về việc này, hãy báo ngay cho quản trị viên.', '/login', NULL, 'security');
  PERFORM app_notify_admins(p_tenant, p_office, 'account.email_changed_admin', 'Đã đổi email tài khoản',
    'Email đăng nhập của ' || nm || ' vừa được đổi.', '/quan-tri/nhan-su', NULL, 'security', p_actor);
  RETURN vibang_audit(p_tenant, p_actor, 'ad.member.email_set', true, 'ALLOWED', p_office, NULL, p_user::text);
END $$;
