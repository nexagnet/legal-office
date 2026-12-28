-- Siết đăng nhập (chủ dự án duyệt 28/12/2026):
--   1) Admin đặt lại mật khẩu: không đổi được email qua đường này, phải có lý do, chỉ với người cùng văn phòng, không tự đặt cho mình;
--      chủ tài khoản và Admin khác được báo; ghi vào Lịch sử hoạt động. Đổi email vẫn đi qua ad_member_email_set.
--   2) Khóa sau 5 lần sai tính theo (tài khoản, địa chỉ mạng) để người ở nơi khác không khóa được chủ tài khoản. Chốt phụ: 100 lần sai
--      trong 1 giờ từ mọi địa chỉ thì khóa cả tài khoản 15 phút. Nhật ký ghi địa chỉ mạng.
--   3) au_session trả thêm cờ "phải đổi mật khẩu" để máy chủ chặn mọi việc khác cho tới khi đổi.
-- Địa chỉ mạng do API đặt qua set_config('app.client_ip', ...) trong giao dịch; không đặt thì để trống.
-- Tương thích ngược: thêm cột NULL, bảng mới; các hàm đăng nhập giữ chữ ký (au_set_password thêm p_reason).

ALTER TABLE audit_log ADD COLUMN ip inet;

CREATE FUNCTION au_client_ip() RETURNS inet LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.client_ip', true), '')::inet
$$;

-- Khóa theo máy (IPv4) hoặc theo dải /64 (IPv6: một người dùng thường có cả dải).
CREATE FUNCTION au_client_source() RETURNS inet LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN au_client_ip() IS NULL THEN '0.0.0.0/32'::inet
              WHEN family(au_client_ip()) = 6 THEN network(set_masklen(au_client_ip(), 64))::inet
              ELSE au_client_ip() END
$$;

CREATE OR REPLACE FUNCTION vibang_audit(p_tenant uuid, p_actor uuid, p_action text, p_ok boolean, p_reason text, p_office uuid, p_branch uuid, p_label text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO audit_log (tenant_id, actor_id, action, outcome, reason, office_id, branch_id, target_id, ip)
  VALUES (p_tenant, p_actor::text, p_action, CASE WHEN p_ok THEN 'allow' ELSE 'deny' END, p_reason, p_office, p_branch,
          CASE WHEN p_label ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN p_label::uuid END, au_client_ip());
  RETURN ROW(p_ok, p_reason, p_label)::vibang_op;
END $$;

-- ===== Khóa theo địa chỉ mạng =====
CREATE TABLE auth_login_throttle (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  source inet NOT NULL,
  failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, source),
  CONSTRAINT auth_login_throttle_user_fk FOREIGN KEY (user_id, tenant_id) REFERENCES users (id, tenant_id)
);
ALTER TABLE auth_login_throttle ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_login_throttle FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON auth_login_throttle
  USING (tenant_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id::text = current_setting('app.tenant_id', true));

-- Đổi mật khẩu (tự đổi, đặt lại qua email, Admin đặt, công cụ dòng lệnh) thì bỏ mọi khóa theo địa chỉ.
CREATE FUNCTION au_throttle_clear() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM auth_login_throttle WHERE tenant_id = NEW.tenant_id AND user_id = NEW.user_id;
  RETURN NULL;
END $$;
CREATE TRIGGER auth_credentials_throttle_clear_trg AFTER UPDATE OF password_hash ON auth_credentials
  FOR EACH ROW WHEN (OLD.password_hash IS DISTINCT FROM NEW.password_hash) EXECUTE FUNCTION au_throttle_clear();

-- Tài khoản đang bị khóa đối với địa chỉ đang gọi (khóa riêng của địa chỉ, hoặc khóa cả tài khoản).
CREATE FUNCTION au_is_locked(p_tenant uuid, p_user uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM auth_credentials c WHERE c.tenant_id = p_tenant AND c.user_id = p_user AND c.locked_until > now())
      OR EXISTS (SELECT 1 FROM auth_login_throttle t WHERE t.tenant_id = p_tenant AND t.user_id = p_user
                    AND t.source = au_client_source() AND t.locked_until > now())
$$;

CREATE OR REPLACE FUNCTION au_login_state(p_tenant uuid, p_identifier text)
RETURNS TABLE (user_id uuid, password_hash text, locked boolean, must_change boolean) LANGUAGE sql STABLE AS $$
  SELECT c.user_id, c.password_hash, au_is_locked(c.tenant_id, c.user_id), c.must_change_password
    FROM auth_credentials c
   WHERE c.tenant_id = p_tenant
     AND ((btrim(p_identifier) ~ '^[0-9]{12}$' AND c.cccd = btrim(p_identifier)) OR c.email = lower(btrim(p_identifier)))
