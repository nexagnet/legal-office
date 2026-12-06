-- Lịch sử hoạt động: thao tác quản trị ghi ĐỐI TƯỢNG THẬT và giá trị CŨ → MỚI.
-- Trước đây các việc này chỉ được chép từ audit_log (0115) với mã việc, đối tượng là văn phòng hoặc chi nhánh nên trang Lịch sử
-- chỉ hiện "Đổi tên thành viên" mà không biết ai, tên cũ là gì. Nay ghi thẳng dms_audit_records ở chính hàm thực hiện:
--   * ad.member.rename  : đối tượng là tài khoản; tên cũ, tên mới.
--   * ad.member.create  : đối tượng là tài khoản mới; họ tên và số nhóm quyền. KHÔNG ghi email hay mật khẩu.
--   * ad.branch.create / ad.branch.rename : đối tượng là chi nhánh; tên (cũ, mới).
--   * ad.case.assign_branch : đối tượng là chi nhánh; số hồ sơ gán và tên chi nhánh.
--   * of.settings.set   : chỉ các trường thật sự đổi, mỗi trường {from, to} (tên pháp lý, tên hiển thị của văn phòng).
--   * of.calendar.weekdays / holiday.add / holiday.remove : ngày làm việc cũ → mới; ngày nghỉ và tên.
--   * dms.case.set_thv  : thêm THV cũ (mã và tên) bên cạnh THV mới.
--   * dms.case.set_returned : thêm giá trị trước đó.
-- Các việc đã ghi trực tiếp được bỏ khỏi bản chép từ audit_log để không có hai dòng cho một việc. Còn chép: thêm thành viên theo
-- luồng cũ (ad.member.add), email gửi thư và hồ sơ lao động (không ghi giá trị vì có thể chứa thông tin nhạy cảm).
-- Dòng đã ghi trước đây không đổi. Tương thích ngược: chỉ đổi định nghĩa hàm (cùng chữ ký, cùng kết quả trả về).

CREATE OR REPLACE FUNCTION dms_audit_log_mirror() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.outcome = 'allow'
     AND NEW.action IN ('ad.member.add', 'of.mail_settings.set', 'of.personnel.save')
     AND NEW.office_id IS NOT NULL AND NEW.actor_id ~ '^[0-9a-f-]{36}$' THEN
    INSERT INTO dms_audit_records (tenant_id, office_id, actor_id, action, target_type, target_id, detail)
    VALUES (NEW.tenant_id, NEW.office_id, NEW.actor_id::uuid, NEW.action,
            CASE WHEN NEW.branch_id IS NULL THEN 'office' ELSE 'branch' END, coalesce(NEW.branch_id, NEW.office_id),
            jsonb_build_object('code', NEW.reason, 'branch_id', NEW.branch_id));
  END IF;
  RETURN NULL;
END $$;

-- ===== Tài khoản =====
CREATE OR REPLACE FUNCTION ad_member_set_name(p_tenant uuid, p_actor uuid, p_office uuid, p_user uuid, p_full_name text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE nm text := btrim(coalesce(p_full_name, '')); old text;
BEGIN
  IF NOT of_is_office_admin(p_tenant, p_actor, p_office) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.rename', false, 'ADMIN_ONLY', p_office, NULL, NULL);
  END IF;
  IF nm = '' OR length(nm) > 200 THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.rename', false, 'INVALID_REQUEST', p_office, NULL, NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.user_id = p_user AND m.office_id = p_office) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.member.rename', false, 'USER_NOT_FOUND', p_office, NULL, NULL);
  END IF;
  SELECT u.full_name INTO old FROM users u WHERE u.id = p_user AND u.tenant_id = p_tenant;
  UPDATE users SET full_name = nm WHERE id = p_user AND tenant_id = p_tenant;
  IF old IS DISTINCT FROM nm THEN
    PERFORM dms_audit_rec(p_tenant, p_office, p_actor, 'ad.member.rename', 'user', p_user, jsonb_build_object('from', old, 'to', nm));
  END IF;
  RETURN vibang_audit(p_tenant, p_actor, 'ad.member.rename', true, 'ALLOWED', p_office, NULL, p_user::text);
END $$;

