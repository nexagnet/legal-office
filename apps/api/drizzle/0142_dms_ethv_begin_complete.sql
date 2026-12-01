-- eTHV (mục 12 kế hoạch): "bắt đầu" kiểm lại điều kiện nghiệp vụ NGAY trước khi tiện ích điền form, và "hoàn tất" ghi mã khai báo
-- đối chiếu với phiếu. Phiếu dùng một lần: chỉ phiếu đang mở (sự kiện mới nhất là ISSUED) mới bắt đầu được.
-- Hàm chỉ ghi thêm sự kiện; không sửa hồ sơ. API tính băm nội dung hiện hành, băm scan hiện hành và cờ quá hạn 3 ngày làm việc
-- (lịch văn phòng ở tầng TS) rồi truyền vào; DB kiểm quyền, trạng thái, trùng số, trùng mã khai báo và hạn dùng.

-- Khóa so sánh số vi bằng: bỏ số 0 đầu ("037/2026/VB-THV" và "37/2026/VB-THV" là một số).
CREATE FUNCTION dms_ethv_number_key(p_number text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT regexp_replace(coalesce(p_number, ''), '^0+', '')
$$;

-- Một phiếu của chính người đã bấm (hàm đọc, không ghi nhật ký). Người khác nhận rỗng.
CREATE FUNCTION dms_ethv_ticket_get(p_tenant uuid, p_actor uuid, p_ticket uuid)
RETURNS TABLE (ticket_id uuid, case_id uuid, office_id uuid, actor_id uuid, payload_sha256 text, scan_sha256 text,
               expires_at timestamptz, state text)
LANGUAGE sql STABLE AS $$
  SELECT t.id, t.case_id, t.office_id, t.actor_id, t.payload_sha256, t.scan_sha256, t.expires_at,
         dms_ethv_ticket_state(t.tenant_id, t.id)
    FROM dms_ethv_tickets t
   WHERE t.tenant_id = p_tenant AND t.id = p_ticket AND t.actor_id = p_actor
$$;

CREATE FUNCTION dms_ethv_ticket_begin(p_tenant uuid, p_actor uuid, p_ticket uuid, p_payload_sha256 text, p_scan_sha256 text,
                                      p_overdue boolean, p_overdue_ack boolean)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE t dms_ethv_tickets; l record; c dms_case_files; st text;
BEGIN
  SELECT * INTO t FROM dms_ethv_tickets WHERE id = p_ticket AND tenant_id = p_tenant;
  IF NOT FOUND THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.begin', false, 'ETHV_TICKET_NOT_FOUND', NULL, NULL, NULL);
  END IF;
  IF t.actor_id <> p_actor THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.begin', false, 'ETHV_TICKET_NOT_YOURS', t.office_id, NULL, p_ticket::text);
  END IF;
  SELECT * INTO l FROM dms_case_load(p_tenant, p_actor, t.case_id, 'dms.ethv.begin', 'add_document');
  IF l.denied IS NOT NULL THEN RETURN ROW(false, l.denied, NULL)::vibang_op; END IF;
  c := l.c;
  st := dms_ethv_ticket_state(p_tenant, p_ticket);
  IF st IS DISTINCT FROM 'ISSUED' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.begin', false, 'ETHV_TICKET_NOT_OPEN', c.office_id, NULL, p_ticket::text);
  END IF;
  IF now() > t.expires_at THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.begin', false, 'ETHV_TICKET_EXPIRED', c.office_id, NULL, p_ticket::text);
  END IF;
  IF c.domain <> 'vibang' OR c.status <> 'RECORDED' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.begin', false, 'CASE_NOT_RECORDED', c.office_id, NULL, t.case_id::text);
  END IF;
  IF dms_ethv_case_declared(p_tenant, t.case_id) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.begin', false, 'ETHV_ALREADY_DECLARED', c.office_id, NULL, t.case_id::text);
  END IF;
  -- Bản chốt không đổi: nội dung 5 ô và tệp scan hiện hành phải đúng như lúc phát phiếu (Admin sửa, đổi THV, đổi thẻ... làm phiếu vô hiệu).
  IF p_payload_sha256 IS DISTINCT FROM t.payload_sha256 THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.begin', false, 'ETHV_CONTENT_CHANGED', c.office_id, NULL, p_ticket::text);
  END IF;
  IF p_scan_sha256 IS DISTINCT FROM t.scan_sha256 THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.begin', false, 'ETHV_SCAN_CHANGED', c.office_id, NULL, p_ticket::text);
  END IF;
  -- Số vi bằng không trùng với hồ sơ khác của cùng văn phòng đã khai báo.
  IF c.case_number IS NULL OR EXISTS (
       SELECT 1 FROM dms_case_files o
        WHERE o.tenant_id = p_tenant AND o.office_id = c.office_id AND o.domain = 'vibang' AND o.id <> c.id
          AND dms_ethv_number_key(o.case_number) = dms_ethv_number_key(c.case_number)
          AND dms_ethv_case_declared(p_tenant, o.id)) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.begin', false, 'ETHV_NUMBER_DUPLICATE', c.office_id, NULL, p_ticket::text);
  END IF;
  -- Quá hạn 3 ngày làm việc không chặn cứng (khai báo muộn vẫn phải làm) nhưng bắt người bấm xác nhận và ghi lại.
  IF coalesce(p_overdue, false) THEN
    IF NOT coalesce(p_overdue_ack, false) THEN
      RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.begin', false, 'ETHV_OVERDUE_ACK_REQUIRED', c.office_id, NULL, p_ticket::text);
    END IF;
    INSERT INTO dms_ethv_events (tenant_id, ticket_id, case_id, event, actor_id) VALUES (p_tenant, p_ticket, t.case_id, 'OVERDUE_ACKED', p_actor);
  END IF;
  INSERT INTO dms_ethv_events (tenant_id, ticket_id, case_id, event, actor_id) VALUES (p_tenant, p_ticket, t.case_id, 'BEGUN', p_actor);
  PERFORM dms_audit_rec(p_tenant, c.office_id, p_actor, 'dms.ethv.begin', 'case', t.case_id, jsonb_build_object('ticket', p_ticket, 'overdue', coalesce(p_overdue, false)));
  RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.begin', true, 'ETHV_BEGUN', c.office_id, NULL, p_ticket::text);
END $$;

-- Hoàn tất: ghi mã khai báo và trạng thái eTHV trả về, kèm kết quả đối chiếu (API đã so giá trị đọc lại từ eTHV với nội dung hồ sơ).
-- `p_mismatch` chỉ chứa tên ô lệch/không quan sát được (không lưu nội dung).
CREATE FUNCTION dms_ethv_ticket_complete(p_tenant uuid, p_actor uuid, p_ticket uuid, p_ethv_code text, p_ethv_status text,
                                         p_match boolean, p_detail jsonb)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE t dms_ethv_tickets; l record; c dms_case_files; ev text;
BEGIN
  IF p_ethv_code IS NULL OR btrim(p_ethv_code) = '' OR char_length(p_ethv_code) > 100
     OR (p_ethv_status IS NOT NULL AND char_length(p_ethv_status) > 100) OR p_match IS NULL THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.complete', false, 'INVALID_INPUT', NULL, NULL, p_ticket::text);
  END IF;
  SELECT * INTO t FROM dms_ethv_tickets WHERE id = p_ticket AND tenant_id = p_tenant;
  IF NOT FOUND THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.complete', false, 'ETHV_TICKET_NOT_FOUND', NULL, NULL, NULL);
  END IF;
  IF t.actor_id <> p_actor THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.complete', false, 'ETHV_TICKET_NOT_YOURS', t.office_id, NULL, p_ticket::text);
  END IF;
  SELECT * INTO l FROM dms_case_load(p_tenant, p_actor, t.case_id, 'dms.ethv.complete', 'add_document');
  IF l.denied IS NOT NULL THEN RETURN ROW(false, l.denied, NULL)::vibang_op; END IF;
  c := l.c;
  IF dms_ethv_ticket_state(p_tenant, p_ticket) IS DISTINCT FROM 'BEGUN' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.complete', false, 'ETHV_TICKET_NOT_BEGUN', c.office_id, NULL, p_ticket::text);
  END IF;
  -- Một mã khai báo của eTHV chỉ thuộc một hồ sơ.
  IF EXISTS (SELECT 1 FROM dms_ethv_events e WHERE e.tenant_id = p_tenant AND e.ethv_code = btrim(p_ethv_code) AND e.case_id <> t.case_id) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.complete', false, 'ETHV_CODE_DUPLICATE', c.office_id, NULL, p_ticket::text);
  END IF;
  ev := CASE WHEN p_match THEN 'COMPLETED_MATCH' ELSE 'COMPLETED_MISMATCH' END;
  INSERT INTO dms_ethv_events (tenant_id, ticket_id, case_id, event, actor_id, ethv_code, ethv_status, detail)
  VALUES (p_tenant, p_ticket, t.case_id, ev, p_actor, btrim(p_ethv_code), nullif(btrim(coalesce(p_ethv_status, '')), ''), coalesce(p_detail, '{}'::jsonb));
  PERFORM dms_audit_rec(p_tenant, c.office_id, p_actor, 'dms.ethv.complete', 'case', t.case_id,
                        jsonb_build_object('ticket', p_ticket, 'event', ev, 'ethv_code', btrim(p_ethv_code)));
  RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.complete', true, CASE WHEN p_match THEN 'ETHV_COMPLETED_MATCH' ELSE 'ETHV_COMPLETED_MISMATCH' END,
                      c.office_id, NULL, p_ticket::text);
