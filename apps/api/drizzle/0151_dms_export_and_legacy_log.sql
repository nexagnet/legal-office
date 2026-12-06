-- Lịch sử hoạt động: ghi việc XUẤT dữ liệu và việc TẢI TỪNG TỆP TÀI LIỆU CŨ lên vào nhật ký nghiệp vụ (dms_audit_records),
-- để Admin xem được trên trang Lịch sử hoạt động. Trước đây chỉ có ở audit_log (không trang nào đọc), và xuất Excel còn bị ghi lẫn
-- với "tìm kiếm" (dms.case.search).
--   1) dms_export_log: ghi một dòng cho mỗi lần xuất Excel danh sách hồ sơ (dms.case.export) hoặc xuất sổ CSV/PDF (dms.book.export):
--      ai, lúc nào, sổ nào, năm nào, định dạng, số dòng, và các bộ lọc ĐÃ DÙNG. Bộ lọc chỉ lưu tên và giá trị không nhạy cảm
--      (khoảng ngày, năm, trạng thái...). Từ khóa tìm và giá trị lọc theo cột KHÔNG lưu, chỉ ghi "có dùng" hoặc số lượng.
--   2) dms_legacy_register: mỗi tệp tài liệu cũ đăng ký mới có thêm dòng dms.legacy.register (đối tượng legacy_file): tên tệp,
--      đường dẫn, dung lượng, mã băm, lô. Đăng ký lại tệp đã có (cùng mã băm) không ghi thêm.
-- Tương thích ngược: chỉ thêm hàm và đổi định nghĩa một hàm ghi nhật ký (cùng chữ ký, cùng kết quả trả về).

CREATE FUNCTION dms_export_log(p_tenant uuid, p_actor uuid, p_office uuid, p_kind text, p_book text, p_year integer,
                               p_format text, p_rows integer, p_filters jsonb)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE act text; clean jsonb;
BEGIN
  act := CASE p_kind WHEN 'case_list' THEN 'dms.case.export' WHEN 'book' THEN 'dms.book.export' END;
  IF act IS NULL OR p_book IS NULL OR p_book NOT IN ('S-01', 'S-02', 'S-04', 'S-05', 'VT-DEN', 'VT-DI', 'VT-NB')
     OR p_format IS NULL OR p_format NOT IN ('xlsx', 'csv', 'pdf') OR p_rows IS NULL OR p_rows < 0 THEN
    RETURN vibang_audit(p_tenant, p_actor, coalesce(act, 'dms.case.export'), false, 'INVALID_INPUT', p_office, NULL, NULL);
  END IF;
  -- Người xuất phải thuộc văn phòng (có vai hoặc thuộc một nhóm quyền của văn phòng) và không bị khóa. Quyền xem dữ liệu đã do hàm tìm kiếm kiểm.
  IF dms_user_suspended(p_tenant, p_actor)
     OR NOT (EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.user_id = p_actor AND m.office_id = p_office)
             OR EXISTS (SELECT 1 FROM dms_group_members gm JOIN dms_permission_groups g ON g.id = gm.group_id AND g.tenant_id = gm.tenant_id
                         WHERE gm.tenant_id = p_tenant AND gm.user_id = p_actor AND g.office_id = p_office)) THEN
    RETURN vibang_audit(p_tenant, p_actor, act, false, 'PERMISSION_DENIED', p_office, NULL, NULL);
  END IF;
  -- Chỉ giữ khóa đã biết đúng kiểu: cờ (true/false) cho từ khóa và lọc nghiệp vụ, số cho năm và số lượng, chuỗi ngắn cho ngày, trạng thái.
  SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) INTO clean
    FROM jsonb_each(CASE WHEN jsonb_typeof(p_filters) = 'object' THEN p_filters ELSE '{}'::jsonb END) e
   WHERE (e.key IN ('keyword', 'fa', 'fb', 'open', 'returned', 'overdue') AND jsonb_typeof(e.value) = 'boolean')
      OR (e.key IN ('year', 'thv', 'cols') AND jsonb_typeof(e.value) = 'number')
      OR (e.key IN ('from', 'to', 'status', 'scan', 'branch', 'creator') AND jsonb_typeof(e.value) = 'string' AND length(e.value::text) <= 40);
  PERFORM dms_audit_rec(p_tenant, p_office, p_actor, act, 'export', gen_random_uuid(),
                        jsonb_build_object('book', p_book, 'year', p_year, 'format', p_format, 'rows', p_rows, 'filters', clean));
  RETURN vibang_audit(p_tenant, p_actor, act, true, 'ALLOWED', p_office, NULL, NULL);
