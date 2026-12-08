-- Danh sách kết quả OCR đã xong nhưng chưa có khung chữ (OCR trước migration 0155), để chạy MỘT LẦN bổ sung khung.
-- Chỉ THÊM hàm đọc; không sửa dms_ocr_results, dms_legacy_ocr, dms_legacy_files hay tệp gốc (bảng bất biến giữ nguyên).
-- Việc ghi khung dùng lại dms_ocr_boxes_put (0155). Duyệt theo khoá id tăng dần (p_after) nên một kết quả không có chữ nào
-- (trang trắng) chỉ bị xét một lần trong mỗi lượt chạy. Chạy lại an toàn: kết quả đã có khung bị bỏ qua.
CREATE FUNCTION dms_ocr_boxes_pending(p_tenant uuid, p_kind text, p_after uuid, p_limit integer)
RETURNS TABLE (ocr_id uuid, object_key text, mime text) LANGUAGE plpgsql AS $$
BEGIN
  IF p_kind = 'case' THEN
    RETURN QUERY
      SELECT r.id, v.object_key, v.mime
      FROM dms_ocr_results r
      JOIN dms_document_versions v ON v.id = r.version_id AND v.tenant_id = r.tenant_id
      WHERE r.tenant_id = p_tenant AND r.status = 'DONE' AND r.id > p_after
        AND NOT EXISTS (SELECT 1 FROM dms_ocr_boxes b WHERE b.tenant_id = r.tenant_id AND b.kind = 'case' AND b.ocr_id = r.id)
      ORDER BY r.id
      LIMIT greatest(1, least(coalesce(p_limit, 50), 200));
  ELSIF p_kind = 'legacy' THEN
    RETURN QUERY
      SELECT r.id, r.object_key, r.mime
      FROM dms_legacy_ocr r
      WHERE r.tenant_id = p_tenant AND r.status = 'DONE' AND r.id > p_after
        AND NOT EXISTS (SELECT 1 FROM dms_ocr_boxes b WHERE b.tenant_id = r.tenant_id AND b.kind = 'legacy' AND b.ocr_id = r.id)
      ORDER BY r.id
      LIMIT greatest(1, least(coalesce(p_limit, 50), 200));
  END IF;
END $$;
