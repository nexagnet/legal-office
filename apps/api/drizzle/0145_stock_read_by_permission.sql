-- Văn phòng phẩm: người được cấp quyền dms.stock.write (Nhóm quyền) cũng được ĐỌC tồn kho, lô, lịch sử và kiểm kê.
-- Trước đây phần đọc chỉ theo vai cũ (of_can_read), nên tài khoản chỉ có Nhóm quyền vào được màn Vật tư mà không thấy dòng nào.
-- Phạm vi đọc: cả văn phòng nơi quyền được cấp. Không đổi dữ liệu kho; chỉ đọc, vẫn có audit.

CREATE FUNCTION of_stock_can_read(p_tenant uuid, p_actor uuid, p_office uuid, p_branch uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT dms_has_permission(p_tenant, p_actor, p_office, 'dms.stock.write')
      OR of_can_read(p_tenant, p_actor, p_office, p_branch, NULL);
$$;

DO $$
DECLARE r record; def text; patched text; fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['of_search_stock', 'of_search_batches', 'of_search_movements', 'of_search_stocktakes', 'of_search_stocktake_lines'] LOOP
    SELECT p.oid INTO r FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = current_schema() AND p.proname = fn;
    def := pg_get_functiondef(r.oid);
    patched := regexp_replace(def, 'of_can_read\(p_tenant, p_actor, (\w+)\.office_id, (\w+)\.branch_id, NULL\)',
                              'of_stock_can_read(p_tenant, p_actor, \1.office_id, \2.branch_id)', 'g');
    IF patched = def THEN RAISE EXCEPTION 'stock_read_by_permission: % không có gì để vá', fn; END IF;
    EXECUTE patched;
  END LOOP;
END $$;
