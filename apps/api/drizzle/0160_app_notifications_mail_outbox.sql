-- Thông báo trong ứng dụng cho mọi sự kiện quan trọng + hàng đợi thư điện tử (chủ dự án yêu cầu 17/12/2026).
--
--   * app_notifications: thông báo của CHÍNH người nhận (tiêu đề + vài dòng + đường dẫn mở đúng chỗ). Không chứa nội dung vi bằng
--     hay thông tin khách hàng: chỉ số hồ sơ, tên nghiệp vụ, tên nhân viên. Chỉ đổi cột read_at.
--   * mail_outbox: hàng đợi thư. Thao tác nghiệp vụ chỉ ghi một dòng vào đây (cùng giao dịch), KHÔNG gửi thư và KHÔNG chờ SMTP.
--     Tiến trình nền (apps/api/src/notify/mail-queue.ts) lấy từng lô, gửi, lỗi thì hẹn thử lại (tối đa 5 lần) rồi ghi FAILED.
--     Chưa cấu hình SMTP thì các dòng đến hạn được đánh dấu SKIPPED (NO_SMTP), không dồn ứ rồi phát ào ạt khi cấu hình sau.
--   * Hai loại thư: 'security' (tài khoản, bảo mật: luôn gửi, không giới hạn theo người) và 'work' (việc hồ sơ: từng người tắt được
--     ở user_mail_prefs; mặc định bật). Giới hạn số thư mỗi giờ theo văn phòng và theo người nhận do tiến trình nền truyền vào.
--   * Địa chỉ nhận lấy lúc gửi từ auth_credentials.email; tài khoản chưa có email hợp lệ thì chỉ có thông báo trong ứng dụng.
-- Dữ liệu giả lập.

CREATE TABLE app_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  office_id uuid,
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_.]{2,59}$'),
  title text NOT NULL CHECK (btrim(title) <> '' AND char_length(title) <= 200),
  body text CHECK (body IS NULL OR char_length(body) <= 600),
  -- Đường dẫn tương đối trong ứng dụng (vd /dms/hoso/<id>); thư ghép thêm địa chỉ web công khai.
  link text CHECK (link IS NULL OR (link ~ '^/[^\s]*$' AND char_length(link) <= 300)),
  case_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  CONSTRAINT app_notifications_user_fk FOREIGN KEY (user_id, tenant_id) REFERENCES users (id, tenant_id)
);
CREATE INDEX app_notifications_user_idx ON app_notifications (tenant_id, user_id, created_at DESC);
CREATE INDEX app_notifications_unread_idx ON app_notifications (tenant_id, user_id) WHERE read_at IS NULL;
ALTER TABLE app_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_notifications FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON app_notifications
  USING (tenant_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id::text = current_setting('app.tenant_id', true));

CREATE FUNCTION app_notifications_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'app_notifications không xóa được' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.user_id <> OLD.user_id OR NEW.kind <> OLD.kind
     OR NEW.title <> OLD.title OR NEW.body IS DISTINCT FROM OLD.body OR NEW.link IS DISTINCT FROM OLD.link
     OR NEW.created_at <> OLD.created_at OR (OLD.read_at IS NOT NULL AND NEW.read_at IS DISTINCT FROM OLD.read_at) THEN
    RAISE EXCEPTION 'app_notifications chỉ được đánh dấu đã đọc' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_notifications_guard_trg BEFORE UPDATE OR DELETE ON app_notifications FOR EACH ROW EXECUTE FUNCTION app_notifications_guard();

CREATE TABLE user_mail_prefs (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  work_mail boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id),
  CONSTRAINT user_mail_prefs_user_fk FOREIGN KEY (user_id, tenant_id) REFERENCES users (id, tenant_id)
);
ALTER TABLE user_mail_prefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_mail_prefs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON user_mail_prefs
  USING (tenant_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id::text = current_setting('app.tenant_id', true));

