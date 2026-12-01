-- eTHV, mức 3 giai đoạn 1 (mục 13 kế hoạch): "lô" hồ sơ được Admin duyệt MỘT LẦN, chạy tuần tự, có hạn mức, tự dừng và nút dừng khẩn cấp.
-- Người vẫn có mặt và vẫn bấm Gửi trên eTHV (chưa tự gửi). Mọi thứ chỉ ghi thêm:
--   * Công tắc theo văn phòng (`dms_ethv_batch_switch`): MẶC ĐỊNH TẮT; tắt = dừng khẩn cấp mọi lô của văn phòng.
--   * Lô (`dms_ethv_batches`) và hồ sơ trong lô (`dms_ethv_batch_items`, kèm băm nội dung/scan LÚC DUYỆT); sự kiện của lô
--     (`dms_ethv_batch_events`). Trạng thái hồ sơ trong lô và của lô là hàm suy ra từ sự kiện + sự kiện phiếu (0141).
--   * Duyệt/tạm dừng/dừng/xác nhận đã xem: chỉ Admin văn phòng (không thêm mã quyền mới). Chạy lô (phát phiếu kế tiếp): người có quyền
--     `add_document` trên hồ sơ, như phát phiếu thường.
--   * Nội dung hồ sơ đổi sau khi duyệt thì hồ sơ đó "cần xem lại" và cả lô dừng; kết quả không rõ (đã bắt đầu mà không hoàn tất)
--     cũng dừng lô, không tự thử lại. Mỗi hồ sơ tối đa 3 lần phát phiếu trong một lô.
-- Không lưu CCCD, số thẻ, ngày sinh. Dữ liệu giả lập khi thử.

