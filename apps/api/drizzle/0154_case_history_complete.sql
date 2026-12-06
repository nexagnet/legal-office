-- Lịch sử hồ sơ: đủ và có phân trang.
--   * Trước đây chỉ có việc trên chính hồ sơ, tài liệu và tệp của nó (và cắt cứng 500 dòng mới nhất). Nay thêm việc trên các bản
--     trình (dms_submissions.case_id = hồ sơ) và scan của bản trình: gửi, thêm scan, duyệt / từ chối, tải scan.
--   * Phân trang: p_limit (mặc định 100, tối đa 200) và p_offset; cột total là tổng số dòng của hồ sơ để giao diện hiện "x / tổng".
-- Chỉ đọc. Quyền như cũ: ai xem được hồ sơ (dms_case_visible) thì xem được lịch sử của nó; người khác nhận danh sách rỗng.
-- Đổi chữ ký hàm trả bảng nên xóa rồi tạo lại; lời gọi 3 đối số cũ vẫn chạy nhờ giá trị mặc định.
DROP FUNCTION dms_case_history(uuid, uuid, uuid);

CREATE FUNCTION dms_case_history(p_tenant uuid, p_actor uuid, p_case uuid, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
RETURNS TABLE (id bigint, at timestamptz, actor_id uuid, actor_label text, action text, target_type text, target_id uuid, detail jsonb,
               total bigint)
LANGUAGE plpgsql STABLE AS $$
DECLARE c dms_case_files%ROWTYPE;
BEGIN
  SELECT * INTO c FROM dms_case_files f WHERE f.id = p_case AND f.tenant_id = p_tenant;
  IF NOT FOUND OR NOT dms_case_visible(p_tenant, p_actor, c.office_id, c.domain, c.status, c.created_by, c.branch_id) THEN
    RETURN;
  END IF;
  RETURN QUERY
    WITH hist AS (
      SELECT a.id, a.at, a.actor_id, a.action, a.target_type, a.target_id, a.detail, count(*) OVER () AS total
        FROM dms_audit_records a
       WHERE a.tenant_id = p_tenant
         AND ((a.target_type = 'case' AND a.target_id = p_case)
           OR (a.target_type = 'document' AND a.target_id IN (SELECT d.id FROM dms_documents d WHERE d.case_id = p_case AND d.tenant_id = p_tenant))
           OR (a.target_type = 'file' AND a.target_id IN (SELECT f.id FROM dms_document_files f JOIN dms_documents d ON d.id = f.document_id AND d.tenant_id = f.tenant_id
                                                            WHERE d.case_id = p_case AND d.tenant_id = p_tenant))
           OR (a.target_type = 'submission' AND a.target_id IN (SELECT s.id FROM dms_submissions s WHERE s.case_id = p_case AND s.tenant_id = p_tenant))
           OR (a.target_type = 'submission_file' AND a.target_id IN (SELECT sf.id FROM dms_submission_files sf JOIN dms_submissions s ON s.id = sf.submission_id AND s.tenant_id = sf.tenant_id
                                                                      WHERE s.case_id = p_case AND s.tenant_id = p_tenant)))
       ORDER BY a.at DESC, a.id DESC
       LIMIT greatest(1, least(coalesce(p_limit, 100), 200)) OFFSET greatest(0, coalesce(p_offset, 0))
    )
    SELECT h.id, h.at, h.actor_id,
           (SELECT ad_user_label(u.full_name, ac.email, u.external_ref) FROM users u
              LEFT JOIN auth_credentials ac ON ac.user_id = u.id AND ac.tenant_id = u.tenant_id
             WHERE u.id = h.actor_id AND u.tenant_id = p_tenant),
           h.action, h.target_type, h.target_id, h.detail, h.total
      FROM hist h
     ORDER BY h.at DESC, h.id DESC;
END $$;
