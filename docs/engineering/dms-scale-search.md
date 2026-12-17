# Tìm kiếm và lọc DMS ở quy mô 200GB

Khách sẽ nhập khoảng 200GB tài liệu cũ. Tài liệu này ghi lại cách tìm kiếm và lọc danh sách được thiết kế để vẫn nhanh ở quy mô đó, cách đo, và những điều cần biết khi vận hành. Mã nguồn: migration `apps/api/drizzle/0098_dms_scale_search.sql`, `apps/api/src/dms/dms-browse.controller.ts`, công cụ đo `apps/api/bench/dms-scale/`.

## Vấn đề trước đây

- Danh sách hồ sơ chỉ tải tối đa 200 dòng từ API rồi web lọc và tìm trong 200 dòng đó. Hồ sơ thứ 201 trở đi không bao giờ hiện ra, ô tìm kiếm chỉ tìm trong 200 dòng.
- Quyền xem (`dms_case_visible`) chạy từng dòng, mỗi lần gọi nhiều truy vấn con vào bảng quyền.
- Facet (Người tạo, Loại tài liệu, Đơn vị) tải về 2000 dòng rồi web lọc.
- Tìm nội dung scan tính `to_tsvector` lại cho từng dòng khớp, nối 5 bảng, kiểm tra quyền từng dòng.

## Thiết kế

1. **Bảng chỉ mục hồ sơ `dms_case_index`**: một dòng cho mỗi hồ sơ gom sẵn miền, trạng thái, chi nhánh, người tạo, năm ghi sổ, số tài liệu, số scan, loại tài liệu, số yêu cầu sửa đổi chờ duyệt và `search_text` đã bỏ dấu (tiêu đề, thuộc tính hồ sơ, tiêu đề và thuộc tính tài liệu). Trigger trên `dms_case_files`, `dms_documents`, `dms_document_files`, `dms_amendment_requests` giữ đồng bộ. Các bảng gốc không đổi, vẫn chỉ ghi thêm.
2. **Quyền xem tính một lần cho mỗi truy vấn** (`dms_visible_scope`) rồi lọc bằng cột. Ngữ nghĩa giữ nguyên như `dms_case_visible`: hồ sơ đã ghi sổ cần quyền đọc miền (all, hoặc own khi là người tạo), hồ sơ nháp chỉ người tạo, và phạm vi chi nhánh (hồ sơ không có chi nhánh chỉ Admin thấy khi văn phòng có chi nhánh). Test `dms-scale.itest.ts` đối chiếu từng tổ hợp vai, miền, trạng thái với `dms_list_cases`.
3. **Tìm chữ**: `dms_fold()` bỏ dấu tiếng Việt (IMMUTABLE, không cần extension `unaccent`), khớp chuỗi con trên `search_text` với chỉ mục trigram `pg_trgm` (số hiệu, tên đương sự, nội dung trích). Mọi từ phải có mặt. Từ khoá chỉ nhận `[a-z0-9/.-]` nên không chèn được ký tự đại diện.
4. **Phân trang keyset** theo `(ngày ghi sổ hoặc tạo, id)` bằng con trỏ do DB cấp (giữ micro giây); vẫn hỗ trợ `offset` cho thanh số trang. Tổng số đếm tối đa 10001 (hiển thị "10.000+").
5. **Facet có đếm** (`dms_case_facet_counts`): mỗi nhóm (người tạo, chi nhánh, loại tài liệu, tình trạng scan, năm) đếm theo mọi bộ lọc đang chọn trừ chính nhóm đó, nên người dùng thấy đổi sang giá trị khác sẽ ra bao nhiêu hồ sơ.
6. **Tìm nội dung scan (OCR)**: bảng phụ `dms_ocr_search_index` giữ `tsvector` lưu sẵn, `case_id`, `file_id`, cờ `is_current` (bỏ phiên bản cũ của tệp). Ba chiến lược theo độ phổ biến của từ khoá: từ phổ biến duyệt hồ sơ từ mới đến cũ và dừng khi đủ trang; từ hiếm lấy qua GIN rồi xếp theo `ts_rank`; vùng giữa lấy qua GIN xếp theo ngày mới nhất.
7. **Bộ lọc đã lưu** (`dms_saved_filters`): của riêng từng người, theo miền, tối đa 30, ghi đè theo tên.