CREATE TABLE dms_ethv_batch_switch (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL,
  office_id uuid NOT NULL,
  enabled boolean NOT NULL,
  actor_id uuid NOT NULL,
  reason text NOT NULL CHECK (btrim(reason) <> '' AND char_length(reason) <= 1000),
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX dms_ethv_batch_switch_idx ON dms_ethv_batch_switch (tenant_id, office_id, id);

CREATE TABLE dms_ethv_batches (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  office_id uuid NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  cap integer NOT NULL CHECK (cap BETWEEN 1 AND 20),
  CONSTRAINT dms_ethv_batches_id_tenant_uq UNIQUE (id, tenant_id)
);
CREATE INDEX dms_ethv_batches_office_idx ON dms_ethv_batches (tenant_id, office_id, created_at DESC);

CREATE TABLE dms_ethv_batch_items (
  batch_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  case_id uuid NOT NULL,
  seq integer NOT NULL CHECK (seq >= 1),
  payload_sha256 text NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
  scan_sha256 text CHECK (scan_sha256 IS NULL OR scan_sha256 ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (batch_id, case_id),
  CONSTRAINT dms_ethv_batch_items_seq_uq UNIQUE (batch_id, seq),
  CONSTRAINT dms_ethv_batch_items_batch_fk FOREIGN KEY (batch_id, tenant_id) REFERENCES dms_ethv_batches (id, tenant_id),
  CONSTRAINT dms_ethv_batch_items_case_fk FOREIGN KEY (case_id, tenant_id) REFERENCES dms_case_files (id, tenant_id)
);
CREATE INDEX dms_ethv_batch_items_case_idx ON dms_ethv_batch_items (tenant_id, case_id);

CREATE TABLE dms_ethv_batch_events (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  case_id uuid,
  event text NOT NULL CHECK (event IN ('APPROVED', 'TICKET_ISSUED', 'BLOCKED', 'REVIEWED', 'PAUSED', 'RESUMED', 'STOPPED')),
  actor_id uuid NOT NULL,
  ticket_id uuid,
  at timestamptz NOT NULL DEFAULT now(),
  -- Chỉ mã lý do và lý do người nhập; không chứa nội dung hồ sơ.
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT dms_ethv_batch_events_batch_fk FOREIGN KEY (batch_id, tenant_id) REFERENCES dms_ethv_batches (id, tenant_id)
);
CREATE INDEX dms_ethv_batch_events_batch_idx ON dms_ethv_batch_events (tenant_id, batch_id, id);
CREATE INDEX dms_ethv_batch_events_issue_idx ON dms_ethv_batch_events (tenant_id, event, at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['dms_ethv_batch_switch', 'dms_ethv_batches', 'dms_ethv_batch_items', 'dms_ethv_batch_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id::text = current_setting(''app.tenant_id'', true)) WITH CHECK (tenant_id::text = current_setting(''app.tenant_id'', true))',
      t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION vibang_append_only()', t || '_ro', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION vibang_append_only()', t || '_no_truncate', t);
  END LOOP;
END $$;

-- Công tắc của văn phòng: không có dòng nào = TẮT.
CREATE FUNCTION dms_ethv_batch_enabled(p_tenant uuid, p_office uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT s.enabled FROM dms_ethv_batch_switch s
                    WHERE s.tenant_id = p_tenant AND s.office_id = p_office ORDER BY s.id DESC LIMIT 1), false)
$$;

-- Trạng thái một hồ sơ trong lô:
--   PENDING (chưa phát phiếu hoặc phiếu hết hạn/bị thay, còn lượt), ISSUED (phiếu còn hạn, chưa bắt đầu), IN_PROGRESS (đã bắt đầu < 30 phút),
--   DONE (khai báo khớp), NEEDS_REVIEW (lệch / kết quả không rõ / nội dung đổi / hết 3 lượt), REVIEWED (Admin đã xem, rời lô).
CREATE FUNCTION dms_ethv_batch_item_status(p_tenant uuid, p_batch uuid, p_case uuid) RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE last_comp text; tk uuid; st text; begun timestamptz; expires timestamptz; attempts integer;
BEGIN
  IF EXISTS (SELECT 1 FROM dms_ethv_batch_events e WHERE e.tenant_id = p_tenant AND e.batch_id = p_batch AND e.case_id = p_case AND e.event = 'REVIEWED') THEN
    RETURN 'REVIEWED';
  END IF;
  -- Chỉ tính sự kiện từ lúc duyệt lô: kết quả cũ ngoài lô không được quyết trạng thái hồ sơ trong lô.
  SELECT e.event INTO last_comp FROM dms_ethv_events e
   WHERE e.tenant_id = p_tenant AND e.case_id = p_case AND e.event IN ('COMPLETED_MATCH', 'COMPLETED_MISMATCH', 'REOPENED')
     AND e.at >= (SELECT bb.created_at FROM dms_ethv_batches bb WHERE bb.tenant_id = p_tenant AND bb.id = p_batch)
   ORDER BY e.id DESC LIMIT 1;
  IF last_comp = 'COMPLETED_MATCH' THEN RETURN 'DONE'; END IF;
  IF last_comp = 'COMPLETED_MISMATCH' THEN RETURN 'NEEDS_REVIEW'; END IF;
  IF EXISTS (SELECT 1 FROM dms_ethv_batch_events e WHERE e.tenant_id = p_tenant AND e.batch_id = p_batch AND e.case_id = p_case AND e.event = 'BLOCKED') THEN
    RETURN 'NEEDS_REVIEW';
  END IF;
  SELECT count(*) INTO attempts FROM dms_ethv_batch_events e
   WHERE e.tenant_id = p_tenant AND e.batch_id = p_batch AND e.case_id = p_case AND e.event = 'TICKET_ISSUED';
  SELECT e.ticket_id INTO tk FROM dms_ethv_batch_events e
   WHERE e.tenant_id = p_tenant AND e.batch_id = p_batch AND e.case_id = p_case AND e.event = 'TICKET_ISSUED' ORDER BY e.id DESC LIMIT 1;
  IF tk IS NULL THEN RETURN 'PENDING'; END IF;
  st := dms_ethv_ticket_state(p_tenant, tk);
  IF st = 'BEGUN' THEN
    SELECT max(e.at) INTO begun FROM dms_ethv_events e WHERE e.tenant_id = p_tenant AND e.ticket_id = tk AND e.event = 'BEGUN';
    IF begun > now() - interval '30 minutes' THEN RETURN 'IN_PROGRESS'; END IF;
    RETURN 'NEEDS_REVIEW';
  END IF;
  IF st = 'ISSUED' THEN
    SELECT t.expires_at INTO expires FROM dms_ethv_tickets t WHERE t.tenant_id = p_tenant AND t.id = tk;
    IF now() <= expires THEN RETURN 'ISSUED'; END IF;
  END IF;
  IF attempts >= 3 THEN RETURN 'NEEDS_REVIEW'; END IF;
  RETURN 'PENDING';
END $$;

-- Trạng thái lô: STOPPED > FINISHED > SWITCHED_OFF > PAUSED > NEEDS_REVIEW > RUNNING.
CREATE FUNCTION dms_ethv_batch_status(p_tenant uuid, p_batch uuid) RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE b dms_ethv_batches; ctl text; it record; s text; any_review boolean := false; all_done boolean := true;
BEGIN
  SELECT * INTO b FROM dms_ethv_batches WHERE id = p_batch AND tenant_id = p_tenant;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM dms_ethv_batch_events e WHERE e.tenant_id = p_tenant AND e.batch_id = p_batch AND e.event = 'STOPPED') THEN
    RETURN 'STOPPED';
  END IF;
  FOR it IN SELECT i.case_id FROM dms_ethv_batch_items i WHERE i.tenant_id = p_tenant AND i.batch_id = p_batch LOOP
    s := dms_ethv_batch_item_status(p_tenant, p_batch, it.case_id);
    IF s = 'NEEDS_REVIEW' THEN any_review := true; END IF;
    IF s NOT IN ('DONE', 'REVIEWED') THEN all_done := false; END IF;
  END LOOP;
  IF all_done THEN RETURN 'FINISHED'; END IF;
  IF NOT dms_ethv_batch_enabled(p_tenant, b.office_id) THEN RETURN 'SWITCHED_OFF'; END IF;
  SELECT e.event INTO ctl FROM dms_ethv_batch_events e
   WHERE e.tenant_id = p_tenant AND e.batch_id = p_batch AND e.event IN ('PAUSED', 'RESUMED') ORDER BY e.id DESC LIMIT 1;
  IF ctl = 'PAUSED' THEN RETURN 'PAUSED'; END IF;
  IF any_review THEN RETURN 'NEEDS_REVIEW'; END IF;
  RETURN 'RUNNING';
END $$;

-- Người xem được lô: Admin văn phòng, người tạo, hoặc người xem được ít nhất một hồ sơ trong lô.
CREATE FUNCTION dms_ethv_batch_visible(p_tenant uuid, p_actor uuid, p_batch uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM dms_ethv_batches b
     WHERE b.tenant_id = p_tenant AND b.id = p_batch
       AND (dms_office_admin(p_tenant, p_actor, b.office_id) OR b.created_by = p_actor
            OR EXISTS (SELECT 1 FROM dms_ethv_batch_items i
                         JOIN dms_case_files c ON c.id = i.case_id AND c.tenant_id = i.tenant_id
                        WHERE i.tenant_id = p_tenant AND i.batch_id = b.id
                          AND dms_case_visible(p_tenant, p_actor, c.office_id, c.domain, c.status, c.created_by, c.branch_id))))
$$;

-- Công tắc: Admin văn phòng bật/tắt, bắt buộc lý do. Tắt = dừng khẩn cấp mọi lô của văn phòng (không xóa gì).
CREATE FUNCTION dms_ethv_batch_switch_set(p_tenant uuid, p_actor uuid, p_office uuid, p_enabled boolean, p_reason text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
BEGIN
  IF p_office IS NULL OR p_enabled IS NULL OR p_reason IS NULL OR btrim(p_reason) = '' OR char_length(p_reason) > 1000 THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_switch', false, 'INVALID_INPUT', p_office, NULL, NULL);
  END IF;
  IF NOT dms_office_admin(p_tenant, p_actor, p_office) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_switch', false, 'ADMIN_ONLY', p_office, NULL, NULL);
  END IF;
  INSERT INTO dms_ethv_batch_switch (tenant_id, office_id, enabled, actor_id, reason) VALUES (p_tenant, p_office, p_enabled, p_actor, btrim(p_reason));
  PERFORM dms_audit_rec(p_tenant, p_office, p_actor, 'dms.ethv.batch_switch', 'office', p_office,
                        jsonb_build_object('enabled', p_enabled, 'reason', btrim(p_reason)));
  RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_switch', true, CASE WHEN p_enabled THEN 'ETHV_BATCH_SWITCH_ON' ELSE 'ETHV_BATCH_SWITCH_OFF' END,
                      p_office, NULL, NULL);
END $$;

-- Tạo và duyệt lô MỘT LẦN (Admin). API đã tính băm nội dung/scan hiện hành của từng hồ sơ theo thứ tự chạy (hạn gần nhất trước).
CREATE FUNCTION dms_ethv_batch_create(p_tenant uuid, p_actor uuid, p_batch uuid, p_office uuid, p_cases uuid[], p_payloads text[],
                                      p_scans text[], p_max integer)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE n integer; i integer; l record; c dms_case_files; cap integer; busy_id uuid;
BEGIN
  cap := least(greatest(coalesce(p_max, 5), 1), 20);
  n := coalesce(cardinality(p_cases), 0);
  IF p_batch IS NULL OR p_office IS NULL OR n = 0 OR n <> coalesce(cardinality(p_payloads), -1) OR n <> coalesce(cardinality(p_scans), -1) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_create', false, 'INVALID_INPUT', p_office, NULL, NULL);
  END IF;
  IF n > cap THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_create', false, 'ETHV_BATCH_TOO_LARGE', p_office, NULL, NULL);
  END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(p_cases) x) <> n THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_create', false, 'INVALID_INPUT', p_office, NULL, NULL);
  END IF;
  IF NOT dms_office_admin(p_tenant, p_actor, p_office) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_create', false, 'ADMIN_ONLY', p_office, NULL, NULL);
  END IF;
  IF NOT dms_ethv_batch_enabled(p_tenant, p_office) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_create', false, 'ETHV_BATCH_SWITCHED_OFF', p_office, NULL, NULL);
  END IF;
  FOR i IN 1..n LOOP
    IF p_payloads[i] IS NULL OR p_payloads[i] !~ '^[0-9a-f]{64}$' OR (p_scans[i] IS NOT NULL AND p_scans[i] !~ '^[0-9a-f]{64}$') THEN
      RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_create', false, 'INVALID_INPUT', p_office, NULL, p_cases[i]::text);
    END IF;
    SELECT * INTO l FROM dms_case_load(p_tenant, p_actor, p_cases[i], 'dms.ethv.batch_create', 'add_document');
    IF l.denied IS NOT NULL THEN RETURN ROW(false, l.denied, NULL)::vibang_op; END IF;
    c := l.c;
    IF c.office_id <> p_office THEN
      RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_create', false, 'ETHV_BATCH_OFFICE_MISMATCH', p_office, NULL, p_cases[i]::text);
    END IF;
    IF c.domain <> 'vibang' THEN
      RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_create', false, 'ETHV_VIBANG_ONLY', p_office, NULL, p_cases[i]::text);
    END IF;
    IF c.status <> 'RECORDED' THEN
      RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_create', false, 'CASE_NOT_RECORDED', p_office, NULL, p_cases[i]::text);
    END IF;
    IF dms_ethv_case_declared(p_tenant, p_cases[i]) THEN
      RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_create', false, 'ETHV_ALREADY_DECLARED', p_office, NULL, p_cases[i]::text);
    END IF;
    -- Một hồ sơ chỉ nằm trong một lô còn hoạt động.
    SELECT bi.batch_id INTO busy_id FROM dms_ethv_batch_items bi
     WHERE bi.tenant_id = p_tenant AND bi.case_id = p_cases[i]
       AND dms_ethv_batch_status(p_tenant, bi.batch_id) NOT IN ('STOPPED', 'FINISHED')
       AND dms_ethv_batch_item_status(p_tenant, bi.batch_id, bi.case_id) NOT IN ('DONE', 'REVIEWED')
     LIMIT 1;
    IF busy_id IS NOT NULL THEN
      RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_create', false, 'ETHV_BATCH_CASE_BUSY', p_office, NULL, p_cases[i]::text);
    END IF;
  END LOOP;
  INSERT INTO dms_ethv_batches (id, tenant_id, office_id, created_by, cap) VALUES (p_batch, p_tenant, p_office, p_actor, cap);
  FOR i IN 1..n LOOP
    INSERT INTO dms_ethv_batch_items (batch_id, tenant_id, case_id, seq, payload_sha256, scan_sha256)
    VALUES (p_batch, p_tenant, p_cases[i], i, p_payloads[i], p_scans[i]);
  END LOOP;
  INSERT INTO dms_ethv_batch_events (tenant_id, batch_id, event, actor_id, detail) VALUES (p_tenant, p_batch, 'APPROVED', p_actor, jsonb_build_object('count', n));
  PERFORM dms_audit_rec(p_tenant, p_office, p_actor, 'dms.ethv.batch_create', 'ethv_batch', p_batch, jsonb_build_object('count', n));
  RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_create', true, 'ETHV_BATCH_APPROVED', p_office, NULL, p_batch::text);
