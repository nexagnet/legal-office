-- Chủ dự án yêu cầu (30/12/2026): sai nhiều lần chỉ khóa 1 phút thay vì 15 phút, cả khóa theo địa chỉ mạng và khóa cả tài khoản.
-- Hết khóa thì được thử lại đủ 5 lần. Chỉ thay hàm, không đụng dữ liệu; chữ ký hàm giữ nguyên.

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
  -- Đếm lại từ đầu khi đã hết khóa, hoặc đã 15 phút không sai thêm.
  INSERT INTO auth_login_throttle AS t (tenant_id, user_id, source, failed_attempts) VALUES (p_tenant, uid, src, 1)
  ON CONFLICT (tenant_id, user_id, source) DO UPDATE
    SET failed_attempts = CASE WHEN t.locked_until <= now() OR t.updated_at < now() - interval '15 minutes'
                               THEN 1 ELSE t.failed_attempts + 1 END,
        locked_until = CASE WHEN t.locked_until <= now() THEN NULL ELSE t.locked_until END,
        updated_at = now()
  RETURNING t.failed_attempts INTO n;
  IF n >= 5 THEN
    UPDATE auth_login_throttle SET locked_until = now() + interval '1 minute'
     WHERE tenant_id = p_tenant AND user_id = uid AND source = src;
    locked := true;
  END IF;
  UPDATE auth_credentials SET failed_attempts = failed_attempts + 1, updated_at = now() WHERE tenant_id = p_tenant AND user_id = uid;
  -- Chốt phụ chống dò từ nhiều địa chỉ. Qua mức này thì mỗi lần sai khóa cả tài khoản 1 phút.
  IF (SELECT count(*) FROM audit_log l
       WHERE l.tenant_id = p_tenant AND l.action LIKE 'auth.%' AND l.action = 'auth.login' AND l.actor_id = uid::text
         AND l.reason IN ('INVALID_CREDENTIALS', 'ACCOUNT_LOCKED') AND l.at > now() - interval '1 hour') >= 99 THEN
    UPDATE auth_credentials SET locked_until = now() + interval '1 minute' WHERE tenant_id = p_tenant AND user_id = uid;
    locked := true;
  END IF;
  RETURN vibang_audit(p_tenant, uid, 'auth.login', false,
    CASE WHEN locked THEN 'ACCOUNT_LOCKED' ELSE 'INVALID_CREDENTIALS' END, NULL, NULL, NULL);
END $$;
