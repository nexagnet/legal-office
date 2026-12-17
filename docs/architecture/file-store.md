# Kho tệp và tải bản scan cuối

Chủ chọn **Cloudflare R2** làm kho tệp (quyết định 2026-10-13). Nghiệp vụ không biết tệp nằm ở đâu: chỉ dùng cổng `FileStore`
(`apps/api/src/storage/file-store.ts`) với `put`, `get`, `delete` theo khoá đối tượng.

## Cấu hình (biến môi trường, bí mật không bao giờ vào repo)

| `FILE_STORE` | Cần thêm | Dùng cho |
|---|---|---|
| `r2` | `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | Triển khai thật (R2 qua S3 API, endpoint `https://<account>.r2.cloudflarestorage.com`) |
| `local` | `FILE_STORE_DIR` | Dev, test, hoặc máy có ổ đĩa bền |
| (bỏ trống) | — | Các thao tác cần tệp trả **503** `FILE_STORE_NOT_CONFIGURED`, không giả vờ lưu |

Thiếu biến của `r2` thì API **không khởi động** và nêu rõ biến nào thiếu. Bucket R2 phải để **riêng tư**, không bật truy cập công khai.

## Tải bản scan cuối

`POST /vibang/cases/:id/final-scan`, thân yêu cầu là chính tệp, `Content-Type: application/pdf`.

- Máy chủ kiểm tra: đúng content-type, bắt đầu bằng `%PDF-`, không rỗng, tối đa **25 MB** (413 nếu vượt).
- Máy chủ **tự tính** sha256, kích thước và khoá đối tượng `t/<tenant>/vibang/<hồ sơ>/final-scan/<uuid>.pdf`. Client không được chọn khoá.
- Ghi tệp trước, rồi gọi `vibang_add_document` (DB quyết định quyền, đòi đã đóng dấu, ghi audit). Nếu DB từ chối hoặc lỗi,
  tệp vừa ghi bị xoá để không để lại tệp mồ côi.
- Siêu dữ liệu ở `vibang_documents` bất biến (append-only); bản scan cuối khoá hash như đã mô tả ở `legal-evidence.md`.

## Bằng chứng tống đạt (N-02)

`POST /service-of-documents/documents/:id/served`, thân yêu cầu là chính tệp (PDF, JPEG hoặc PNG; tối đa 25 MB).
Cùng cách làm với bản scan cuối: máy chủ kiểm tra chữ ký đầu tệp, tự tính sha256 và khoá `t/<tenant>/td/<văn bản>/evidence/<uuid>.<đuôi>`,
ghi tệp rồi gọi `td_record_attempt(SERVED, ...)`; DB từ chối (không phải THV phụ trách, chưa giao THV, văn bản đã kết thúc) thì xoá tệp.
**Giả định cần xác nhận:** định dạng bằng chứng cho phép (PDF/JPEG/PNG) là lựa chọn kỹ thuật của tôi vì chưa có quy định nghiệp vụ.
Đường cũ `documents/:id/attempts` vẫn nhận `evidenceKey` do client gửi (dùng cho các kết quả không thành công); chỉ `served` đi qua kho tệp.

## Xác minh và thi hành án

Cùng bộ nhận tệp và cùng quy tắc dọn tệp mồ côi (`storage/evidence.ts`, PDF/JPEG/PNG, tối đa 25 MB):

| Đường | Ghi vào | Hàm DB quyết định |
|---|---|---|
| `POST /verification/rounds/:id/source-files?kind&confidentiality&purpose` | `vx_sources` | `vx_add_source` (THV phụ trách, Admin, Trưởng VP) |
| `POST /enforcement-cases/obligations/:id/event-files?kind&note&idempotencyKey` | `th_obligation_events` | `th_record_event` (THV phụ trách, Admin, Trưởng VP) |
| `POST /enforcement-cases/:id/completion-file` | `th_cases.completion_evidence_*` | `th_complete_case` (chỉ Admin, Trưởng VP; mọi nghĩa vụ đã hoàn tất) |

Công văn (module Văn phòng) dùng cùng cơ chế:

| Đường | Ghi vào | Hàm DB quyết định |
|---|---|---|
| `POST /office/correspondence/:id/attachment-files?role` | `of_attachments` (`ATTACHMENT`, `FINAL_DOCUMENT`, `SEND_PROOF`) | `of_corr_attach` |
| `POST /office/correspondence/:id/issuance-file?refNo&issuedOn&sendMethod` | chứng từ gửi đi + ban hành | `of_corr_issue` (Admin/Trưởng VP có quyền ký) |