$$;

CREATE OR REPLACE FUNCTION au_login_failed(p_tenant uuid, p_identifier text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE uid uuid; n integer; src inet := au_client_source(); locked boolean := false;
BEGIN
  SELECT c.user_id INTO uid FROM auth_credentials c
   WHERE c.tenant_id = p_tenant
     AND ((btrim(p_identifier) ~ '^[0-9]{12}$' AND c.cccd = btrim(p_identifier)) OR c.email = lower(btrim(p_identifier)))
   FOR UPDATE;
  IF uid IS NULL THEN
    RETURN vibang_audit(p_tenant, '00000000-0000-0000-0000-000000000000'::uuid, 'auth.login', false, 'INVALID_CREDENTIALS', NULL, NULL, NULL);
  END IF;
  DELETE FROM auth_login_throttle WHERE tenant_id = p_tenant AND updated_at < now() - interval '1 day';
  -- Đếm lại từ đầu nếu đã 15 phút không sai thêm (kể cả sau khi hết khóa).
  INSERT INTO auth_login_throttle AS t (tenant_id, user_id, source, failed_attempts) VALUES (p_tenant, uid, src, 1)
  ON CONFLICT (tenant_id, user_id, source) DO UPDATE
    SET failed_attempts = CASE WHEN t.updated_at < now() - interval '15 minutes' THEN 1 ELSE t.failed_attempts + 1 END,
        updated_at = now()
  RETURNING t.failed_attempts INTO n;
  IF n >= 5 THEN
    UPDATE auth_login_throttle SET locked_until = now() + interval '15 minutes'
     WHERE tenant_id = p_tenant AND user_id = uid AND source = src;
    locked := true;
  END IF;
  UPDATE auth_credentials SET failed_attempts = failed_attempts + 1, updated_at = now() WHERE tenant_id = p_tenant AND user_id = uid;
  -- Chốt phụ chống dò từ nhiều địa chỉ (một địa chỉ tối đa 20 lần sai mỗi giờ nên không tự chạm mức này).
  IF (SELECT count(*) FROM audit_log l
       WHERE l.tenant_id = p_tenant AND l.action LIKE 'auth.%' AND l.action = 'auth.login' AND l.actor_id = uid::text
         AND l.reason IN ('INVALID_CREDENTIALS', 'ACCOUNT_LOCKED') AND l.at > now() - interval '1 hour') >= 99 THEN
    UPDATE auth_credentials SET locked_until = now() + interval '15 minutes' WHERE tenant_id = p_tenant AND user_id = uid;
    locked := true;
  END IF;
  RETURN vibang_audit(p_tenant, uid, 'auth.login', false,
    CASE WHEN locked THEN 'ACCOUNT_LOCKED' ELSE 'INVALID_CREDENTIALS' END, NULL, NULL, NULL);
END $$;

-- Đăng nhập đúng. Kiểm khóa lần nữa ngay trong giao dịch: nhiều yêu cầu song song không vượt được khóa.
CREATE OR REPLACE FUNCTION au_login_ok(p_tenant uuid, p_user uuid, p_token_hash text, p_ttl_minutes integer)
RETURNS vibang_op LANGUAGE plpgsql AS $$
BEGIN
  IF p_ttl_minutes IS NULL OR p_ttl_minutes < 1 OR p_ttl_minutes > 10080 OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN vibang_audit(p_tenant, p_user, 'auth.login', false, 'INVALID_SESSION_PARAMS', NULL, NULL, NULL);
  END IF;
  IF dms_user_suspended(p_tenant, p_user) THEN
    RETURN vibang_audit(p_tenant, p_user, 'auth.login', false, 'ACCOUNT_SUSPENDED', NULL, NULL, NULL);
  END IF;
  PERFORM 1 FROM auth_credentials c WHERE c.tenant_id = p_tenant AND c.user_id = p_user FOR UPDATE;
  IF au_is_locked(p_tenant, p_user) THEN
    RETURN vibang_audit(p_tenant, p_user, 'auth.login', false, 'LOCKED_ATTEMPT', NULL, NULL, NULL);
  END IF;
  UPDATE auth_credentials SET failed_attempts = 0, locked_until = NULL, updated_at = now()
   WHERE tenant_id = p_tenant AND user_id = p_user;
  DELETE FROM auth_login_throttle WHERE tenant_id = p_tenant AND user_id = p_user AND source = au_client_source();
  INSERT INTO auth_sessions (tenant_id, user_id, token_hash, expires_at)
  VALUES (p_tenant, p_user, p_token_hash, now() + make_interval(mins => p_ttl_minutes));
  RETURN vibang_audit(p_tenant, p_user, 'auth.login', true, 'ALLOWED', NULL, NULL, NULL);
END $$;

-- Như 0150, thêm: mỗi địa chỉ một dòng trong 5 phút.
CREATE OR REPLACE FUNCTION au_login_locked_attempt(p_tenant uuid, p_user uuid)
RETURNS vibang_op LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM audit_log l
              WHERE l.tenant_id = p_tenant AND l.action = 'auth.login' AND l.reason = 'LOCKED_ATTEMPT'
                AND l.actor_id = p_user::text AND l.ip IS NOT DISTINCT FROM au_client_ip() AND l.at > now() - interval '5 minutes') THEN
    RETURN ROW(false, 'LOCKED_ATTEMPT', NULL)::vibang_op;
  END IF;
  RETURN vibang_audit(p_tenant, p_user, 'auth.login', false, 'LOCKED_ATTEMPT', NULL, NULL, NULL);
