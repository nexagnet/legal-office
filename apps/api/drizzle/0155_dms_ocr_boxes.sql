-- Khung từng chữ của kết quả OCR, để bấm một kết quả tìm kiếm thì mở đúng trang và tô sáng đúng chữ.
-- Chỉ THÊM bảng và hàm mới; không sửa bảng dms_ocr_results, dms_legacy_ocr hay dms_legacy_files (bảng bất biến giữ nguyên).
-- Mỗi dòng = một trang của một kết quả OCR. words: mỗi chữ một dòng "x y w h chữ", toạ độ nguyên 0..10000 (tỷ lệ trang).
-- Kết quả OCR có từ trước migration này không có dòng ở đây: giao diện vẫn mở được tệp, chỉ không tô sáng cho tới khi OCR lại.

CREATE TABLE dms_ocr_boxes (
  tenant_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('case', 'legacy')),
  ocr_id uuid NOT NULL,
  page integer NOT NULL CHECK (page >= 1),
  words text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, kind, ocr_id, page),
  CONSTRAINT dms_ocr_boxes_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants (id)
);
ALTER TABLE dms_ocr_boxes ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON dms_ocr_boxes
  USING (tenant_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id::text = current_setting('app.tenant_id', true));

-- Worker OCR ghi khung sau khi dms_ocr_complete / dms_legacy_ocr_complete. Ghi đè lần OCR trước của cùng kết quả (OCR lại).
-- p_pages: [{"page": 1, "words": "..."}], tối đa 300 trang. Trả số trang đã ghi (0 nếu kết quả OCR chưa xong hoặc không thuộc tenant).
CREATE FUNCTION dms_ocr_boxes_put(p_tenant uuid, p_kind text, p_ocr uuid, p_pages jsonb)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE ok boolean; n integer;
BEGIN
  IF p_kind = 'case' THEN
    SELECT EXISTS (SELECT 1 FROM dms_ocr_results r WHERE r.id = p_ocr AND r.tenant_id = p_tenant AND r.status = 'DONE') INTO ok;
  ELSIF p_kind = 'legacy' THEN
    SELECT EXISTS (SELECT 1 FROM dms_legacy_ocr r WHERE r.id = p_ocr AND r.tenant_id = p_tenant AND r.status = 'DONE') INTO ok;
  ELSE
    RETURN 0;
  END IF;
  IF NOT ok OR jsonb_typeof(p_pages) IS DISTINCT FROM 'array' OR jsonb_array_length(p_pages) > 300 THEN RETURN 0; END IF;
  DELETE FROM dms_ocr_boxes WHERE tenant_id = p_tenant AND kind = p_kind AND ocr_id = p_ocr;
  INSERT INTO dms_ocr_boxes (tenant_id, kind, ocr_id, page, words)
  SELECT p_tenant, p_kind, p_ocr, (e ->> 'page')::integer, e ->> 'words'
  FROM jsonb_array_elements(p_pages) e
  WHERE (e ->> 'page') ~ '^[0-9]{1,4}$' AND (e ->> 'page')::integer >= 1 AND coalesce(e ->> 'words', '') <> ''
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- Đọc khung của một tệp để tô sáng. Cùng quy tắc quyền với việc mở tệp:
--   'case'   : p_file = dms_document_files.id, người gọi xem được hồ sơ và có quyền tải; lấy phiên bản mới nhất.
--   'legacy' : p_file = dms_legacy_files.id, cần dms.legacy.read ở văn phòng của tệp.
-- Không có quyền, không có tệp hoặc chưa có khung: trả 0 dòng (người gọi không phân biệt được các trường hợp này).
CREATE FUNCTION dms_ocr_boxes_get(p_tenant uuid, p_actor uuid, p_kind text, p_file uuid)
RETURNS TABLE (page integer, words text) LANGUAGE plpgsql AS $$
DECLARE f dms_document_files; d dms_documents; c dms_case_files; lf dms_legacy_files; ocr uuid;
BEGIN
  IF p_kind = 'case' THEN
    SELECT * INTO f FROM dms_document_files WHERE dms_document_files.id = p_file AND tenant_id = p_tenant AND deleted_at IS NULL;
    IF FOUND THEN SELECT * INTO d FROM dms_documents WHERE dms_documents.id = f.document_id AND tenant_id = p_tenant; END IF;
    IF FOUND THEN SELECT * INTO c FROM dms_case_files WHERE dms_case_files.id = d.case_id AND tenant_id = p_tenant; END IF;
    IF NOT FOUND OR d.status = 'CANCELLED'
       OR NOT dms_case_visible(p_tenant, p_actor, c.office_id, c.domain, c.status, c.created_by)
       OR dms_authorize(p_tenant, p_actor, c.office_id, c.domain, 'download', c.created_by) IS NOT NULL THEN
      RETURN;
    END IF;
    SELECT r.id INTO ocr
    FROM dms_document_versions v JOIN dms_ocr_results r ON r.version_id = v.id AND r.tenant_id = v.tenant_id AND r.status = 'DONE'
    WHERE v.tenant_id = p_tenant AND v.file_id = p_file
    ORDER BY v.version DESC LIMIT 1;
  ELSIF p_kind = 'legacy' THEN
    SELECT * INTO lf FROM dms_legacy_files WHERE dms_legacy_files.id = p_file AND tenant_id = p_tenant;
    IF NOT FOUND OR NOT dms_has_permission(p_tenant, p_actor, lf.office_id, 'dms.legacy.read') THEN RETURN; END IF;
    SELECT r.id INTO ocr FROM dms_legacy_ocr r
    WHERE r.tenant_id = p_tenant AND r.office_id = lf.office_id AND r.sha256 = lf.sha256 AND r.status = 'DONE';
  ELSE
    RETURN;
  END IF;
  IF ocr IS NULL THEN RETURN; END IF;
  RETURN QUERY
    SELECT b.page, b.words FROM dms_ocr_boxes b
    WHERE b.tenant_id = p_tenant AND b.kind = p_kind AND b.ocr_id = ocr ORDER BY b.page;
END $$;