Màn `/cong-van` dùng `FINAL_DOCUMENT` (bắt buộc trước khi trình duyệt) và chứng từ gửi khi ban hành. Bản cuối chỉ nhận PDF/JPEG/PNG
như mọi chứng cứ khác; nếu chủ cần Word cho bản cuối thì phải thêm kiểm tra tệp riêng.

Mô tả (loại nguồn, mục đích, ghi chú) đi theo query vì thân yêu cầu là chính tệp. Hoàn thành vòng xác minh vẫn dùng
`rounds/:id/completion` (cần đã có ít nhất một nguồn). Ghi lại kết quả với cùng `idempotencyKey` vẫn trả thành công
và không tạo bản ghi mới, nhưng tệp của lần gửi lặp đó bị bỏ lại trong kho (tệp mồ côi nhỏ, chưa có việc dọn định kỳ).

## Nhập hàng loạt tài liệu cũ

Tệp lớn/nhập hàng loạt không đi qua API: xem `legacy-import.md` (liên kết PUT ký sẵn, chỉ kho S3/R2).

## Bucket Lock của R2 (chặn xóa/ghi đè ở tầng kho)

Bucket Lock là cài đặt Cloudflare trên bucket `lo-files`, không phải code của app: mỗi luật có prefix và thời hạn giữ, object trong prefix không xóa/ghi đè được tới khi hết hạn (lệnh xóa/PUT trả 409, kể cả khóa API đủ quyền). R2 tính hạn **từ lúc object được ghi** và không gia hạn riêng từng object, nên không thể "khóa thêm 30 ngày khi xóa mềm".

| Prefix | Luật | Ghi chú |
|---|---|---|
| `t/<tenant>/legacy/` | giữ vô thời hạn (luật `legacy-bf8b912a` cho tenant đầu tiên) | App không có đường xóa nào ở đây; `dms_legacy_files` bất biến. Khóa theo sha256 nên không ghi đè cũng không hại. `prepare` kiểm `head(key)`: tệp đã có đúng kích thước thì trả `UPLOADED` (không cấp liên kết PUT), client gọi thẳng `complete`. |
| `t/<tenant>/dms/` (đề xuất, **chưa bật**) | giữ 30 ngày kể từ lúc tải lên | Cron dọn scan (`scan-purge`) xóa sau xóa mềm + 30 ngày, luôn muộn hơn upload + 30 ngày nên không gặp 409. Việc xóa tệp mồ côi ngay sau khi DB từ chối (`evidence.ts`, vibang) sẽ bị 409 nuốt trong 30 ngày đầu, tệp ở lại như tệp mồ côi. Bảo vệ chỉ trong 30 ngày đầu của mỗi tệp. |

Các prefix còn lại (`th/`, `vx/`, `vb/`, `of/`...) chưa có luật. Thêm luật mới phải kiểm mọi đường `store.delete`/`put` đụng prefix đó (grep `delete(` trong `apps/api/src`).

## Giới hạn đã biết (chưa làm)

- **Chưa có tải xuống/xem tệp**: cần hàm đọc có kiểm tra quyền theo phạm vi ghi trước, không mở đường đọc không có kiểm soát.
- Chỉ nhận PDF. Quét mã độc/kiểm tra sâu cấu trúc PDF chưa có; tệp khác PDF cần review bảo mật tệp riêng.
- Tệp tải lên chưa mã hoá ở tầng ứng dụng (dựa vào mã hoá lưu trữ của R2).
- Chứng cứ cho Tống đạt (N-02), nguồn của vòng Xác minh và kết quả THA sẽ dùng cùng cổng này ở các lát sau.

## Sổ quyết định

- `GET /office/signers?officeId` liệt kê người có quyền ký pháp lý (Admin/Trưởng VP có `legal_signer`) để chọn người ký; chỉ trả cho thành viên Admin, Trưởng VP, Thư ký, Văn thư của văn phòng.
- `POST /office/decision-files` vào sổ một quyết định kèm bản đã ký (PDF/JPEG/PNG ≤25 MB); các trường đi theo query, máy chủ tự tính hash và khoá `t/<tenant>/of/decisions/…`. Từ chối (trùng số, người ký không có quyền…) thì không để lại tệp.

## Vật tư (đọc tồn kho)

`GET /office/stock?officeId` và `GET /office/batches?officeId` đọc tồn và lô còn hàng qua `of_search_stock`/`of_search_batches` (migration 0019). Phạm vi đọc như công văn: Admin/Trưởng VP/Thư ký thấy cả văn phòng, Văn thư/Kế toán thấy chi nhánh được cấp, THV không thấy dòng tồn. Màn hình `/vat-tu` có bảng tồn, thêm vật tư, nhập/xuất FIFO và kiểm kê lô (Admin/Trưởng VP). Menu hiện mục Vật tư thêm cho Văn thư vì DB cho phép nhập/xuất.

