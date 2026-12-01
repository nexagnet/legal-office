-- eTHV: đối chiếu hai chiều. Danh sách hồ sơ vi bằng đã ghi sổ, chưa hủy mà người gọi xem được, kèm trạng thái khai báo hiện tại
-- (theo sự kiện chỉ ghi thêm). Chỉ đọc. Quyền xem theo đúng luật hiển thị của hồ sơ (dms_case_visible), không thêm quyền mới.
CREATE FUNCTION dms_ethv_overview(p_tenant uuid, p_actor uuid)
RETURNS TABLE (case_id uuid, office_id uuid, case_number text, number_key text, date_text text, declared boolean, ethv_code text)
LANGUAGE sql STABLE AS $$
  SELECT c.id, c.office_id, c.case_number, dms_ethv_number_key(c.case_number), c.attributes ->> 'so_ngay_vi_bang',
         dms_ethv_case_declared(p_tenant, c.id),
         CASE WHEN dms_ethv_case_declared(p_tenant, c.id)
              THEN (SELECT e.ethv_code FROM dms_ethv_events e
                     WHERE e.tenant_id = p_tenant AND e.case_id = c.id AND e.event IN ('COMPLETED_MATCH', 'COMPLETED_MISMATCH')
                     ORDER BY e.id DESC LIMIT 1)
         END
    FROM dms_case_files c
   WHERE c.tenant_id = p_tenant AND c.domain = 'vibang' AND c.status = 'RECORDED'
     AND NOT EXISTS (SELECT 1 FROM dms_case_voids v WHERE v.tenant_id = c.tenant_id AND v.case_id = c.id)
     AND dms_case_visible(p_tenant, p_actor, c.office_id, c.domain, c.status, c.created_by, c.branch_id)
   ORDER BY c.case_number
$$;