## Điểm bảo mật cần biết: SECURITY DEFINER

Các toán tử tìm chữ (`@@` trên tsvector, `LIKE` trên trigram, `@>` trên mảng) không "leakproof". Với vai ứng dụng chịu RLS, PostgreSQL từ chối dùng chỉ mục GIN cho chúng: đo thực tế tìm nội dung hiếm từ 70ms thành 3,3 giây. Vì vậy ba hàm đọc nặng (`dms_search_cases`, `dms_case_facet_counts`, `dms_search_content`) là `SECURITY DEFINER` với `search_path = public, pg_temp`, và chỉ hai bảng chỉ mục mới (`dms_case_index`, `dms_ocr_search_index`) bật RLS nhưng không FORCE (chủ bảng được miễn). Các bảng cũ không đổi.

Hàm tự bảo đảm an toàn, không dựa vào RLS:
- từ chối nếu `p_tenant` khác `app.tenant_id` của phiên;
- mọi truy vấn đều có điều kiện `tenant_id`;
- phạm vi chi nhánh và quyền xem áp bằng điều kiện SQL từ `dms_visible_scope` (không phải RLS);
- vai ứng dụng truy cập trực tiếp hai bảng chỉ mục vẫn bị RLS chặn như mọi bảng khác.

Test chứng minh: facet và tìm OCR không lộ hồ sơ chi nhánh khác, hồ sơ chưa gắn chi nhánh (chỉ Admin), người bị khoá, người không quyền; tenant không khớp bị từ chối.

## API

- `GET /dms/case-search`: bộ lọc `domain, status, q, year, from, to, branch, creator, kind, scan (missing|complete|empty), pending`, sắp xếp `sort=newest|oldest`, `cursor`, `limit` (tối đa 200), `offset`, `total`. Trả `rows`, `nextCursor`, `total`, `totalCapped`. Gợi ý khi gõ (typeahead) dùng chính endpoint này với `limit=8&total=false`.
- `GET /dms/case-facet-counts`: cùng bộ lọc, trả `creator, branch, kind, scan, year` mỗi nhóm có `{value, label, n}`.
- `GET /dms/book-rows-for-cases`: dòng sổ (STT + ô) của đúng các hồ sơ đang hiện trên một trang (tối đa 200), cùng luật hiển thị và giá trị hiện hành như xuất sổ.
- `GET /dms/search`: tìm nội dung scan, thêm `year, branch, creator, kind, offset`.
- `GET/POST /dms/saved-filters`, `DELETE /dms/saved-filters/:id`.

## Giá trị hiện hành

Chỉ mục tìm chữ và dữ liệu trả về dùng giá trị HIỆN HÀNH (bản sửa đổi đã duyệt mới nhất, `dms_case_effective` / `dms_doc_effective_attrs`), đúng như danh sách và sổ đang hiển thị. Trigger trên `dms_case_revisions` và `dms_document_revisions` dựng lại dòng chỉ mục khi có sửa đổi được duyệt, nên tìm theo giá trị cũ không còn ra hồ sơ đó.

## Trang danh sách web

`apps/web/app/dms/[domain]/page.tsx` không còn tải 200 hồ sơ rồi lọc. Mỗi lần mở trang: một lần `case-search` (10 dòng, offset), một lần `case-facet-counts` cho ba ô lọc (Loại tài liệu, Người tạo, Đơn vị, mỗi lựa chọn kèm số hồ sơ), bốn lần đếm cho các chip (Chính thức, Chờ duyệt sửa đổi, Thiếu scan, Đủ scan), và một lần `book-rows-for-cases` cho dòng sổ của 10 hồ sơ đang hiện. Thanh trang gọn (đầu, cuối, hai trang mỗi bên); vượt 10.000 hồ sơ hiện "10.000+" và yêu cầu thu hẹp bộ lọc.

## Mục tiêu và kết quả đo

Mục tiêu: p95 dưới 500ms cho mọi thao tác tìm và lọc ở quy mô đầy đủ, với cả ba vai (Admin, Văn thư theo chi nhánh, Thừa hành viên chỉ xem hồ sơ của mình).

