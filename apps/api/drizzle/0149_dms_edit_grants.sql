-- Quyền sửa tạm thời hồ sơ đã ghi sổ (Vi bằng, Tống đạt, Xác minh THA, Tổ chức THA).
--
--   * Nhân viên có quyền thêm tài liệu xin sửa tạm thời MỘT hồ sơ đã ghi sổ (bắt buộc lý do). Admin duyệt (chọn số giờ) hoặc từ chối.
--   * Được duyệt thì CHÍNH người xin sửa được hồ sơ đó (và tài liệu của nó) trong thời hạn, bằng cùng hàm sửa của Admin:
--     mỗi lần sửa thêm một phiên bản mới có lý do, bản gốc và bản cũ giữ nguyên. Hết hạn hoặc bị thu hồi thì tự khóa lại.
--   * Mỗi hồ sơ tối đa một yêu cầu đang mở (chờ duyệt hoặc đang được sửa). Dòng cấp quyền chỉ ghi thêm / đổi trạng thái, không xóa.
--   * Mọi bước (xin, duyệt, từ chối, rút, thu hồi, sửa) đều có nhật ký. Admin không cần xin (sửa thẳng như trước).
--   * Không đổi dms_case_extras (để khỏi đè lên các thay đổi khác): hàm riêng dms_edit_grants_for cho danh sách và chi tiết.

CREATE TABLE dms_edit_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  office_id uuid NOT NULL,
  case_id uuid NOT NULL,
  requested_by uuid NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  reason text NOT NULL CHECK (btrim(reason) <> '' AND char_length(reason) <= 1000),
  -- PENDING: chờ duyệt. APPROVED: đã duyệt (còn hiệu lực đến expires_at). REJECTED: Admin từ chối. CANCELLED: người xin rút.
  -- ENDED: đã kết thúc / bị thu hồi / hết hạn.
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'ENDED')),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text CHECK (decision_note IS NULL OR char_length(decision_note) <= 1000),
  expires_at timestamptz,
  ended_by uuid,
  ended_at timestamptz,
  CONSTRAINT dms_edit_grants_case_fk FOREIGN KEY (case_id, tenant_id) REFERENCES dms_case_files (id, tenant_id),
  CONSTRAINT dms_edit_grants_approved_chk CHECK (status NOT IN ('APPROVED', 'ENDED') OR (decided_by IS NOT NULL AND expires_at IS NOT NULL))
);
CREATE UNIQUE INDEX dms_edit_grants_one_open ON dms_edit_grants (tenant_id, case_id) WHERE status IN ('PENDING', 'APPROVED');
CREATE INDEX dms_edit_grants_case_idx ON dms_edit_grants (tenant_id, case_id, requested_at DESC);
ALTER TABLE dms_edit_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE dms_edit_grants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON dms_edit_grants
  USING (tenant_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id::text = current_setting('app.tenant_id', true));
CREATE TRIGGER dms_edit_grants_no_delete BEFORE DELETE ON dms_edit_grants FOR EACH ROW EXECUTE FUNCTION vibang_append_only();
CREATE TRIGGER dms_edit_grants_no_truncate BEFORE TRUNCATE ON dms_edit_grants FOR EACH STATEMENT EXECUTE FUNCTION vibang_append_only();

-- Chỉ được đổi trạng thái theo chiều tiến; thông tin xin (người, hồ sơ, lý do, giờ) không bao giờ đổi.
CREATE FUNCTION dms_edit_grants_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.office_id <> OLD.office_id OR NEW.case_id <> OLD.case_id
     OR NEW.requested_by <> OLD.requested_by OR NEW.requested_at <> OLD.requested_at OR NEW.reason <> OLD.reason THEN
    RAISE EXCEPTION 'dms_edit_grants: không được đổi thông tin yêu cầu' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status IN ('REJECTED', 'CANCELLED', 'ENDED') THEN
    RAISE EXCEPTION 'dms_edit_grants: yêu cầu đã đóng' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'APPROVED' AND NEW.status <> 'ENDED' AND NEW.status <> 'APPROVED' THEN
    RAISE EXCEPTION 'dms_edit_grants: chuyển trạng thái không hợp lệ' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER dms_edit_grants_guard_trg BEFORE UPDATE ON dms_edit_grants FOR EACH ROW EXECUTE FUNCTION dms_edit_grants_guard();

