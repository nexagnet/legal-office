-- Lọc cột kiểu "Google Bảng tính": chọn giá trị có cả ô TRỐNG, và danh sách giá trị có số hồ sơ trống (chủ dự án yêu cầu 17/12/2026).
--   dms_ci_where: bộ lọc cột nhận thêm {"nul": true} = "hoặc ô trống"; đi cùng {"in": [...]} thì là hợp (OR) của hai điều kiện,
--   đứng một mình thì chỉ lấy ô trống. Không có "nul" thì như cũ.
--   dms_col_values: thêm một dòng cuối value = '' (chuỗi rỗng) = số hồ sơ có ô trống, chỉ khi KHÔNG tìm chữ trong danh sách và có hồ sơ trống.
-- Chỉ đổi cách lọc/đếm trên chỉ mục sẵn có (không đổi dữ liệu chỉ mục nên không phải dựng lại). Tương thích ngược.
DO $$
DECLARE
  r record;
  def text;
  patched text;
BEGIN
  SELECT p.oid INTO r FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = current_schema() AND p.proname = 'dms_ci_where';
  IF r.oid IS NULL THEN RAISE EXCEPTION '0165: không tìm thấy dms_ci_where'; END IF;
  def := pg_get_functiondef(r.oid);
  patched := replace(def, $o$        IF jsonb_typeof(cv->'in') = 'array' AND jsonb_array_length(cv->'in') > 0 THEN
          w := w || format(' AND ci.cols->>%L = ANY(%L::text[])', ck, ARRAY(SELECT jsonb_array_elements_text(cv->'in')));
        END IF;$o$,
  $n$        IF (jsonb_typeof(cv->'in') = 'array' AND jsonb_array_length(cv->'in') > 0) OR cv->'nul' = 'true'::jsonb THEN
          w := w || format(' AND (ci.cols->>%L = ANY(%L::text[])%s)', ck,
                           ARRAY(SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(cv->'in') = 'array' THEN cv->'in' ELSE '[]'::jsonb END)),
                           CASE WHEN cv->'nul' = 'true'::jsonb THEN format(' OR btrim(coalesce(ci.cols->>%L, '''')) = ''''', ck) ELSE '' END);
        END IF;$n$);
  IF patched = def THEN RAISE EXCEPTION '0165: không vá được dms_ci_where'; END IF;
  EXECUTE patched;
END $$;

CREATE OR REPLACE FUNCTION dms_col_values(p_tenant uuid, p_actor uuid, p_office uuid, p_domain text, p_status text, p_q text, p_year integer,
                               p_from timestamptz, p_to timestamptz, p_branch uuid, p_creator uuid, p_kind text, p_scan text,
                               p_pending boolean, p_extra jsonb, p_key text, p_term text)
RETURNS TABLE (value text, n bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE w text; tw text := ''; blank text := '';
BEGIN
  IF p_tenant IS NULL OR p_tenant::text IS DISTINCT FROM current_setting('app.tenant_id', true) THEN
    RAISE EXCEPTION 'tenant mismatch' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_key IS NULL OR p_key !~ '^[a-z0-9_]{1,40}$' THEN RAISE EXCEPTION 'invalid column key'; END IF;
  PERFORM dms_index_ensure(p_tenant);
  PERFORM vibang_audit(p_tenant, p_actor, 'dms.case.col_values', true, 'ALLOWED', p_office, NULL, p_domain);
  w := dms_ci_where(p_tenant, p_actor, p_office, p_domain, p_status, p_q, p_year, p_from, p_to, p_branch, p_creator, p_kind, p_scan, p_pending, 'col:' || p_key, p_extra);
  IF coalesce(p_term, '') <> '' AND dms_fold(p_term) ~ '^[a-z0-9/. -]+$' THEN
    tw := format(' AND dms_fold(ci.cols->>%L) LIKE %L', p_key, '%' || dms_fold(btrim(p_term)) || '%');
  ELSIF coalesce(p_term, '') = '' THEN
    -- Ô trống = khóa không có trong `cols` (chỉ mục chỉ lưu ô có chữ).
    blank := format(' UNION ALL SELECT ''''::text, count(*) FROM dms_case_index ci WHERE %s AND ci.cols->>%L IS NULL HAVING count(*) > 0', w, p_key);
  END IF;
  RETURN QUERY EXECUTE format('(SELECT ci.cols->>%L AS value, count(*) AS n FROM dms_case_index ci WHERE %s AND ci.cols->>%L IS NOT NULL%s GROUP BY 1 ORDER BY n DESC, 1 LIMIT 50)%s',
                              p_key, w, p_key, tw, blank);
END $$;
