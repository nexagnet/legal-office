-- Lọc cột theo điều kiện và sắp xếp theo cột, kiểu Google Bảng tính (chủ dự án yêu cầu 17/12/2026). Chỉ thêm điều kiện lọc/sắp xếp trên
-- chỉ mục sẵn có (không đổi dữ liệu chỉ mục, không dựng lại). Không có khóa mới thì chạy như cũ. Tương thích ngược.
--   Bộ lọc cột nhận thêm (cùng một đối tượng với c / in / nul / d / b của 0131 và 0167):
--     "nc": "chữ"   KHÔNG chứa (phủ định của "chứa": cùng cách tách từ, không phân biệt hoa thường và dấu)
--     "eq": "chữ"   bằng đúng (không phân biệt hoa thường và dấu)
--     "sw" / "ew"   bắt đầu bằng / kết thúc bằng
--     "n": {"gt": 5, "lt": 9, "ge": 1, "le": 3}   so sánh số (ô chữ đọc được thành số; ô không phải số thì không khớp)
--     "dp": "today" | "week" | "month" | "lastmonth" | "year"   ngày tương đối (giờ Việt Nam, tuần từ thứ Hai), tính theo ngày đầu tiên trong ô
--   Sắp xếp `order.k` nhận khóa cột: `<khóa>` (chữ, không phân biệt dấu), `<khóa>.d` (theo ngày đầu tiên trong ô), `<khóa>.n` (theo số); ô trống luôn xếp cuối.

-- Số trong ô chữ ("5", "12,5", "-3"); không phải số thì NULL, không báo lỗi.
CREATE FUNCTION dms_to_num(p_text text) RETURNS numeric LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN btrim(coalesce(p_text, '')) ~ '^-?\d{1,15}([.,]\d{1,6})?$' THEN replace(btrim(p_text), ',', '.')::numeric END
$$;

