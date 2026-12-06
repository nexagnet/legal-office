-- Lịch sử hoạt động: thêm nhóm lọc cho các hành động còn "chỉ hiện ở Tất cả" và tên đối tượng.
--   * Nhóm mới: export (xuất dữ liệu), edit (quyền sửa tạm thời, yêu cầu sửa đổi), legacy (tài liệu cũ), ethv (khai báo eTHV).
--     Nhóm case nay gồm cả dms.thv.* và dms.number.import, trừ việc xuất (sang nhóm export). Nhóm permission thêm dms.admin.*.
--   * "Tất cả" không liệt kê dms.legacy.register (mỗi tệp cũ tải lên một dòng, có thể hàng chục nghìn dòng làm trôi các việc khác);
--     các dòng đó xem ở nhóm legacy.
--   * Cột mới target_label: tên đối tượng (tài khoản, nhóm quyền, chi nhánh, yêu cầu đổi quyền, đợt và tệp tài liệu cũ) để trang
--     không chỉ hiện "Tài khoản" mà không nói ai. Chỉ tính cho các dòng của trang đang xem.
-- Chỉ đọc; không đổi dữ liệu. Đổi chữ ký hàm trả bảng nên phải xóa rồi tạo lại (cùng quyền như 0115: Admin hoặc người duyệt phân quyền).
DROP FUNCTION dms_activity_list(uuid, uuid, uuid, text, text, integer, integer);

CREATE FUNCTION dms_activity_list(p_tenant uuid, p_actor uuid, p_office uuid, p_group text, p_q text, p_limit integer, p_offset integer)
RETURNS TABLE (id bigint, at timestamptz, actor_id uuid, actor_label text, action text, target_type text, target_id uuid, detail jsonb,
               case_id uuid, case_number text, case_title text, domain text, submission_id uuid, submission_title text, total bigint,
               target_label text)