END $$;

-- ===== Phải đổi mật khẩu: máy chủ biết ngay từ phiên =====
DROP FUNCTION au_session(uuid, text);
CREATE FUNCTION au_session(p_tenant uuid, p_token_hash text)
RETURNS TABLE (user_id uuid, must_change boolean) LANGUAGE sql STABLE AS $$
  SELECT s.user_id, au_must_change(s.tenant_id, s.user_id) FROM auth_sessions s
  WHERE s.tenant_id = p_tenant AND s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > now()
    AND NOT dms_user_suspended(p_tenant, s.user_id)
$$;

-- ===== Admin đặt lại mật khẩu =====
DROP FUNCTION au_set_password(uuid, uuid, uuid, text, text);
CREATE FUNCTION au_set_password(p_tenant uuid, p_actor uuid, p_user uuid, p_email text, p_hash text, p_reason text DEFAULT NULL)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE em text := lower(btrim(COALESCE(p_email, ''))); why text := btrim(COALESCE(p_reason, '')); old text; off uuid; actor_name text; who text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.user_id = p_actor AND m.role = 'ADMIN') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'auth.set_password', false, 'ADMIN_ONLY', NULL, NULL, NULL);
  END IF;
  -- Chỉ tài khoản thuộc một văn phòng mà người làm là Admin.
  SELECT a.office_id INTO off FROM memberships a
    JOIN memberships t ON t.tenant_id = a.tenant_id AND t.office_id = a.office_id AND t.user_id = p_user
   WHERE a.tenant_id = p_tenant AND a.user_id = p_actor AND a.role = 'ADMIN' ORDER BY a.office_id LIMIT 1;
  IF off IS NULL THEN
    RETURN vibang_audit(p_tenant, p_actor, 'auth.set_password', false, 'USER_NOT_FOUND', NULL, NULL, NULL);
  END IF;
  -- Tự đổi mật khẩu phải đi qua au_change_password (cần mật khẩu hiện tại).
  IF p_user = p_actor THEN
    RETURN vibang_audit(p_tenant, p_actor, 'auth.set_password', false, 'SELF_TARGET_NOT_ALLOWED', off, NULL, p_user::text);
  END IF;
  IF em !~ '^[^@\s]+@[^@\s]+$' OR length(em) > 254 OR p_hash IS NULL OR btrim(p_hash) = '' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'auth.set_password', false, 'INVALID_CREDENTIAL', off, NULL, NULL);
  END IF;
  IF why = '' OR length(why) > 1000 THEN
    RETURN vibang_audit(p_tenant, p_actor, 'auth.set_password', false, 'REASON_REQUIRED', off, NULL, p_user::text);
  END IF;
  SELECT c.email INTO old FROM auth_credentials c WHERE c.tenant_id = p_tenant AND c.user_id = p_user FOR UPDATE;
  IF old IS NOT NULL AND old <> em THEN
    RETURN vibang_audit(p_tenant, p_actor, 'auth.set_password', false, 'EMAIL_CHANGE_NOT_ALLOWED', off, NULL, p_user::text);
  END IF;
  IF EXISTS (SELECT 1 FROM auth_credentials c WHERE c.tenant_id = p_tenant AND c.email = em AND c.user_id <> p_user) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'auth.set_password', false, 'EMAIL_IN_USE', off, NULL, p_user::text);
  END IF;
  INSERT INTO auth_credentials (tenant_id, user_id, email, password_hash, must_change_password)
  VALUES (p_tenant, p_user, em, p_hash, true)
  ON CONFLICT (tenant_id, user_id) DO UPDATE
    SET password_hash = EXCLUDED.password_hash, failed_attempts = 0, locked_until = NULL,
        must_change_password = true, password_changed_at = NULL, updated_at = now();
  UPDATE auth_sessions SET revoked_at = now() WHERE tenant_id = p_tenant AND user_id = p_user AND revoked_at IS NULL;
  -- Link đặt lại đã gửi trước đó không còn dùng được.
  UPDATE auth_password_resets SET used_at = now() WHERE tenant_id = p_tenant AND user_id = p_user AND used_at IS NULL;
  PERFORM dms_audit_rec(p_tenant, off, p_actor, 'auth.set_password', 'user', p_user, jsonb_build_object('reason', why));
  actor_name := coalesce(dms_user_label(p_tenant, p_actor), 'Quản trị viên');
  who := coalesce(dms_user_label(p_tenant, p_user), em);
  PERFORM app_notify(p_tenant, p_user, off, 'account.password_reset', 'Mật khẩu của bạn đã được đặt lại',
    actor_name || ' (quản trị viên) vừa đặt lại mật khẩu của bạn, mọi thiết bị đã bị đăng xuất. Nếu bạn không yêu cầu, '
    || 'dùng "Quên mật khẩu" ở trang đăng nhập để đặt mật khẩu của riêng bạn và báo cho văn phòng.', '/login', NULL, 'security');
  PERFORM app_notify_admins(p_tenant, off, 'account.password_reset_admin', 'Đã đặt lại mật khẩu một tài khoản',
    actor_name || ' vừa đặt lại mật khẩu của ' || who || '.', '/quan-tri/lich-su', NULL, 'security', p_actor);
  RETURN vibang_audit(p_tenant, p_actor, 'auth.set_password', true, 'ALLOWED', off, NULL, p_user::text);
