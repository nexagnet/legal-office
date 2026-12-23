-- Màn "Lịch sử hồ sơ" và "Nhật ký thư" cần mã người để hiện đúng avatar. Chỉ thêm MỘT cột ra ở cuối mỗi hàm đọc;
-- điều kiện xem và dữ liệu không đổi. Đổi kiểu trả về nên phải DROP rồi CREATE (thân hàm lấy nguyên bản đang chạy).
-- Số 0173, 0174 do việc khác giữ.
DROP FUNCTION dms_case_revision_list(uuid, uuid, uuid);
CREATE FUNCTION dms_case_revision_list(p_tenant uuid, p_actor uuid, p_case uuid)
 RETURNS TABLE(rev integer, title text, attributes jsonb, created_at timestamp with time zone, created_by_name text, reason text, created_by uuid)
 LANGUAGE sql
 STABLE
AS $function$
  WITH c AS (
    SELECT f.* FROM dms_case_files f
     WHERE f.tenant_id = p_tenant AND f.id = p_case
       AND dms_case_visible(p_tenant, p_actor, f.office_id, f.domain, f.status, f.created_by, f.branch_id, f.id)
  )
  SELECT 0, c.title, c.attributes, coalesce(c.recorded_at, c.created_at),
         coalesce(u.full_name, nullif(split_part(u.external_ref, '@', 1), '')),
         'Bản gốc khi ghi sổ'::text, c.created_by
    FROM c LEFT JOIN users u ON u.id = c.created_by AND u.tenant_id = c.tenant_id
  UNION ALL
  SELECT r.rev, r.title, r.attributes, r.created_at,
         coalesce(u.full_name, nullif(split_part(u.external_ref, '@', 1), '')),
         coalesce(a.reason, r.reason), r.created_by
    FROM dms_case_revisions r
    JOIN c ON c.id = r.case_id AND c.tenant_id = r.tenant_id
    LEFT JOIN dms_amendment_requests a ON a.id = r.amendment_id AND a.tenant_id = r.tenant_id
    LEFT JOIN users u ON u.id = r.created_by AND u.tenant_id = r.tenant_id
   WHERE r.tenant_id = p_tenant
  ORDER BY 1;
$function$;

DROP FUNCTION of_search_mail_log(uuid, uuid, uuid, text, integer);
CREATE FUNCTION of_search_mail_log(p_tenant uuid, p_actor uuid, p_office uuid, p_status text, p_limit integer)
 RETURNS TABLE(id uuid, created_at timestamp with time zone, sent_at timestamp with time zone, status text, mail_class text, kind text, subject text, attempts integer, last_error text, user_label text, other_address boolean, user_id uuid)
 LANGUAGE plpgsql
 STABLE
AS $function$
BEGIN
  IF NOT dms_has_permission(p_tenant, p_actor, p_office, 'dms.permission.approve') THEN RETURN; END IF;
  RETURN QUERY
    SELECT o.id, o.created_at, o.sent_at, o.status, o.mail_class, o.kind, o.subject, o.attempts, o.last_error,
           coalesce(dms_user_label(p_tenant, o.user_id), '(không rõ)'), o.to_email IS NOT NULL, o.user_id
      FROM mail_outbox o
     WHERE o.tenant_id = p_tenant AND (p_status IS NULL OR o.status = p_status)
       AND EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = p_tenant AND m.office_id = p_office AND m.user_id = o.user_id)
     ORDER BY o.created_at DESC, o.id
     LIMIT least(greatest(coalesce(p_limit, 100), 1), 500);
END $function$;