-- Điều kiện SQL (nối vào WHERE bằng AND) cho các khóa mới của một cột; khóa chỉ [a-z0-9_] do dms_ci_where đã kiểm, giá trị đi qua %L.
CREATE FUNCTION dms_col_cond_sql(p_key text, p_cv jsonb) RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE r text := ''; col text := format('ci.cols->>%L', p_key); t text; ct integer := 0; conds text := '';
        v text; today date := (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date; d0 date; d1 date; k text;
BEGIN
  IF jsonb_typeof(p_cv->'nc') = 'string' THEN
    FOR t IN SELECT DISTINCT x FROM unnest(regexp_split_to_array(dms_fold(p_cv->>'nc'), '[^a-z0-9/.-]+')) x WHERE x <> '' LOOP
      ct := ct + 1;
      EXIT WHEN ct > 6;
      conds := conds || format(' AND dms_fold(coalesce(%s, '''')) LIKE %L', col, '%' || t || '%');
    END LOOP;
    IF conds <> '' THEN r := r || ' AND NOT (true' || conds || ')'; END IF;
  END IF;
  IF jsonb_typeof(p_cv->'eq') = 'string' THEN
    v := dms_fold(btrim(p_cv->>'eq'));
    IF v <> '' THEN r := r || format(' AND dms_fold(btrim(coalesce(%s, ''''))) = %L', col, v); END IF;
  END IF;
  IF jsonb_typeof(p_cv->'sw') = 'string' THEN
    v := dms_fold(btrim(p_cv->>'sw'));
    IF v <> '' THEN r := r || format(' AND starts_with(dms_fold(coalesce(%s, '''')), %L)', col, v); END IF;
  END IF;
  IF jsonb_typeof(p_cv->'ew') = 'string' THEN
    v := dms_fold(btrim(p_cv->>'ew'));
    IF v <> '' THEN r := r || format(' AND right(dms_fold(coalesce(%s, '''')), %s) = %L', col, char_length(v), v); END IF;
  END IF;
  IF jsonb_typeof(p_cv->'n') = 'object' THEN
    FOREACH k IN ARRAY ARRAY['gt', 'lt', 'ge', 'le'] LOOP
      IF jsonb_typeof(p_cv->'n'->k) = 'number' THEN
        r := r || format(' AND dms_to_num(%s) %s %L::numeric', col,
                         CASE k WHEN 'gt' THEN '>' WHEN 'lt' THEN '<' WHEN 'ge' THEN '>=' ELSE '<=' END, (p_cv->'n'->>k)::numeric);
      END IF;
    END LOOP;
  END IF;
  IF jsonb_typeof(p_cv->'dp') = 'string' THEN
    CASE p_cv->>'dp'
      WHEN 'today' THEN d0 := today; d1 := today;
      WHEN 'week' THEN d0 := date_trunc('week', today::timestamp)::date; d1 := d0 + 6;
      WHEN 'month' THEN d0 := date_trunc('month', today::timestamp)::date; d1 := (d0 + interval '1 month' - interval '1 day')::date;
      WHEN 'lastmonth' THEN d0 := (date_trunc('month', today::timestamp) - interval '1 month')::date;
                            d1 := (date_trunc('month', today::timestamp) - interval '1 day')::date;
      WHEN 'year' THEN d0 := date_trunc('year', today::timestamp)::date; d1 := (d0 + interval '1 year' - interval '1 day')::date;
      ELSE NULL;
    END CASE;
    IF d0 IS NOT NULL THEN
      r := r || format(' AND dms_first_vn_date(%s) BETWEEN %L::date AND %L::date', col, d0, d1);
    END IF;
  END IF;
  RETURN r;
END $$;

DO $$
DECLARE
  r record;
  def text;
  patched text;
BEGIN
  SELECT p.oid INTO r FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = current_schema() AND p.proname = 'dms_ci_where';
  IF r.oid IS NULL THEN RAISE EXCEPTION '0168: không tìm thấy dms_ci_where'; END IF;
  def := pg_get_functiondef(r.oid);
  patched := replace(def, $o$        IF jsonb_typeof(cv->'d') = 'object' THEN$o$,
    $n$        w := w || dms_col_cond_sql(ck, cv);
        IF jsonb_typeof(cv->'d') = 'object' THEN$n$);
  IF patched = def THEN RAISE EXCEPTION '0168: không vá được dms_ci_where'; END IF;
  EXECUTE patched;
END $$;

-- ORDER BY theo khóa cột (thay hàm của 0166): thêm khóa chữ / ngày / số của mọi ô sổ.
CREATE OR REPLACE FUNCTION dms_ci_order_sql(p_alias text, p_key text, p_dir text) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE d text := CASE WHEN lower(coalesce(p_dir, '')) = 'desc' THEN 'DESC' ELSE 'ASC' END;
        base text; kind text; col text;
BEGIN
  IF p_alias IS NULL OR p_alias !~ '^[a-z]{1,4}$' OR p_key IS NULL OR p_key !~ '^[a-z0-9_]{1,40}(\.[dn])?$' THEN RETURN NULL; END IF;
  IF p_key = 'stt' THEN
    RETURN format($f$(substring(%1$s.cols->>'stt' from '^\d{1,9}/(\d{4})'))::integer %2$s NULLS LAST,
                     (substring(%1$s.cols->>'stt' from '^\d{1,9}'))::integer %2$s NULLS LAST,
                     %1$s.sort_at %2$s, %1$s.case_id %2$s$f$, p_alias, d);
  END IF;
  base := split_part(p_key, '.', 1);
  kind := nullif(split_part(p_key, '.', 2), '');
  col := format('%s.cols->>%L', p_alias, base);
  RETURN CASE kind
    WHEN 'd' THEN format('dms_first_vn_date(%s) %s NULLS LAST, %s.sort_at %s, %s.case_id %s', col, d, p_alias, d, p_alias, d)
    WHEN 'n' THEN format('dms_to_num(%s) %s NULLS LAST, %s.sort_at %s, %s.case_id %s', col, d, p_alias, d, p_alias, d)
    ELSE format('(%1$s IS NULL), dms_fold(coalesce(%1$s, '''')) %2$s, %1$s %2$s, %3$s.sort_at %2$s, %3$s.case_id %2$s', col, d, p_alias)
  END;
END $$;
