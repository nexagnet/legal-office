-- Viết lại nội dung thông báo/thư cho khách hàng dễ hiểu + lấy tên/logo văn phòng công khai (chủ dự án yêu cầu 17/12/2026).
--
--   1. office_brand: tên hiển thị + logo của văn phòng (đúng quy tắc chọn tên của thanh bên: tên hiển thị, rồi tên pháp lý, rồi tên gốc).
--      Cho màn đăng nhập (chưa đăng nhập) và khung thư. CHỈ trả tên và khóa logo, không có dữ liệu nào khác.
--   2. dms_permission_label / dms_permission_effect: tên quyền đúng như giao diện ("Xóa file scan") và một câu nói quyền đó làm được gì,
--      để thư KHÔNG bao giờ hiện mã quyền nội bộ (dms.scan.delete). Bảng nhãn này khớp apps/web/lib/permission-model.ts; có test đối chiếu
--      (apps/api/src/db/notice-texts.itest.ts), thêm mã quyền mới thì phải thêm nhãn ở cả hai nơi.
--   3. Viết lại chữ của mọi thông báo đã nối ở 0160-0163: nói rõ chuyện gì xảy ra, ai làm, ảnh hưởng gì, việc cần làm tiếp theo.
--      Không đổi hành vi nghiệp vụ nào; chỉ đổi câu chữ (và đường dẫn mở đúng chỗ). Thông báo đã tạo từ trước giữ nguyên.
-- Dữ liệu giả lập.

-- ===== 1. Tên và logo văn phòng công khai =====
-- p_office NULL: chọn văn phòng đã có logo trước, rồi theo tên. Dùng cho khung thư và màn đăng nhập (cả hai không có "văn phòng hiện tại").
CREATE FUNCTION office_brand(p_tenant uuid, p_office uuid DEFAULT NULL)
RETURNS TABLE (office_id uuid, name text, logo_key text, logo_mime text, logo_version bigint)
LANGUAGE sql STABLE AS $$
  SELECT o.id,
         CASE WHEN btrim(coalesce(s.display_name, o.name)) <> btrim(o.name) THEN btrim(s.display_name)
              WHEN btrim(coalesce(s.legal_name, o.name)) <> btrim(o.name) THEN btrim(s.legal_name)
              ELSE btrim(o.name) END,
         s.logo_key, s.logo_mime, (extract(epoch FROM s.logo_updated_at) * 1000)::bigint
    FROM offices o LEFT JOIN office_settings s ON s.office_id = o.id AND s.tenant_id = o.tenant_id
   WHERE o.tenant_id = p_tenant AND (p_office IS NULL OR o.id = p_office)
   ORDER BY (s.logo_key IS NOT NULL) DESC, o.name, o.id
   LIMIT 1
$$;