CREATE TABLE mail_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  mail_class text NOT NULL CHECK (mail_class IN ('security', 'work')),
  kind text NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_.]{2,59}$'),
  subject text NOT NULL CHECK (btrim(subject) <> '' AND char_length(subject) <= 200),
  body text NOT NULL CHECK (char_length(body) <= 1200),
  link text CHECK (link IS NULL OR (link ~ '^/[^\s]*$' AND char_length(link) <= 300)),
  notification_id uuid,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENT', 'FAILED', 'SKIPPED')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text CHECK (last_error IS NULL OR char_length(last_error) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  CONSTRAINT mail_outbox_user_fk FOREIGN KEY (user_id, tenant_id) REFERENCES users (id, tenant_id)
);
CREATE INDEX mail_outbox_due_idx ON mail_outbox (tenant_id, next_attempt_at) WHERE status = 'PENDING';
CREATE INDEX mail_outbox_sent_idx ON mail_outbox (tenant_id, user_id, sent_at) WHERE sent_at IS NOT NULL;
ALTER TABLE mail_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE mail_outbox FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mail_outbox
  USING (tenant_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id::text = current_setting('app.tenant_id', true));

-- ===== Ghi thông báo (+ hàng đợi thư). Chỉ để các hàm nghiệp vụ và tiến trình hệ thống gọi; KHÔNG có đường HTTP trực tiếp. =====
-- p_mail_class NULL = chỉ thông báo trong ứng dụng. Tài khoản đang khóa/nghỉ việc không nhận gì, trừ thư 'security' (để báo chính việc đó).
-- Trả id thông báo, hoặc NULL khi người nhận không hợp lệ.
CREATE FUNCTION app_notify(p_tenant uuid, p_user uuid, p_office uuid, p_kind text, p_title text, p_body text, p_link text,
                           p_case uuid DEFAULT NULL, p_mail_class text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE nid uuid;
BEGIN
  IF p_user IS NULL OR (p_mail_class IS NOT NULL AND p_mail_class NOT IN ('security', 'work')) THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM users u WHERE u.id = p_user AND u.tenant_id = p_tenant) THEN RETURN NULL; END IF;
  IF p_mail_class IS DISTINCT FROM 'security' AND dms_user_suspended(p_tenant, p_user) THEN RETURN NULL; END IF;
  INSERT INTO app_notifications (tenant_id, office_id, user_id, kind, title, body, link, case_id)
  VALUES (p_tenant, p_office, p_user, p_kind, left(btrim(p_title), 200), left(nullif(btrim(coalesce(p_body, '')), ''), 600), p_link, p_case)
  RETURNING id INTO nid;
  IF p_mail_class = 'security'
     OR (p_mail_class = 'work'
         AND coalesce((SELECT m.work_mail FROM user_mail_prefs m WHERE m.tenant_id = p_tenant AND m.user_id = p_user), true)) THEN
    INSERT INTO mail_outbox (tenant_id, user_id, mail_class, kind, subject, body, link, notification_id)
    VALUES (p_tenant, p_user, p_mail_class, p_kind, left(btrim(p_title), 200), left(coalesce(p_body, ''), 1200), p_link, nid);
  END IF;
  RETURN nid;
END $$;

