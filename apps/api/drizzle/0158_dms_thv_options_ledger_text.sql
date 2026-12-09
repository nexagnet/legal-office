-- Ô cột "Thừa hành viên (ghi rõ họ tên, số Thẻ)" của sổ: gợi ý THV cần chữ ghi sổ đúng, "Họ tên, số thẻ N", không phải
-- nhãn đăng nhập "Họ tên (email)". Thêm cột ledger_text vào danh sách gợi ý: họ tên và số Thẻ lấy từ Thẻ THV còn hiệu lực
-- của văn phòng; THV chưa có Thẻ thì chỉ họ tên. Các cột cũ (user_id, office_id, label) giữ nguyên nghĩa.
DROP FUNCTION dms_list_thv_options(uuid, uuid);

CREATE FUNCTION dms_list_thv_options(p_tenant uuid, p_actor uuid)
RETURNS TABLE (user_id uuid, office_id uuid, label text, ledger_text text)
LANGUAGE sql STABLE AS $$
  SELECT x.user_id, x.office_id, x.label, x.ledger_text
  FROM (
    SELECT DISTINCT u.id AS user_id, m.office_id,
           ad_user_label(u.full_name, ac.email, u.external_ref) AS label,
           coalesce(nullif(btrim(k.full_name), ''), nullif(btrim(u.full_name), ''), ad_user_label(u.full_name, ac.email, u.external_ref))
             || CASE WHEN k.card_no IS NULL THEN '' ELSE ', số thẻ ' || btrim(k.card_no) END AS ledger_text
    FROM memberships m
    JOIN users u ON u.id = m.user_id AND u.tenant_id = m.tenant_id
    LEFT JOIN auth_credentials ac ON ac.user_id = u.id AND ac.tenant_id = u.tenant_id
    LEFT JOIN of_thv_cards k ON k.tenant_id = m.tenant_id AND k.office_id = m.office_id AND k.user_id = m.user_id
                            AND k.status = 'ACTIVE' AND (k.effective_to IS NULL OR k.effective_to >= current_date)
    WHERE m.tenant_id = p_tenant
      AND EXISTS (SELECT 1 FROM memberships a WHERE a.tenant_id = p_tenant AND a.user_id = p_actor AND a.office_id = m.office_id)
      AND (m.role = 'THV' OR k.user_id IS NOT NULL)
  ) x
  ORDER BY x.label, x.user_id
$$;