Bộ dữ liệu giả (không có dữ liệu khách): 150.000 hồ sơ, 300.000 tài liệu, 900.000 tệp và phiên bản, 742.000 trang OCR, 8 chi nhánh, 60 người dùng, 7 miền, trải 2018 đến 2026. Cơ sở dữ liệu khoảng 2,7GB. Máy 4 CPU, PostgreSQL 16, đo bằng vai không phải superuser để RLS có hiệu lực. File kết quả thô: `apps/api/bench/dms-scale/results-baseline.txt` và `results-optimized.txt`.

| Thao tác (Admin) | Trước (p95) | Sau (p95) |
|---|---|---|
| Danh sách chính thức một miền (200 dòng trước, 50 dòng sau) | 14,8 giây | 11 ms |
| Danh sách mọi miền, không lọc | bị ngắt sau 20 giây | 119 ms |
| Trang sâu (offset 100.000 trước, keyset giữa chừng sau) | 17,3 giây | 25 ms |
| Lọc người tạo + loại tài liệu | không có (web lọc tại chỗ trên 200 dòng) | 18 ms |
| Lọc chi nhánh, nháp, thiếu scan | không có | 10 đến 26 ms |
| Tìm tên đương sự trong một miền | không có (chỉ 200 dòng) | 70 ms |
| Tìm số hiệu, mọi miền | không có | 87 ms |
| Facet người tạo, chi nhánh, loại tài liệu (một miền) | 16,2 giây (2000 dòng thô) | 73 ms |
| Facet mọi miền, không lọc | không đo được (quá 20 giây) | 208 ms |
| Tìm nội dung scan, từ phổ biến | quá 20 giây (bị ngắt) | 85 ms |
| Tìm nội dung scan, từ hiếm | quá 20 giây (bị ngắt) | 97 ms |

Toàn bộ 60 kịch bản (3 vai x 20 thao tác) đều có p95 dưới 210 ms, vượt mục tiêu 500 ms. Văn thư và Thừa hành viên (phạm vi hẹp) nhanh bằng hoặc hơn Admin. Phía trước còn thời gian mạng và hiển thị, không tính ở đây.

Lưu ý khi đọc bảng: cột "trước" là các truy vấn mà API đang gọi (`dms_list_cases` 200 dòng, `dms_case_facets`, `dms_ocr_search`); chúng không có lọc theo người tạo, loại tài liệu hay tìm chữ phía DB nên các dòng đó là "không có".

## Vận hành

- **Triển khai trước khi nhập 200GB.** Lần đầu một tenant gọi tìm kiếm, `dms_index_ensure` nạp chỉ mục cho dữ liệu có sẵn. Với dữ liệu nhỏ (hiện tại) việc này tức thì. Với 150.000 hồ sơ và 742.000 trang OCR mất khoảng 4 phút, nên không nên để lần nạp đầu rơi vào một request: cứ để migration lên trước, sau đó trigger tự giữ chỉ mục theo từng lần nhập.
- Công cụ nhập 200GB sẽ chậm thêm do trigger (ước tính dưới 1ms cho mỗi hàng ghi, so với thời gian tải 200GB là không đáng kể).
- `pg_trgm` là extension "trusted" nên tài khoản chủ DB thường tạo được. Nếu host không cho, migration vẫn chạy, chỉ thiếu chỉ mục trigram: tìm chữ trên hồ sơ quét tuần tự bảng chỉ mục (vài trăm ms ở 150.000 hồ sơ).
- Hồ sơ bị huỷ hoặc tài liệu bị huỷ được xử lý qua trigger như mọi thay đổi khác.
- Tái tạo dữ liệu đo: `psql -v cases=150000 -d <db cách ly> -f apps/api/bench/dms-scale/generate.sql`, `setup-role.sql`, rồi `node bench.mjs scenarios.optimized.mjs`. Không bao giờ chạy trên dev hay prod.

## Gợi ý khi gõ, bộ lọc đã lưu, lọc ở trang tìm nội dung scan

