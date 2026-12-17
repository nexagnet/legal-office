-- Mỗi văn phòng phải có ít nhất một chi nhánh (chủ dự án chốt 17/12/2026: "bắt buộc tạo 1 chi nhánh nếu chưa có").
--
-- Vì sao: văn phòng chưa có chi nhánh nào chạy theo luật riêng (ai có quyền xem thì thấy hết). Tạo chi nhánh đầu tiên khiến mọi hồ sơ
-- hiện có thành "chưa có chi nhánh" và nhân viên (trừ người tạo) không thấy nữa cho tới khi Admin gắn hàng loạt.
--
-- Việc làm (một lần, chạy lại không đổi gì vì chỉ đụng văn phòng chưa có chi nhánh):
--   1. Văn phòng chưa có chi nhánh: tạo chi nhánh "Trụ sở chính" (Admin đổi tên được ở Quản trị > Chi nhánh).
--   2. Gắn chi nhánh đó cho mọi hồ sơ của văn phòng đang chưa có chi nhánh (đúng một bước NULL -> có giá trị mà dms_draft_guard cho phép;
--      mọi cột khác giữ nguyên, kể cả hồ sơ đã ghi sổ). Mỗi hồ sơ có dòng nhật ký dms.case.set_branch (by = AUTO_DEFAULT).
--   3. Cấp chi nhánh đó cho mọi tài khoản đang là thành viên văn phòng (dms_branch_access, lý do ghi rõ) để không ai mất quyền xem.
--   4. Nhật ký ad.branch.create. Người thực hiện ghi trong nhật ký là một Admin của văn phòng (nếu văn phòng chưa có ai thì bỏ qua 2-4
--      vì cũng chưa có hồ sơ lẫn tài khoản nào cần cấp).
-- Tạo văn phòng mới bằng bootstrap-tenant đã bắt buộc có chi nhánh. Không thêm ràng buộc hay trigger vì văn phòng chỉ được tạo ở đó.
-- Dữ liệu giả lập.

DO $do$
DECLARE
  o record; bid uuid; actor uuid;
BEGIN
  FOR o IN
    SELECT f.id, f.tenant_id FROM offices f
    WHERE NOT EXISTS (SELECT 1 FROM branches b WHERE b.tenant_id = f.tenant_id AND b.office_id = f.id)
  LOOP
    PERFORM set_config('app.tenant_id', o.tenant_id::text, true);
    INSERT INTO branches (tenant_id, office_id, name) VALUES (o.tenant_id, o.id, 'Trụ sở chính') RETURNING id INTO bid;

    SELECT m.user_id INTO actor FROM memberships m
     WHERE m.tenant_id = o.tenant_id AND m.office_id = o.id
     ORDER BY (m.role = 'ADMIN') DESC, m.user_id LIMIT 1;
    IF actor IS NULL THEN CONTINUE; END IF;

    PERFORM dms_audit_rec(o.tenant_id, o.id, actor, 'ad.branch.create', 'branch', bid,
                          jsonb_build_object('to', 'Trụ sở chính', 'by', 'AUTO_DEFAULT'));

    WITH moved AS (
      UPDATE dms_case_files c SET branch_id = bid
       WHERE c.tenant_id = o.tenant_id AND c.office_id = o.id AND c.branch_id IS NULL
      RETURNING c.id
    )
    INSERT INTO dms_audit_records (tenant_id, office_id, actor_id, action, target_type, target_id, detail)
    SELECT o.tenant_id, o.id, actor, 'dms.case.set_branch', 'case', moved.id,
           jsonb_build_object('branch', bid, 'by', 'AUTO_DEFAULT')
    FROM moved;

    INSERT INTO dms_branch_access (tenant_id, office_id, user_id, branch_id, granted_by, grant_reason)
    SELECT o.tenant_id, o.id, m.user_id, bid, actor,
           'Chi nhánh mặc định tạo tự động: mỗi văn phòng phải có ít nhất một chi nhánh'
    FROM (SELECT DISTINCT user_id FROM memberships WHERE tenant_id = o.tenant_id AND office_id = o.id) m;
  END LOOP;
END $do$;

-- Trang chi tiết hồ sơ hiện chi nhánh ở mục C: hàm đọc riêng (không đổi dms_get_case), cùng chốt chặn dms_case_visible.
CREATE OR REPLACE FUNCTION dms_case_branch(p_tenant uuid, p_actor uuid, p_case uuid)
RETURNS TABLE (branch_id uuid, branch_name text)
LANGUAGE sql STABLE AS $$
  SELECT c.branch_id, b.name
    FROM dms_case_files c
    LEFT JOIN branches b ON b.id = c.branch_id AND b.tenant_id = c.tenant_id
   WHERE c.tenant_id = p_tenant AND c.id = p_case
     AND dms_case_visible(p_tenant, p_actor, c.office_id, c.domain, c.status, c.created_by, c.branch_id);
$$;