END $$;

-- ===== Nhật ký truy cập: thêm cột địa chỉ mạng =====
DROP FUNCTION ad_access_log(uuid, uuid, uuid, text, text, uuid, timestamptz, timestamptz, text, integer, integer);
-- p_kind: login (đăng nhập, đăng xuất) | password (đặt, đổi, quên mật khẩu) | other (còn lại); NULL = tất cả.
-- p_outcome: allow | deny; NULL = tất cả. p_user lọc theo người làm hoặc người bị làm. p_q tìm theo tên hoặc email.
-- Chỉ Admin (vai ADMIN) của văn phòng; người khác nhận danh sách rỗng. Dòng của tài khoản không tồn tại (đoán định danh) hiện cho
-- mọi Admin trong hệ thống vì không thuộc văn phòng nào.
CREATE FUNCTION ad_access_log(p_tenant uuid, p_actor uuid, p_office uuid, p_kind text, p_outcome text, p_user uuid,
                              p_from timestamptz, p_to timestamptz, p_q text, p_limit integer, p_offset integer)
RETURNS TABLE (id bigint, at timestamptz, action text, outcome text, reason text, subject_id uuid, subject_label text,
               target_id uuid, target_label text, ip text, total bigint)
LANGUAGE sql STABLE AS $$
  WITH base AS (
    SELECT l.id, l.at, l.action, l.outcome, l.reason, host(l.ip) AS ip,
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
    SELECT s.id, s.at, s.action, s.outcome, s.reason, s.ip, s.subj, s.tgt,
           (SELECT ad_user_label(u.full_name, ac.email, u.external_ref) FROM users u
              LEFT JOIN auth_credentials ac ON ac.user_id = u.id AND ac.tenant_id = u.tenant_id
             WHERE u.tenant_id = p_tenant AND u.id = s.subj) AS subj_label,
           (SELECT ad_user_label(u.full_name, ac.email, u.external_ref) FROM users u
              LEFT JOIN auth_credentials ac ON ac.user_id = u.id AND ac.tenant_id = u.tenant_id
             WHERE u.tenant_id = p_tenant AND u.id = s.tgt) AS tgt_label
      FROM scoped s
  )
  SELECT n.id, n.at, n.action, n.outcome, n.reason, n.subj, n.subj_label, n.tgt, n.tgt_label, n.ip, count(*) OVER ()
    FROM named n
   WHERE nullif(btrim(coalesce(p_q, '')), '') IS NULL
      OR n.subj_label ILIKE '%' || btrim(p_q) || '%' OR n.tgt_label ILIKE '%' || btrim(p_q) || '%'
   ORDER BY n.at DESC, n.id DESC
   LIMIT greatest(1, least(coalesce(p_limit, 50), 200)) OFFSET greatest(0, coalesce(p_offset, 0))
$$;
