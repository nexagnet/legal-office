-- Xem trước số hồ sơ sẽ được ghi sổ khi bấm "Xác nhận lưu chính thức" (không tăng bộ đếm, không ghi gì).
-- Cùng luật với dms_book_allocate (0148): dòng hủy thấp nhất ở giữa sổ nếu có (ghi chèn), nếu không thì STT cuối + 1.
-- Số chỉ là dự kiến: người khác ghi sổ trước thì số đổi; số thật là số hồ sơ sau khi ghi sổ.
-- Chỉ trả cho người được xem bản nháp. Miền không có sổ thì không có dòng.
CREATE FUNCTION dms_case_next_number(p_tenant uuid, p_actor uuid, p_case uuid)
RETURNS TABLE (book text, year integer, stt integer, case_number text, reuse boolean)
LANGUAGE plpgsql STABLE AS $$
DECLARE c dms_case_files; y integer := dms_vn_year(); bk text; n integer; last_v integer; r boolean := false;
BEGIN
  SELECT * INTO c FROM dms_case_files f WHERE f.id = p_case AND f.tenant_id = p_tenant AND f.status = 'DRAFT'
     AND dms_case_visible(p_tenant, p_actor, f.office_id, f.domain, f.status, f.created_by, f.branch_id);
  IF NOT FOUND THEN RETURN; END IF;
  bk := dms_book_of(c.domain);
  IF bk IS NULL THEN RETURN; END IF;
  last_v := coalesce((SELECT k.last_value FROM dms_book_counters k
                       WHERE k.tenant_id = p_tenant AND k.office_id = c.office_id AND k.book = bk AND k.year = y), 0);
  SELECT e.stt INTO n FROM dms_book_entries e
   WHERE e.tenant_id = p_tenant AND e.office_id = c.office_id AND e.book = bk AND e.year = y AND e.document_id IS NULL
     AND dms_book_entry_voided(p_tenant, e.case_id)
     AND e.stt <= last_v
     AND NOT EXISTS (SELECT 1 FROM dms_book_entries x
                      WHERE x.tenant_id = e.tenant_id AND x.office_id = e.office_id AND x.book = e.book AND x.year = e.year
                        AND x.stt = e.stt AND x.gen > e.gen)
   ORDER BY e.stt LIMIT 1;
  IF n IS NOT NULL THEN r := true; ELSE n := last_v + 1; END IF;
  RETURN QUERY SELECT bk, y, n, dms_case_number_format(n, y, c.domain), r;
END $$;
