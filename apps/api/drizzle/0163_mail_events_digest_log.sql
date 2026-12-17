-- Thư/thông báo còn lại + gộp thư khi quá giới hạn + nhật ký thư cho Admin (chủ dự án yêu cầu 17/12/2026).
--
--   1. Sự kiện mới gắn bằng TRIGGER (không đổi hàm nghiệp vụ nào): đổi nhóm quyền, cấp/thu quyền riêng, yêu cầu / duyệt / từ chối /
--      kết thúc quyền sửa hồ sơ đã ghi sổ, xóa hồ sơ đã ghi sổ. Tạo tài khoản mới gom quyền trong một lần nên bọc app.notify_quiet
--      (tài khoản mới đã có thư "tài khoản được tạo", không bắn thêm thư "nhóm quyền đổi").
--   2. Thẻ THV sắp hết hạn (30 ngày) và đã hết hạn: quét định kỳ, mỗi thẻ mỗi giai đoạn báo một lần (bảng khử trùng).
--   3. Cảnh báo hệ thống cho Admin (vd. đầy ổ đĩa): system_alert_admins, khử trùng theo giờ.
--   4. Gộp thư: người nhận có quá nhiều thư 'work' chờ (hoặc văn phòng đã chạm trần giờ) thì các thư chờ được gộp thành MỘT thư tóm tắt;
--      thông báo trong ứng dụng vẫn đủ từng dòng.
--   5. Admin xem nhật ký thư (đã gửi / chờ / lỗi / bỏ qua), danh sách người chưa có email, thử gửi lại thư lỗi.
-- Dữ liệu giả lập.