- Ô tìm hồ sơ (`DmsCaseSuggest`) gợi ý tối đa 8 hồ sơ sau khi ngừng gõ 0,2 giây (từ 2 ký tự), dùng `case-search` với `total=false`. Chọn gợi ý mở thẳng hồ sơ; Enter khi chưa chọn gửi biểu mẫu tìm như cũ. Lỗi gợi ý không chặn việc tìm.
- Nút "Bộ lọc đã lưu" (`DmsSavedFilters`): lưu cách lọc hiện tại (chip, năm đã chọn, từ khoá, người tạo, loại tài liệu, đơn vị) với một tên, mở lại bằng một cú bấm, xoá được; tối đa 30 mỗi miền, riêng từng người.
- Trang `/dms/tim-kiem` thêm lọc nghiệp vụ, năm ghi sổ, loại tài liệu, người tạo, đơn vị (kèm số hồ sơ) và phân trang Trước/Sau, tối đa 220 kết quả (thu hẹp bằng bộ lọc nếu cần thêm).

## Bộ lọc danh sách 4 nghiệp vụ (migration 0119, 05/11/2026)

Căn cứ: tài liệu quyết định "Phương án bộ lọc hồ sơ cho 4 nghiệp vụ" (Phương án B) và Figma DMS v2 trang "01 · Vi bằng" (511:450, 512:469, 512:759). Chỉ áp cho màn danh sách, không đụng phần xuất sổ S-0x.

- **Tiêu chí mới**: Thừa hành viên (chọn nhiều), Việc còn dở, Đã trả kết quả, cùng mốc nhanh của ô Thời gian (Hôm nay, Tuần này từ thứ Hai, Tháng này, Tháng trước, Quý này, Năm nay; tính theo giờ Việt Nam).
- **DB**: `dms_case_index` có thêm cột `thv_user_id`, `returned`, `open_flag` (chỉ mục `dms_ci_thv_idx`, `dms_ci_open_idx` một phần). `open_flag` dùng CÙNG luật với thẻ số `dms_domain_pending_counts` (Tống đạt: còn giấy tờ chưa có `ngay_tong_dat`; Xác minh: chưa có `ket_qua_xac_minh`; Tổ chức: chưa có tài liệu loại N-08; nghiệp vụ khác luôn false), nên thẻ số và bộ lọc không lệch nhau. Tham số mới đi trong một tham số jsonb cuối `p_extra` của `dms_ci_where`, `dms_search_cases`, `dms_case_facet_counts` nên thứ tự tham số cũ không đổi. Tenant đã lập chỉ mục trước migration được dựng lại ở lần tìm kiếm đầu (`dms_index_state.version`).
- **API**: `/dms/case-search` và `/dms/case-facet-counts` nhận `thv` (uuid cách nhau dấu phẩy, tối đa 20), `open`, `returned`; facet trả thêm nhóm `thv`, `open`, `returned`. Bộ lọc chỉ thu hẹp trong phạm vi xem (quyền miền và chi nhánh vẫn do `dms_ci_vis_sql` quyết định).
- **Web**: thanh địa chỉ là nguồn sự thật (`DmsView` trong `apps/web/lib/dms-filter-params.ts`: `thv` lặp lại, `mo`, `tra`, `ky`, `tu`, `den`). Chip, liên kết trang, thẻ số bấm được và bộ lọc đã lưu (nay lưu cả Từ/Đến và mốc nhanh dạng tương đối) đều dựng từ cùng một `DmsView`. Nút Xuất Excel theo bộ lọc (PR sau) sẽ dùng lại đúng chuỗi truy vấn này và `dms_ci_where`.
- **Chưa làm**: chọn nhiều giá trị cho Người tạo, Đơn vị, Loại tài liệu; lọc theo Hình thức tống đạt và Cơ quan giao; xuất Excel.

## Ẩn hồ sơ đã hủy và sắp theo STT (migration 0166, 17/12/2026)