## Biểu mẫu TT06 (tải lên và tải về)

- `GET /office/tt06-forms?officeId` liệt kê bản mới nhất mỗi phụ lục (migration 0020, không trả khoá tệp).
- `POST /office/tt06-form-files?officeId&code&title` đăng ký bản mới kèm tệp (Admin/Trưởng VP; PDF/JPEG/PNG ≤25 MB), khoá do máy chủ dựng.
- `GET /office/tt06-forms/:code/file?officeId` tải bản mới nhất: DB kiểm quyền và ghi audit, máy chủ đọc tệp từ kho (khoá phải thuộc tenant) và trả `attachment`. Đây cũng là mẫu để thêm tải/xem cho các tệp chứng cứ khác.
- Định dạng PDF/JPEG/PNG là lựa chọn kỹ thuật của tôi; nếu cần tải DOCX/XLSX thì mở rộng danh sách loại tệp cho riêng biểu mẫu.

## Hộp duyệt

`GET /approvals/pending?officeId` (migration 0021, `of_search_approvals`) liệt kê đề xuất chuyển giao hồ sơ và uỷ quyền xác minh chưa hoàn tất, kèm trạng thái duyệt (OPEN/RETURNED/REJECTED) và lý do gần nhất, trong phạm vi đọc của hồ sơ gốc. Màn hình `/hop-duyet` cho Admin/Trưởng VP trả lại hoặc từ chối đề xuất đang mở, và người đề xuất nộp lại đề xuất bị trả lại; quyền thật do `ap_decide` quyết định. Giả định cần chủ xác nhận: Thư ký chỉ xem, không quyết định.

## Báo cáo tổng hợp

`GET /office/report?officeId&from&to[&branchId]` (migration 0022, `of_search_report`) đếm theo kỳ (ngày tạo, giờ Việt Nam; số Vi bằng theo ngày cấp), mỗi dòng một đơn vị riêng: hồ sơ Vi bằng, số Vi bằng, yêu cầu và văn bản tống đạt, hồ sơ và đợt xác minh, hồ sơ và nghĩa vụ thi hành án; không cộng chéo, không có số tiền, phạm vi đọc như hồ sơ gốc. Màn hình `/bao-cao` có bộ lọc kỳ/chi nhánh và xuất CSV. Chưa làm: sổ S-01/02/04/05/06, N-09/N-10 và XLSX/PDF, vì chờ biểu mẫu chính thức (issue #15). Giả định cần xác nhận: kỳ tính theo ngày tạo chứ chưa theo ngày hoàn tất.

## Quản trị: danh bạ và cấp quyền hai người

Chủ đã chọn (13/10/2026): Admin đề xuất, Trưởng văn phòng duyệt, hai người phải khác nhau.

- `GET /office/members?officeId` (migration 0023, thay bản ở 0024) chỉ Admin đọc: vai, cờ quyền ký pháp lý, chi nhánh được cấp, đã có tài khoản hay chưa, kèm người dùng của tenant chưa có vai nào ở văn phòng; không trả băm mật khẩu.
- `POST /admin/access-requests` (Admin) đề xuất một trong: cấp vai, gỡ vai, bật/tắt quyền ký pháp lý, cấp/thu hồi chi nhánh. `POST .../:id/decision` (Trưởng VP, khác người đề xuất; từ chối cần ghi chú) và `POST .../:id/withdrawal` (người đề xuất). `GET /admin/access-requests?officeId` cho Admin và Trưởng VP.
- Chỉ khi duyệt thay đổi mới áp vào memberships và dms_branch_access (từ migration 0172 chi nhánh chỉ còn một nguồn là dms_branch_access; bảng cũ branch_grants giữ làm lịch sử, không còn được đọc), trong cùng giao dịch, và kiểm tra lại lúc áp. Không gỡ được Admin cuối cùng; quyền ký chỉ cho vai Admin/Trưởng VP; chi nhánh chỉ cho Văn thư/Kế toán. Đề xuất chỉ ghi thêm (không xoá, không sửa nội dung), mọi từ chối đều có audit.
- Giả định cần xác nhận: người duyệt phải có vai Trưởng văn phòng (Admin không tự duyệt kể cả khi đồng thời là Trưởng VP của người khác đề xuất); không có hạn chót tự hết hạn cho đề xuất chờ.