END $$;

-- Mở lại để khai báo lần nữa (ví dụ eTHV trả lại hoặc khai báo sai): chỉ Admin văn phòng, bắt buộc có lý do. Không xóa gì.
CREATE FUNCTION dms_ethv_allow_redeclare(p_tenant uuid, p_actor uuid, p_case uuid, p_reason text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE l record; c dms_case_files; last_t uuid;
BEGIN
  IF p_reason IS NULL OR btrim(p_reason) = '' OR char_length(p_reason) > 1000 THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.reopen', false, 'REASON_REQUIRED', NULL, NULL, p_case::text);
  END IF;
  SELECT * INTO l FROM dms_case_load(p_tenant, p_actor, p_case, 'dms.ethv.reopen', 'add_document');
  IF l.denied IS NOT NULL THEN RETURN ROW(false, l.denied, NULL)::vibang_op; END IF;
  c := l.c;
  IF NOT dms_office_admin(p_tenant, p_actor, c.office_id) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.reopen', false, 'ADMIN_ONLY', c.office_id, NULL, p_case::text);
  END IF;
  IF NOT dms_ethv_case_declared(p_tenant, p_case) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.reopen', false, 'ETHV_NOT_DECLARED', c.office_id, NULL, p_case::text);
  END IF;
  SELECT e.ticket_id INTO last_t FROM dms_ethv_events e
   WHERE e.tenant_id = p_tenant AND e.case_id = p_case AND e.event IN ('COMPLETED_MATCH', 'COMPLETED_MISMATCH') ORDER BY e.id DESC LIMIT 1;
  INSERT INTO dms_ethv_events (tenant_id, ticket_id, case_id, event, actor_id, detail)
  VALUES (p_tenant, last_t, p_case, 'REOPENED', p_actor, jsonb_build_object('reason', btrim(p_reason)));
  PERFORM dms_audit_rec(p_tenant, c.office_id, p_actor, 'dms.ethv.reopen', 'case', p_case, jsonb_build_object('reason', btrim(p_reason)));
  RETURN vibang_audit(p_tenant, p_actor, 'dms.ethv.reopen', true, 'ETHV_REOPENED', c.office_id, NULL, p_case::text);
END $$;
