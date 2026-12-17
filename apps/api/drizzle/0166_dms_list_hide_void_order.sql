-- Danh sách hồ sơ: ẩn hồ sơ đã hủy và sắp xếp theo STT (chủ dự án yêu cầu 17/12/2026, "như xuất sổ nghiệp vụ").
--   p_extra.hide_void = true: bỏ hồ sơ đã hủy (có dòng trong dms_case_voids). Chỉ là điều kiện lọc: không đổi dữ liệu, không dựng lại chỉ mục.
--   p_extra.order = {"k": "stt", "d": "asc" | "desc"}: sắp xếp theo khóa cột thay cho "ghi sổ mới nhất/cũ nhất". Phân trang bằng offset
--   (con trỏ keyset chỉ đi với thứ tự mặc định). Khóa lạ bị bỏ qua (về thứ tự mặc định). Hồ sơ chưa có số xếp cuối.
-- Số hồ sơ có dạng `NNN/YYYY/KÝ-HIỆU`: sắp theo (năm, số) để năm sau không lẫn vào năm trước khi lọc nhiều năm.
-- Tương thích ngược: không có hai khóa mới thì hàm chạy như cũ.

-- Mệnh đề ORDER BY (có tie-break ổn định) cho một khóa cột; NULL nếu khóa không hỗ trợ.
CREATE FUNCTION dms_ci_order_sql(p_alias text, p_key text, p_dir text) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE d text := CASE WHEN lower(coalesce(p_dir, '')) = 'desc' THEN 'DESC' ELSE 'ASC' END;
BEGIN
  IF p_alias IS NULL OR p_alias !~ '^[a-z]{1,4}$' THEN RETURN NULL; END IF;
  IF p_key = 'stt' THEN
    -- Số không có phần năm (dữ liệu cũ) thì lấy năm ghi sổ, để không bị xếp cuối cả khi sắp tăng dần.
    RETURN format($f$coalesce((substring(%1$s.cols->>'stt' from '^\d{1,9}/(\d{4})'))::integer, %1$s.rec_year) %2$s NULLS LAST,
                     (substring(%1$s.cols->>'stt' from '^\d{1,9}'))::integer %2$s NULLS LAST,
                     %1$s.sort_at %2$s, %1$s.case_id %2$s$f$, p_alias, d);
  END IF;
  RETURN NULL;
END $$;

DO $$
DECLARE
  r record;
  def text;
  patched text;
BEGIN
  SELECT p.oid INTO r FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = current_schema() AND p.proname = 'dms_ci_where';
  IF r.oid IS NULL THEN RAISE EXCEPTION '0166: không tìm thấy dms_ci_where'; END IF;
  def := pg_get_functiondef(r.oid);
  patched := replace(def, $o$    IF jsonb_typeof(p_extra->'cols') = 'object' THEN$o$,
    $n$    IF jsonb_typeof(p_extra->'hide_void') = 'boolean' AND (p_extra->>'hide_void')::boolean AND p_skip IS DISTINCT FROM 'hide_void' THEN
      w := w || ' AND NOT EXISTS (SELECT 1 FROM dms_case_voids v WHERE v.tenant_id = ci.tenant_id AND v.case_id = ci.case_id)';
    END IF;
    IF jsonb_typeof(p_extra->'cols') = 'object' THEN$n$);
  IF patched = def THEN RAISE EXCEPTION '0166: không vá được dms_ci_where'; END IF;
  EXECUTE patched;
END $$;

CREATE OR REPLACE FUNCTION dms_search_cases(p_tenant uuid, p_actor uuid, p_office uuid, p_domain text, p_status text, p_q text, p_year integer,
                                 p_from timestamptz, p_to timestamptz, p_branch uuid, p_creator uuid, p_kind text, p_scan text,
                                 p_pending boolean, p_sort text, p_cursor text, p_limit integer, p_offset integer, p_with_total boolean,
                                 p_extra jsonb DEFAULT NULL)
RETURNS TABLE (id uuid, domain text, title text, status text, created_by uuid, creator_name text, created_at timestamptz,
               recorded_at timestamptz, branch_id uuid, branch_name text, document_count integer, scan_count integer,
               doc_kinds text[], pending_count integer, attributes jsonb, cursor text, total_capped bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE w text; asc_ boolean := (p_sort = 'oldest'); lim integer := greatest(1, least(coalesce(p_limit, 50), 200));
        cur_ts timestamptz; cur_id uuid; cw text := ''; total bigint := NULL; dir text;
        ord_in text := NULL; ord_out text := NULL; ok text; od text;
BEGIN
  IF p_tenant IS NULL OR p_tenant::text IS DISTINCT FROM current_setting('app.tenant_id', true) THEN
    RAISE EXCEPTION 'tenant mismatch' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM dms_index_ensure(p_tenant);
  PERFORM vibang_audit(p_tenant, p_actor, 'dms.case.search', true, 'ALLOWED', p_office, NULL, p_domain);
  w := dms_ci_where(p_tenant, p_actor, p_office, p_domain, p_status, p_q, p_year, p_from, p_to, p_branch, p_creator, p_kind, p_scan,
                    p_pending, NULL, p_extra);
  dir := CASE WHEN asc_ THEN 'ASC' ELSE 'DESC' END;
  -- Thứ tự theo cột (nếu có và hỗ trợ): bỏ con trỏ keyset, chỉ phân trang bằng offset.
  IF p_extra IS NOT NULL AND jsonb_typeof(p_extra->'order') = 'object' THEN
    ok := p_extra->'order'->>'k';
    od := p_extra->'order'->>'d';
    ord_in := dms_ci_order_sql('ci', ok, od);
    ord_out := dms_ci_order_sql('p', ok, od);
  END IF;
  IF p_cursor IS NOT NULL AND p_cursor <> '' AND ord_in IS NULL THEN
    cur_ts := split_part(p_cursor, '|', 1)::timestamptz;
    cur_id := split_part(p_cursor, '|', 2)::uuid;
    cw := format(' AND (ci.sort_at, ci.case_id) %s (%L, %L)', CASE WHEN asc_ THEN '>' ELSE '<' END, cur_ts, cur_id);
  END IF;
  IF coalesce(p_with_total, false) THEN
    EXECUTE format('SELECT count(*) FROM (SELECT 1 FROM dms_case_index ci WHERE %s LIMIT 10001) x', w) INTO total;
  END IF;
  RETURN QUERY EXECUTE format($q$
    SELECT p.case_id, p.domain, ce.title, p.status, p.created_by,
           coalesce(u.full_name, nullif(split_part(u.external_ref, '@', 1), '')), p.created_at, p.recorded_at, p.branch_id, b.name,
           p.doc_count, p.scan_count, p.doc_kinds, p.pending_count, ce.attributes, dms_ci_cursor(p.sort_at, p.case_id), %L::bigint
      FROM (SELECT ci.* FROM dms_case_index ci WHERE %s%s ORDER BY %s LIMIT %s OFFSET %s) p
      CROSS JOIN LATERAL dms_case_effective(p.tenant_id, p.case_id) ce
      LEFT JOIN users u ON u.id = p.created_by AND u.tenant_id = p.tenant_id
      LEFT JOIN branches b ON b.id = p.branch_id AND b.tenant_id = p.tenant_id
     ORDER BY %s$q$,
    total, w, cw,
    coalesce(ord_in, format('ci.sort_at %s, ci.case_id %s', dir, dir)),
    lim, greatest(0, coalesce(p_offset, 0)),
    coalesce(ord_out, format('p.sort_at %s, p.case_id %s', dir, dir)));
END $$;