CREATE OR REPLACE FUNCTION ad_member_create(p_tenant uuid, p_actor uuid, p_office uuid, p_email text, p_full_name text,
                                            p_groups uuid[], p_hash text, p_reason text,
                                            p_desired text[] DEFAULT NULL, p_branches uuid[] DEFAULT NULL)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE op vibang_op; sub vibang_op; uid uuid; b uuid; blist uuid[];
BEGIN
  IF dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve') THEN
    IF p_desired IS NOT NULL AND EXISTS (SELECT 1 FROM unnest(p_desired) c WHERE NOT dms_user_overridable(c)) THEN
      RETURN vibang_audit(p_tenant, p_actor, 'ad.member.create', false, 'UNKNOWN_PERMISSION', p_office, NULL, NULL);
    END IF;
    SELECT coalesce(array_agg(DISTINCT x), ARRAY[]::uuid[]) INTO blist FROM unnest(coalesce(p_branches, ARRAY[]::uuid[])) x;
    IF EXISTS (SELECT 1 FROM unnest(blist) x
               WHERE NOT EXISTS (SELECT 1 FROM branches br WHERE br.id = x AND br.tenant_id = p_tenant AND br.office_id = p_office)) THEN
      RETURN vibang_audit(p_tenant, p_actor, 'ad.member.create', false, 'BRANCH_NOT_FOUND', p_office, NULL, NULL);
    END IF;
  END IF;
  op := ad_member_create_core(p_tenant, p_actor, p_office, p_email, p_full_name, p_groups, p_hash, p_reason);
  IF NOT op.ok THEN RETURN op; END IF;
  uid := op.label::uuid;
  IF p_desired IS NOT NULL THEN
    sub := dms_user_overrides_apply(p_tenant, p_actor, p_office, uid, p_desired, p_reason);
    IF NOT sub.ok AND sub.code <> 'NO_CHANGE' THEN
      RAISE EXCEPTION 'ad_member_create: cannot set permission overrides (%)', sub.code USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  FOREACH b IN ARRAY coalesce(blist, ARRAY[]::uuid[]) LOOP
    sub := dms_branch_access_set(p_tenant, p_actor, p_office, uid, b, true, p_reason);
    IF NOT sub.ok THEN
      RAISE EXCEPTION 'ad_member_create: cannot grant branch (%)', sub.code USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END LOOP;
  PERFORM dms_audit_rec(p_tenant, p_office, p_actor, 'ad.member.create', 'user', uid,
                        jsonb_build_object('name', btrim(coalesce(p_full_name, '')), 'groups', cardinality(coalesce(p_groups, ARRAY[]::uuid[])),
                                           'branches', cardinality(coalesce(blist, ARRAY[]::uuid[]))));
  RETURN op;
END $$;