- Danh sách chính thức của 4 nghiệp vụ mặc định **ẩn hồ sơ đã hủy** (có dòng trong `dms_case_voids`) và **sắp theo STT tăng dần** như xuất sổ. Văn thư không đổi (mới ghi sổ trước). Hồ sơ vẫn nằm nguyên trong DB; chỉ là điều kiện lọc.
- DB: `p_extra.hide_void` (boolean) trong `dms_ci_where` nên danh sách, đếm, facet, giá trị cột và xuất Excel dùng chung một luật; `p_extra.order = {"k":"stt","d":"asc|desc"}` trong `dms_search_cases` (hàm `dms_ci_order_sql` dựng ORDER BY, khóa lạ bị bỏ qua, hồ sơ chưa có số xếp cuối). Sắp theo cột chỉ đi với `offset`, không dùng `cursor`.
- API: `/dms/case-search` (và các điểm dùng `filterShape`) nhận `hideVoid=true|false` và `order=stt|-stt`; không có hai tham số này thì hành vi như cũ.
- Web: URL `hv=1` hiện cả hồ sơ đã hủy, `sx=-stt|moi|cu` đổi cách sắp (không có = mặc định); đổi ở phễu của cột STT. Bộ lọc đã lưu từ trước không có khóa mới nên mở ra vẫn ở mặc định. Chip trạng thái (Chính thức/Nháp/Đã hủy) vẫn đếm đủ hồ sơ ghi sổ, không trừ hồ sơ hủy.

## Lọc cột theo giá trị có sẵn (migration 0167, 17/12/2026)

- Ô phễu của mọi cột chữ mở ra danh sách giá trị đang có (kiểu "Lọc theo giá trị" của Google Bảng tính): ô tìm trong danh sách, Chọn tất cả / Bỏ chọn, số hồ sơ từng giá trị, dòng "(Trống)". Số đếm tính trên đúng bộ lọc đang áp của danh sách trừ chính cột đó (năm, hồ sơ hủy, các cột khác), nên khớp với danh sách. Giá trị đã chọn nhưng không còn nằm trong 50 giá trị đầu vẫn hiện ở đầu danh sách để bỏ chọn được.
- DB: bộ lọc cột nhận thêm `nul: true` (kèm ô trống; đi với `in` là hợp OR, đứng một mình chỉ lấy ô trống); `dms_col_values` thêm một dòng `value = ''` là số hồ sơ có ô trống (chỉ khi không gõ tìm chữ). Chỉ vá hai hàm, không đổi dữ liệu chỉ mục.
- Cột có nhiều ô lọc (ví dụ "Số, ngày vi bằng" gồm ô chữ và ô ngày) hiện thành các thẻ để đổi qua lại; thẻ đang có bộ lọc có dấu chấm.

## Lọc cột theo điều kiện và sắp theo cột (migration 0168, 17/12/2026)

- Trong phễu của cột, ngoài danh sách giá trị còn có **điều kiện** như Google Bảng tính. Cột chữ: Chứa, Không chứa, Bằng đúng, Bắt đầu bằng, Kết thúc bằng. Cột ngày: Đúng ngày, Từ ngày, Đến ngày, Trong khoảng, và mốc nhanh (Hôm nay, Tuần này từ thứ Hai, Tháng này, Tháng trước, Năm nay; giờ Việt Nam). Cột số: Bằng, Lớn hơn, Nhỏ hơn, Trong khoảng. "Trống / Không trống" đã có ở danh sách giá trị nên bỏ các ô "Có ghi..." trùng.
- DB: bộ lọc cột nhận thêm `nc` (không chứa), `eq`, `sw`, `ew`, `n` (`gt/lt/ge/le`), `dp` (mốc ngày); hàm `dms_col_cond_sql` dựng điều kiện, so sánh không phân biệt hoa thường và dấu như các ô lọc chữ khác. `dms_ci_order_sql` thêm sắp theo mọi ô sổ: chữ (`khóa`, so không dấu), ngày (`khóa.d`), số (`khóa.n`), thêm `-` đứng trước để giảm dần; ô trống luôn xếp cuối.
- API/URL: `order` nhận các khóa trên (`sx` trên thanh địa chỉ, chỉ nhận khóa của ô có thật trong nghiệp vụ); sắp theo cột chỉ đi với `offset`. Xuất Excel và bộ lọc đã lưu đi theo cùng tham số; bộ lọc đã lưu cũ mở ra như trước.
- Web: nút sắp xếp "A → Z / Z → A", "Cũ → mới", "Nhỏ → lớn" ở đầu phễu; mũi tên cạnh tiêu đề cột đang sắp; chip "Sắp xếp: ..." và chip điều kiện (bấm × để bỏ).
