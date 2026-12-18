-- Gắn THV hàng loạt cho cả hồ sơ ĐÃ GHI SỔ (chính thức), không chỉ bản nháp (chủ dự án 18/12/2026: "phải biết là bản nháp hay
-- chính thức", "có lọc để tích chọn tất cả").
--   * dms_thv_assign_unassigned: liệt kê hồ sơ chưa có THV phụ trách gồm bản nháp VÀ hồ sơ đã ghi sổ (không gồm hồ sơ đã hủy / bị
--     gỡ dòng), kèm `case_status` (DRAFT / RECORDED) và `case_number`; tối đa 2000 hồ sơ mới nhất (trang lọc phía trình duyệt).
--   * dms_thv_assign_bulk: hồ sơ đã ghi sổ gán được khi Admin nêu LÝ DO (không có lý do mà chọn hồ sơ đã ghi sổ thì từ chối cả lô:
--     REASON_REQUIRED); hồ sơ đã hủy bị bỏ qua. Mỗi lần gọi tối đa 200 hồ sơ (trang tự chia lô).
-- Hồ sơ đã ghi sổ vẫn bất biến: gắn THV không sửa nội dung hồ sơ, chỉ thêm dòng dms_case_thv (có nhật ký, người cũ được thay thế).
-- Dữ liệu giả lập.

DROP FUNCTION IF EXISTS dms_thv_assign_unassigned(uuid, uuid, uuid);
CREATE FUNCTION dms_thv_assign_unassigned(p_tenant uuid, p_actor uuid, p_office uuid)
RETURNS TABLE(case_id uuid, domain text, title text, created_by uuid, created_by_label text, created_at timestamptz,
              ledger_text text, suggested_thv uuid, suggested_label text, case_status text, case_number text)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF NOT dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve') THEN RETURN; END IF;
  RETURN QUERY
    SELECT c.id, c.domain, c.title, c.created_by, dms_user_label(p_tenant, c.created_by), c.created_at,
           nullif(btrim(coalesce(c.attributes ->> 'thua_hanh_vien', '')), ''), k.user_id, dms_user_label(p_tenant, k.user_id),
           c.status, c.case_number
      FROM dms_case_files c
      LEFT JOIN LATERAL (
        SELECT tc.user_id FROM of_thv_cards tc
         WHERE tc.tenant_id = p_tenant AND tc.office_id = p_office
           AND dms_thv_valid(p_tenant, p_office, tc.user_id)
           AND c.attributes ->> 'thua_hanh_vien' ~ '\(số thẻ: *[^)]+\)'
           AND lower(btrim((regexp_match(c.attributes ->> 'thua_hanh_vien', '\(số thẻ: *([^)]+)\)'))[1])) = lower(btrim(tc.card_no))
         LIMIT 1) k ON true
     WHERE c.tenant_id = p_tenant AND c.office_id = p_office AND c.status IN ('DRAFT', 'RECORDED')
       AND c.domain IN ('vibang', 'tongdat', 'xacminh', 'tochuc')
       AND NOT EXISTS (SELECT 1 FROM dms_case_voids v WHERE v.tenant_id = c.tenant_id AND v.case_id = c.id)
       AND NOT EXISTS (SELECT 1 FROM dms_case_thv t WHERE t.tenant_id = c.tenant_id AND t.case_id = c.id AND t.status = 'ACTIVE')
     ORDER BY c.created_at DESC, c.id
     LIMIT 2000;
END $$;

CREATE OR REPLACE FUNCTION public.dms_thv_assign_bulk(p_tenant uuid, p_actor uuid, p_office uuid, p_cases uuid[], p_thv uuid, p_reason text)
 RETURNS vibang_op
 LANGUAGE plpgsql
AS $function$
DECLARE
  ids uuid[]; i uuid; c dms_case_files; r vibang_op; done integer := 0; skipped integer := 0;
BEGIN
  IF NOT dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign_bulk', false, 'ADMIN_ONLY', p_office, NULL, NULL);
  END IF;
  SELECT coalesce(array_agg(DISTINCT x ORDER BY x), ARRAY[]::uuid[]) INTO ids FROM unnest(coalesce(p_cases, ARRAY[]::uuid[])) x;
  IF p_thv IS NULL OR cardinality(ids) = 0 OR cardinality(ids) > 200 OR char_length(coalesce(p_reason, '')) > 1000 THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign_bulk', false, 'INVALID_INPUT', p_office, NULL, NULL);
  END IF;
  IF NOT dms_thv_valid(p_tenant, p_office, p_thv) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign_bulk', false, 'THV_NOT_AVAILABLE', p_office, NULL, NULL);
  END IF;
  -- Hồ sơ đã ghi sổ (chính thức) cũng gán được nhưng Admin phải nêu lý do; bản nháp thì không bắt buộc.
  IF btrim(coalesce(p_reason, '')) = '' AND EXISTS (
       SELECT 1 FROM dms_case_files x WHERE x.tenant_id = p_tenant AND x.office_id = p_office AND x.id = ANY (ids) AND x.status = 'RECORDED') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign_bulk', false, 'REASON_REQUIRED', p_office, NULL, NULL);
  END IF;
  FOREACH i IN ARRAY ids LOOP
    SELECT * INTO c FROM dms_case_files WHERE id = i AND tenant_id = p_tenant AND office_id = p_office;
    IF c.id IS NULL OR c.status = 'CANCELLED' THEN skipped := skipped + 1; CONTINUE; END IF;
    r := dms_thv_assign(p_tenant, p_actor, i, p_thv, true, p_reason);
    IF r.ok THEN done := done + 1; ELSE skipped := skipped + 1; END IF;
  END LOOP;
  PERFORM dms_audit_rec(p_tenant, p_office, p_actor, 'dms.thv.assign_bulk', 'office', p_office,
                        jsonb_build_object('thv_user_id', p_thv, 'done', done, 'skipped', skipped, 'reason', nullif(btrim(coalesce(p_reason, '')), '')));
  RETURN vibang_audit(p_tenant, p_actor, 'dms.thv.assign_bulk', true, 'THV_ASSIGN_BULK_DONE', p_office, NULL, done::text || ':' || skipped::text);
END $function$;