-- ===== Chi nhánh =====
CREATE OR REPLACE FUNCTION ad_branch_create(p_tenant uuid, p_actor uuid, p_office uuid, p_name text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE nm text := btrim(coalesce(p_name, '')); bid uuid;
BEGIN
  IF NOT of_is_office_admin(p_tenant, p_actor, p_office) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.branch.create', false, 'ADMIN_ONLY', p_office, NULL, NULL);
  END IF;
  IF nm = '' OR length(nm) > 100 THEN RETURN vibang_audit(p_tenant, p_actor, 'ad.branch.create', false, 'INVALID_REQUEST', p_office, NULL, NULL); END IF;
  IF EXISTS (SELECT 1 FROM branches b WHERE b.tenant_id = p_tenant AND b.office_id = p_office AND lower(b.name) = lower(nm)) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.branch.create', false, 'BRANCH_NAME_TAKEN', p_office, NULL, NULL);
  END IF;
  INSERT INTO branches (tenant_id, office_id, name) VALUES (p_tenant, p_office, nm) RETURNING id INTO bid;
  PERFORM dms_audit_rec(p_tenant, p_office, p_actor, 'ad.branch.create', 'branch', bid, jsonb_build_object('to', nm));
  RETURN vibang_audit(p_tenant, p_actor, 'ad.branch.create', true, 'ALLOWED', p_office, bid, bid::text);
END $$;

CREATE OR REPLACE FUNCTION ad_branch_rename(p_tenant uuid, p_actor uuid, p_office uuid, p_branch uuid, p_name text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE nm text := btrim(coalesce(p_name, '')); old text;
BEGIN
  IF NOT of_is_office_admin(p_tenant, p_actor, p_office) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.branch.rename', false, 'ADMIN_ONLY', p_office, NULL, NULL);
  END IF;
  SELECT b.name INTO old FROM branches b WHERE b.id = p_branch AND b.tenant_id = p_tenant AND b.office_id = p_office;
  IF NOT FOUND THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.branch.rename', false, 'BRANCH_NOT_FOUND', p_office, NULL, NULL);
  END IF;
  IF nm = '' OR length(nm) > 100 THEN RETURN vibang_audit(p_tenant, p_actor, 'ad.branch.rename', false, 'INVALID_REQUEST', p_office, p_branch, NULL); END IF;
  IF EXISTS (SELECT 1 FROM branches b WHERE b.tenant_id = p_tenant AND b.office_id = p_office AND lower(b.name) = lower(nm) AND b.id <> p_branch) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'ad.branch.rename', false, 'BRANCH_NAME_TAKEN', p_office, p_branch, NULL);
  END IF;
  UPDATE branches SET name = nm WHERE id = p_branch AND tenant_id = p_tenant;
  IF old IS DISTINCT FROM nm THEN
    PERFORM dms_audit_rec(p_tenant, p_office, p_actor, 'ad.branch.rename', 'branch', p_branch, jsonb_build_object('from', old, 'to', nm));
  END IF;
  RETURN vibang_audit(p_tenant, p_actor, 'ad.branch.rename', true, 'ALLOWED', p_office, p_branch, p_branch::text);
END $$;

-- Admin gắn chi nhánh cho nhiều hồ sơ cùng lúc (mỗi hồ sơ vẫn có dòng dms.case.set_branch riêng).
CREATE OR REPLACE FUNCTION dms_cases_assign_branch(p_tenant uuid, p_actor uuid, p_office uuid, p_cases uuid[], p_branch uuid)
RETURNS vibang_op LANGUAGE plpgsql AS $$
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
END $$;

-- ===== Cài đặt văn phòng và lịch làm việc =====
CREATE OR REPLACE FUNCTION of_set_office_settings(p_tenant uuid, p_actor uuid, p_office uuid, p_legal_name text, p_display_name text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE old office_settings; chg jsonb := '{}'::jsonb; nl text := btrim(p_legal_name); nd text := btrim(p_display_name);
BEGIN
  IF NOT of_is_office_admin(p_tenant, p_actor, p_office) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'of.settings.set', false, 'ADMIN_ONLY', p_office, NULL, NULL);
  END IF;
  IF (p_legal_name IS NOT NULL AND btrim(p_legal_name) = '') OR (p_display_name IS NOT NULL AND btrim(p_display_name) = '')
     OR (p_legal_name IS NULL AND p_display_name IS NULL) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'of.settings.set', false, 'INVALID_SETTINGS', p_office, NULL, NULL);
  END IF;
  SELECT * INTO old FROM office_settings s WHERE s.office_id = p_office AND s.tenant_id = p_tenant;
  INSERT INTO office_settings (office_id, tenant_id, legal_name, display_name, updated_by)
  VALUES (p_office, p_tenant, nl, nd, p_actor)
  ON CONFLICT (office_id, tenant_id) DO UPDATE
    SET legal_name = coalesce(EXCLUDED.legal_name, office_settings.legal_name),
        display_name = coalesce(EXCLUDED.display_name, office_settings.display_name),
        updated_by = p_actor, updated_at = now();
  IF nl IS NOT NULL AND nl IS DISTINCT FROM old.legal_name THEN
    chg := chg || jsonb_build_object('legal_name', jsonb_build_object('from', old.legal_name, 'to', nl));
  END IF;
  IF nd IS NOT NULL AND nd IS DISTINCT FROM old.display_name THEN
    chg := chg || jsonb_build_object('display_name', jsonb_build_object('from', old.display_name, 'to', nd));
  END IF;
  IF chg <> '{}'::jsonb THEN
    PERFORM dms_audit_rec(p_tenant, p_office, p_actor, 'of.settings.set', 'office', p_office, jsonb_build_object('changes', chg));
  END IF;
  RETURN vibang_audit(p_tenant, p_actor, 'of.settings.set', true, 'ALLOWED', p_office, NULL, NULL);