END $$;

-- Điều khiển lô (Admin, bắt buộc lý do): PAUSE, RESUME, STOP (không hoàn lại), REVIEW (xác nhận đã xem các hồ sơ cần xem lại; chúng rời lô).
CREATE FUNCTION dms_ethv_batch_control(p_tenant uuid, p_actor uuid, p_batch uuid, p_action text, p_reason text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE b dms_ethv_batches; st text; ctl text; it record; n integer := 0;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('PAUSE', 'RESUME', 'STOP', 'REVIEW') OR p_reason IS NULL OR btrim(p_reason) = '' OR char_length(p_reason) > 1000 THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_control', false, 'INVALID_INPUT', NULL, NULL, p_batch::text);
  END IF;
  SELECT * INTO b FROM dms_ethv_batches WHERE id = p_batch AND tenant_id = p_tenant;
  IF NOT FOUND THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_control', false, 'ETHV_BATCH_NOT_FOUND', NULL, NULL, p_batch::text);
  END IF;
  IF NOT dms_office_admin(p_tenant, p_actor, b.office_id) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_control', false, 'ADMIN_ONLY', b.office_id, NULL, p_batch::text);
  END IF;
  st := dms_ethv_batch_status(p_tenant, p_batch);
  SELECT e.event INTO ctl FROM dms_ethv_batch_events e
   WHERE e.tenant_id = p_tenant AND e.batch_id = p_batch AND e.event IN ('PAUSED', 'RESUMED') ORDER BY e.id DESC LIMIT 1;
  IF st IN ('STOPPED', 'FINISHED') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_control', false, 'ETHV_BATCH_BAD_STATE', b.office_id, NULL, p_batch::text);
  END IF;
  IF p_action = 'PAUSE' THEN
    IF ctl = 'PAUSED' THEN
      RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_control', false, 'ETHV_BATCH_BAD_STATE', b.office_id, NULL, p_batch::text);
    END IF;
    INSERT INTO dms_ethv_batch_events (tenant_id, batch_id, event, actor_id, detail) VALUES (p_tenant, p_batch, 'PAUSED', p_actor, jsonb_build_object('reason', btrim(p_reason)));
  ELSIF p_action = 'RESUME' THEN
    IF ctl IS DISTINCT FROM 'PAUSED' THEN
      RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_control', false, 'ETHV_BATCH_BAD_STATE', b.office_id, NULL, p_batch::text);
    END IF;
    INSERT INTO dms_ethv_batch_events (tenant_id, batch_id, event, actor_id, detail) VALUES (p_tenant, p_batch, 'RESUMED', p_actor, jsonb_build_object('reason', btrim(p_reason)));
  ELSIF p_action = 'STOP' THEN
    INSERT INTO dms_ethv_batch_events (tenant_id, batch_id, event, actor_id, detail) VALUES (p_tenant, p_batch, 'STOPPED', p_actor, jsonb_build_object('reason', btrim(p_reason)));
  ELSE
    FOR it IN SELECT i.case_id FROM dms_ethv_batch_items i WHERE i.tenant_id = p_tenant AND i.batch_id = p_batch ORDER BY i.seq LOOP
      IF dms_ethv_batch_item_status(p_tenant, p_batch, it.case_id) = 'NEEDS_REVIEW' THEN
        INSERT INTO dms_ethv_batch_events (tenant_id, batch_id, case_id, event, actor_id, detail)
        VALUES (p_tenant, p_batch, it.case_id, 'REVIEWED', p_actor, jsonb_build_object('reason', btrim(p_reason)));
        n := n + 1;
      END IF;
    END LOOP;
    IF n = 0 THEN
      RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_control', false, 'ETHV_BATCH_NOTHING_TO_REVIEW', b.office_id, NULL, p_batch::text);
    END IF;
  END IF;
  PERFORM dms_audit_rec(p_tenant, b.office_id, p_actor, 'dms.ethv.batch_control', 'ethv_batch', p_batch,
                        jsonb_build_object('action', p_action, 'reason', btrim(p_reason), 'items', n));
  RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_control', true,
                      'ETHV_BATCH_DID_' || p_action, b.office_id, NULL, p_batch::text);