-- Báo cho mọi Admin của văn phòng (người có quyền duyệt phân quyền; Admin mặc nhiên có), trừ p_except (thường là người vừa làm).
CREATE FUNCTION app_notify_admins(p_tenant uuid, p_office uuid, p_kind text, p_title text, p_body text, p_link text,
                                  p_case uuid DEFAULT NULL, p_mail_class text DEFAULT NULL, p_except uuid DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE r record; n integer := 0;
BEGIN
  FOR r IN
    SELECT DISTINCT m.user_id FROM memberships m
     WHERE m.tenant_id = p_tenant AND m.office_id = p_office AND m.user_id IS DISTINCT FROM p_except
       AND dms_has_permission(p_tenant, m.user_id, p_office, 'dms.permission.approve')
  LOOP
    IF app_notify(p_tenant, r.user_id, p_office, p_kind, p_title, p_body, p_link, p_case, p_mail_class) IS NOT NULL THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;

-- ===== Đọc / đánh dấu đã đọc: chỉ thông báo của CHÍNH người gọi. =====
CREATE FUNCTION of_search_app_notifications(p_tenant uuid, p_actor uuid, p_office uuid, p_unread_only boolean, p_limit integer)
RETURNS TABLE (id uuid, kind text, title text, body text, link text, case_id uuid, created_at timestamptz, read_at timestamptz, unread_total bigint)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.user_id = p_actor AND m.office_id = p_office) THEN RETURN; END IF;
  RETURN QUERY
    SELECT x.id, x.kind, x.title, x.body, x.link, x.case_id, x.created_at, x.read_at, x.unread_total
      FROM (
        SELECT n.*, count(*) FILTER (WHERE n.read_at IS NULL) OVER () AS unread_total
          FROM app_notifications n
         WHERE n.tenant_id = p_tenant AND n.user_id = p_actor
           AND (NOT coalesce(p_unread_only, false) OR n.read_at IS NULL)
      ) x
     ORDER BY x.created_at DESC, x.id
     LIMIT least(greatest(coalesce(p_limit, 50), 1), 200);
END $$;

-- p_id NULL = tất cả thông báo chưa đọc của mình. label = số thông báo được đánh dấu.
CREATE FUNCTION of_app_notifications_read(p_tenant uuid, p_actor uuid, p_office uuid, p_id uuid)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.user_id = p_actor AND m.office_id = p_office) THEN
    RETURN ROW(false, 'ROLE_LACKS_PERMISSION', NULL)::vibang_op;
  END IF;
  UPDATE app_notifications SET read_at = now()
   WHERE tenant_id = p_tenant AND user_id = p_actor AND read_at IS NULL AND (p_id IS NULL OR id = p_id);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN ROW(true, 'NOTIFICATIONS_MARKED_READ', n::text)::vibang_op;
END $$;

-- ===== Tùy chọn thư của chính người dùng =====
CREATE FUNCTION of_search_mail_prefs(p_tenant uuid, p_actor uuid, p_office uuid)
RETURNS TABLE (work_mail boolean, has_email boolean)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.user_id = p_actor AND m.office_id = p_office) THEN RETURN; END IF;
  RETURN QUERY
    SELECT coalesce((SELECT m.work_mail FROM user_mail_prefs m WHERE m.tenant_id = p_tenant AND m.user_id = p_actor), true),
           EXISTS (SELECT 1 FROM auth_credentials c WHERE c.tenant_id = p_tenant AND c.user_id = p_actor
                      AND c.email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');
END $$;

CREATE FUNCTION of_mail_prefs_set(p_tenant uuid, p_actor uuid, p_office uuid, p_work_mail boolean)
RETURNS vibang_op LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.user_id = p_actor AND m.office_id = p_office) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'of.mail_prefs.set', false, 'ROLE_LACKS_PERMISSION', p_office, NULL, NULL);
  END IF;
  IF p_work_mail IS NULL THEN
    RETURN vibang_audit(p_tenant, p_actor, 'of.mail_prefs.set', false, 'INVALID_INPUT', p_office, NULL, NULL);
  END IF;
  INSERT INTO user_mail_prefs (tenant_id, user_id, work_mail) VALUES (p_tenant, p_actor, p_work_mail)
  ON CONFLICT (tenant_id, user_id) DO UPDATE SET work_mail = EXCLUDED.work_mail, updated_at = now();
  RETURN vibang_audit(p_tenant, p_actor, 'of.mail_prefs.set', true, CASE WHEN p_work_mail THEN 'MAIL_PREFS_ON' ELSE 'MAIL_PREFS_OFF' END,
                      p_office, NULL, NULL);
END $$;

