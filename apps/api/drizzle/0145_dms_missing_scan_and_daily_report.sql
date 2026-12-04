-- Sửa đếm "Thiếu scan" và thêm tổng hợp số liệu theo ngày/tháng (04/12/2026).
-- 1) Hồ sơ chưa có tài liệu nào (doc_count = 0) cũng KHÔNG có bản scan nên phải tính là thiếu scan. Trước đây "thieu-scan" chỉ lấy
--    doc_count > 0 AND scan_count = 0 nên bảng ghi "Chưa có tài liệu" (đỏ) nhưng thẻ Tổng quan và bộ lọc vẫn báo 0. Nay:
--    thiếu scan = scan_count = 0; đủ scan = scan_count > 0. Ô đếm nhóm scan chỉ còn 'missing' / 'complete'. Bộ lọc 'empty' giữ nguyên.
--    Chỉ đổi cách lọc/đếm trên chỉ mục sẵn có, không đổi dữ liệu chỉ mục nên không phải dựng lại. Tương thích ngược.
-- 2) dms_report_by_period: số hồ sơ ghi sổ, tài liệu, bản scan, hồ sơ thiếu scan theo ngày hoặc tháng ghi sổ (giờ Việt Nam) trong
--    một khoảng ngày, theo nghiệp vụ. Chỉ đọc, chỉ tính hồ sơ người xem được quyền đọc (cùng luật hiển thị như danh sách).
DO $$
DECLARE
  r record;
  def text;
  patched text;
BEGIN
  SELECT p.oid INTO r FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = current_schema() AND p.proname = 'dms_ci_where';
  IF r.oid IS NULL THEN RAISE EXCEPTION '0145: không tìm thấy dms_ci_where'; END IF;
  def := pg_get_functiondef(r.oid);
  patched := replace(def, ' AND ci.doc_count > 0 AND ci.scan_count = 0', ' AND ci.scan_count = 0');
  IF patched = def THEN RAISE EXCEPTION '0145: không vá được dms_ci_where'; END IF;
  EXECUTE patched;

  SELECT p.oid INTO r FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = current_schema() AND p.proname = 'dms_case_facet_counts';
  IF r.oid IS NULL THEN RAISE EXCEPTION '0145: không tìm thấy dms_case_facet_counts'; END IF;
  def := pg_get_functiondef(r.oid);
  patched := replace(def, 'CASE WHEN ci.doc_count = 0 THEN ''empty'' WHEN ci.scan_count = 0 THEN ''missing'' ELSE ''complete'' END',
                          'CASE WHEN ci.scan_count = 0 THEN ''missing'' ELSE ''complete'' END');
  IF patched = def THEN RAISE EXCEPTION '0145: không vá được dms_case_facet_counts'; END IF;
  EXECUTE patched;
END $$;

CREATE FUNCTION dms_report_by_period(p_tenant uuid, p_actor uuid, p_office uuid, p_from date, p_to date, p_unit text,
                                     p_branch uuid DEFAULT NULL)
RETURNS TABLE (period text, domain text, recorded_cases integer, documents integer, scans integer, missing_scan_cases integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE w text; u text;
BEGIN
  IF p_tenant IS NULL OR p_tenant::text IS DISTINCT FROM current_setting('app.tenant_id', true) THEN
    RAISE EXCEPTION 'tenant mismatch' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 3660 OR p_unit NOT IN ('day', 'month') THEN
    PERFORM vibang_audit(p_tenant, p_actor, 'dms.report.by_period', false, 'INVALID_INPUT', p_office, NULL, NULL);
    RETURN;
  END IF;
  PERFORM dms_index_ensure(p_tenant);
  PERFORM vibang_audit(p_tenant, p_actor, 'dms.report.by_period', true, 'ALLOWED', p_office, NULL, p_from::text || '..' || p_to::text);
  u := p_unit;
  w := format('ci.tenant_id = %L AND ci.office_id = %L AND ci.status = ''RECORDED'' AND ci.recorded_at >= %L AND ci.recorded_at < %L AND ',
              p_tenant, p_office,
              (p_from::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'),
              ((p_to + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'))
       || dms_ci_vis_sql(p_tenant, p_actor, p_office);
  IF p_branch IS NOT NULL THEN w := w || format(' AND ci.branch_id = %L', p_branch); END IF;
  RETURN QUERY EXECUTE format($q$
    SELECT to_char(date_trunc(%2$L, ci.recorded_at AT TIME ZONE 'Asia/Ho_Chi_Minh'), 'YYYY-MM-DD') AS period, ci.domain,
           count(*)::integer, coalesce(sum(ci.doc_count), 0)::integer, coalesce(sum(ci.scan_count), 0)::integer,
           (count(*) FILTER (WHERE ci.scan_count = 0))::integer
      FROM dms_case_index ci WHERE %1$s GROUP BY 1, 2 ORDER BY 1, 2$q$, w, u);
END $$;