END $$;

-- Hồ sơ kế tiếp cần phát phiếu (hàm đọc). Trả đúng 1 dòng: trạng thái lô; nếu RUNNING và có hồ sơ chờ thì kèm hồ sơ + băm đã duyệt.
-- blocker = lý do chưa phát được dù lô RUNNING (hồ sơ trước còn đang làm).
CREATE FUNCTION dms_ethv_batch_peek(p_tenant uuid, p_actor uuid, p_batch uuid)
RETURNS TABLE (status text, case_id uuid, seq integer, total integer, done integer, payload_sha256 text, scan_sha256 text, blocker text)
LANGUAGE plpgsql STABLE AS $$
DECLARE it record; s text; target record; have_target boolean := false; blk text := NULL; tot integer; dn integer := 0;
BEGIN
  IF NOT dms_ethv_batch_visible(p_tenant, p_actor, p_batch) THEN RETURN; END IF;
  status := dms_ethv_batch_status(p_tenant, p_batch);
  SELECT count(*)::integer INTO tot FROM dms_ethv_batch_items i WHERE i.tenant_id = p_tenant AND i.batch_id = p_batch;
  total := tot;
  FOR it IN SELECT i.* FROM dms_ethv_batch_items i WHERE i.tenant_id = p_tenant AND i.batch_id = p_batch ORDER BY i.seq LOOP
    s := dms_ethv_batch_item_status(p_tenant, p_batch, it.case_id);
    IF s IN ('DONE', 'REVIEWED') THEN dn := dn + 1; CONTINUE; END IF;
    IF NOT have_target AND blk IS NULL THEN
      IF s IN ('PENDING', 'ISSUED') THEN target := it; have_target := true;
      ELSIF s = 'IN_PROGRESS' THEN blk := 'ITEM_IN_PROGRESS';
      ELSE blk := 'NEEDS_REVIEW'; END IF;
    END IF;
  END LOOP;
  done := dn;
  IF status = 'RUNNING' AND have_target THEN
    case_id := target.case_id; seq := target.seq; payload_sha256 := target.payload_sha256; scan_sha256 := target.scan_sha256;
  END IF;
  blocker := blk;
  RETURN NEXT;