-- ===== Cho tiến trình gửi thư (KHÔNG có đường HTTP) =====
-- Lấy một lô thư đến hạn và "khóa" 5 phút (next_attempt_at) để lần chạy sau không lấy lại; chết giữa chừng thì tự thử lại.
-- Thư không có email hợp lệ -> SKIPPED. Thư 'security' không bị giới hạn giờ; thư 'work' bị giới hạn theo văn phòng (p_hour_cap)
-- và theo người nhận (p_user_cap) trong 1 giờ gần nhất; vượt thì nằm chờ lượt sau (không mất).
CREATE FUNCTION mail_outbox_claim(p_tenant uuid, p_limit integer, p_hour_cap integer, p_user_cap integer)
RETURNS TABLE (id uuid, mail_class text, email text, subject text, body text, link text)
LANGUAGE plpgsql AS $$
DECLARE sec uuid[]; wrk uuid[]; budget integer; lim integer := greatest(coalesce(p_limit, 20), 1);
BEGIN
  UPDATE mail_outbox o SET status = 'SKIPPED', last_error = 'NO_EMAIL'
   WHERE o.tenant_id = p_tenant AND o.status = 'PENDING' AND o.next_attempt_at <= now()
     AND NOT EXISTS (SELECT 1 FROM auth_credentials c WHERE c.tenant_id = o.tenant_id AND c.user_id = o.user_id
                        AND c.email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');
  SELECT coalesce(array_agg(x.id), '{}'::uuid[]) INTO sec
    FROM (SELECT o.id FROM mail_outbox o
           WHERE o.tenant_id = p_tenant AND o.status = 'PENDING' AND o.next_attempt_at <= now() AND o.mail_class = 'security'
           ORDER BY o.created_at, o.id LIMIT lim) x;
  budget := least(lim - cardinality(sec),
                  greatest(0, coalesce(p_hour_cap, 100)
                              - (SELECT count(*) FROM mail_outbox s WHERE s.tenant_id = p_tenant AND s.sent_at > now() - interval '1 hour')::integer));
  IF budget > 0 THEN
    SELECT coalesce(array_agg(y.id), '{}'::uuid[]) INTO wrk
      FROM (
        SELECT d.id FROM (
          SELECT o.id, o.user_id, o.created_at,
                 row_number() OVER (PARTITION BY o.user_id ORDER BY o.created_at, o.id) AS rn
            FROM mail_outbox o
           WHERE o.tenant_id = p_tenant AND o.status = 'PENDING' AND o.next_attempt_at <= now() AND o.mail_class = 'work'
        ) d
         WHERE d.rn + (SELECT count(*) FROM mail_outbox s WHERE s.tenant_id = p_tenant AND s.user_id = d.user_id
                          AND s.sent_at > now() - interval '1 hour') <= coalesce(p_user_cap, 10)
         ORDER BY d.created_at, d.id LIMIT budget
      ) y;
  END IF;
  RETURN QUERY
    WITH picked AS (
      UPDATE mail_outbox o SET next_attempt_at = now() + interval '5 minutes'
       WHERE o.tenant_id = p_tenant AND o.id = ANY (sec || wrk) AND o.status = 'PENDING'
      RETURNING o.id, o.user_id, o.mail_class, o.subject, o.body, o.link, o.created_at
    )
    SELECT p.id, p.mail_class,
           (SELECT c.email FROM auth_credentials c WHERE c.tenant_id = p_tenant AND c.user_id = p.user_id LIMIT 1),
           p.subject, p.body, p.link
      FROM picked p ORDER BY (p.mail_class <> 'security'), p.created_at, p.id;
END $$;

-- Ghi kết quả một lần gửi. Lỗi: hẹn lại sau 2, 4, 8, 16 phút; quá p_max_attempts lần thì FAILED (không thử nữa, vẫn còn dòng để tra).
CREATE FUNCTION mail_outbox_finish(p_tenant uuid, p_id uuid, p_ok boolean, p_error text, p_max_attempts integer)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE o mail_outbox; res text;
BEGIN
  SELECT * INTO o FROM mail_outbox WHERE id = p_id AND tenant_id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF p_ok THEN
    UPDATE mail_outbox SET status = 'SENT', sent_at = now(), attempts = o.attempts + 1, last_error = NULL WHERE id = p_id;
    RETURN 'SENT';
  END IF;
  IF o.attempts + 1 >= greatest(coalesce(p_max_attempts, 5), 1) THEN
    res := 'FAILED';
    UPDATE mail_outbox SET status = 'FAILED', attempts = o.attempts + 1, last_error = left(coalesce(p_error, 'lỗi gửi'), 300) WHERE id = p_id;
  ELSE
    res := 'PENDING';
    UPDATE mail_outbox SET attempts = o.attempts + 1, last_error = left(coalesce(p_error, 'lỗi gửi'), 300),
           next_attempt_at = now() + make_interval(mins => least(60, power(2, o.attempts + 1)::integer))
     WHERE id = p_id;
  END IF;
  RETURN res;
END $$;

-- Chưa cấu hình SMTP: đánh dấu bỏ qua mọi thư đến hạn (số dòng bị bỏ qua được trả về để ghi log).
CREATE FUNCTION mail_outbox_skip_due(p_tenant uuid, p_reason text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  UPDATE mail_outbox SET status = 'SKIPPED', last_error = left(coalesce(p_reason, 'NO_SMTP'), 300)
   WHERE tenant_id = p_tenant AND status = 'PENDING' AND next_attempt_at <= now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- Dọn thư đã xử lý xong quá p_days ngày (hàng đợi không phải sổ sách; thông báo trong ứng dụng thì giữ).
CREATE FUNCTION mail_outbox_purge(p_tenant uuid, p_days integer)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  DELETE FROM mail_outbox WHERE tenant_id = p_tenant AND status <> 'PENDING'
     AND created_at < now() - make_interval(days => greatest(coalesce(p_days, 90), 7));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- ===== Thông báo về tài khoản (thư 'security': luôn gửi) =====
-- Bọc các hàm quản trị tài khoản hiện có: hàm cũ đổi tên thành *_core (không đổi hành vi), hàm bọc gọi nó rồi ghi thông báo
-- cho người bị đổi và cho các Admin khác. Không gửi MẬT KHẨU qua thư: mật khẩu ban đầu do Admin đưa riêng cho người dùng.
ALTER FUNCTION ad_member_create(uuid, uuid, uuid, text, text, uuid[], text, text, text[], uuid[]) RENAME TO ad_member_create_core2;
ALTER FUNCTION ad_member_suspend(uuid, uuid, uuid, uuid, boolean, text) RENAME TO ad_member_suspend_core;
ALTER FUNCTION ad_member_offboard(uuid, uuid, uuid, uuid, boolean, text) RENAME TO ad_member_offboard_core;

CREATE FUNCTION ad_member_create(p_tenant uuid, p_actor uuid, p_office uuid, p_email text, p_full_name text, p_groups uuid[], p_hash text,
                                 p_reason text, p_desired text[] DEFAULT NULL, p_branches uuid[] DEFAULT NULL)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE op vibang_op; uid uuid;
BEGIN
  op := ad_member_create_core2(p_tenant, p_actor, p_office, p_email, p_full_name, p_groups, p_hash, p_reason, p_desired, p_branches);
  IF op.ok AND op.label IS NOT NULL THEN
    uid := op.label::uuid;
    PERFORM app_notify(p_tenant, uid, p_office, 'account.created', 'Tài khoản của bạn đã được tạo',
      'Tên đăng nhập: ' || btrim(p_email) || '. Mật khẩu ban đầu do quản trị viên đưa riêng cho bạn (không gửi qua thư); '
      || 'hệ thống sẽ yêu cầu bạn đổi mật khẩu ở lần đăng nhập đầu. Nếu quên mật khẩu, dùng mục "Quên mật khẩu" ở trang đăng nhập.',
      '/login', NULL, 'security');
    PERFORM app_notify_admins(p_tenant, p_office, 'account.created_admin', 'Đã tạo tài khoản mới',
      'Tài khoản ' || btrim(coalesce(nullif(p_full_name, ''), p_email)) || ' vừa được tạo.', '/quan-tri/phan-quyen', NULL, 'security', p_actor);
  END IF;
  RETURN op;
END $$;

CREATE FUNCTION ad_member_suspend(p_tenant uuid, p_actor uuid, p_office uuid, p_user uuid, p_suspend boolean, p_reason text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE op vibang_op; who text;
BEGIN
  op := ad_member_suspend_core(p_tenant, p_actor, p_office, p_user, p_suspend, p_reason);
  IF op.ok THEN
    SELECT ad_user_label(u.full_name, ac.email, u.external_ref) INTO who FROM users u
      LEFT JOIN auth_credentials ac ON ac.user_id = u.id AND ac.tenant_id = u.tenant_id WHERE u.id = p_user AND u.tenant_id = p_tenant;
    PERFORM app_notify(p_tenant, p_user, p_office, CASE WHEN p_suspend THEN 'account.suspended' ELSE 'account.reactivated' END,
      CASE WHEN p_suspend THEN 'Tài khoản của bạn đã bị tạm khóa' ELSE 'Tài khoản của bạn đã được mở khóa' END,
      CASE WHEN p_suspend THEN 'Bạn tạm thời không đăng nhập được. Liên hệ quản trị viên của văn phòng để biết lý do.'
           ELSE 'Bạn đăng nhập lại được bình thường.' END,
      '/login', NULL, 'security');
    PERFORM app_notify_admins(p_tenant, p_office, 'account.suspended_admin',
      CASE WHEN p_suspend THEN 'Một tài khoản đã bị tạm khóa' ELSE 'Một tài khoản đã được mở khóa' END,
      'Tài khoản ' || coalesce(who, '') || CASE WHEN p_suspend THEN ' đã bị tạm khóa.' ELSE ' đã được mở khóa.' END,
      '/quan-tri/phan-quyen', NULL, 'security', p_actor);
  END IF;
  RETURN op;
END $$;

CREATE FUNCTION ad_member_offboard(p_tenant uuid, p_actor uuid, p_office uuid, p_user uuid, p_offboard boolean, p_reason text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE op vibang_op; who text;
BEGIN
  op := ad_member_offboard_core(p_tenant, p_actor, p_office, p_user, p_offboard, p_reason);
  IF op.ok THEN
    SELECT ad_user_label(u.full_name, ac.email, u.external_ref) INTO who FROM users u
      LEFT JOIN auth_credentials ac ON ac.user_id = u.id AND ac.tenant_id = u.tenant_id WHERE u.id = p_user AND u.tenant_id = p_tenant;
    PERFORM app_notify(p_tenant, p_user, p_office, CASE WHEN p_offboard THEN 'account.offboarded' ELSE 'account.restored' END,
      CASE WHEN p_offboard THEN 'Tài khoản của bạn đã được đóng (nghỉ việc)' ELSE 'Tài khoản của bạn đã được khôi phục' END,
      CASE WHEN p_offboard THEN 'Bạn không còn đăng nhập được. Hồ sơ và nhật ký bạn đã tạo vẫn được giữ nguyên.'
           ELSE 'Bạn đăng nhập lại được bình thường.' END,
      '/login', NULL, 'security');
    PERFORM app_notify_admins(p_tenant, p_office, 'account.offboarded_admin',
      CASE WHEN p_offboard THEN 'Một tài khoản đã nghỉ việc' ELSE 'Một tài khoản đã được khôi phục' END,
      'Tài khoản ' || coalesce(who, '') || CASE WHEN p_offboard THEN ' đã được đóng (nghỉ việc).' ELSE ' đã được khôi phục.' END,
      '/quan-tri/phan-quyen', NULL, 'security', p_actor);
  END IF;
  RETURN op;
END $$;
