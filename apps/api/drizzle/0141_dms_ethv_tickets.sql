-- eTHV (mục 12 kế hoạch tiện ích eTHV): phiếu đẩy có chữ ký để tiện ích trình duyệt điền sẵn form "Khai báo Vi bằng".
--   * Phiếu (`dms_ethv_tickets`) chỉ ghi thêm, gắn hồ sơ + nhân viên + băm nội dung 5 ô + băm tệp scan + hạn dùng.
--   * Mọi diễn biến (phát, thay thế, bắt đầu, hoàn tất...) là một dòng sự kiện chỉ ghi thêm (`dms_ethv_events`); trạng thái
--     của phiếu = sự kiện mới nhất. Không lưu nội dung hồ sơ, chỉ băm và mã.
--   * Phát phiếu cần quyền `add_document` trên hồ sơ (như tích "đã trả kết quả"), hồ sơ vi bằng đã ghi sổ, chưa hủy, chưa khai báo.
-- Chưa thêm mã quyền mới (quyết định D3 mặc định). Dữ liệu giả lập khi thử.

CREATE TABLE dms_ethv_tickets (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  office_id uuid NOT NULL,
  case_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  payload_sha256 text NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
  scan_sha256 text CHECK (scan_sha256 IS NULL OR scan_sha256 ~ '^[0-9a-f]{64}$'),
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CONSTRAINT dms_ethv_tickets_id_tenant_uq UNIQUE (id, tenant_id),
  CONSTRAINT dms_ethv_tickets_case_fk FOREIGN KEY (case_id, tenant_id) REFERENCES dms_case_files (id, tenant_id),
  CONSTRAINT dms_ethv_tickets_expiry_chk CHECK (expires_at > issued_at)
);
CREATE INDEX dms_ethv_tickets_case_idx ON dms_ethv_tickets (tenant_id, case_id);

CREATE TABLE dms_ethv_events (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  case_id uuid NOT NULL,
  event text NOT NULL CHECK (event IN ('ISSUED', 'SUPERSEDED', 'BEGUN', 'OVERDUE_ACKED', 'COMPLETED_MATCH', 'COMPLETED_MISMATCH', 'CANCELLED', 'REOPENED')),
  actor_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  -- Mã khai báo và trạng thái do eTHV trả về (chỉ ở sự kiện COMPLETED_*).
  ethv_code text CHECK (ethv_code IS NULL OR (btrim(ethv_code) <> '' AND char_length(ethv_code) <= 100)),
  ethv_status text CHECK (ethv_status IS NULL OR char_length(ethv_status) <= 100),
  -- Chỉ mã và tên ô lệch, không lưu nội dung hồ sơ.
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT dms_ethv_events_ticket_fk FOREIGN KEY (ticket_id, tenant_id) REFERENCES dms_ethv_tickets (id, tenant_id),
  CONSTRAINT dms_ethv_events_case_fk FOREIGN KEY (case_id, tenant_id) REFERENCES dms_case_files (id, tenant_id)
);
CREATE INDEX dms_ethv_events_case_idx ON dms_ethv_events (tenant_id, case_id, id);
CREATE INDEX dms_ethv_events_ticket_idx ON dms_ethv_events (tenant_id, ticket_id, id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['dms_ethv_tickets', 'dms_ethv_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id::text = current_setting(''app.tenant_id'', true)) WITH CHECK (tenant_id::text = current_setting(''app.tenant_id'', true))',
      t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION vibang_append_only()', t || '_ro', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION vibang_append_only()', t || '_no_truncate', t);
  END LOOP;
END $$;

-- Trạng thái hiện tại của phiếu = sự kiện mới nhất.
CREATE FUNCTION dms_ethv_ticket_state(p_tenant uuid, p_ticket uuid) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT e.event FROM dms_ethv_events e WHERE e.tenant_id = p_tenant AND e.ticket_id = p_ticket ORDER BY e.id DESC LIMIT 1
$$;

-- Hồ sơ đã khai báo xong (có COMPLETED_* mới hơn lần REOPENED gần nhất, nếu có).
CREATE FUNCTION dms_ethv_case_declared(p_tenant uuid, p_case uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT max(e.id) FROM dms_ethv_events e WHERE e.tenant_id = p_tenant AND e.case_id = p_case
                      AND e.event IN ('COMPLETED_MATCH', 'COMPLETED_MISMATCH')), 0)
         > coalesce((SELECT max(e.id) FROM dms_ethv_events e WHERE e.tenant_id = p_tenant AND e.case_id = p_case
                      AND e.event = 'REOPENED'), 0)