END $$;

-- Phát phiếu cho hồ sơ kế tiếp của lô. API đã gọi `dms_ethv_batch_peek`, tính lại băm hiện hành của đúng hồ sơ đó và truyền vào.
-- DB kiểm lại: lô RUNNING, đúng hồ sơ kế tiếp, hạn mức trong ngày (giờ Việt Nam) của văn phòng, băm hiện hành == băm đã duyệt.
-- Lệch băm: ghi BLOCKED (lô dừng chờ Admin xem). Phiếu phát qua `dms_ethv_ticket_issue` nên mọi kiểm tra của phiếu thường vẫn áp dụng.
CREATE FUNCTION dms_ethv_batch_issue(p_tenant uuid, p_actor uuid, p_batch uuid, p_case uuid, p_ticket uuid, p_payload_sha256 text,
                                     p_scan_sha256 text, p_expires_at timestamptz, p_daily_cap integer)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE b dms_ethv_batches; st text; pk record; it dms_ethv_batch_items; issued_today integer; op vibang_op; l record;
BEGIN
  -- Một lô chỉ phát một phiếu tại một thời điểm.
  PERFORM pg_advisory_xact_lock(hashtextextended('ethv_batch:' || p_batch::text, 0));
  SELECT * INTO b FROM dms_ethv_batches WHERE id = p_batch AND tenant_id = p_tenant;
  IF NOT FOUND OR NOT dms_ethv_batch_visible(p_tenant, p_actor, p_batch) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_issue', false, 'ETHV_BATCH_NOT_FOUND', NULL, NULL, p_batch::text);
  END IF;
  -- Quyền ghi trên hồ sơ (như phát phiếu) phải có trước MỌI thao tác ghi, kể cả BLOCKED: người chỉ xem không được dừng lô.
  SELECT * INTO l FROM dms_case_load(p_tenant, p_actor, p_case, 'dms.ethv.batch_issue', 'add_document');
  IF l.denied IS NOT NULL THEN RETURN ROW(false, l.denied, NULL)::vibang_op; END IF;
  -- Hạn mức ngày tính theo văn phòng nên khóa thêm theo văn phòng (thứ tự khóa luôn là lô rồi văn phòng).
  PERFORM pg_advisory_xact_lock(hashtextextended('ethv_batch_office:' || b.office_id::text, 0));
  st := dms_ethv_batch_status(p_tenant, p_batch);
  IF st <> 'RUNNING' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_issue', false,
                        CASE st WHEN 'STOPPED' THEN 'ETHV_BATCH_STOPPED' WHEN 'FINISHED' THEN 'ETHV_BATCH_FINISHED'
                                WHEN 'SWITCHED_OFF' THEN 'ETHV_BATCH_SWITCHED_OFF' WHEN 'PAUSED' THEN 'ETHV_BATCH_PAUSED'
                                ELSE 'ETHV_BATCH_NEEDS_REVIEW' END,
                        b.office_id, NULL, p_batch::text);
  END IF;
  SELECT * INTO pk FROM dms_ethv_batch_peek(p_tenant, p_actor, p_batch);
  IF pk.case_id IS NULL THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_issue', false,
                        CASE WHEN pk.blocker = 'ITEM_IN_PROGRESS' THEN 'ETHV_BATCH_ITEM_IN_PROGRESS' ELSE 'ETHV_BATCH_NEEDS_REVIEW' END,
                        b.office_id, NULL, p_batch::text);
  END IF;
  IF pk.case_id IS DISTINCT FROM p_case THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_issue', false, 'ETHV_BATCH_NOT_NEXT', b.office_id, NULL, p_case::text);
  END IF;
  SELECT count(*)::integer INTO issued_today FROM dms_ethv_batch_events e
    JOIN dms_ethv_batches bb ON bb.id = e.batch_id AND bb.tenant_id = e.tenant_id
   WHERE e.tenant_id = p_tenant AND bb.office_id = b.office_id AND e.event = 'TICKET_ISSUED'
     AND (e.at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
  IF p_daily_cap IS NULL OR p_daily_cap < 1 OR issued_today >= p_daily_cap THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_issue', false, 'ETHV_BATCH_DAILY_CAP', b.office_id, NULL, p_batch::text);
  END IF;
  -- Tối đa 3 lần phát phiếu cho một hồ sơ trong lô, kể cả khi phiếu mới nhất còn hạn.
  IF (SELECT count(*) FROM dms_ethv_batch_events e WHERE e.tenant_id = p_tenant AND e.batch_id = p_batch
         AND e.case_id = p_case AND e.event = 'TICKET_ISSUED') >= 3 THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_issue', false, 'ETHV_BATCH_MAX_ATTEMPTS', b.office_id, NULL, p_case::text);
  END IF;
  SELECT * INTO it FROM dms_ethv_batch_items WHERE batch_id = p_batch AND tenant_id = p_tenant AND case_id = p_case;
  IF p_payload_sha256 IS DISTINCT FROM it.payload_sha256 OR p_scan_sha256 IS DISTINCT FROM it.scan_sha256 THEN
    INSERT INTO dms_ethv_batch_events (tenant_id, batch_id, case_id, event, actor_id, detail)
    VALUES (p_tenant, p_batch, p_case, 'BLOCKED', p_actor,
            jsonb_build_object('reason', CASE WHEN p_payload_sha256 IS DISTINCT FROM it.payload_sha256 THEN 'CONTENT_CHANGED' ELSE 'SCAN_CHANGED' END));
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_issue', false, 'ETHV_BATCH_CONTENT_CHANGED', b.office_id, NULL, p_case::text);
  END IF;
  SELECT * INTO op FROM dms_ethv_ticket_issue(p_tenant, p_actor, p_case, p_ticket, p_payload_sha256, p_scan_sha256, p_expires_at);
  IF NOT op.ok THEN RETURN op; END IF;
  INSERT INTO dms_ethv_batch_events (tenant_id, batch_id, case_id, event, actor_id, ticket_id) VALUES (p_tenant, p_batch, p_case, 'TICKET_ISSUED', p_actor, p_ticket);
  RETURN op;
END $$;

-- Hồ sơ kế tiếp không còn sẵn sàng khai báo (API phát hiện lỗi chặn mới, ví dụ thẻ THV hết hạn): ghi BLOCKED để lô dừng chờ Admin xem.
-- Chỉ ghi được cho đúng hồ sơ kế tiếp của lô đang RUNNING và chỉ với lý do cố định.
CREATE FUNCTION dms_ethv_batch_block(p_tenant uuid, p_actor uuid, p_batch uuid, p_case uuid, p_reason text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE b dms_ethv_batches; pk record; l record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('ethv_batch:' || p_batch::text, 0));
  SELECT * INTO b FROM dms_ethv_batches WHERE id = p_batch AND tenant_id = p_tenant;
  IF NOT FOUND OR NOT dms_ethv_batch_visible(p_tenant, p_actor, p_batch) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_block', false, 'ETHV_BATCH_NOT_FOUND', NULL, NULL, p_batch::text);
  END IF;
  SELECT * INTO l FROM dms_case_load(p_tenant, p_actor, p_case, 'dms.ethv.batch_block', 'add_document');
  IF l.denied IS NOT NULL THEN RETURN ROW(false, l.denied, NULL)::vibang_op; END IF;
  IF p_reason IS DISTINCT FROM 'NOT_READY' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_block', false, 'INVALID_INPUT', b.office_id, NULL, p_batch::text);
  END IF;
  SELECT * INTO pk FROM dms_ethv_batch_peek(p_tenant, p_actor, p_batch);
  IF pk.status IS DISTINCT FROM 'RUNNING' OR pk.case_id IS DISTINCT FROM p_case THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_block', false, 'ETHV_BATCH_NOT_NEXT', b.office_id, NULL, p_case::text);
  END IF;
  INSERT INTO dms_ethv_batch_events (tenant_id, batch_id, case_id, event, actor_id, detail)
  VALUES (p_tenant, p_batch, p_case, 'BLOCKED', p_actor, jsonb_build_object('reason', p_reason));
  RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.batch_block', true, 'ETHV_BATCH_BLOCKED', b.office_id, NULL, p_case::text);
END $$;

-- Danh sách lô của người xem (mới nhất trước): trạng thái, số hồ sơ, số xong, số cần xem lại.
CREATE FUNCTION dms_ethv_batches_list(p_tenant uuid, p_actor uuid)
RETURNS TABLE (id uuid, office_id uuid, created_by uuid, created_at timestamptz, cap integer, status text, total integer, done integer, needs_review integer, enabled boolean)
LANGUAGE sql STABLE AS $$
  SELECT b.id, b.office_id, b.created_by, b.created_at, b.cap, dms_ethv_batch_status(b.tenant_id, b.id),
         (SELECT count(*)::integer FROM dms_ethv_batch_items i WHERE i.tenant_id = b.tenant_id AND i.batch_id = b.id),
         (SELECT count(*)::integer FROM dms_ethv_batch_items i WHERE i.tenant_id = b.tenant_id AND i.batch_id = b.id
            AND dms_ethv_batch_item_status(b.tenant_id, b.id, i.case_id) IN ('DONE', 'REVIEWED')),
         (SELECT count(*)::integer FROM dms_ethv_batch_items i WHERE i.tenant_id = b.tenant_id AND i.batch_id = b.id
            AND dms_ethv_batch_item_status(b.tenant_id, b.id, i.case_id) = 'NEEDS_REVIEW'),
         dms_ethv_batch_enabled(b.tenant_id, b.office_id)
    FROM dms_ethv_batches b
   WHERE b.tenant_id = p_tenant AND dms_ethv_batch_visible(p_tenant, p_actor, b.id)
   ORDER BY b.created_at DESC
   LIMIT 100
$$;

-- Hồ sơ trong một lô (chỉ hồ sơ người xem được; hồ sơ không xem được vẫn được đếm ở danh sách nhưng không lộ số hồ sơ).
CREATE FUNCTION dms_ethv_batch_items_list(p_tenant uuid, p_actor uuid, p_batch uuid)
RETURNS TABLE (seq integer, case_id uuid, case_number text, status text, attempts integer, visible boolean)
LANGUAGE sql STABLE AS $$
  SELECT i.seq, i.case_id,
         CASE WHEN dms_case_visible(p_tenant, p_actor, c.office_id, c.domain, c.status, c.created_by, c.branch_id) THEN c.case_number END,
         dms_ethv_batch_item_status(i.tenant_id, i.batch_id, i.case_id),
         (SELECT count(*)::integer FROM dms_ethv_batch_events e WHERE e.tenant_id = i.tenant_id AND e.batch_id = i.batch_id
            AND e.case_id = i.case_id AND e.event = 'TICKET_ISSUED'),
         dms_case_visible(p_tenant, p_actor, c.office_id, c.domain, c.status, c.created_by, c.branch_id)
    FROM dms_ethv_batch_items i
    JOIN dms_case_files c ON c.id = i.case_id AND c.tenant_id = i.tenant_id
   WHERE i.tenant_id = p_tenant AND i.batch_id = p_batch AND dms_ethv_batch_visible(p_tenant, p_actor, p_batch)
   ORDER BY i.seq
$$;

-- Sự kiện của lô (mới nhất trước).
CREATE FUNCTION dms_ethv_batch_events_list(p_tenant uuid, p_actor uuid, p_batch uuid)
RETURNS TABLE (id bigint, event text, case_id uuid, actor_id uuid, at timestamptz, detail jsonb)
LANGUAGE sql STABLE AS $$
  SELECT e.id, e.event, e.case_id, e.actor_id, e.at, e.detail
    FROM dms_ethv_batch_events e
   WHERE e.tenant_id = p_tenant AND e.batch_id = p_batch AND dms_ethv_batch_visible(p_tenant, p_actor, p_batch)
   ORDER BY e.id DESC
   LIMIT 500
$$;

-- Công tắc hiện tại của văn phòng (cho người là thành viên).
CREATE FUNCTION dms_ethv_batch_switch_get(p_tenant uuid, p_actor uuid, p_office uuid)
RETURNS TABLE (enabled boolean, actor_id uuid, at timestamptz, reason text)
LANGUAGE sql STABLE AS $$
  SELECT coalesce(s.enabled, false), s.actor_id, s.at, s.reason
    FROM (SELECT 1) x
    LEFT JOIN LATERAL (SELECT * FROM dms_ethv_batch_switch w WHERE w.tenant_id = p_tenant AND w.office_id = p_office ORDER BY w.id DESC LIMIT 1) s ON true
   WHERE dms_office_member(p_tenant, p_actor, p_office)
$$;