END $$;

CREATE OR REPLACE FUNCTION dms_legacy_register(p_tenant uuid, p_actor uuid, p_batch uuid, p_rel_path text, p_size bigint, p_sha text,
                                               p_mime text, p_mtime timestamptz, p_key text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE b dms_legacy_batches; existing dms_legacy_files; new_id uuid; fname text;
BEGIN
  SELECT * INTO b FROM dms_legacy_batches WHERE id = p_batch AND tenant_id = p_tenant FOR SHARE;
  IF NOT FOUND OR NOT dms_has_permission(p_tenant, p_actor, b.office_id, 'dms.legacy.import') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.legacy.register', false, 'BATCH_NOT_FOUND', NULL, NULL, NULL);
  END IF;
  IF b.status <> 'OPEN' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.legacy.register', false, 'BATCH_CLOSED', b.office_id, NULL, NULL);
  END IF;
  IF btrim(coalesce(p_rel_path, '')) = '' OR char_length(p_rel_path) > 1000 OR p_rel_path ~ '^/' OR p_rel_path ~ '\\'
     OR p_rel_path ~ '(^|/)\.\.(/|$)' OR p_rel_path ~ '/$'
     OR coalesce(p_size, -1) < 0 OR coalesce(p_sha, '') !~ '^[0-9a-f]{64}$' OR btrim(coalesce(p_mime, '')) = '' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.legacy.register', false, 'INVALID_INPUT', b.office_id, NULL, NULL);
  END IF;
  IF p_key IS DISTINCT FROM dms_legacy_object_key(p_tenant, b.office_id, p_sha) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.legacy.register', false, 'INVALID_OBJECT_KEY', b.office_id, NULL, NULL);
  END IF;
  SELECT * INTO existing FROM dms_legacy_files WHERE batch_id = b.id AND rel_path = p_rel_path;
  IF FOUND THEN
    IF existing.sha256 = p_sha THEN
      RETURN ROW(true, 'LEGACY_FILE_ALREADY_REGISTERED', existing.id::text)::vibang_op;
    END IF;
    RETURN vibang_audit(p_tenant, p_actor, 'dms.legacy.register', false, 'PATH_CONFLICT', b.office_id, NULL, NULL);
  END IF;
  fname := regexp_replace(p_rel_path, '^.*/', '');
  INSERT INTO dms_legacy_files (tenant_id, office_id, batch_id, rel_path, file_name, size_bytes, sha256, mime, object_key, source_mtime, created_by)
  VALUES (p_tenant, b.office_id, b.id, p_rel_path, fname, p_size, p_sha, btrim(p_mime), p_key, p_mtime, p_actor)
  RETURNING id INTO new_id;
  PERFORM dms_audit_rec(p_tenant, b.office_id, p_actor, 'dms.legacy.register', 'legacy_file', new_id,
                        jsonb_build_object('batch_id', b.id, 'file_name', fname, 'path', p_rel_path, 'size', p_size, 'sha256', p_sha));
  RETURN vibang_audit(p_tenant, p_actor, 'dms.legacy.register', true, 'LEGACY_FILE_REGISTERED', b.office_id, NULL, new_id::text);
END $$;
