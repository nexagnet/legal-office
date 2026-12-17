-- Xuất sổ ra Word (.docx): dms_export_log nhận thêm định dạng 'docx' (trước đây chỉ xlsx, csv, pdf). Cùng chữ ký, cùng kết quả
-- trả về; chỉ nới danh sách định dạng hợp lệ. Tương thích ngược.

CREATE OR REPLACE FUNCTION dms_export_log(p_tenant uuid, p_actor uuid, p_office uuid, p_kind text, p_book text, p_year integer,
                                          p_format text, p_rows integer, p_filters jsonb)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE act text; clean jsonb;
BEGIN
  act := CASE p_kind WHEN 'case_list' THEN 'dms.case.export' WHEN 'book' THEN 'dms.book.export' END;
  IF act IS NULL OR p_book IS NULL OR p_book NOT IN ('S-01', 'S-02', 'S-04', 'S-05', 'VT-DEN', 'VT-DI', 'VT-NB')
     OR p_format IS NULL OR p_format NOT IN ('xlsx', 'csv', 'pdf', 'docx') OR p_rows IS NULL OR p_rows < 0 THEN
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