-- ===== 1. Tạo tài khoản: đừng bắn thư "nhóm quyền đổi" cho người vừa được tạo =====
DO $do$
DECLARE def text; patched text;
BEGIN
  def := pg_get_functiondef('ad_member_create(uuid, uuid, uuid, text, text, uuid[], text, text, text[], uuid[])'::regprocedure);
  patched := replace(def,
    'op := ad_member_create_core2(p_tenant, p_actor, p_office, p_email, p_full_name, p_groups, p_hash, p_reason, p_desired, p_branches);',
    E'PERFORM set_config(''app.notify_quiet'', ''1'', true);\n  op := ad_member_create_core2(p_tenant, p_actor, p_office, p_email, p_full_name, p_groups, p_hash, p_reason, p_desired, p_branches);\n  PERFORM set_config(''app.notify_quiet'', '''', true);');
  IF patched = def THEN RAISE EXCEPTION 'ad_member_create: core call pattern not found'; END IF;
  EXECUTE patched;
END $do$;

CREATE FUNCTION app_notify_is_quiet() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.notify_quiet', true), '') = '1'
$$;

-- Nhóm quyền: được thêm / bị gỡ.
CREATE FUNCTION dms_notify_group_member_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r dms_group_members; g record;
BEGIN
  IF app_notify_is_quiet() THEN RETURN NULL; END IF;
  r := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  SELECT pg.name, pg.office_id INTO g FROM dms_permission_groups pg WHERE pg.id = r.group_id AND pg.tenant_id = r.tenant_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM app_notify(r.tenant_id, r.user_id, g.office_id, 'perm.group_changed',
    CASE WHEN TG_OP = 'DELETE' THEN 'Bạn bị gỡ khỏi một nhóm quyền' ELSE 'Bạn được thêm vào một nhóm quyền' END,
    CASE WHEN TG_OP = 'DELETE' THEN 'Nhóm: ' || g.name || '. Quyền của bạn có thể thay đổi; xem lại ở mục Quyền của tôi.'
         ELSE 'Nhóm: ' || g.name || '. Quyền của bạn có thể thay đổi; xem lại ở mục Quyền của tôi.' END,
    '/', NULL, 'security');
  RETURN NULL;
END $$;
CREATE TRIGGER dms_group_members_notify_trg AFTER INSERT OR DELETE ON dms_group_members
  FOR EACH ROW EXECUTE FUNCTION dms_notify_group_member_change();

-- Quyền riêng (cấp thêm / thu bớt) được đặt hoặc kết thúc.
CREATE FUNCTION dms_notify_override_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE who text; verb text;
BEGIN
  IF app_notify_is_quiet() THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND NOT (OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL) THEN RETURN NULL; END IF;
  verb := CASE WHEN TG_OP = 'UPDATE' THEN 'Đã kết thúc quyền riêng'
               WHEN NEW.effect = 'GRANT' THEN 'Được cấp thêm quyền riêng' ELSE 'Bị thu bớt quyền riêng' END;
  PERFORM app_notify(NEW.tenant_id, NEW.user_id, NEW.office_id, 'perm.override_changed', verb,
    'Mã quyền: ' || NEW.permission || '. Xem lại ở mục Quyền của tôi.', '/', NULL, 'security');
  who := coalesce(dms_user_label(NEW.tenant_id, NEW.user_id), 'một tài khoản');
  PERFORM app_notify_admins(NEW.tenant_id, NEW.office_id, 'perm.override_changed_admin', verb || ' của ' || who,
    'Mã quyền: ' || NEW.permission || '.', '/quan-tri/phan-quyen', NULL, 'security',
    CASE WHEN TG_OP = 'UPDATE' THEN NEW.ended_by ELSE NEW.set_by END);
  RETURN NULL;
END $$;
CREATE TRIGGER dms_user_permission_overrides_notify_trg AFTER INSERT OR UPDATE ON dms_user_permission_overrides
  FOR EACH ROW EXECUTE FUNCTION dms_notify_override_change();

-- Quyền sửa tạm thời hồ sơ đã ghi sổ: xin / duyệt / từ chối / kết thúc.
CREATE FUNCTION dms_notify_edit_grant_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c dms_case_files; ref text; lnk text; me text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NULL; END IF;
  SELECT * INTO c FROM dms_case_files WHERE id = NEW.case_id AND tenant_id = NEW.tenant_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  ref := dms_case_ref_label(c.domain, c.case_number);
  lnk := dms_case_link(c.domain, c.id);
  IF TG_OP = 'INSERT' THEN
    me := coalesce(dms_user_label(NEW.tenant_id, NEW.requested_by), 'Một nhân viên');
    PERFORM app_notify_admins(NEW.tenant_id, NEW.office_id, 'edit_grant.requested', 'Có yêu cầu quyền sửa hồ sơ đã ghi sổ',
      me || ' xin quyền sửa ' || ref || '.', lnk, NEW.case_id, 'work', NEW.requested_by);
  ELSIF NEW.status = 'APPROVED' THEN
    PERFORM app_notify(NEW.tenant_id, NEW.requested_by, NEW.office_id, 'edit_grant.approved', 'Quyền sửa ' || ref || ' đã được duyệt',
      'Có hiệu lực đến ' || to_char(NEW.expires_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY HH24:MI') || '.', lnk, NEW.case_id, 'work');
  ELSIF NEW.status = 'REJECTED' THEN
    PERFORM app_notify(NEW.tenant_id, NEW.requested_by, NEW.office_id, 'edit_grant.rejected', 'Yêu cầu sửa ' || ref || ' bị từ chối',
      left(coalesce(NEW.decision_note, ''), 300), lnk, NEW.case_id, 'work');
  ELSIF NEW.status = 'ENDED' AND NEW.ended_by IS DISTINCT FROM NEW.requested_by THEN
    PERFORM app_notify(NEW.tenant_id, NEW.requested_by, NEW.office_id, 'edit_grant.ended', 'Quyền sửa ' || ref || ' đã kết thúc',
      NULL, lnk, NEW.case_id, 'work');
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER dms_edit_grants_notify_trg AFTER INSERT OR UPDATE ON dms_edit_grants
  FOR EACH ROW EXECUTE FUNCTION dms_notify_edit_grant_change();

-- Xóa hồ sơ đã ghi sổ: báo Admin khác và người tạo hồ sơ. Lý do nằm trong nhật ký, không đưa vào thư.
CREATE FUNCTION dms_notify_case_void() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c dms_case_files; ref text; lnk text; me text;
BEGIN
  SELECT * INTO c FROM dms_case_files WHERE id = NEW.case_id AND tenant_id = NEW.tenant_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  ref := dms_case_ref_label(c.domain, c.case_number);
  lnk := dms_case_link(c.domain, c.id);
  me := coalesce(dms_user_label(NEW.tenant_id, NEW.voided_by), 'Quản trị viên');
  PERFORM app_notify_admins(NEW.tenant_id, c.office_id, 'case.voided', ref || ' đã bị xóa khỏi sổ', me || ' đã xóa. Xem lý do ở nhật ký.',
    lnk, c.id, 'security', NEW.voided_by);
  IF c.created_by IS DISTINCT FROM NEW.voided_by THEN
    PERFORM app_notify(NEW.tenant_id, c.created_by, c.office_id, 'case.voided', ref || ' đã bị xóa khỏi sổ',
      'Hồ sơ do bạn tạo đã bị quản trị viên xóa khỏi sổ. Xem lý do ở nhật ký hồ sơ.', lnk, c.id, 'work');
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER dms_case_voids_notify_trg AFTER INSERT ON dms_case_voids
  FOR EACH ROW EXECUTE FUNCTION dms_notify_case_void();

-- ===== 2. Thẻ THV sắp hết hạn / đã hết hạn =====
CREATE TABLE thv_card_expiry_notices (
  tenant_id uuid NOT NULL,
  office_id uuid NOT NULL,
  user_id uuid NOT NULL,
  stage text NOT NULL CHECK (stage IN ('SOON', 'EXPIRED')),
  effective_to date NOT NULL,
  notified_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, office_id, user_id, stage, effective_to)
);
ALTER TABLE thv_card_expiry_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE thv_card_expiry_notices FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON thv_card_expiry_notices
  USING (tenant_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id::text = current_setting('app.tenant_id', true));

-- Cho tiến trình nền (KHÔNG có đường HTTP). Trả số thẻ vừa báo. Thẻ gia hạn (effective_to đổi) sẽ được báo lại ở kỳ sau.
CREATE FUNCTION thv_card_expiry_sweep(p_tenant uuid, p_days integer DEFAULT 30) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE k record; today date := (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date; stg text; n integer := 0; ins integer; nm text; ttl text;
BEGIN
  FOR k IN
    SELECT c.office_id, c.user_id, c.card_no, c.effective_to FROM of_thv_cards c
     WHERE c.tenant_id = p_tenant AND c.status = 'ACTIVE' AND c.effective_to IS NOT NULL
       AND c.effective_to <= today + greatest(coalesce(p_days, 30), 1) AND c.effective_to >= today - 30
       AND EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = c.tenant_id AND m.office_id = c.office_id AND m.user_id = c.user_id)
  LOOP
    stg := CASE WHEN k.effective_to < today THEN 'EXPIRED' ELSE 'SOON' END;
    INSERT INTO thv_card_expiry_notices (tenant_id, office_id, user_id, stage, effective_to)
    VALUES (p_tenant, k.office_id, k.user_id, stg, k.effective_to) ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS ins = ROW_COUNT;
    IF ins = 0 THEN CONTINUE; END IF;
    nm := coalesce(dms_user_label(p_tenant, k.user_id), 'Thừa hành viên');
    ttl := CASE WHEN stg = 'EXPIRED' THEN 'Thẻ Thừa hành viên đã hết hạn' ELSE 'Thẻ Thừa hành viên sắp hết hạn' END;
    PERFORM app_notify(p_tenant, k.user_id, k.office_id, 'thv.card_' || lower(stg), ttl,
      'Thẻ số ' || k.card_no || ' ' || CASE WHEN stg = 'EXPIRED' THEN 'hết hạn từ ' ELSE 'hết hạn vào ' END
        || to_char(k.effective_to, 'DD/MM/YYYY') || '. Báo quản trị viên cập nhật thẻ để tiếp tục phụ trách hồ sơ.', '/', NULL, 'security');
    PERFORM app_notify_admins(p_tenant, k.office_id, 'thv.card_' || lower(stg) || '_admin', ttl || ': ' || nm,
      'Thẻ số ' || k.card_no || ', hạn ' || to_char(k.effective_to, 'DD/MM/YYYY') || '. Cập nhật thẻ hoặc chuyển hồ sơ chưa ghi sổ sang THV khác.',
      '/quan-tri/gan-thv', NULL, 'security', k.user_id);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- ===== 3. Cảnh báo hệ thống cho Admin (không có đường HTTP) =====
-- Báo mọi Admin của mọi văn phòng trong tenant, mỗi văn phòng tối đa một lần trong p_dedup_hours giờ cho cùng một loại cảnh báo.
CREATE FUNCTION system_alert_admins(p_tenant uuid, p_kind text, p_title text, p_body text, p_dedup_hours integer DEFAULT 24)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE o record; n integer := 0;
BEGIN
  IF p_kind !~ '^system\.[a-z0-9_.]{2,50}$' THEN RAISE EXCEPTION 'system_alert_admins: kind không hợp lệ'; END IF;
  FOR o IN SELECT f.id FROM offices f WHERE f.tenant_id = p_tenant LOOP
    IF EXISTS (SELECT 1 FROM app_notifications a WHERE a.tenant_id = p_tenant AND a.office_id = o.id AND a.kind = p_kind
                  AND a.created_at > now() - make_interval(hours => greatest(coalesce(p_dedup_hours, 24), 1))) THEN
      CONTINUE;
    END IF;
    n := n + app_notify_admins(p_tenant, o.id, p_kind, p_title, p_body, '/quan-tri', NULL, 'security', NULL);
  END LOOP;
  RETURN n;
END $$;

-- ===== 4. Gộp thư 'work' khi quá giới hạn =====
-- Người nhận có hơn p_user_cap thư chờ, hoặc văn phòng đã chạm trần giờ và người này có từ 2 thư chờ: các thư chờ chuyển thành
-- SKIPPED (DIGESTED) và thay bằng MỘT thư tóm tắt. Thư 'security' không bao giờ bị gộp. Trả số thư tóm tắt đã tạo.
CREATE FUNCTION mail_outbox_digest(p_tenant uuid, p_hour_cap integer, p_user_cap integer) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE u record; lines text; total integer; shown integer; made integer := 0;
        exhausted boolean := (SELECT count(*) FROM mail_outbox s WHERE s.tenant_id = p_tenant AND s.sent_at > now() - interval '1 hour')
                              >= greatest(coalesce(p_hour_cap, 100), 1);
BEGIN
  FOR u IN
    SELECT o.user_id, count(*) AS n FROM mail_outbox o
     WHERE o.tenant_id = p_tenant AND o.status = 'PENDING' AND o.next_attempt_at <= now() AND o.mail_class = 'work'
       AND o.kind <> 'mail.digest' AND o.to_email IS NULL
     GROUP BY o.user_id
    HAVING count(*) > greatest(coalesce(p_user_cap, 10), 1) OR (exhausted AND count(*) >= 2)
  LOOP
    WITH pend AS (
      SELECT o.id, o.subject, row_number() OVER (ORDER BY o.created_at, o.id) AS rn FROM mail_outbox o
       WHERE o.tenant_id = p_tenant AND o.user_id = u.user_id AND o.status = 'PENDING' AND o.next_attempt_at <= now()
         AND o.mail_class = 'work' AND o.kind <> 'mail.digest' AND o.to_email IS NULL
    ), mark AS (
      UPDATE mail_outbox m SET status = 'SKIPPED', last_error = 'DIGESTED' FROM pend WHERE m.id = pend.id RETURNING m.id
    )
    SELECT count(*), coalesce(string_agg('- ' || left(pend.subject, 100), E'\n' ORDER BY pend.rn) FILTER (WHERE pend.rn <= 8), '')
      INTO total, lines FROM pend;
    shown := least(total, 8);
    IF total < 2 THEN CONTINUE; END IF;
    INSERT INTO mail_outbox (tenant_id, user_id, mail_class, kind, subject, body, link)
    VALUES (p_tenant, u.user_id, 'work', 'mail.digest', 'Bạn có ' || total || ' thông báo mới',
            left(lines || CASE WHEN total > shown THEN E'\n... và ' || (total - shown) || ' thông báo khác.' ELSE '' END
                 || E'\nXem đủ trong mục Thông báo của ứng dụng.', 1200),
            '/thong-bao');
    made := made + 1;
  END LOOP;
  RETURN made;
END $$;

-- ===== 5. Nhật ký thư cho Admin =====
CREATE FUNCTION of_search_mail_log(p_tenant uuid, p_actor uuid, p_office uuid, p_status text, p_limit integer)
RETURNS TABLE (id uuid, created_at timestamptz, sent_at timestamptz, status text, mail_class text, kind text, subject text,
               attempts integer, last_error text, user_label text, other_address boolean)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF NOT dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve') THEN RETURN; END IF;
  RETURN QUERY
    SELECT o.id, o.created_at, o.sent_at, o.status, o.mail_class, o.kind, o.subject, o.attempts, o.last_error,
           coalesce(dms_user_label(p_tenant, o.user_id), '(không rõ)'), o.to_email IS NOT NULL
      FROM mail_outbox o
     WHERE o.tenant_id = p_tenant AND (p_status IS NULL OR o.status = p_status)
       AND EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.office_id = p_office AND m.user_id = o.user_id)
     ORDER BY o.created_at DESC, o.id
     LIMIT least(greatest(coalesce(p_limit, 100), 1), 500);
END $$;

CREATE FUNCTION of_search_mail_stats(p_tenant uuid, p_actor uuid, p_office uuid)
RETURNS TABLE (status text, n bigint) LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF NOT dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve') THEN RETURN; END IF;
  RETURN QUERY
    SELECT o.status, count(*) FROM mail_outbox o
     WHERE o.tenant_id = p_tenant AND o.created_at > now() - interval '7 days'
       AND EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.office_id = p_office AND m.user_id = o.user_id)
     GROUP BY o.status ORDER BY o.status;
END $$;

-- Thành viên đang hoạt động nhưng chưa có email hợp lệ: chỉ nhận được thông báo trong ứng dụng.
CREATE FUNCTION of_search_mail_missing_email(p_tenant uuid, p_actor uuid, p_office uuid)
RETURNS TABLE (user_id uuid, label text) LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF NOT dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve') THEN RETURN; END IF;
  RETURN QUERY
    SELECT m.user_id, coalesce(dms_user_label(p_tenant, m.user_id), '(không rõ)')
      FROM memberships m
     WHERE m.tenant_id = p_tenant AND m.office_id = p_office AND NOT dms_user_suspended(p_tenant, m.user_id)
       AND NOT EXISTS (SELECT 1 FROM auth_credentials c WHERE c.tenant_id = p_tenant AND c.user_id = m.user_id
                          AND c.email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
     ORDER BY 2;
END $$;

-- Xếp lại một thư lỗi / bị bỏ qua vào hàng đợi (Admin).
CREATE FUNCTION ad_mail_retry(p_tenant uuid, p_actor uuid, p_office uuid, p_id uuid) RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE o mail_outbox;
BEGIN
  IF NOT dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.mail.retry', false, 'ADMIN_ONLY', p_office, NULL, NULL);
  END IF;
  SELECT * INTO o FROM mail_outbox x WHERE x.id = p_id AND x.tenant_id = p_tenant FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.office_id = p_office AND m.user_id = o.user_id) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.mail.retry', false, 'MAIL_NOT_FOUND', p_office, NULL, NULL);
  END IF;
  IF o.status NOT IN ('FAILED', 'SKIPPED') OR o.last_error = 'DIGESTED' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.mail.retry', false, 'MAIL_NOT_RETRYABLE', p_office, NULL, p_id::text);
  END IF;
  UPDATE mail_outbox SET status = 'PENDING', attempts = 0, next_attempt_at = now(), last_error = NULL WHERE id = p_id;
  RETURN vibang_audit(p_tenant, p_actor, 'ad.mail.retry', true, 'MAIL_REQUEUED', p_office, NULL, p_id::text);
END $$;

-- Admin gửi lại thư đặt mật khẩu cho một tài khoản: bước kiểm quyền (việc tạo mã và gửi thư do API làm như "Quên mật khẩu").
CREATE FUNCTION au_admin_reset_mail_check(p_tenant uuid, p_actor uuid, p_office uuid, p_user uuid) RETURNS vibang_op LANGUAGE plpgsql AS $$
BEGIN
  IF NOT dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'auth.reset.admin_send', false, 'ADMIN_ONLY', p_office, NULL, NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.office_id = p_office AND m.user_id = p_user) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'auth.reset.admin_send', false, 'USER_NOT_FOUND', p_office, NULL, NULL);
  END IF;
  IF dms_user_suspended(p_tenant, p_user) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'auth.reset.admin_send', false, 'ACCOUNT_SUSPENDED', p_office, NULL, p_user::text);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth_credentials c WHERE c.tenant_id = p_tenant AND c.user_id = p_user
                    AND c.email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'auth.reset.admin_send', false, 'NO_EMAIL', p_office, NULL, p_user::text);
  END IF;
  RETURN vibang_audit(p_tenant, p_actor, 'auth.reset.admin_send', true, 'ALLOWED', p_office, NULL, p_user::text);
END $$;