$$;

-- Phát phiếu. API đã chuẩn hóa 5 ô, tính băm nội dung và băm tệp scan; DB kiểm hồ sơ, quyền và trạng thái rồi ghi phiếu.
-- Phiếu cũ còn mở của cùng hồ sơ bị thay thế (SUPERSEDED). Hạn dùng tối đa 30 phút kể từ bây giờ.
CREATE FUNCTION dms_ethv_ticket_issue(p_tenant uuid, p_actor uuid, p_case uuid, p_ticket uuid, p_payload_sha256 text,
                                      p_scan_sha256 text, p_expires_at timestamptz)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE l record; c dms_case_files; open_t record;
BEGIN
  IF p_ticket IS NULL OR p_payload_sha256 IS NULL OR p_payload_sha256 !~ '^[0-9a-f]{64}$'
     OR (p_scan_sha256 IS NOT NULL AND p_scan_sha256 !~ '^[0-9a-f]{64}$')
     OR p_expires_at IS NULL OR p_expires_at <= now() OR p_expires_at > now() + interval '30 minutes' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.ticket_issue', false, 'INVALID_INPUT', NULL, NULL, p_case::text);
  END IF;
  SELECT * INTO l FROM dms_case_load(p_tenant, p_actor, p_case, 'dms.ethv.ticket_issue', 'add_document');
  IF l.denied IS NOT NULL THEN RETURN ROW(false, l.denied, NULL)::vibang_op; END IF;
  c := l.c;
  IF c.domain <> 'vibang' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.ticket_issue', false, 'ETHV_VIBANG_ONLY', c.office_id, NULL, p_case::text);
  END IF;
  IF c.status <> 'RECORDED' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.ticket_issue', false, 'CASE_NOT_RECORDED', c.office_id, NULL, p_case::text);
  END IF;
  IF dms_ethv_case_declared(p_tenant, p_case) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.ticket_issue', false, 'ETHV_ALREADY_DECLARED', c.office_id, NULL, p_case::text);
  END IF;
  FOR open_t IN
    SELECT t.id FROM dms_ethv_tickets t
     WHERE t.tenant_id = p_tenant AND t.case_id = p_case AND dms_ethv_ticket_state(p_tenant, t.id) IN ('ISSUED', 'BEGUN')
  LOOP
    INSERT INTO dms_ethv_events (tenant_id, ticket_id, case_id, event, actor_id) VALUES (p_tenant, open_t.id, p_case, 'SUPERSEDED', p_actor);
  END LOOP;
  INSERT INTO dms_ethv_tickets (id, tenant_id, office_id, case_id, actor_id, payload_sha256, scan_sha256, expires_at)
  VALUES (p_ticket, p_tenant, c.office_id, p_case, p_actor, p_payload_sha256, p_scan_sha256, p_expires_at);
  INSERT INTO dms_ethv_events (tenant_id, ticket_id, case_id, event, actor_id) VALUES (p_tenant, p_ticket, p_case, 'ISSUED', p_actor);
  PERFORM dms_audit_rec(p_tenant, c.office_id, p_actor, 'dms.ethv.ticket_issue', 'case', p_case,
                        jsonb_build_object('ticket', p_ticket, 'payload_sha256', p_payload_sha256));
  RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.ticket_issue', true, 'ETHV_TICKET_ISSUED', c.office_id, NULL, p_ticket::text);
END $$;

-- Sự kiện của một hồ sơ (mới nhất trước) cho màn hình trạng thái. Chỉ người xem được hồ sơ mới thấy.
CREATE FUNCTION dms_ethv_events_for_case(p_tenant uuid, p_actor uuid, p_case uuid)
RETURNS TABLE (id bigint, ticket_id uuid, event text, actor_id uuid, at timestamptz, ethv_code text, ethv_status text, detail jsonb)
LANGUAGE sql STABLE AS $$
  SELECT e.id, e.ticket_id, e.event, e.actor_id, e.at, e.ethv_code, e.ethv_status, e.detail
    FROM dms_ethv_events e
    JOIN dms_case_files c ON c.id = e.case_id AND c.tenant_id = e.tenant_id
   WHERE e.tenant_id = p_tenant AND e.case_id = p_case
     AND dms_case_visible(p_tenant, p_actor, c.office_id, c.domain, c.status, c.created_by, c.branch_id)
   ORDER BY e.id DESC
$$;