-- ===== 2. Tên quyền và tác dụng, dùng chung cho thông báo =====
CREATE FUNCTION dms_permission_label(p_code text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(
    CASE p_code
      WHEN 'dms.permission.propose' THEN 'Đề xuất đổi quyền'
      WHEN 'dms.permission.approve' THEN 'Duyệt thay đổi quyền'
      WHEN 'dms.amendment.approve' THEN 'Duyệt yêu cầu sửa đổi (không còn dùng)'
      WHEN 'dms.stock.write' THEN 'Nhập, xuất, kiểm kê văn phòng phẩm'
      WHEN 'dms.legacy.import' THEN 'Nhập tài liệu cũ'
      WHEN 'dms.legacy.read' THEN 'Xem tài liệu cũ đã nhập'
      WHEN 'dms.audit.export' THEN 'Xuất bản sao nhật ký phân quyền'
      WHEN 'dms.scan.delete' THEN 'Xóa file scan'
      WHEN 'dms.thv.assign' THEN 'Gắn THV phụ trách hồ sơ mình tạo'
    END,
    (SELECT d.label || ' · ' || a.label || ' (' || sc.label || ')'
       FROM (SELECT regexp_match(p_code, '^([a-z]+)\.([a-z_]+)\.(own|all)$') AS x) m,
            (VALUES ('vibang', 'Vi bằng'), ('tongdat', 'Tống đạt'), ('xacminh', 'Xác minh điều kiện THA'),
                    ('tochuc', 'Tổ chức thi hành án'), ('vtden', 'Văn thư · Văn bản đến'), ('vtdi', 'Văn thư · Văn bản đi'),
                    ('vtnb', 'Văn thư · Văn bản nội bộ')) d (k, label),
            (VALUES ('read', 'Xem hồ sơ'), ('draft', 'Tạo, sửa, hủy bản nháp'), ('confirm', 'Xác nhận lưu chính thức'),
                    ('add_document', 'Thêm tài liệu và tải tệp lên'), ('download', 'Tải tệp, in'),
                    ('amend_request', 'Đề nghị sửa đổi (không còn dùng)')) a (k, label),
            (VALUES ('own', 'Hồ sơ do tôi tạo'), ('all', 'Mọi hồ sơ của văn phòng')) sc (k, label)
      WHERE d.k = m.x[1] AND a.k = m.x[2] AND sc.k = m.x[3]),
    p_code)
$$;

-- Một cụm động từ nói quyền cho phép làm gì ("xóa file scan của hồ sơ"), để ghép "Bạn có thể ..." / "Bạn không còn ... được".
CREATE FUNCTION dms_permission_effect(p_code text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(
    CASE p_code
      WHEN 'dms.permission.propose' THEN 'đề xuất đổi quyền của nhân viên'
      WHEN 'dms.permission.approve' THEN 'duyệt các thay đổi quyền'
      WHEN 'dms.amendment.approve' THEN 'duyệt yêu cầu sửa đổi hồ sơ'
      WHEN 'dms.stock.write' THEN 'nhập, xuất, kiểm kê văn phòng phẩm'
      WHEN 'dms.legacy.import' THEN 'nhập tài liệu cũ vào hệ thống'
      WHEN 'dms.legacy.read' THEN 'xem tài liệu cũ đã nhập'
      WHEN 'dms.audit.export' THEN 'xuất bản sao nhật ký phân quyền'
      WHEN 'dms.scan.delete' THEN 'xóa file scan của hồ sơ (file bị xóa nằm trong mục "Scan đã xóa" 30 ngày, chỉ quản trị viên xem được)'
      WHEN 'dms.thv.assign' THEN 'gắn THV phụ trách cho hồ sơ do chính mình tạo'
    END,
    (SELECT replace(replace(a.phrase, '{d}', d.label), '{s}', sc.label)
       FROM (SELECT regexp_match(p_code, '^([a-z]+)\.([a-z_]+)\.(own|all)$') AS x) m,
            (VALUES ('vibang', 'Vi bằng'), ('tongdat', 'Tống đạt'), ('xacminh', 'Xác minh điều kiện THA'),
                    ('tochuc', 'Tổ chức thi hành án'), ('vtden', 'Văn thư · Văn bản đến'), ('vtdi', 'Văn thư · Văn bản đi'),
                    ('vtnb', 'Văn thư · Văn bản nội bộ')) d (k, label),
            (VALUES ('read', 'xem hồ sơ {d} {s}'), ('draft', 'tạo, sửa, hủy bản nháp hồ sơ {d} {s}'),
                    ('confirm', 'xác nhận lưu chính thức hồ sơ {d} {s}'),
                    ('add_document', 'thêm tài liệu và tải tệp lên hồ sơ {d} {s}'),
                    ('download', 'tải tệp và in tài liệu của hồ sơ {d} {s}'),
                    ('amend_request', 'đề nghị sửa đổi hồ sơ {d} {s}')) a (k, phrase),
            (VALUES ('own', 'do bạn tạo'), ('all', 'của cả văn phòng')) sc (k, label)
      WHERE d.k = m.x[1] AND a.k = m.x[2] AND sc.k = m.x[3]),
    'sử dụng chức năng này')
$$;

-- ===== 3a. Tài khoản: tạo, tạm khóa / mở khóa, nghỉ việc / khôi phục (0160) =====
CREATE OR REPLACE FUNCTION ad_member_create(p_tenant uuid, p_actor uuid, p_office uuid, p_email text, p_full_name text, p_groups uuid[], p_hash text,
                                            p_reason text, p_desired text[] DEFAULT NULL, p_branches uuid[] DEFAULT NULL)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE op vibang_op; uid uuid; me text; nm text;
BEGIN
  op := ad_member_create_core2(p_tenant, p_actor, p_office, p_email, p_full_name, p_groups, p_hash, p_reason, p_desired, p_branches);
  IF op.ok AND op.label IS NOT NULL THEN
    uid := op.label::uuid;
    me := coalesce(dms_user_label(p_tenant, p_actor), 'Quản trị viên');
    nm := btrim(coalesce(nullif(p_full_name, ''), p_email));
    PERFORM app_notify(p_tenant, uid, p_office, 'account.created', 'Tài khoản của bạn đã được tạo',
      me || E' đã tạo tài khoản cho bạn.\nTên đăng nhập của bạn: ' || btrim(p_email) || E'.\n'
      || E'Mật khẩu ban đầu do quản trị viên đưa riêng cho bạn, không gửi qua thư.\n'
      || 'Lần đăng nhập đầu tiên, hệ thống sẽ yêu cầu bạn đặt mật khẩu mới.',
      '/login', NULL, 'security');
    PERFORM app_notify_admins(p_tenant, p_office, 'account.created_admin', 'Đã tạo tài khoản mới cho ' || nm,
      me || ' vừa tạo tài khoản cho ' || nm || E'.\nXem và phân quyền cho tài khoản này ở mục Tài khoản.',
      '/quan-tri/nhan-su', NULL, 'security', p_actor);
  END IF;
  RETURN op;
END $$;

CREATE OR REPLACE FUNCTION ad_member_suspend(p_tenant uuid, p_actor uuid, p_office uuid, p_user uuid, p_suspend boolean, p_reason text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE op vibang_op; who text; me text;
BEGIN
  op := ad_member_suspend_core(p_tenant, p_actor, p_office, p_user, p_suspend, p_reason);
  IF op.ok THEN
    SELECT ad_user_label(u.full_name, ac.email, u.external_ref) INTO who FROM users u
      LEFT JOIN auth_credentials ac ON ac.user_id = u.id AND ac.tenant_id = u.tenant_id WHERE u.id = p_user AND u.tenant_id = p_tenant;
    me := coalesce(dms_user_label(p_tenant, p_actor), 'Quản trị viên');
    PERFORM app_notify(p_tenant, p_user, p_office, CASE WHEN p_suspend THEN 'account.suspended' ELSE 'account.reactivated' END,
      CASE WHEN p_suspend THEN 'Tài khoản của bạn đã bị tạm khóa' ELSE 'Tài khoản của bạn đã được mở khóa' END,
      CASE WHEN p_suspend
           THEN me || E' đã tạm khóa tài khoản của bạn.\nBạn chưa đăng nhập được cho đến khi tài khoản được mở khóa.\nCần biết lý do hoặc muốn mở lại, hãy liên hệ quản trị viên của văn phòng.'
           ELSE me || E' đã mở khóa tài khoản của bạn.\nBạn đăng nhập lại được bình thường.' END,
      '/login', NULL, 'security');
    PERFORM app_notify_admins(p_tenant, p_office, 'account.suspended_admin',
      CASE WHEN p_suspend THEN 'Đã tạm khóa tài khoản ' ELSE 'Đã mở khóa tài khoản ' END || coalesce(who, ''),
      me || CASE WHEN p_suspend THEN ' đã tạm khóa tài khoản ' ELSE ' đã mở khóa tài khoản ' END || coalesce(who, '')
      || E'.\nLý do được ghi trong mục Lịch sử hoạt động.',
      '/quan-tri/nhan-su', NULL, 'security', p_actor);
  END IF;
  RETURN op;
END $$;

CREATE OR REPLACE FUNCTION ad_member_offboard(p_tenant uuid, p_actor uuid, p_office uuid, p_user uuid, p_offboard boolean, p_reason text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE op vibang_op; who text; me text;
BEGIN
  op := ad_member_offboard_core(p_tenant, p_actor, p_office, p_user, p_offboard, p_reason);
  IF op.ok THEN
    SELECT ad_user_label(u.full_name, ac.email, u.external_ref) INTO who FROM users u
      LEFT JOIN auth_credentials ac ON ac.user_id = u.id AND ac.tenant_id = u.tenant_id WHERE u.id = p_user AND u.tenant_id = p_tenant;
    me := coalesce(dms_user_label(p_tenant, p_actor), 'Quản trị viên');
    PERFORM app_notify(p_tenant, p_user, p_office, CASE WHEN p_offboard THEN 'account.offboarded' ELSE 'account.restored' END,
      CASE WHEN p_offboard THEN 'Tài khoản của bạn đã được đóng' ELSE 'Tài khoản của bạn đã được khôi phục' END,
      CASE WHEN p_offboard
           THEN me || E' đã đóng tài khoản của bạn (nghỉ việc).\nBạn không còn đăng nhập được. Hồ sơ và lịch sử bạn đã làm vẫn được giữ nguyên.'
           ELSE me || E' đã khôi phục tài khoản của bạn.\nBạn đăng nhập lại được bình thường.' END,
      '/login', NULL, 'security');
    PERFORM app_notify_admins(p_tenant, p_office, 'account.offboarded_admin',
      CASE WHEN p_offboard THEN 'Đã đóng tài khoản ' ELSE 'Đã khôi phục tài khoản ' END || coalesce(who, ''),
      me || CASE WHEN p_offboard THEN ' đã đóng tài khoản ' ELSE ' đã khôi phục tài khoản ' END || coalesce(who, '')
      || E'.\nLý do được ghi trong mục Lịch sử hoạt động.',
      '/quan-tri/nhan-su', NULL, 'security', p_actor);
  END IF;
  RETURN op;
END $$;

-- ===== 3b. Admin sửa email đăng nhập (0162) =====
CREATE OR REPLACE FUNCTION ad_member_email_set(p_tenant uuid, p_actor uuid, p_office uuid, p_user uuid, p_new_email text, p_reason text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE em text := lower(btrim(coalesce(p_new_email, ''))); old text; nm text; me text;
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
  me := coalesce(dms_user_label(p_tenant, p_actor), 'Quản trị viên');
  PERFORM dms_audit_rec(p_tenant, p_office, p_actor, 'ad.member.email_set', 'user', p_user,
                        jsonb_build_object('from', old, 'to', em, 'reason', btrim(p_reason)));
  -- Địa chỉ cũ: báo đã đổi. Địa chỉ mới (app_notify gửi tới email hiện tại): hướng dẫn đăng nhập, quên mật khẩu thì tự đặt lại.
  PERFORM mail_enqueue_to(p_tenant, p_user, old, 'account.email_changed_old', 'Email đăng nhập của bạn đã được đổi sang địa chỉ khác',
    me || E' đã đổi email đăng nhập của tài khoản bạn sang một địa chỉ khác, nên thư này gửi tới địa chỉ cũ để bạn biết.\n'
    || E'Từ giờ bạn đăng nhập bằng địa chỉ email mới, và sẽ không nhận thư của hệ thống ở địa chỉ này nữa.\n'
    || 'Nếu bạn không biết về việc này, hãy báo ngay cho quản trị viên của văn phòng.',
    NULL);
  PERFORM app_notify(p_tenant, p_user, p_office, 'account.email_changed', 'Email đăng nhập của bạn đã được đổi',
    me || E' đã đổi email đăng nhập của bạn thành ' || em || E'.\n'
    || E'Từ giờ bạn đăng nhập bằng email này. Mật khẩu của bạn không đổi; nếu chưa nhớ, bấm "Quên mật khẩu" ở trang đăng nhập để đặt lại.\n'
    || 'Nếu bạn không biết về việc này, hãy báo ngay cho quản trị viên của văn phòng.',
    '/login', NULL, 'security');
  PERFORM app_notify_admins(p_tenant, p_office, 'account.email_changed_admin', 'Đã đổi email đăng nhập của ' || nm,
    me || ' vừa đổi email đăng nhập của ' || nm || E'.\nLý do được ghi trong mục Lịch sử hoạt động.',
    '/quan-tri/nhan-su', NULL, 'security', p_actor);
  RETURN vibang_audit(p_tenant, p_actor, 'ad.member.email_set', true, 'ALLOWED', p_office, NULL, p_user::text);
END $$;

-- ===== 3c. Nhóm quyền, quyền riêng, quyền sửa hồ sơ, xóa hồ sơ (0163) =====
CREATE OR REPLACE FUNCTION dms_notify_group_member_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r dms_group_members; g record;
BEGIN
  IF app_notify_is_quiet() THEN RETURN NULL; END IF;
  r := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  SELECT pg.name, pg.office_id INTO g FROM dms_permission_groups pg WHERE pg.id = r.group_id AND pg.tenant_id = r.tenant_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM app_notify(r.tenant_id, r.user_id, g.office_id, 'perm.group_changed',
    CASE WHEN TG_OP = 'DELETE' THEN 'Bạn đã bị gỡ khỏi nhóm quyền "' || g.name || '"'
         ELSE 'Bạn đã được thêm vào nhóm quyền "' || g.name || '"' END,
    CASE WHEN TG_OP = 'DELETE'
         THEN E'Bạn không còn các quyền riêng của nhóm này (quyền từ nhóm khác hoặc được cấp riêng vẫn giữ).\nCần biết bạn còn làm được gì, hãy hỏi quản trị viên của văn phòng.'
         ELSE E'Từ giờ bạn có các quyền của nhóm này.\nCần biết bạn làm được gì, hãy hỏi quản trị viên của văn phòng.' END,
    '/', NULL, 'security');
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION dms_notify_override_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE who text; lbl text; eff text; ttl text; body text; adm_ttl text; me text;
BEGIN
  IF app_notify_is_quiet() THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND NOT (OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL) THEN RETURN NULL; END IF;
  lbl := dms_permission_label(NEW.permission);
  eff := dms_permission_effect(NEW.permission);
  IF TG_OP = 'UPDATE' THEN
    IF NEW.effect = 'GRANT' THEN
      ttl := 'Quyền "' || lbl || E'" được cấp riêng cho bạn đã kết thúc';
      body := E'Bạn không còn quyền này nữa, trừ khi nhóm quyền của bạn có sẵn.\nCần dùng lại, hãy liên hệ quản trị viên của văn phòng.';
      adm_ttl := 'Đã kết thúc quyền "' || lbl || '" được cấp riêng';
    ELSE
      ttl := 'Quyền "' || lbl || E'" của bạn đã được trả lại';
      body := E'Việc thu bớt quyền này đã kết thúc; quyền của bạn trở lại theo nhóm quyền hiện tại.';
      adm_ttl := 'Đã kết thúc việc thu bớt quyền "' || lbl || '"';
    END IF;
  ELSIF NEW.effect = 'GRANT' THEN
    ttl := 'Bạn được cấp thêm quyền: ' || lbl;
    body := E'Quản trị viên đã cấp thêm cho bạn quyền "' || lbl || E'".\nBạn có thể ' || eff || E'.\nQuyền này chỉ cấp riêng cho tài khoản của bạn.';
    adm_ttl := 'Đã cấp thêm quyền "' || lbl || '"';
  ELSE
    ttl := 'Bạn bị thu bớt quyền: ' || lbl;
    body := E'Quản trị viên đã thu bớt quyền "' || lbl || E'" của bạn.\nBạn không còn có thể ' || eff || E'.\nCần dùng lại, hãy liên hệ quản trị viên của văn phòng.';
    adm_ttl := 'Đã thu bớt quyền "' || lbl || '"';
  END IF;
  PERFORM app_notify(NEW.tenant_id, NEW.user_id, NEW.office_id, 'perm.override_changed', ttl, body, '/', NULL, 'security');
  who := coalesce(dms_user_label(NEW.tenant_id, NEW.user_id), 'một tài khoản');
  me := coalesce(dms_user_label(NEW.tenant_id, CASE WHEN TG_OP = 'UPDATE' THEN NEW.ended_by ELSE NEW.set_by END), 'Quản trị viên');
  PERFORM app_notify_admins(NEW.tenant_id, NEW.office_id, 'perm.override_changed_admin', adm_ttl || ' của ' || who,
    me || ' vừa thay đổi quyền của ' || who || E'.\nXem lý do và lịch sử ở mục Nhóm quyền.',
    '/quan-tri/phan-quyen', NULL, 'security',
    CASE WHEN TG_OP = 'UPDATE' THEN NEW.ended_by ELSE NEW.set_by END);
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION dms_notify_edit_grant_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c dms_case_files; ref text; lnk text; me text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NULL; END IF;
  SELECT * INTO c FROM dms_case_files WHERE id = NEW.case_id AND tenant_id = NEW.tenant_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  ref := dms_case_ref_label(c.domain, c.case_number);
  lnk := dms_case_link(c.domain, c.id);
  IF TG_OP = 'INSERT' THEN
    me := coalesce(dms_user_label(NEW.tenant_id, NEW.requested_by), 'Một nhân viên');
    PERFORM app_notify_admins(NEW.tenant_id, NEW.office_id, 'edit_grant.requested', 'Có yêu cầu sửa ' || ref || ' (đã ghi sổ)',
      me || ' xin quyền sửa ' || ref || E'.\nHồ sơ đã ghi sổ nên cần quản trị viên duyệt hoặc từ chối. Mở hồ sơ để xem lý do xin sửa.',
      lnk, NEW.case_id, 'work', NEW.requested_by);
  ELSIF NEW.status = 'APPROVED' THEN
    PERFORM app_notify(NEW.tenant_id, NEW.requested_by, NEW.office_id, 'edit_grant.approved', 'Yêu cầu sửa ' || ref || ' đã được duyệt',
      'Bạn được sửa ' || ref || ' đến ' || to_char(NEW.expires_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'HH24:MI "ngày" DD/MM/YYYY')
      || E'.\nHết thời hạn này quyền sửa tự kết thúc. Mở hồ sơ để sửa.', lnk, NEW.case_id, 'work');
  ELSIF NEW.status = 'REJECTED' THEN
    PERFORM app_notify(NEW.tenant_id, NEW.requested_by, NEW.office_id, 'edit_grant.rejected', 'Yêu cầu sửa ' || ref || ' không được duyệt',
      CASE WHEN btrim(coalesce(NEW.decision_note, '')) <> '' THEN 'Lý do: ' || left(btrim(NEW.decision_note), 300) || E'.\n' ELSE '' END
      || 'Cần sửa tiếp, hãy trao đổi với quản trị viên rồi gửi yêu cầu mới.', lnk, NEW.case_id, 'work');
  ELSIF NEW.status = 'ENDED' AND NEW.ended_by IS DISTINCT FROM NEW.requested_by THEN
    PERFORM app_notify(NEW.tenant_id, NEW.requested_by, NEW.office_id, 'edit_grant.ended', 'Quyền sửa ' || ref || ' đã kết thúc',
      E'Quản trị viên đã kết thúc quyền sửa hồ sơ này của bạn.\nMuốn sửa tiếp, hãy gửi yêu cầu mới.', lnk, NEW.case_id, 'work');
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION dms_notify_case_void() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c dms_case_files; ref text; lnk text; me text;
BEGIN
  SELECT * INTO c FROM dms_case_files WHERE id = NEW.case_id AND tenant_id = NEW.tenant_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  ref := dms_case_ref_label(c.domain, c.case_number);
  lnk := dms_case_link(c.domain, c.id);
  me := coalesce(dms_user_label(NEW.tenant_id, NEW.voided_by), 'Quản trị viên');
  PERFORM app_notify_admins(NEW.tenant_id, c.office_id, 'case.voided', ref || ' đã bị xóa khỏi sổ',
    me || ' đã xóa ' || ref || E' khỏi sổ.\nLý do được ghi trong mục Lịch sử hoạt động.',
    lnk, c.id, 'security', NEW.voided_by);
  IF c.created_by IS DISTINCT FROM NEW.voided_by THEN
    PERFORM app_notify(NEW.tenant_id, c.created_by, c.office_id, 'case.voided', ref || ' do bạn tạo đã bị xóa khỏi sổ',
      me || ' đã xóa ' || ref || E' khỏi sổ.\nMuốn biết lý do, hãy mở hồ sơ và xem lịch sử của hồ sơ, hoặc hỏi quản trị viên.', lnk, c.id, 'work');
  END IF;
  RETURN NULL;
END $$;

-- ===== 3d. Thẻ THV sắp hết hạn / đã hết hạn =====
CREATE OR REPLACE FUNCTION thv_card_expiry_sweep(p_tenant uuid, p_days integer DEFAULT 30) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE k record; today date := (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date; stg text; n integer := 0; ins integer; nm text; ttl text; d text;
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
    d := to_char(k.effective_to, 'DD/MM/YYYY');
    ttl := CASE WHEN stg = 'EXPIRED' THEN 'Thẻ Thừa hành viên của bạn đã hết hạn' ELSE 'Thẻ Thừa hành viên của bạn sắp hết hạn' END;
    PERFORM app_notify(p_tenant, k.user_id, k.office_id, 'thv.card_' || lower(stg), ttl,
      'Thẻ số ' || k.card_no || CASE WHEN stg = 'EXPIRED' THEN ' đã hết hạn từ ngày ' ELSE ' sẽ hết hạn vào ngày ' END || d
        || E'.\nKhi thẻ hết hạn, bạn không được gắn phụ trách hồ sơ mới.\nHãy báo quản trị viên cập nhật thẻ mới.', '/', NULL, 'security');
    PERFORM app_notify_admins(p_tenant, k.office_id, 'thv.card_' || lower(stg) || '_admin',
      CASE WHEN stg = 'EXPIRED' THEN 'Thẻ Thừa hành viên của ' || nm || ' đã hết hạn' ELSE 'Thẻ Thừa hành viên của ' || nm || ' sắp hết hạn' END,
      'Thẻ số ' || k.card_no || CASE WHEN stg = 'EXPIRED' THEN ' đã hết hạn từ ngày ' ELSE ' sẽ hết hạn vào ngày ' END || d
        || E'.\nHãy cập nhật thẻ mới ở mục Thẻ THV, hoặc chuyển hồ sơ chưa ghi sổ sang THV khác.',
      '/quan-tri/the-thv', NULL, 'security', k.user_id);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- ===== 3e. Thư tóm tắt khi quá giới hạn (0163) =====
CREATE OR REPLACE FUNCTION mail_outbox_digest(p_tenant uuid, p_hour_cap integer, p_user_cap integer) RETURNS integer LANGUAGE plpgsql AS $$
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
            left(E'Trong thời gian ngắn có nhiều việc mới liên quan đến bạn, nên gộp vào một thư:\n' || lines
                 || CASE WHEN total > shown THEN E'\n... và ' || (total - shown) || ' thông báo khác.' ELSE '' END
                 || E'\nMở mục Thông báo để xem đầy đủ từng việc.', 1200),
            '/thong-bao');
    made := made + 1;
  END LOOP;
  RETURN made;
END $$;

-- ===== 3f. Gắn THV phụ trách hồ sơ (0161): chỉ đổi câu chữ, giữ nguyên logic =====
CREATE FUNCTION pg_temp.patch_fn(p_sig regprocedure, p_from text, p_to text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text := pg_get_functiondef(p_sig); patched text;
BEGIN
  patched := replace(def, p_from, p_to);
  IF patched = def THEN RAISE EXCEPTION 'patch_fn(%): không tìm thấy mẫu: %', p_sig, left(p_from, 60); END IF;
  EXECUTE patched;
END $$;

SELECT pg_temp.patch_fn('dms_thv_assign(uuid, uuid, uuid, uuid, boolean, text)'::regprocedure,
  'me || '' đã gỡ bạn khỏi việc phụ trách hồ sơ này; bạn không còn xem được hồ sơ.''',
  'me || E'' đã gỡ bạn khỏi việc phụ trách hồ sơ này.\nBạn không còn xem được hồ sơ này nữa. Cần xem lại, hãy liên hệ quản trị viên của văn phòng.''');
SELECT pg_temp.patch_fn('dms_thv_assign(uuid, uuid, uuid, uuid, boolean, text)'::regprocedure,
  'me || '' đã chuyển hồ sơ này cho THV khác; bạn không còn xem được hồ sơ.''',
  'me || E'' đã chuyển hồ sơ này cho THV khác.\nBạn không còn xem được hồ sơ này nữa. Cần xem lại, hãy liên hệ quản trị viên của văn phòng.''');
SELECT pg_temp.patch_fn('dms_thv_assign(uuid, uuid, uuid, uuid, boolean, text)'::regprocedure,
  'me || '' đã gắn bạn phụ trách hồ sơ này. Bạn xem, tải tệp và tải bản scan lên được.''',
  'me || E'' đã gắn bạn phụ trách hồ sơ này.\nBạn xem được hồ sơ, tải tệp xuống và tải bản scan lên được. Mở hồ sơ để làm việc.''');
SELECT pg_temp.patch_fn('dms_thv_assign(uuid, uuid, uuid, uuid, boolean, text)'::regprocedure,
  '''Có yêu cầu cấp quyền THV phụ trách hồ sơ'',
                              me || '' gắn '' || who || '' phụ trách '' || ref || ''. Vào Quản trị, mục Gắn THV để duyệt.''',
  '''Có hồ sơ chờ duyệt gắn THV phụ trách'',
                              me || '' đề nghị gắn '' || who || '' phụ trách '' || ref || E''.\nVào Quản trị, mục Gắn THV để duyệt hoặc từ chối.''');
SELECT pg_temp.patch_fn('dms_thv_assign_decide(uuid, uuid, uuid[], boolean, text)'::regprocedure,
  '''Admin '' || me || '' đã cấp quyền cho bạn. Bạn xem, tải tệp và tải bản scan lên được.''',
  '''Quản trị viên '' || me || E'' đã duyệt cho bạn phụ trách hồ sơ này.\nBạn xem được hồ sơ, tải tệp xuống và tải bản scan lên được. Mở hồ sơ để làm việc.''');
SELECT pg_temp.patch_fn('dms_thv_assign_decide(uuid, uuid, uuid[], boolean, text)'::regprocedure,
  '''Admin đã cấp quyền THV phụ trách '' || ref',
  '''Đề nghị gắn THV phụ trách '' || ref || '' đã được duyệt''');
SELECT pg_temp.patch_fn('dms_thv_assign_decide(uuid, uuid, uuid[], boolean, text)'::regprocedure,
  '''THV '' || coalesce(dms_user_label(p_tenant, r.thv_user_id), '''') || '' đã được cấp quyền.''',
  '''THV '' || coalesce(dms_user_label(p_tenant, r.thv_user_id), '''') || '' đã được gắn phụ trách và xem được hồ sơ này.''');
SELECT pg_temp.patch_fn('dms_thv_assign_decide(uuid, uuid, uuid[], boolean, text)'::regprocedure,
  '''Admin từ chối cấp quyền THV phụ trách '' || ref',
  '''Đề nghị gắn THV phụ trách '' || ref || '' không được duyệt''');
SELECT pg_temp.patch_fn('dms_thv_assign_decide(uuid, uuid, uuid[], boolean, text)'::regprocedure,
  '''Lý do: '' || btrim(p_note), link',
  '''Lý do: '' || btrim(p_note) || E''.\nCần gắn THV khác, hãy chọn lại ở hồ sơ.'', link');
SELECT pg_temp.patch_fn('dms_thv_assign_decide(uuid, uuid, uuid[], boolean, text)'::regprocedure,
  '''Bạn không được cấp quyền trên hồ sơ này.''',
  '''Quản trị viên không duyệt việc gắn bạn phụ trách hồ sơ này, nên bạn chưa xem được hồ sơ.''');
