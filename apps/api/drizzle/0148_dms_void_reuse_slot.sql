-- DMS: xóa hồ sơ đã ghi sổ (Vi bằng S-02, Tống đạt S-01, Xác minh THA S-04, Tổ chức THA S-05) và "ghi chèn" vào dòng sổ.
-- Chủ dự án chốt (04/12/2026), áp dụng cả 4 nghiệp vụ:
--   * Xóa hồ sơ MỚI NHẤT của sổ (STT lớn nhất còn hiệu lực): dòng sổ biến mất khỏi sổ, STT và số hồ sơ được cấp lại cho hồ sơ ghi sổ kế tiếp.
--     Không ghi "hủy" vào cột Ghi chú.
--   * Xóa hồ sơ Ở GIỮA sổ: dòng giữ nguyên chỗ và cột Ghi chú hiện "Đã hủy ..." cho đến khi có hồ sơ ghi sổ mới. Hồ sơ ghi sổ kế tiếp
--     được GHI CHÈN vào đúng dòng đó (nhận lại STT và số hồ sơ của dòng hủy; dòng hủy thấp nhất được dùng trước).
--     Chỉ khi chưa có hồ sơ mới để ghi chèn thì dòng mới ghi "hủy" (trường hợp cực đoan).
--   * Dữ liệu vẫn bất biến: hồ sơ đã xóa, dòng sổ cũ, lý do và nhật ký đều giữ nguyên trong cơ sở dữ liệu (không DELETE, không UPDATE).
--     Dòng sổ cũ chỉ bị "thay thế": dòng mới của hồ sơ khác cùng STT có `gen` lớn hơn. Sổ chỉ đọc dòng hiện hành (gen lớn nhất)
--     còn nằm trong phạm vi bộ đếm (dòng của hồ sơ đã xóa phải có stt <= last_value; dòng của hồ sơ chưa xóa luôn hiện).
-- Cách làm:
--   * dms_book_entries.gen: lần cấp thứ mấy của cùng một STT. Ràng buộc duy nhất đổi từ (…, stt) sang (…, stt, gen).
--   * dms_book_counters.last_value nay là "STT cuối còn hiệu lực": xóa hồ sơ mới nhất thì hạ xuống bằng
--     max(STT cuối đã nhập từ sổ giấy, STT lớn nhất của hồ sơ chưa xóa). Cho phép 0 (sổ chưa có dòng nào).
--   * dms_book_allocate: ưu tiên dòng hủy thấp nhất ở giữa sổ, nếu không có thì last_value + 1 (có thể dùng lại STT của dòng vừa gỡ).
--   * Số hồ sơ do dms_case_record tính từ STT nên hồ sơ mới nhận đúng số cũ; chỉ mục duy nhất theo số hồ sơ đổi thành chỉ mục thường
--     (hồ sơ đã xóa giữ số cũ, hồ sơ chưa xóa vẫn duy nhất vì mỗi STT chỉ có một dòng hiện hành).
-- Khóa tư vấn theo (tenant, văn phòng, sổ, năm) cho cả cấp STT lẫn xóa để hai thao tác không chạy đè.

ALTER TABLE dms_book_entries ADD COLUMN gen integer NOT NULL DEFAULT 1 CHECK (gen >= 1);
ALTER TABLE dms_book_entries DROP CONSTRAINT dms_book_entries_stt_uq;
ALTER TABLE dms_book_entries ADD CONSTRAINT dms_book_entries_stt_gen_uq UNIQUE (tenant_id, office_id, book, year, stt, gen);

ALTER TABLE dms_book_counters DROP CONSTRAINT dms_book_counters_last_value_check;
ALTER TABLE dms_book_counters ADD CONSTRAINT dms_book_counters_last_value_check CHECK (last_value >= 0);

DROP INDEX dms_case_files_case_number_uq;
CREATE INDEX dms_case_files_case_number_ix ON dms_case_files (tenant_id, office_id, case_number) WHERE case_number IS NOT NULL;

CREATE FUNCTION dms_book_lock(p_tenant uuid, p_office uuid, p_book text, p_year integer) RETURNS void LANGUAGE sql AS $$
  SELECT pg_advisory_xact_lock(hashtextextended(p_tenant::text || '/' || p_office::text || '/' || p_book || '/' || p_year::text, 0))
$$;

-- STT cuối đã nhập từ sổ giấy (trang "Số hồ sơ"), 0 nếu chưa nhập.
CREATE FUNCTION dms_book_import_base(p_tenant uuid, p_office uuid, p_book text, p_year integer) RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT coalesce(max(n.imported_value), 0)::integer FROM dms_number_imports n
   WHERE n.tenant_id = p_tenant AND n.office_id = p_office AND n.kind = p_book AND n.year = p_year
$$;