END $$;

CREATE OR REPLACE FUNCTION of_set_work_weekdays(p_tenant uuid, p_actor uuid, p_office uuid, p_weekdays integer[])
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE w smallint[]; old smallint[];
BEGIN
  IF NOT of_is_office_admin(p_tenant, p_actor, p_office) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'of.calendar.weekdays', false, 'ADMIN_ONLY', p_office, NULL, NULL);
  END IF;
  SELECT coalesce(array_agg(DISTINCT d::smallint ORDER BY d::smallint), ARRAY[]::smallint[]) INTO w
    FROM unnest(coalesce(p_weekdays, ARRAY[]::integer[])) AS d WHERE d BETWEEN 1 AND 7;
  IF cardinality(w) = 0 OR cardinality(w) <> cardinality(coalesce(p_weekdays, ARRAY[]::integer[])) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'of.calendar.weekdays', false, 'INVALID_WEEKDAYS', p_office, NULL, NULL);
  END IF;
  SELECT c.work_weekdays INTO old FROM office_calendar c WHERE c.office_id = p_office AND c.tenant_id = p_tenant;
  INSERT INTO office_calendar (office_id, tenant_id, work_weekdays, updated_by) VALUES (p_office, p_tenant, w, p_actor)
  ON CONFLICT (office_id, tenant_id) DO UPDATE SET work_weekdays = EXCLUDED.work_weekdays, updated_by = p_actor, updated_at = now();
  IF old IS DISTINCT FROM w THEN
    PERFORM dms_audit_rec(p_tenant, p_office, p_actor, 'of.calendar.weekdays', 'office', p_office,
                          jsonb_build_object('from', to_jsonb(old), 'to', to_jsonb(w)));
  END IF;
  RETURN vibang_audit(p_tenant, p_actor, 'of.calendar.weekdays', true, 'ALLOWED', p_office, NULL, array_to_string(w, ','));
END $$;

CREATE OR REPLACE FUNCTION of_add_holiday(p_tenant uuid, p_actor uuid, p_office uuid, p_day date, p_label text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE hid uuid;
BEGIN
  IF NOT of_is_office_admin(p_tenant, p_actor, p_office) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'of.calendar.holiday.add', false, 'ADMIN_ONLY', p_office, NULL, NULL);
  END IF;
  IF p_day IS NULL OR btrim(coalesce(p_label, '')) = '' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'of.calendar.holiday.add', false, 'INVALID_HOLIDAY', p_office, NULL, NULL);
  END IF;
  IF EXISTS (SELECT 1 FROM office_holidays WHERE tenant_id = p_tenant AND office_id = p_office AND day = p_day) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'of.calendar.holiday.add', false, 'HOLIDAY_EXISTS', p_office, NULL, NULL);
  END IF;
  INSERT INTO office_holidays (tenant_id, office_id, day, label, created_by) VALUES (p_tenant, p_office, p_day, btrim(p_label), p_actor)
  RETURNING id INTO hid;
  PERFORM dms_audit_rec(p_tenant, p_office, p_actor, 'of.calendar.holiday.add', 'office', p_office,
                        jsonb_build_object('day', p_day, 'label', btrim(p_label)));
  RETURN vibang_audit(p_tenant, p_actor, 'of.calendar.holiday.add', true, 'ALLOWED', p_office, NULL, p_day::text);
END $$;

CREATE OR REPLACE FUNCTION of_remove_holiday(p_tenant uuid, p_actor uuid, p_office uuid, p_day date)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE lbl text;
BEGIN
  IF NOT of_is_office_admin(p_tenant, p_actor, p_office) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'of.calendar.holiday.remove', false, 'ADMIN_ONLY', p_office, NULL, NULL);
  END IF;
  DELETE FROM office_holidays WHERE tenant_id = p_tenant AND office_id = p_office AND day = p_day RETURNING label INTO lbl;
  IF NOT FOUND THEN
    RETURN vibang_audit(p_tenant, p_actor, 'of.calendar.holiday.remove', false, 'HOLIDAY_NOT_FOUND', p_office, NULL, NULL);
  END IF;
  PERFORM dms_audit_rec(p_tenant, p_office, p_actor, 'of.calendar.holiday.remove', 'office', p_office,
                        jsonb_build_object('day', p_day, 'label', lbl));
  RETURN vibang_audit(p_tenant, p_actor, 'of.calendar.holiday.remove', true, 'ALLOWED', p_office, NULL, p_day::text);