-- Người này đang được sửa tạm thời hồ sơ này không (đã duyệt và chưa hết hạn).
CREATE FUNCTION dms_edit_grant_active(p_tenant uuid, p_actor uuid, p_case uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM dms_edit_grants g
     WHERE g.tenant_id = p_tenant AND g.case_id = p_case AND g.requested_by = p_actor
       AND g.status = 'APPROVED' AND g.expires_at > now()
  )
$$;

-- Yêu cầu đang mở theo danh sách hồ sơ (chờ duyệt, hoặc đã duyệt còn hạn), kèm tên người xin để hiện avatar.
-- Cùng luật hiển thị như danh sách; hồ sơ đã hủy không hiện.
CREATE FUNCTION dms_edit_grants_for(p_tenant uuid, p_actor uuid, p_cases uuid[])
RETURNS TABLE (case_id uuid, grant_id uuid, status text, requested_by uuid, requested_by_name text, requested_at timestamptz,
               reason text, expires_at timestamptz)
LANGUAGE sql STABLE AS $$
  SELECT g.case_id, g.id, g.status, g.requested_by,
         (SELECT ad_user_label(u.full_name, ac.email, u.external_ref) FROM users u
            LEFT JOIN auth_credentials ac ON ac.user_id = u.id AND ac.tenant_id = u.tenant_id
           WHERE u.id = g.requested_by AND u.tenant_id = g.tenant_id),
         g.requested_at, g.reason, g.expires_at
    FROM dms_edit_grants g
    JOIN dms_case_files c ON c.id = g.case_id AND c.tenant_id = g.tenant_id
   WHERE g.tenant_id = p_tenant AND g.case_id = ANY (p_cases)
     AND (g.status = 'PENDING' OR (g.status = 'APPROVED' AND g.expires_at > now()))
     AND NOT EXISTS (SELECT 1 FROM dms_case_voids v WHERE v.tenant_id = c.tenant_id AND v.case_id = c.id)
     AND dms_case_visible(p_tenant, p_actor, c.office_id, c.domain, c.status, c.created_by, c.branch_id)
$$;