-- Dòng sổ hiện hành (không bị thay thế) của hồ sơ đã bị xóa.
CREATE FUNCTION dms_book_entry_voided(p_tenant uuid, p_case uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM dms_case_voids v WHERE v.tenant_id = p_tenant AND v.case_id = p_case)
$$;

-- Hạ "STT cuối" khi các dòng cuối sổ đã bị xóa: dòng đó gỡ khỏi sổ và STT được cấp lại cho hồ sơ kế tiếp. Không bao giờ nâng lên.
CREATE FUNCTION dms_book_counter_trim(p_tenant uuid, p_office uuid, p_book text, p_year integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE top integer;
BEGIN
  SELECT greatest(
           dms_book_import_base(p_tenant, p_office, p_book, p_year),
           coalesce((SELECT max(e.stt) FROM dms_book_entries e
                      WHERE e.tenant_id = p_tenant AND e.office_id = p_office AND e.book = p_book AND e.year = p_year
                        AND NOT dms_book_entry_voided(p_tenant, e.case_id)
                        AND NOT EXISTS (SELECT 1 FROM dms_book_entries x
                                         WHERE x.tenant_id = e.tenant_id AND x.office_id = e.office_id AND x.book = e.book
                                           AND x.year = e.year AND x.stt = e.stt AND x.gen > e.gen)), 0))
    INTO top;
  UPDATE dms_book_counters SET last_value = top
   WHERE tenant_id = p_tenant AND office_id = p_office AND book = p_book AND year = p_year AND last_value > top;
END $$;

-- Cấp STT: dòng hủy thấp nhất ở giữa sổ (ghi chèn) nếu có, nếu không thì STT cuối + 1.
CREATE OR REPLACE FUNCTION dms_book_allocate(p_tenant uuid, p_actor uuid, p_office uuid, p_book text, p_case uuid, p_document uuid)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE y integer := extract(year FROM now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::integer; n integer; g integer;
BEGIN
  PERFORM dms_book_lock(p_tenant, p_office, p_book, y);
  IF p_document IS NULL THEN
    SELECT e.stt, e.gen + 1 INTO n, g FROM dms_book_entries e
     WHERE e.tenant_id = p_tenant AND e.office_id = p_office AND e.book = p_book AND e.year = y AND e.document_id IS NULL
       AND dms_book_entry_voided(p_tenant, e.case_id)
       AND e.stt <= coalesce((SELECT k.last_value FROM dms_book_counters k
                               WHERE k.tenant_id = p_tenant AND k.office_id = p_office AND k.book = p_book AND k.year = y), 0)
       AND NOT EXISTS (SELECT 1 FROM dms_book_entries x
                        WHERE x.tenant_id = e.tenant_id AND x.office_id = e.office_id AND x.book = e.book AND x.year = e.year
                          AND x.stt = e.stt AND x.gen > e.gen)
     ORDER BY e.stt LIMIT 1;
  END IF;
  IF n IS NULL THEN
    INSERT INTO dms_book_counters (tenant_id, office_id, book, year, last_value) VALUES (p_tenant, p_office, p_book, y, 1)
    ON CONFLICT (tenant_id, office_id, book, year) DO UPDATE SET last_value = dms_book_counters.last_value + 1
    RETURNING last_value INTO n;
    g := coalesce((SELECT max(x.gen) FROM dms_book_entries x
                    WHERE x.tenant_id = p_tenant AND x.office_id = p_office AND x.book = p_book AND x.year = y AND x.stt = n), 0) + 1;
  END IF;
  INSERT INTO dms_book_entries (tenant_id, office_id, book, year, stt, gen, case_id, document_id, allocated_by)
  VALUES (p_tenant, p_office, p_book, y, n, g, p_case, p_document, p_actor);
  RETURN n;
END $$;

-- Dòng sổ hiện hành còn nằm trong sổ: không bị hồ sơ khác thay thế (gen lớn hơn cùng STT), và nếu hồ sơ đã bị xóa thì STT phải
-- còn trong phạm vi bộ đếm (dòng hủy ở giữa sổ). Dòng của hồ sơ chưa xóa luôn hiện.
CREATE FUNCTION dms_book_entry_shown(p_tenant uuid, p_office uuid, p_book text, p_year integer, p_stt integer, p_gen integer, p_case uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT NOT EXISTS (SELECT 1 FROM dms_book_entries x
                      WHERE x.tenant_id = p_tenant AND x.office_id = p_office AND x.book = p_book AND x.year = p_year
                        AND x.stt = p_stt AND x.gen > p_gen)
     AND (NOT dms_book_entry_voided(p_tenant, p_case)
          OR p_stt <= coalesce((SELECT k.last_value FROM dms_book_counters k
                                 WHERE k.tenant_id = p_tenant AND k.office_id = p_office AND k.book = p_book AND k.year = p_year), 0))
$$;

-- Dòng sổ để xuất: như trước nhưng chỉ dòng hiện hành còn trong sổ.
CREATE OR REPLACE FUNCTION dms_book_rows(p_tenant uuid, p_actor uuid, p_office uuid, p_book text, p_year integer, p_limit integer, p_offset integer)
RETURNS TABLE (stt integer, case_id uuid, document_id uuid, case_title text, case_attributes jsonb,
               doc_kind text, doc_title text, doc_attributes jsonb, recorded_at timestamptz)
LANGUAGE plpgsql AS $$
BEGIN
  IF p_book IS NULL OR p_book NOT IN ('S-01', 'S-02', 'S-04', 'S-05', 'VT-DEN', 'VT-DI', 'VT-NB') THEN
    PERFORM vibang_audit(p_tenant, p_actor, 'dms.book.export', false, 'INVALID_INPUT', p_office, NULL, p_book);
    RETURN;
  END IF;
  PERFORM vibang_audit(p_tenant, p_actor, 'dms.book.export', true, 'ALLOWED', p_office, NULL, p_book || '/' || coalesce(p_year::text, ''));
  RETURN QUERY
    SELECT e.stt, e.case_id, e.document_id, (dms_case_effective(c.tenant_id, c.id)).title, (dms_case_effective(c.tenant_id, c.id)).attributes, d.kind, d.title, dms_doc_effective_attrs(d.tenant_id, d.id), c.recorded_at
    FROM dms_book_entries e
    JOIN dms_case_files c ON c.id = e.case_id AND c.tenant_id = e.tenant_id
    LEFT JOIN dms_documents d ON d.id = e.document_id AND d.tenant_id = e.tenant_id
    WHERE e.tenant_id = p_tenant AND e.office_id = p_office AND e.book = p_book AND e.year = p_year
      AND dms_book_entry_shown(e.tenant_id, e.office_id, e.book, e.year, e.stt, e.gen, e.case_id)
      AND dms_case_visible(p_tenant, p_actor, c.office_id, c.domain, c.status, c.created_by, c.branch_id)
    ORDER BY e.stt
    LIMIT greatest(1, least(coalesce(p_limit, 500), 2000)) OFFSET greatest(0, coalesce(p_offset, 0));
END $$;

CREATE OR REPLACE FUNCTION dms_book_rows_for_cases(p_tenant uuid, p_actor uuid, p_office uuid, p_book text, p_cases uuid[])
RETURNS TABLE (stt integer, case_id uuid, document_id uuid, case_title text, case_attributes jsonb,
               doc_kind text, doc_title text, doc_attributes jsonb, recorded_at timestamptz)
LANGUAGE sql STABLE AS $$
  SELECT e.stt, e.case_id, e.document_id, (dms_case_effective(c.tenant_id, c.id)).title, (dms_case_effective(c.tenant_id, c.id)).attributes,
         d.kind, d.title, dms_doc_effective_attrs(d.tenant_id, d.id), c.recorded_at
  FROM dms_book_entries e
  JOIN dms_case_files c ON c.id = e.case_id AND c.tenant_id = e.tenant_id
  LEFT JOIN dms_documents d ON d.id = e.document_id AND d.tenant_id = e.tenant_id
  WHERE e.tenant_id = p_tenant AND e.office_id = p_office AND e.book = p_book
    AND e.case_id = ANY (p_cases[1:200])
    AND dms_book_entry_shown(e.tenant_id, e.office_id, e.book, e.year, e.stt, e.gen, e.case_id)
    AND dms_case_visible(p_tenant, p_actor, c.office_id, c.domain, c.status, c.created_by, c.branch_id)
  ORDER BY e.stt, d.created_at
$$;

-- Vị trí của hồ sơ trong sổ để giao diện báo trước hậu quả và giải thích sau khi xóa:
--   newest   : hồ sơ chưa xóa, dòng cuối sổ  -> xóa thì gỡ dòng khỏi sổ, STT dùng lại
--   middle   : hồ sơ chưa xóa, dòng ở giữa sổ -> xóa thì dòng ghi "hủy" cho đến khi có hồ sơ mới ghi chèn
--   noted    : đã xóa, dòng còn trong sổ với chữ "hủy" (chờ hồ sơ mới ghi chèn)
--   removed  : đã xóa, dòng đã gỡ khỏi sổ
--   replaced : đã xóa, STT đã được hồ sơ khác ghi chèn
-- NULL: không có dòng sổ hoặc không được xem hồ sơ.
CREATE FUNCTION dms_case_book_slot(p_tenant uuid, p_actor uuid, p_case uuid) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE
           WHEN dms_book_entry_voided(p_tenant, p_case) THEN
             CASE WHEN EXISTS (SELECT 1 FROM dms_book_entries x
                                WHERE x.tenant_id = e.tenant_id AND x.office_id = e.office_id AND x.book = e.book AND x.year = e.year
                                  AND x.stt = e.stt AND x.gen > e.gen) THEN 'replaced'
                  WHEN dms_book_entry_shown(e.tenant_id, e.office_id, e.book, e.year, e.stt, e.gen, e.case_id) THEN 'noted'
                  ELSE 'removed' END
           WHEN e.stt >= coalesce((SELECT k.last_value FROM dms_book_counters k
                                    WHERE k.tenant_id = e.tenant_id AND k.office_id = e.office_id AND k.book = e.book AND k.year = e.year), 0)
             THEN 'newest'
           ELSE 'middle'
         END
    FROM dms_book_entries e
    JOIN dms_case_files c ON c.id = e.case_id AND c.tenant_id = e.tenant_id
   WHERE e.tenant_id = p_tenant AND e.case_id = p_case
     AND dms_case_visible(p_tenant, p_actor, c.office_id, c.domain, c.status, c.created_by, c.branch_id)
   ORDER BY e.stt DESC, e.gen DESC LIMIT 1
$$;

-- Xóa hồ sơ: như 0140, thêm hạ "STT cuối" khi hồ sơ là dòng cuối sổ.
CREATE OR REPLACE FUNCTION dms_case_void(p_tenant uuid, p_actor uuid, p_case uuid, p_reason text)
RETURNS vibang_op LANGUAGE plpgsql AS $$
DECLARE c dms_case_files; slot text; e record;
BEGIN
  SELECT * INTO c FROM dms_case_files WHERE id = p_case AND tenant_id = p_tenant FOR UPDATE;
  IF NOT FOUND OR NOT dms_case_visible(p_tenant, p_actor, c.office_id, c.domain, c.status, c.created_by, c.branch_id) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.case.void', false, 'CASE_NOT_FOUND', NULL, NULL, NULL);
  END IF;
  IF NOT dms_has_permission(p_tenant, p_actor, c.office_id, 'dms.permission.approve') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.case.void', false, 'ADMIN_ONLY', c.office_id, NULL, p_case::text);
  END IF;
  IF c.domain NOT IN ('vibang', 'tongdat', 'xacminh', 'tochuc') THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.case.void', false, 'INVALID_DOMAIN', c.office_id, NULL, p_case::text);
  END IF;
  IF c.status <> 'RECORDED' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.case.void', false, 'CASE_NOT_RECORDED', c.office_id, NULL, p_case::text);
  END IF;
  IF EXISTS (SELECT 1 FROM dms_case_voids v WHERE v.tenant_id = p_tenant AND v.case_id = p_case) THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.case.void', false, 'CASE_VOIDED', c.office_id, NULL, p_case::text);
  END IF;
  IF btrim(coalesce(p_reason, '')) = '' THEN
    RETURN vibang_audit(p_tenant, p_actor, 'dms.case.void', false, 'REASON_REQUIRED', c.office_id, NULL, p_case::text);
  END IF;
  FOR e IN SELECT DISTINCT book, year FROM dms_book_entries WHERE tenant_id = p_tenant AND case_id = p_case ORDER BY book, year LOOP
    PERFORM dms_book_lock(p_tenant, c.office_id, e.book, e.year);
  END LOOP;
  slot := dms_case_book_slot(p_tenant, p_actor, p_case);
  INSERT INTO dms_case_voids (tenant_id, case_id, voided_by, reason) VALUES (p_tenant, p_case, p_actor, btrim(p_reason));
  FOR e IN SELECT DISTINCT book, year FROM dms_book_entries WHERE tenant_id = p_tenant AND case_id = p_case ORDER BY book, year LOOP
    PERFORM dms_book_counter_trim(p_tenant, c.office_id, e.book, e.year);
  END LOOP;
  PERFORM dms_audit_rec(p_tenant, c.office_id, p_actor, 'dms.case.void', 'case', p_case,
                        jsonb_build_object('domain', c.domain, 'book_slot', slot, 'case_number', c.case_number));
  RETURN vibang_audit(p_tenant, p_actor, 'dms.case.void', true, 'CASE_VOIDED_SET', c.office_id, NULL, p_case::text);
END $$;

-- Hồ sơ đã xóa trước migration này: dòng cuối sổ nay gỡ khỏi sổ (cùng luật), dòng ở giữa chờ hồ sơ mới ghi chèn.
DO $$
DECLARE k record;
BEGIN
  FOR k IN SELECT tenant_id, office_id, book, year FROM dms_book_counters ORDER BY tenant_id, office_id, book, year LOOP
    PERFORM dms_book_counter_trim(k.tenant_id, k.office_id, k.book, k.year);
  END LOOP;
END $$;