LANGUAGE plpgsql STABLE AS $$
DECLARE needle text := nullif(btrim(coalesce(p_q, '')), '');
BEGIN
  IF p_office IS NULL OR NOT (dms_office_admin(p_tenant, p_actor, p_office)
                              OR dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve')) THEN RETURN; END IF;
  IF p_group IS NOT NULL AND p_group NOT IN ('case', 'document', 'file', 'submission', 'permission', 'export', 'edit', 'legacy', 'ethv') THEN RETURN; END IF;
  RETURN QUERY
    WITH ctx AS (
      SELECT a.id, a.at, a.actor_id, a.action, a.target_type, a.target_id, a.detail,
             coalesce(c1.id, c2.id, c3.id) AS case_id,
             coalesce(c1.case_number, c2.case_number, c3.case_number) AS case_number,
             coalesce(c1.title, c2.title, c3.title) AS case_title,
             coalesce(c1.domain, c2.domain, c3.domain) AS domain,
             coalesce(s1.id, s2.id) AS submission_id,
             coalesce(s1.title, s2.title) AS submission_title
        FROM dms_audit_records a
        LEFT JOIN dms_case_files c1 ON a.target_type = 'case' AND c1.id = a.target_id AND c1.tenant_id = a.tenant_id
        LEFT JOIN dms_documents d2 ON a.target_type = 'document' AND d2.id = a.target_id AND d2.tenant_id = a.tenant_id
        LEFT JOIN dms_case_files c2 ON c2.id = d2.case_id AND c2.tenant_id = d2.tenant_id
        LEFT JOIN dms_document_files f3 ON a.target_type = 'file' AND f3.id = a.target_id AND f3.tenant_id = a.tenant_id
        LEFT JOIN dms_documents d3 ON d3.id = f3.document_id AND d3.tenant_id = f3.tenant_id
        LEFT JOIN dms_case_files c3 ON c3.id = d3.case_id AND c3.tenant_id = d3.tenant_id
        LEFT JOIN dms_submissions s1 ON a.target_type = 'submission' AND s1.id = a.target_id AND s1.tenant_id = a.tenant_id
        LEFT JOIN dms_submission_files sf ON a.target_type = 'submission_file' AND sf.id = a.target_id AND sf.tenant_id = a.tenant_id
        LEFT JOIN dms_submissions s2 ON s2.id = sf.submission_id AND s2.tenant_id = sf.tenant_id
       WHERE a.tenant_id = p_tenant AND a.office_id = p_office
         AND (CASE
                WHEN p_group IS NULL THEN a.action <> 'dms.legacy.register'
                WHEN p_group = 'case' THEN (a.action LIKE 'dms.case.%' OR a.action LIKE 'dms.thv.%' OR a.action = 'dms.number.import')
                                           AND a.action <> 'dms.case.export'
                WHEN p_group = 'document' THEN a.action LIKE 'dms.document.%'
                WHEN p_group = 'file' THEN a.action LIKE 'dms.file.%' OR a.action LIKE 'dms.scan.%'
                WHEN p_group = 'submission' THEN a.action LIKE 'dms.submission.%'
                WHEN p_group = 'export' THEN a.action IN ('dms.case.export', 'dms.book.export', 'dms.audit.export')
                WHEN p_group = 'edit' THEN a.action LIKE 'dms.edit_grant.%' OR a.action LIKE 'dms.amendment.%'
                WHEN p_group = 'legacy' THEN a.action LIKE 'dms.legacy.%'
                WHEN p_group = 'ethv' THEN a.action LIKE 'dms.ethv.%'
                WHEN p_group = 'permission' THEN a.action LIKE 'dms.permission.%' OR a.action LIKE 'dms.group.%'
                                                 OR a.action LIKE 'dms.admin.%' OR a.action LIKE 'ad.%' OR a.action LIKE 'auth.%'
                                                 OR a.action LIKE 'of.settings.%' OR a.action LIKE 'of.mail_settings.%'
                                                 OR a.action LIKE 'of.calendar.%' OR a.action LIKE 'of.personnel.%'
                ELSE false
              END)
    ), paged AS (
      SELECT x.*, count(*) OVER () AS total
        FROM ctx x
       WHERE needle IS NULL
          OR x.case_number ILIKE '%' || needle || '%'
          OR x.case_title ILIKE '%' || needle || '%'
          OR x.submission_title ILIKE '%' || needle || '%'
          OR EXISTS (SELECT 1 FROM users u
                       LEFT JOIN auth_credentials ac ON ac.user_id = u.id AND ac.tenant_id = u.tenant_id
                      WHERE u.id = x.actor_id AND u.tenant_id = p_tenant
                        AND ad_user_label(u.full_name, ac.email, u.external_ref) ILIKE '%' || needle || '%')
       ORDER BY x.at DESC, x.id DESC
       LIMIT greatest(1, least(coalesce(p_limit, 50), 200)) OFFSET greatest(0, coalesce(p_offset, 0))
    )
    SELECT x.id, x.at, x.actor_id,
           (SELECT ad_user_label(u.full_name, ac.email, u.external_ref) FROM users u
              LEFT JOIN auth_credentials ac ON ac.user_id = u.id AND ac.tenant_id = u.tenant_id
             WHERE u.id = x.actor_id AND u.tenant_id = p_tenant),
           x.action, x.target_type, x.target_id, x.detail,
           x.case_id, x.case_number, x.case_title, x.domain, x.submission_id, x.submission_title,
           x.total,
           CASE x.target_type
             WHEN 'user' THEN
               (SELECT ad_user_label(u.full_name, ac.email, u.external_ref) FROM users u
                  LEFT JOIN auth_credentials ac ON ac.user_id = u.id AND ac.tenant_id = u.tenant_id
                 WHERE u.id = x.target_id AND u.tenant_id = p_tenant)
             WHEN 'group' THEN
               coalesce((SELECT g.name FROM dms_permission_groups g WHERE g.id = x.target_id AND g.tenant_id = p_tenant), x.detail ->> 'name')
             WHEN 'branch' THEN
               (SELECT b.name FROM branches b WHERE b.id = x.target_id AND b.tenant_id = p_tenant)
             WHEN 'permission_request' THEN
               (SELECT 'Nhóm ' || g.name || coalesce(' · ' || (SELECT ad_user_label(u.full_name, ac.email, u.external_ref) FROM users u
                                                               LEFT JOIN auth_credentials ac ON ac.user_id = u.id AND ac.tenant_id = u.tenant_id
                                                              WHERE u.id = r.user_id AND u.tenant_id = p_tenant), '')
                  FROM dms_permission_requests r JOIN dms_permission_groups g ON g.id = r.group_id AND g.tenant_id = r.tenant_id
                 WHERE r.id = x.target_id AND r.tenant_id = p_tenant)
             WHEN 'legacy_batch' THEN
               (SELECT l.label FROM dms_legacy_batches l WHERE l.id = x.target_id AND l.tenant_id = p_tenant)
             WHEN 'legacy_file' THEN
               (SELECT f.file_name FROM dms_legacy_files f WHERE f.id = x.target_id AND f.tenant_id = p_tenant)
             ELSE NULL
           END
      FROM paged x
     ORDER BY x.at DESC, x.id DESC;
END $$;