-- Xin sửa tạm thời. Cần quyền thêm tài liệu như khi tải scan; chỉ hồ sơ đã ghi sổ và chưa hủy. Admin không cần xin.
CREATE FUNCTION dms_edit_grant_request(p_tenant uuid, p_actor uuid, p_case uuid, p_reason text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE l record; c dms_case_files; new_id uuid;
BEGIN
  SELECT * INTO l FROM dms_case_load(p_tenant, p_actor, p_case, 'dms.edit_grant.request', 'add_document');
  IF l.denied IS NOT NULL THEN RETURN ROW(false, l.denied, NULL)::vibang_op; END IF;
  c := l.c;
  IF c.status <> 'RECORDED' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.edit_grant.request', false, 'CASE_NOT_RECORDED', c.office_id, NULL, p_case::text);
  END IF;
  IF dms_has_permission(p_tenant, p_actor, c.office_id, 'dms.permission.approve') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.edit_grant.request', false, 'ADMIN_NO_NEED', c.office_id, NULL, p_case::text);
  END IF;
  IF btrim(coalesce(p_reason, '')) = '' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.edit_grant.request', false, 'REASON_REQUIRED', c.office_id, NULL, p_case::text);
  END IF;
  IF char_length(p_reason) > 1000 THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.edit_grant.request', false, 'INVALID_INPUT', c.office_id, NULL, p_case::text);
  END IF;
  -- Quyền đã hết hạn thì đóng lại (đang giữ khóa hàng hồ sơ), để không chặn yêu cầu mới.
  UPDATE dms_edit_grants g SET status = 'ENDED', ended_at = g.expires_at
   WHERE g.tenant_id = p_tenant AND g.case_id = p_case AND g.status = 'APPROVED' AND g.expires_at <= now();
  IF EXISTS (SELECT 1 FROM dms_edit_grants g WHERE g.tenant_id = p_tenant AND g.case_id = p_case AND g.status IN ('PENDING', 'APPROVED')) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.edit_grant.request', false, 'EDIT_GRANT_EXISTS', c.office_id, NULL, p_case::text);
  END IF;
  INSERT INTO dms_edit_grants (tenant_id, office_id, case_id, requested_by, reason)
  VALUES (p_tenant, c.office_id, p_case, p_actor, btrim(p_reason)) RETURNING id INTO new_id;
  PERFORM dms_audit_rec(p_tenant, c.office_id, p_actor, 'dms.edit_grant.request', 'case', p_case,
                        jsonb_build_object('grant_id', new_id, 'domain', c.domain));
  RETURN vibang_audit(p_tenant, p_actor, 'dms.edit_grant.request', true, 'EDIT_GRANT_REQUESTED', c.office_id, NULL, new_id::text);
END $$;

-- Admin (dms.permission.approve) duyệt hoặc từ chối. Duyệt: số giờ từ 1 đến 72 (tính từ lúc duyệt).
CREATE FUNCTION dms_edit_grant_decide(p_tenant uuid, p_actor uuid, p_grant uuid, p_approve boolean, p_hours integer, p_note text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE g dms_edit_grants; l record; c dms_case_files;
BEGIN
  -- Khóa hàng hồ sơ trước, rồi mới khóa dòng cấp quyền (cùng thứ tự với dms_edit_grant_request, tránh khóa chéo).
  SELECT * INTO g FROM dms_edit_grants WHERE id = p_grant AND tenant_id = p_tenant;
  IF NOT FOUND THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.edit_grant.decide', false, 'EDIT_GRANT_NOT_FOUND', NULL, NULL, NULL);
  END IF;
  SELECT * INTO l FROM dms_case_load(p_tenant, p_actor, g.case_id, 'dms.edit_grant.decide', 'read');
  IF l.denied IS NOT NULL THEN RETURN ROW(false, CASE WHEN l.denied = 'CASE_NOT_FOUND' THEN 'EDIT_GRANT_NOT_FOUND' ELSE l.denied END, NULL)::vibang_op; END IF;
  c := l.c;
  SELECT * INTO g FROM dms_edit_grants WHERE id = p_grant AND tenant_id = p_tenant FOR UPDATE;
  IF NOT dms_has_permission(p_tenant, p_actor, c.office_id, 'dms.permission.approve') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.edit_grant.decide', false, 'ADMIN_ONLY', c.office_id, NULL, p_grant::text);
  END IF;
  IF p_approve IS NULL OR (p_approve AND (p_hours IS NULL OR p_hours < 1 OR p_hours > 72)) OR char_length(coalesce(p_note, '')) > 1000 THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.edit_grant.decide', false, 'INVALID_INPUT', c.office_id, NULL, p_grant::text);
  END IF;
  IF g.status <> 'PENDING' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.edit_grant.decide', false, 'EDIT_GRANT_NOT_PENDING', c.office_id, NULL, p_grant::text);
  END IF;
  IF p_approve THEN
    UPDATE dms_edit_grants SET status = 'APPROVED', decided_by = p_actor, decided_at = now(),
           decision_note = nullif(btrim(coalesce(p_note, '')), ''), expires_at = now() + make_interval(hours => p_hours)
     WHERE id = p_grant;
  ELSE
    UPDATE dms_edit_grants SET status = 'REJECTED', decided_by = p_actor, decided_at = now(),
           decision_note = nullif(btrim(coalesce(p_note, '')), '')
     WHERE id = p_grant;
  END IF;
  PERFORM dms_audit_rec(p_tenant, c.office_id, p_actor, 'dms.edit_grant.decide', 'case', g.case_id,
                        jsonb_build_object('grant_id', p_grant, 'approved', p_approve, 'hours', p_hours, 'requested_by', g.requested_by));
  RETURN vibang_audit(p_tenant, p_actor, 'dms.edit_grant.decide', true,
                      CASE WHEN p_approve THEN 'EDIT_GRANT_APPROVED' ELSE 'EDIT_GRANT_REJECTED' END, c.office_id, NULL, p_grant::text);
END $$;

-- Kết thúc: người xin rút yêu cầu đang chờ, hoặc người xin / Admin chấm dứt quyền đang có (Admin thu hồi).
-- Không bị chặn khi hồ sơ đã hủy (để dọn được).
CREATE FUNCTION dms_edit_grant_end(p_tenant uuid, p_actor uuid, p_grant uuid)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE g dms_edit_grants; c dms_case_files; is_admin boolean;
BEGIN
  SELECT * INTO g FROM dms_edit_grants WHERE id = p_grant AND tenant_id = p_tenant;
  IF NOT FOUND THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.edit_grant.end', false, 'EDIT_GRANT_NOT_FOUND', NULL, NULL, NULL);
  END IF;
  SELECT * INTO c FROM dms_case_files WHERE id = g.case_id AND tenant_id = p_tenant FOR UPDATE;
  IF NOT dms_case_visible(p_tenant, p_actor, c.office_id, c.domain, c.status, c.created_by, c.branch_id) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.edit_grant.end', false, 'EDIT_GRANT_NOT_FOUND', NULL, NULL, NULL);
  END IF;
  SELECT * INTO g FROM dms_edit_grants WHERE id = p_grant AND tenant_id = p_tenant FOR UPDATE;
  is_admin := dms_has_permission(p_tenant, p_actor, c.office_id, 'dms.permission.approve');
  IF g.requested_by <> p_actor AND NOT is_admin THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.edit_grant.end', false, 'PERMISSION_DENIED', c.office_id, NULL, p_grant::text);
  END IF;
  IF g.status = 'PENDING' AND g.requested_by = p_actor THEN
    UPDATE dms_edit_grants SET status = 'CANCELLED', ended_by = p_actor, ended_at = now() WHERE id = p_grant;
  ELSIF g.status = 'APPROVED' THEN
    UPDATE dms_edit_grants SET status = 'ENDED', ended_by = p_actor, ended_at = least(now(), expires_at) WHERE id = p_grant;
  ELSE
    -- Admin muốn bỏ yêu cầu đang chờ thì dùng "từ chối"; yêu cầu đã đóng thì không còn gì để kết thúc.
    RETURN vibang_audit(p_tenant, p_actor, 'dms.edit_grant.end', false, 'EDIT_GRANT_NOT_OPEN', c.office_id, NULL, p_grant::text);
  END IF;
  PERFORM dms_audit_rec(p_tenant, c.office_id, p_actor, 'dms.edit_grant.end', 'case', g.case_id,
                        jsonb_build_object('grant_id', p_grant, 'was', g.status, 'by_admin', g.requested_by <> p_actor));
  RETURN vibang_audit(p_tenant, p_actor, 'dms.edit_grant.end', true, 'EDIT_GRANT_ENDED', c.office_id, NULL, p_grant::text);
END $$;

-- ===== Sửa hồ sơ / tài liệu đã ghi sổ: Admin, hoặc người đang được cấp quyền sửa tạm thời =====
-- Giữ nguyên mọi luật của 0106; chỉ thêm đường cho người đang có quyền tạm thời (chỉ cần xem được hồ sơ, không cần quyền thêm tài liệu).
CREATE OR REPLACE FUNCTION dms_case_admin_edit(p_tenant uuid, p_actor uuid, p_case uuid, p_title text, p_attributes jsonb, p_reason text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE l record; c dms_case_files; cur record; new_title text; new_attrs jsonb; n integer; temp boolean;
BEGIN
  temp := dms_edit_grant_active(p_tenant, p_actor, p_case);
  SELECT * INTO l FROM dms_case_load(p_tenant, p_actor, p_case, 'dms.case.admin_edit', CASE WHEN temp THEN 'read' ELSE 'add_document' END);
  IF l.denied IS NOT NULL THEN RETURN ROW(false, l.denied, NULL)::vibang_op; END IF;
  c := l.c;
  IF NOT temp AND NOT dms_office_admin(p_tenant, p_actor, c.office_id) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.case.admin_edit', false, 'ADMIN_ONLY', c.office_id, NULL, p_case::text);
  END IF;
  IF c.status <> 'RECORDED' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.case.admin_edit', false, 'CASE_NOT_RECORDED', c.office_id, NULL, p_case::text);
  END IF;
  IF btrim(coalesce(p_reason, '')) = '' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.case.admin_edit', false, 'REASON_REQUIRED', c.office_id, NULL, p_case::text);
  END IF;
  IF p_attributes IS NOT NULL AND jsonb_typeof(p_attributes) <> 'object' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.case.admin_edit', false, 'INVALID_INPUT', c.office_id, NULL, p_case::text);
  END IF;
  SELECT * INTO cur FROM dms_case_effective(p_tenant, p_case);
  new_title := coalesce(nullif(btrim(coalesce(p_title, '')), ''), cur.title);
  new_attrs := (SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
                  FROM jsonb_each(cur.attributes || coalesce(p_attributes, '{}'::jsonb)) e
                 WHERE jsonb_typeof(e.value) <> 'null');
  IF new_title = cur.title AND new_attrs = cur.attributes THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.case.admin_edit', false, 'NOTHING_TO_CHANGE', c.office_id, NULL, p_case::text);
  END IF;
  SELECT coalesce(max(rev), 0) + 1 INTO n FROM dms_case_revisions WHERE tenant_id = p_tenant AND case_id = p_case;
  INSERT INTO dms_case_revisions (tenant_id, case_id, rev, title, attributes, amendment_id, reason, created_by)
  VALUES (p_tenant, p_case, n, new_title, new_attrs, NULL, btrim(p_reason), p_actor);
  PERFORM dms_audit_rec(p_tenant, c.office_id, p_actor, 'dms.case.admin_edit', 'case', p_case,
                        jsonb_build_object('rev', n) || CASE WHEN temp THEN jsonb_build_object('via_edit_grant', true) ELSE '{}'::jsonb END);
  RETURN vibang_audit(p_tenant, p_actor, 'dms.case.admin_edit', true, 'CASE_EDITED', c.office_id, NULL, p_case::text);
END $$;

CREATE OR REPLACE FUNCTION dms_document_admin_edit(p_tenant uuid, p_actor uuid, p_document uuid, p_attributes jsonb, p_reason text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE d dms_documents; l record; c dms_case_files; cur jsonb; new_attrs jsonb; n integer; temp boolean;
BEGIN
  SELECT * INTO d FROM dms_documents WHERE id = p_document AND tenant_id = p_tenant;
  IF NOT FOUND THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.document.admin_edit', false, 'DOCUMENT_NOT_FOUND', NULL, NULL, NULL);
  END IF;
  temp := dms_edit_grant_active(p_tenant, p_actor, d.case_id);
  SELECT * INTO l FROM dms_case_load(p_tenant, p_actor, d.case_id, 'dms.document.admin_edit', CASE WHEN temp THEN 'read' ELSE 'add_document' END);
  IF l.denied IS NOT NULL THEN RETURN ROW(false, CASE WHEN l.denied = 'CASE_NOT_FOUND' THEN 'DOCUMENT_NOT_FOUND' ELSE l.denied END, NULL)::vibang_op; END IF;
  c := l.c;
  IF NOT temp AND NOT dms_office_admin(p_tenant, p_actor, c.office_id) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.document.admin_edit', false, 'ADMIN_ONLY', c.office_id, NULL, p_document::text);
  END IF;
  IF c.status <> 'RECORDED' OR d.status <> 'RECORDED' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.document.admin_edit', false, 'CASE_NOT_RECORDED', c.office_id, NULL, p_document::text);
  END IF;
  IF btrim(coalesce(p_reason, '')) = '' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.document.admin_edit', false, 'REASON_REQUIRED', c.office_id, NULL, p_document::text);
  END IF;
  IF p_attributes IS NULL OR jsonb_typeof(p_attributes) <> 'object' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.document.admin_edit', false, 'INVALID_INPUT', c.office_id, NULL, p_document::text);
  END IF;
  cur := dms_doc_effective_attrs(p_tenant, p_document);
  new_attrs := (SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
                  FROM jsonb_each(cur || p_attributes) e WHERE jsonb_typeof(e.value) <> 'null');
  IF new_attrs = cur THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.document.admin_edit', false, 'NOTHING_TO_CHANGE', c.office_id, NULL, p_document::text);
  END IF;
  SELECT coalesce(max(rev), 0) + 1 INTO n FROM dms_document_revisions WHERE tenant_id = p_tenant AND document_id = p_document;
  INSERT INTO dms_document_revisions (tenant_id, document_id, rev, attributes, amendment_id, reason, created_by)
  VALUES (p_tenant, p_document, n, new_attrs, NULL, btrim(p_reason), p_actor);
  PERFORM dms_audit_rec(p_tenant, c.office_id, p_actor, 'dms.document.admin_edit', 'document', p_document,
                        jsonb_build_object('rev', n) || CASE WHEN temp THEN jsonb_build_object('via_edit_grant', true) ELSE '{}'::jsonb END);
  RETURN vibang_audit(p_tenant, p_actor, 'dms.document.admin_edit', true, 'DOCUMENT_EDITED', c.office_id, NULL, p_document::text);
END $$;