END $$;

-- ===== Hồ sơ: gán THV, đánh dấu Đã trả KQ (thêm giá trị cũ) =====
CREATE OR REPLACE FUNCTION dms_case_set_thv(p_tenant uuid, p_actor uuid, p_case uuid, p_thv uuid)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE l record; c dms_case_files; new_name text; old_name text;
BEGIN
  SELECT * INTO l FROM dms_case_load(p_tenant, p_actor, p_case, 'dms.case.set_thv', 'draft');
  IF l.denied IS NOT NULL THEN RETURN ROW(false, l.denied, NULL)::vibang_op; END IF;
  c := l.c;
  IF c.status <> 'DRAFT' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.case.set_thv', false, 'CASE_NOT_DRAFT', c.office_id, NULL, p_case::text);
  END IF;
  IF p_thv IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users WHERE id = p_thv AND tenant_id = p_tenant) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.case.set_thv', false, 'USER_NOT_FOUND', c.office_id, NULL, p_case::text);
  END IF;
  SELECT coalesce(u.full_name, u.external_ref) INTO new_name FROM users u WHERE u.id = p_thv AND u.tenant_id = p_tenant;
  SELECT coalesce(u.full_name, u.external_ref) INTO old_name FROM users u WHERE u.id = c.thv_user_id AND u.tenant_id = p_tenant;
  UPDATE dms_case_files SET thv_user_id = p_thv WHERE id = p_case AND tenant_id = p_tenant;
  PERFORM dms_audit_rec(p_tenant, c.office_id, p_actor, 'dms.case.set_thv', 'case', p_case,
                        jsonb_build_object('thv_user_id', p_thv, 'thv_name', new_name,
                                           'from_thv_user_id', c.thv_user_id, 'from_thv_name', old_name));
  RETURN vibang_audit(p_tenant, p_actor, 'dms.case.set_thv', true, 'THV_SET', c.office_id, NULL, p_case::text);
END $$;

CREATE OR REPLACE FUNCTION dms_case_set_returned(p_tenant uuid, p_actor uuid, p_case uuid, p_returned boolean)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE l record; c dms_case_files; cur boolean;
BEGIN
  IF p_returned IS NULL THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.case.set_returned', false, 'INVALID_INPUT', NULL, NULL, p_case::text);
  END IF;
  SELECT * INTO l FROM dms_case_load(p_tenant, p_actor, p_case, 'dms.case.set_returned', 'add_document');
  IF l.denied IS NOT NULL THEN RETURN ROW(false, l.denied, NULL)::vibang_op; END IF;
  c := l.c;
  IF c.status <> 'RECORDED' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.case.set_returned', false, 'CASE_NOT_RECORDED', c.office_id, NULL, p_case::text);
  END IF;
  SELECT r.returned INTO cur FROM dms_case_returned r WHERE r.tenant_id = p_tenant AND r.case_id = p_case;
  IF cur IS DISTINCT FROM p_returned AND NOT (cur IS NULL AND p_returned = false) THEN
    INSERT INTO dms_case_returned (tenant_id, case_id, returned, changed_by) VALUES (p_tenant, p_case, p_returned, p_actor)
    ON CONFLICT (tenant_id, case_id) DO UPDATE SET returned = EXCLUDED.returned, changed_by = EXCLUDED.changed_by, changed_at = now();
    PERFORM dms_audit_rec(p_tenant, c.office_id, p_actor, 'dms.case.set_returned', 'case', p_case,
                          jsonb_build_object('returned', p_returned, 'was', coalesce(cur, false)));
  END IF;
  RETURN vibang_audit(p_tenant, p_actor, 'dms.case.set_returned', true, 'CASE_RETURNED_SET', c.office_id, NULL, p_case::text);
END $$;
