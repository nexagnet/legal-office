/** Mã kết quả của API → câu tiếng Việt cho người dùng. Mã lạ giữ nguyên để dễ báo lỗi. */
const MESSAGES: Record<string, string> = {
  ROLE_LACKS_PERMISSION: 'Vai trò của bạn không được thực hiện thao tác này.',
  BRANCH_NOT_GRANTED: 'Bạn chưa được cấp quyền ở chi nhánh này.',
  NOT_ASSIGNED_HANDLER: 'Bạn không phải người phụ trách hồ sơ này.',
  ADMIN_ONLY: 'Chỉ Admin được thực hiện thao tác này.',
  ALREADY_DELETED: 'File scan này đã được xóa trước đó.',
  NOT_A_SCAN: 'Chỉ file scan mới xóa được.',
  RETENTION_EXPIRED: 'File đã quá 30 ngày nên không còn tải được.',
  SUBMISSION_NOT_FOUND: 'Không tìm thấy bản trình.',
  SUBMISSION_NOT_PENDING: 'Bản trình này đã được xử lý.',
  UPLOAD_NOT_FOUND: 'Không tìm thấy file đã tải lên. Hãy tải lại file.',
  UPLOAD_ALREADY_USED: 'File này đã được dùng cho một bản trình khác. Hãy tải lại file.',
  SELF_NOT_ALLOWED: 'Không tự đổi quyền riêng của chính mình. Hãy nhờ Admin khác.',
  ADMIN_TARGET: 'Admin mặc nhiên có đủ quyền, không đặt quyền riêng cho Admin.',
  OVERRIDES_APPLIED: 'Đã lưu quyền riêng, có hiệu lực ngay.',
  WOULD_MOVE_BACKWARDS: 'Số cuối nhập vào nhỏ hơn số đang dùng. Số chỉ được tăng, không giảm.',
  INVALID_NUMBER: 'Số cuối hoặc năm chưa hợp lệ.',
  MAIL_KEY_MISSING:
    'Máy chủ chưa có khóa mã hóa mật khẩu (MAIL_SETTINGS_KEY). Nhờ quản trị hạ tầng đặt khóa trước.',
  INVALID_MAIL_SETTINGS:
    'Cấu hình email chưa hợp lệ. Kiểm tra máy chủ (không dùng địa chỉ nội bộ), cổng và địa chỉ gửi.',
  MAIL_SETTINGS_NOT_FOUND: 'Chưa lưu cấu hình email.',
  NO_LOGIN_EMAIL: 'Tài khoản của bạn chưa có email đăng nhập để nhận thư thử.',
  MAIL_PASSWORD_UNREADABLE: 'Không giải mã được mật khẩu đã lưu. Hãy nhập lại mật khẩu SMTP.',
  MAIL_SEND_FAILED:
    'Gửi thư thử không thành công. Kiểm tra máy chủ, cổng, tên đăng nhập và mật khẩu SMTP.',
  NO_EMAIL: 'Tài khoản này chưa có email hợp lệ. Hãy nhập email trước (Sửa email).',
  NO_SMTP: 'Văn phòng chưa cấu hình gửi thư (SMTP) nên chưa gửi được thư.',
  NO_PUBLIC_URL:
    'Máy chủ chưa đặt địa chỉ web công khai (PUBLIC_WEB_URL) nên chưa tạo được liên kết trong thư.',
  RESET_RATE_LIMITED: 'Đã gửi quá nhiều thư đặt mật khẩu cho tài khoản này. Thử lại sau 30 phút.',
  ACCOUNT_SUSPENDED: 'Tài khoản đang bị khóa hoặc đã nghỉ việc nên không gửi thư đặt mật khẩu.',
  MAIL_NOT_FOUND: 'Không tìm thấy thư này.',
  MAIL_NOT_RETRYABLE: 'Chỉ thư lỗi hoặc bị bỏ qua mới xếp lại để gửi được.',
  REFERENCE_REQUIRED: 'Cần nhập mã tham chiếu.',
  TITLE_REQUIRED: 'Cần nhập tiêu đề hồ sơ.',
  CUSTOMER_NOT_FOUND: 'Không tìm thấy khách hàng.',
  CONTRACT_NOT_FOUND: 'Không tìm thấy hợp đồng của khách này.',
  BRANCH_NOT_FOUND: 'Không tìm thấy chi nhánh.',
  BRANCH_REQUIRED: 'Hãy chọn chi nhánh của hồ sơ.',
  CASE_NOT_UNASSIGNED:
    'Có hồ sơ đã được gắn chi nhánh từ trước nên không đổi được. Tải lại trang để xem danh sách mới.',
  INVALID_CUSTOMER: 'Loại khách hàng không hợp lệ.',
  INVALID_CREDENTIALS: 'Email, số CCCD hoặc mật khẩu không đúng.',
  WRONG_PASSWORD: 'Mật khẩu hiện tại chưa đúng.',
  PASSWORD_UNCHANGED: 'Mật khẩu mới phải khác mật khẩu hiện tại.',
  RESET_INVALID:
    'Link đặt lại mật khẩu không hợp lệ, đã dùng hoặc đã hết hạn. Hãy yêu cầu link mới.',
  CCCD_IN_USE: 'Số CCCD này đã gắn với một tài khoản khác.',
  INVALID_CCCD: 'Số CCCD phải đủ 12 chữ số.',
  EDIT_WINDOW_CLOSED: 'Đã quá 48 giờ, hãy lập đề nghị thay đổi.',
  CUSTOMER_LOCKED:
    'Khách này đã có hồ sơ quá 48 giờ hoặc đã cấp số, hãy lập đề nghị thay đổi trong hồ sơ để Admin duyệt.',
  EDIT_WINDOW_OPEN: 'Còn trong 48 giờ, có thể sửa trực tiếp.',
  CASE_FINAL: 'Hồ sơ đã kết thúc, không thể thay đổi.',
  NOTHING_TO_CHANGE: 'Không có gì để thay đổi.',
  REASON_REQUIRED: 'Cần nhập lý do.',
  PASSWORD_CHANGE_REQUIRED: 'Bạn cần đổi mật khẩu tạm trước khi dùng tiếp.',
  EMAIL_CHANGE_NOT_ALLOWED: 'Không đổi email đăng nhập ở đây. Dùng nút "Sửa email".',
  INVALID_VALUE: 'Giá trị mới không hợp lệ.',
  REQUEST_NOT_PENDING: 'Đề nghị này đã được xử lý.',
  CANCEL_NOT_ALLOWED: 'Hồ sơ đã qua bước pháp lý, không hủy được ở đây.',
  CASE_NOT_FOUND: 'Không tìm thấy hồ sơ.',
  INVALID_HANDLER: 'Người này không phải THV hợp lệ.',
  ALREADY_ASSIGNED: 'Hồ sơ đã giao cho THV này.',
  CASE_NOT_ASSIGNABLE: 'Hồ sơ này không còn giao được.',
  MISA_NOT_CONFIRMED: 'Kế toán chưa xác nhận thu đủ trên MISA.',
  NUMBER_NOT_ALLOCATED: 'Hồ sơ chưa được cấp số.',
  INVALID_CASE_STATUS: 'Trạng thái hồ sơ chưa phù hợp cho bước này.',
  SIGNATURE_NOT_CONFIRMED: 'Chưa xác nhận đã ký.',
  STAMP_NOT_CONFIRMED: 'Chưa xác nhận đã đóng dấu.',
  FINAL_SCAN_MISSING: 'Chưa có bản scan cuối của Vi bằng.',
  REVOKE_PENDING: 'Đang có đề nghị thu hồi xác nhận MISA chờ xử lý.',
  DOCUMENT_NOT_FOUND: 'Không tìm thấy văn bản.',
  OCR_NOT_FAILED: 'OCR của tệp này không ở trạng thái lỗi.',
  REQUEST_NOT_FOUND: 'Không tìm thấy yêu cầu hoặc đề xuất.',
  DEADLINE_REQUIRED: 'Cần nhập hạn tống đạt.',
  CASE_NOT_OPEN: 'Hồ sơ xác minh không còn ở trạng thái đang mở.',
  HANDLER_REQUIRED: 'Hồ sơ cần được giao THV phụ trách trước.',
  INVALID_PARTY: 'Cần nhập tên bên liên quan.',
  CONCLUSION_REQUIRED: 'Cần nhập nội dung kết luận.',
  ROUNDS_INCOMPLETE: 'Còn lượt xác minh chưa hoàn thành.',
  ADMIN_OR_HEAD_ONLY: 'Chỉ Admin hoặc Trưởng văn phòng được thực hiện thao tác này.',
  INVALID_LEDGER_PERIOD: 'Sổ hoặc tháng không hợp lệ.',
  PERIOD_NOT_ENDED: 'Tháng này chưa kết thúc nên chưa đóng quyển được.',
  PERIOD_ALREADY_SEALED: 'Tháng này đã đóng quyển, không đóng lại được.',
  INVALID_DECISION: 'Cần nhập số, loại, trích yếu và ngày ký của quyết định.',
  AGENCY_ONLY_FORM: 'Loại văn bản này chỉ dành cho cơ quan, không vào sổ tại Văn phòng.',
  DUPLICATE_DECISION_NO: 'Số quyết định này đã có trong sổ.',
  CASE_LINK_NOT_FOUND: 'Không tìm thấy hồ sơ được liên kết.',
  INVALID_ITEM: 'Cần nhập tên và đơn vị tính của vật tư.',
  USER_ALREADY_LINKED: 'Tài khoản này đã gắn với một hồ sơ lao động khác.',
  DUPLICATE_ITEM: 'Vật tư này đã có trong danh mục.',
  ITEM_NOT_FOUND: 'Không tìm thấy vật tư.',
  INVALID_QUANTITY: 'Số lượng hoặc nội dung ghi kèm chưa hợp lệ.',
  INSUFFICIENT_STOCK: 'Tồn kho không đủ để xuất.',
  BATCH_NOT_FOUND: 'Không tìm thấy lô.',
  STOCKTAKE_NOT_FOUND: 'Không tìm thấy phiên kiểm kê.',
  STOCKTAKE_CLOSED: 'Phiên kiểm kê đã đóng, không sửa được nữa.',
  STALE_COUNT: 'Tồn kho đã đổi sau khi đếm. Hãy đếm lại các lô rồi duyệt.',
  NO_LINES: 'Phiên chưa có số đếm nào để duyệt.',
  NO_CHANGE: 'Số còn lại không thay đổi.',
  INVALID_FORM: 'Mã biểu mẫu hoặc tiêu đề chưa hợp lệ.',
  FORM_NOT_FOUND: 'Chưa có bản nào của biểu mẫu này.',
  FILE_NOT_FOUND: 'Không tìm thấy tệp của biểu mẫu.',
  ALREADY_REJECTED: 'Đề xuất này đã bị từ chối, cần tạo đề xuất mới.',
  ALREADY_RETURNED: 'Đề xuất này đã được trả lại để bổ sung.',
  NOT_RETURNED: 'Đề xuất này không ở trạng thái trả lại nên chưa nộp lại được.',
  SUBJECT_FINAL: 'Đề xuất này đã hoàn tất, không quyết định thêm được.',
  PROPOSER_ONLY: 'Chỉ người đề xuất hoặc Trưởng văn phòng nộp lại được.',
  SUBJECT_NOT_FOUND: 'Không tìm thấy đề xuất.',
  APPROVAL_RETURNED: 'Đề xuất đang bị trả lại, cần nộp lại trước.',
  APPROVAL_REJECTED: 'Đề xuất đã bị từ chối.',
  HEAD_ONLY: 'Chỉ Trưởng văn phòng được duyệt đề xuất quyền.',
  SEPARATE_APPROVER_REQUIRED: 'Người duyệt phải khác người đề xuất.',
  REQUEST_FINAL: 'Đề xuất này đã được xử lý, không thay đổi thêm được.',
  ROLE_ALREADY_GRANTED: 'Người này đã có vai trò đó.',
  ROLE_NOT_HELD: 'Người này không có vai trò đó.',
  INVALID_EMAIL: 'Email chưa đúng định dạng (ví dụ ten@congty.vn).',
  EMAIL_IN_USE: 'Email này đã có tài khoản. Xếp nhóm quyền cho người đó ở mục Phân quyền.',
  SELF_TARGET_NOT_ALLOWED:
    'Bạn không được duyệt đề xuất về chính mình. Cần một Trưởng văn phòng khác duyệt.',
  BRANCH_NAME_TAKEN: 'Đã có địa điểm trùng tên trong văn phòng.',
  BRANCH_INACTIVE: 'Địa điểm này đã ngưng hoạt động. Mở lại địa điểm trước khi dùng cho việc mới.',
  BRANCH_LAST_ACTIVE: 'Không ngưng được địa điểm đang hoạt động cuối cùng của văn phòng.',
  LAST_ADMIN: 'Không thể gỡ Admin cuối cùng của văn phòng.',
  DUPLICATE_PENDING: 'Đã có đề xuất giống hệt đang chờ duyệt.',
  SIGNER_ROLE_INVALID: 'Quyền ký pháp lý chỉ dành cho Admin hoặc Trưởng văn phòng.',
  BRANCH_ROLE_INVALID: 'Chi nhánh chỉ cấp cho vai Văn thư hoặc Kế toán.',
  USER_NOT_FOUND: 'Không tìm thấy người dùng.',
  INVALID_REQUEST: 'Nội dung đề xuất chưa hợp lệ.',
  SIGNING_AUTHORITY_NOT_GRANTED: 'Bạn chưa được cấp quyền ký pháp lý.',
  NO_PROPOSAL: 'Chưa có đề xuất kết luận.',
  SEPARATE_REVIEWER_REQUIRED: 'Người quyết định phải khác người đề xuất.',
  INVALID_OBLIGATION: 'Nghĩa vụ không hợp lệ.',
  OBLIGATION_NOT_FOUND: 'Không tìm thấy nghĩa vụ.',
  OBLIGATION_FINAL: 'Nghĩa vụ đã hoàn tất, không ghi thêm được.',
  ALREADY_RECORDED: 'Nội dung này đã được ghi nhận trước đó.',
  INVALID_HANDOVER: 'Cần nhập tên người nhận và ngày bàn giao hợp lệ.',
  INVALID_DOCUMENT: 'Tệp không hợp lệ hoặc sai định dạng cho phép.',
  INVALID_THV_CARD: 'Cần nhập cả họ tên và số thẻ.',
  DECISION_REQUIRED: 'Cần nhập số quyết định, ngày ban hành và ngày hiệu lực.',
  SCAN_REQUIRED: 'Cần tải bản scan quyết định (bắt buộc khi cấp mới hoặc đổi số quyết định).',
  THV_CARD_NOT_FOUND: 'Chưa có thẻ để ngừng hiệu lực.',
  FILE_TOO_LARGE: 'Tệp quá lớn (tối đa 25 MB).',
  IMPORT_NOT_XLSX: 'Chỉ nhận tệp Excel .xlsx. Mở tệp bằng Excel, chọn Lưu thành .xlsx rồi thử lại.',
  IMPORT_NO_HEADER:
    'Không thấy hàng tiêu đề của tệp mẫu. Hãy tải tệp mẫu và điền vào đúng các cột, giữ nguyên các hàng tiêu đề.',
  IMPORT_BUSY: 'Máy chủ đang đọc một tệp Excel khác. Hãy thử lại sau vài giây.',
  IMPORT_EMPTY: 'Tệp chưa có dòng dữ liệu nào.',
  IMPORT_TOO_MANY_ROWS: 'Tệp có quá 1.000 dòng. Hãy chia thành nhiều tệp nhỏ hơn.',
  IMPORT_UNZIP_TOO_LARGE: 'Tệp Excel quá lớn sau khi giải nén. Hãy kiểm tra lại tệp.',
  FILE_STORE_NOT_CONFIGURED: 'Hệ thống chưa cấu hình kho lưu tệp. Liên hệ quản trị.',
  SOURCE_REQUIRED: 'Lượt này chưa có nguồn kèm tệp, chưa hoàn thành được.',
  RESULT_REQUIRED: 'Cần nhập kết quả của lượt.',
  ROUND_NOT_OPEN: 'Lượt xác minh này không còn đang thực hiện.',
  INVALID_SOURCE: 'Thông tin nguồn chưa hợp lệ.',
  OBLIGATIONS_NOT_COMPLETE: 'Còn nghĩa vụ chưa hoàn tất, chưa hoàn tất hồ sơ được.',
  EVIDENCE_REQUIRED: 'Cần đính kèm tệp bằng chứng.',
  INVALID_EVIDENCE: 'Tệp bằng chứng không hợp lệ.',
  INVALID_CORRESPONDENCE:
    'Thông tin công văn chưa đủ hoặc không hợp lệ (công văn đến cần ngày nhận).',
  CORRESPONDENCE_NOT_FOUND: 'Không tìm thấy công văn.',
  CORRESPONDENCE_FINAL: 'Công văn đã kết thúc, không thay đổi được.',
  INVALID_STATUS: 'Trạng thái công văn chưa phù hợp cho bước này.',
  FINAL_DOCUMENT_REQUIRED: 'Cần đính kèm bản cuối của công văn trước khi trình duyệt.',
  SEND_PROOF_REQUIRED: 'Cần chứng từ gửi đi trước khi ban hành.',
  NOT_RESPONSIBLE_THV: 'Chỉ THV phụ trách hồ sơ này được thực hiện thao tác này.',
  REJECT_NOT_ALLOWED: 'Hồ sơ đã ký hoặc đã kết thúc nên không từ chối được.',
  INVALID_CLAUSE: 'Khoản của Điều 28 không hợp lệ.',
  BASIS_REQUIRED: 'Cần nhập căn cứ.',
  CASE_NOT_RETURNED: 'Chỉ cấp bản sao khi hồ sơ đã trả kết quả cho khách.',
  INVALID_KIND: 'Loại yêu cầu cấp bản sao không hợp lệ.',
  FIELDS_REQUIRED: 'Cần nhập đủ người yêu cầu, căn cứ và người nhận.',
  INVALID_COPIES: 'Số bản sao phải từ 1 đến 50.',
  FIELD_NOT_FOR_KIND: 'Trường này không áp dụng cho loại khách hàng đã chọn.',
  CHALLENGE_RATE_LIMITED: 'Đã yêu cầu xác thực quá nhiều lần. Vui lòng thử lại sau 15 phút.',
  LINK_INVALID:
    'Link xác thực không hợp lệ, đã dùng hoặc đã hết hạn. Hãy đăng nhập lại để nhận email mới.',
  INVALID_CODE: 'Mã xác thực chưa đúng. Kiểm tra lại mã trên trang đã mở từ email.',
  CODE_NOT_ISSUED: 'Chưa có mã. Hãy bấm link trong email để nhận mã trước.',
  CHALLENGE_INVALID: 'Phiên xác thực không còn hiệu lực. Vui lòng đăng nhập lại.',
  CHALLENGE_EXPIRED: 'Phiên xác thực đã hết hạn. Vui lòng đăng nhập lại.',
  CHALLENGE_LOCKED: 'Nhập sai mã quá 5 lần nên phiên xác thực đã bị hủy. Vui lòng đăng nhập lại.',
  DEADLINE_NOT_FOUND: 'Không tìm thấy hạn này.',
  INVALID_DATE: 'Ngày không hợp lệ (không được ở tương lai).',
  INVALID_DUE: 'Hạn thỏa thuận phải sau ngày bắt đầu tính hạn.',
  NOTE_REQUIRED: 'Cần ghi chú đã làm gì.',
  AGENCY_REQUIRED: 'Cần nhập tên cơ quan yêu cầu đã nhận kết quả.',
  INVALID_ROLE: 'Vai trò không hợp lệ.',
  PARTY_NOT_FOUND: 'Không tìm thấy người tham gia này.',
  DOCUMENTS_NOT_FINAL: 'Còn văn bản chưa có kết quả cuối nên chưa đóng hoặc báo kết quả được.',
  INVALID_ASSET: 'Cần nhập loại và nhãn tài sản, mức nhạy cảm hợp lệ.',
  PURPOSE_REQUIRED: 'Tài sản nhạy cảm cần nêu mục đích xem.',
  INVALID_PROPOSAL: 'Cần nhập biện pháp và lý do đề xuất.',
  INVALID_ORDER: 'Cần nhập cơ quan và số lệnh.',
  SIGNED_ORDER_REQUIRED: 'Cần bản lệnh có chữ ký của cơ quan có thẩm quyền.',
  PROPOSAL_FINAL: 'Đề xuất này đã có kết quả cuối.',
  INVALID_EVENT: 'Cần chọn loại sự kiện và ghi nội dung.',
  ASSET_NOT_FOUND: 'Không tìm thấy tài sản này.',
  PROPOSAL_NOT_FOUND: 'Không tìm thấy đề xuất này.',
  LINK_NOT_FOUND: 'Nghĩa vụ hoặc đương sự không thuộc hồ sơ này.',
  IDEMPOTENCY_KEY_REQUIRED: 'Thiếu khóa chống trùng. Vui lòng tải lại trang.',
  TRANSFER_NOT_PENDING: 'Đề nghị chuyển hồ sơ này không còn ở trạng thái chờ.',
  APP_APPROVAL_MISSING: 'Chưa có bước duyệt trong ứng dụng.',
  LEGAL_DECISION_MISSING: 'Chưa có quyết định pháp lý của người có quyền ký.',
  HANDOVER_N08_MISSING: 'Chưa có biên bản bàn giao N-08.',
  TRANSFER_NOT_FOUND: 'Không tìm thấy đề nghị chuyển hồ sơ này.',
  INVALID_STEP: 'Bước không hợp lệ.',
  STEP_ALREADY_RECORDED: 'Bước này đã được ghi.',
  DELEGATION_NOT_PENDING: 'Ủy quyền này không còn ở trạng thái chờ.',
  DELEGATION_NOT_FOUND: 'Không tìm thấy ủy quyền này.',
  CONSENT_MISSING: 'Chưa có văn bản đồng ý của người yêu cầu.',
  LEGAL_SIGNATURE_MISSING: 'Chưa có ủy quyền có chữ ký pháp lý.',
  HANDOVER_MISSING: 'Chưa có biên bản bàn giao.',
  SOURCE_NOT_FOUND: 'Không tìm thấy nguồn này.',
  DISPLAY_NAME_REQUIRED: 'Cần nhập tên khách hàng khi nhập số điện thoại hoặc số định danh.',
  INVALID_PLAN:
    'Kế hoạch không hợp lệ: người tham gia cần có tên và vai trò, ghi chú tối đa 2.000 ký tự.',
  OUTCOME_REQUIRED: 'Cần ghi kết quả thực tế của việc chấm dứt.',
  ALREADY_DONE: 'Việc này đã được ghi nhận xong.',
  PERMISSION_DENIED: 'Nhóm quyền của bạn chưa cho phép thao tác này.',
  CASE_NOT_DRAFT:
    'Hồ sơ đã lưu chính thức nên không sửa trực tiếp được. Bạn chỉ tải thêm bản scan; việc sửa nội dung do Admin thực hiện.',
  CASE_CANCELLED: 'Hồ sơ nháp này đã hủy.',
  REQUIRED_COLUMNS_MISSING:
    'Còn cột bắt buộc để trống hoặc có ngày không có thật. Bổ sung ở mục A rồi lưu nháp trước khi lưu chính thức.',
  THV_CONFIRMATION_REQUIRED:
    'Hồ sơ có ghi tên thừa hành viên. Chính thừa hành viên đó phải xác nhận nội dung trước khi lưu chính thức.',
  THV_CONFIRMATION_STALE:
    'Nội dung đã đổi sau khi thừa hành viên xác nhận. Thừa hành viên cần xác nhận lại.',
  CASE_VOIDED: 'Hồ sơ này đã bị hủy nên không thể thay đổi thêm.',
  ADMIN_NO_NEED: 'Admin sửa thẳng được hồ sơ, không cần xin quyền sửa tạm thời.',
  EDIT_GRANT_EXISTS: 'Hồ sơ này đã có một yêu cầu sửa tạm thời đang mở.',
  EDIT_GRANT_NOT_FOUND: 'Không tìm thấy yêu cầu sửa tạm thời này.',
  EDIT_GRANT_NOT_PENDING: 'Yêu cầu này đã được xử lý rồi.',
  EDIT_GRANT_NOT_OPEN: 'Yêu cầu này đã đóng, không còn gì để kết thúc.',
  CONFIRM_PHRASE_MISMATCH: 'Cụm xác nhận chưa đúng. Hãy gõ đúng: xac nhan xoa',
  CASE_NOT_RECORDED:
    'Thao tác này chỉ dùng cho hồ sơ đã lưu chính thức. Bản nháp thì sửa trực tiếp.',
  OBJECT_KEY_IN_USE: 'Tệp này đã được dùng ở nơi khác. Hãy tải lên lại.',
  DOCUMENT_NOT_DRAFT:
    'Tài liệu đã lưu chính thức nên không sửa trực tiếp được. Bạn chỉ tải thêm bản scan.',
  INVALID_DOMAIN: 'Nghiệp vụ không hợp lệ.',
  INVALID_INPUT: 'Thông tin chưa hợp lệ. Kiểm tra lại các trường bắt buộc.',
  ACK_REQUIRED: 'Cần đồng ý ở hộp xác nhận gắn thừa hành viên.',
  THV_NOT_AVAILABLE:
    'Thừa hành viên này không còn hợp lệ (thẻ hết hạn, nghỉ việc hoặc tài khoản bị khóa). Chọn người khác.',
  THV_ASSIGN_BULK_DONE: 'Đã gán thừa hành viên.',
  SELF_APPROVAL_NOT_ALLOWED: 'Người đề xuất không được tự duyệt yêu cầu của mình.',
  ACCOUNT_LOCKED: 'Tài khoản tạm khóa 15 phút do đăng nhập sai nhiều lần.',
  ETHV_SIGNING_NOT_CONFIGURED: 'Tính năng đẩy sang eTHV chưa được bật trên hệ thống này.',
  ETHV_NOT_READY: 'Hồ sơ chưa đủ điều kiện khai báo. Xử lý các lỗi màu đỏ trước.',
  ETHV_ALREADY_DECLARED: 'Hồ sơ này đã được khai báo lên eTHV.',
  ETHV_NOT_DECLARED: 'Hồ sơ chưa có khai báo nào để mở lại.',
  ETHV_TICKET_NOT_FOUND: 'Không thấy phiếu đẩy. Hãy đẩy lại từ trang hồ sơ.',
  ETHV_TICKET_NOT_YOURS: 'Phiếu này của người khác.',
  ETHV_TICKET_NOT_OPEN: 'Phiếu đã dùng hoặc đã bị thay bằng phiếu mới. Hãy đẩy lại.',
  ETHV_TICKET_EXPIRED: 'Phiếu đã hết hạn. Hãy đẩy lại.',
  ETHV_TICKET_NOT_BEGUN: 'Phiếu chưa bắt đầu khai báo.',
  ETHV_CONTENT_CHANGED: 'Hồ sơ đã bị sửa sau khi tạo phiếu. Hãy đẩy lại.',
  ETHV_SCAN_CHANGED: 'Tệp scan của hồ sơ đã đổi sau khi tạo phiếu. Hãy đẩy lại.',
  ETHV_NUMBER_DUPLICATE: 'Số vi bằng này đã dùng cho một hồ sơ khác đã khai báo.',
  ETHV_CODE_DUPLICATE: 'Mã khai báo này đã gắn với một hồ sơ khác.',
  ETHV_OVERDUE_ACK_REQUIRED: 'Hồ sơ quá hạn khai báo 3 ngày làm việc. Cần xác nhận khai báo muộn.',
  ETHV_VIBANG_ONLY: 'Chỉ dùng cho hồ sơ vi bằng.',
  ETHV_BATCH_NOT_FOUND: 'Không thấy lô này hoặc bạn không có quyền xem.',
  ETHV_BATCH_SWITCHED_OFF:
    'Chế độ khai báo theo lô đang TẮT cho văn phòng này. Admin bật lại ở trang Khai báo eTHV theo lô.',
  ETHV_BATCH_TOO_LARGE: 'Lô có quá nhiều hồ sơ so với hạn mức mỗi lô.',
  ETHV_BATCH_OFFICE_MISMATCH: 'Có hồ sơ không thuộc văn phòng đã chọn.',
  ETHV_BATCH_CASE_BUSY: 'Có hồ sơ đang nằm trong một lô khác chưa xong.',
  ETHV_BATCH_PAUSED: 'Lô đang tạm dừng. Admin bấm Tiếp tục để chạy.',
  ETHV_BATCH_STOPPED: 'Lô đã dừng hẳn. Tạo lô mới cho các hồ sơ còn lại.',
  ETHV_BATCH_FINISHED: 'Lô đã hoàn tất.',
  ETHV_BATCH_NEEDS_REVIEW:
    'Có hồ sơ cần xem lại (lệch, không rõ kết quả hoặc nội dung đã đổi). Admin kiểm tra rồi xác nhận đã xem.',
  ETHV_BATCH_ITEM_IN_PROGRESS:
    'Hồ sơ trước đang khai báo dở. Hoàn tất nó trước; nếu không rõ đã gửi hay chưa thì chờ 30 phút để lô tự dừng chờ xem lại.',
  ETHV_BATCH_NOT_NEXT: 'Hồ sơ này không phải hồ sơ kế tiếp của lô. Tải lại trang.',
  ETHV_BATCH_MAX_ATTEMPTS:
    'Hồ sơ này đã phát phiếu 3 lần. Dùng phiếu đã phát, hoặc nhờ Admin xem lại hồ sơ.',
  ETHV_BATCH_DAILY_CAP: 'Đã chạm hạn mức số hồ sơ trong ngày của văn phòng. Tiếp tục vào ngày mai.',
  ETHV_BATCH_CONTENT_CHANGED:
    'Hồ sơ đã đổi sau khi Admin duyệt lô nên bị dừng chờ xem lại. Không phát phiếu.',
  ETHV_BATCH_BAD_STATE: 'Thao tác này không dùng được ở trạng thái hiện tại của lô.',
  ETHV_BATCH_NOTHING_TO_REVIEW: 'Không có hồ sơ nào cần xem lại.',
  ETHV_BATCH_APPROVED: 'Đã duyệt lô.',
  ETHV_BATCH_SWITCH_ON: 'Đã bật chế độ khai báo theo lô cho văn phòng.',
  ETHV_BATCH_SWITCH_OFF: 'Đã tắt chế độ khai báo theo lô (dừng khẩn cấp mọi lô).',
};

export function messageFor(code: string | undefined): string {
  if (!code) return 'Không thực hiện được. Vui lòng thử lại.';
  return MESSAGES[code] ?? `Không thực hiện được (${code}).`;
}

export const NEXT_STEP_LABEL: Record<string, string> = {
  ASSIGN_THV: 'Phân công THV',
  MISA_NUMBER: 'Kế toán xác nhận MISA, cấp số',
  SIGN: 'Ký Vi bằng',
  STAMP: 'Đóng dấu',
  RETURN: 'Trả kết quả',
  REGISTRATION: 'Đăng ký Vi bằng',
  DONE: 'Hoàn tất',
};

export const CASE_STATUS_LABEL: Record<string, string> = {
  INTAKE: 'Tiếp nhận',
  ASSIGNED: 'Đã phân công THV',
  SIGNED: 'Đã ký',
  STAMPED: 'Đã đóng dấu',
  RETURNED: 'Đã trả khách',
  CANCELLED: 'Đã hủy',
};

export const SERVICE_STATUS_LABEL: Record<string, string> = {
  PENDING: 'Chưa giao người xử lý',
  ASSIGNED: 'Đang xử lý',
  DELIVERED: 'Đã tống đạt',
  UNDELIVERABLE: 'Không tống đạt được',
};
export const ATTEMPT_OUTCOME_LABEL: Record<string, string> = {
  REFUSED: 'Người nhận từ chối',
  ABSENT: 'Vắng mặt',
  NO_RECIPIENT: 'Không có người nhận',
  WRONG_ADDRESS: 'Sai địa chỉ',
  OTHER_FAILURE: 'Lý do khác',
};
/** Nhãn kết quả của một lần đã ghi (kể cả lần thành công và niêm yết, không có trong biểu mẫu ghi lần chưa thành công). */
export const ATTEMPT_RESULT_LABEL: Record<string, string> = {
  ...ATTEMPT_OUTCOME_LABEL,
  SERVED: 'Đã tống đạt',
  POSTED_NOTICE: 'Niêm yết (chưa phải tống đạt thành công)',
};
export const UNDELIVERABLE_LABEL: Record<string, string> = {
  NO_RECIPIENT: 'Không có người nhận',
  ADDRESS_NOT_FOUND: 'Không tìm thấy địa chỉ',
  RECIPIENT_REFUSED: 'Người nhận từ chối',
};

export const VERIFICATION_STATUS_LABEL: Record<string, string> = {
  OPEN: 'Đang xác minh',
  CONCLUSION_PROPOSED: 'Chờ quyết định kết luận',
  CONCLUDED: 'Đã kết luận',
};
export const SOURCE_CONFIDENTIALITY_LABEL: Record<string, string> = {
  PUBLIC: 'Công khai',
  CONFIDENTIAL: 'Mật',
  PII: 'Có dữ liệu cá nhân',
};
export const ASSET_SENSITIVITY_LABEL: Record<string, string> = {
  NORMAL: 'Thông thường',
  SENSITIVE: 'Nhạy cảm',
};
export const ASSET_EVENT_KIND_LABEL: Record<string, string> = {
  DISCOVERY: 'Phát hiện',
  VERIFICATION: 'Xác minh',
  DISPUTE: 'Tranh chấp',
  HANDOVER: 'Bàn giao',
  ORDER_RECORDED: 'Đã ghi lệnh cơ quan',
};
export const MEASURE_STATUS_LABEL: Record<string, string> = {
  PROPOSED: 'Đã đề xuất, chờ lệnh cơ quan',
  WITHDRAWN: 'Đã rút',
  APPLIED: 'Đã áp dụng (có lệnh)',
};
export const TRANSFER_STATUS_LABEL: Record<string, string> = {
  PROPOSED: 'Đang thực hiện',
  COMPLETED: 'Đã hoàn tất',
};
export const TRANSFER_STEP_LABEL: Record<string, string> = {
  APP_APPROVAL: 'Duyệt trong ứng dụng (Admin hoặc Trưởng VP)',
  LEGAL_DECISION: 'Quyết định pháp lý (người có quyền ký)',
  HANDOVER_N08: 'Biên bản bàn giao N-08',
};
export const DELEGATION_STATUS_LABEL: Record<string, string> = {
  PENDING: 'Đang hoàn thiện hồ sơ ủy quyền',
  ACTIVE: 'Đã kích hoạt',
};
export const DELEGATION_STEP_LABEL: Record<string, string> = {
  CONSENT: 'Văn bản đồng ý của người yêu cầu',
  APP_APPROVAL: 'Duyệt trong ứng dụng (Admin hoặc Trưởng VP)',
  LEGAL_SIGNATURE: 'Ủy quyền có chữ ký pháp lý',
  HANDOVER: 'Biên bản bàn giao',
};
export const RESULT_KIND_LABEL: Record<string, string> = {
  PARTIAL_RESULT: 'Kết quả một phần',
  COMPLETION: 'Hoàn tất nghĩa vụ',
};
export const ROUND_STATUS_LABEL: Record<string, string> = {
  IN_PROGRESS: 'Đang thực hiện',
  COMPLETED: 'Đã hoàn thành',
};

export const ENFORCEMENT_STATUS_LABEL: Record<string, string> = {
  OPEN: 'Đang thực hiện',
  COMPLETED: 'Đã hoàn tất',
  TERMINATED: 'Đã chấm dứt',
};
export const TERMINATION_REASON_LABEL: Record<string, string> = {
  AGREEMENT: 'Đương sự thỏa thuận chấm dứt',
  REQUESTER_WITHDRAWAL: 'Người yêu cầu rút yêu cầu',
  NO_CONDITIONS: 'Không có điều kiện thi hành',
  OTHER: 'Căn cứ khác (ghi rõ ở ô căn cứ)',
};
export const OBLIGATION_STATUS_LABEL: Record<string, string> = {
  OPEN: 'Chưa thực hiện',
  PARTIAL: 'Thực hiện một phần',
  COMPLETED: 'Đã hoàn tất',
};
export const PARTY_ROLE_LABEL: Record<string, string> = {
  CREDITOR: 'Người được thi hành',
  DEBTOR: 'Người phải thi hành',
  RELATED_PARTY: 'Người có quyền lợi, nghĩa vụ liên quan',
  REPRESENTATIVE: 'Người đại diện',
};
export const PARTY_KIND_LABEL: Record<string, string> = {
  PERSON: 'Cá nhân',
  ORGANIZATION: 'Tổ chức',
};

export const CORRESPONDENCE_STATUS_LABEL: Record<string, string> = {
  RECEIVED: 'Đã nhận',
  HANDLED: 'Đã xử lý',
  DRAFT: 'Bản nháp',
  SUBMITTED: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  ISSUED: 'Đã ban hành',
};
export const CORRESPONDENCE_DIRECTION_LABEL: Record<string, string> = {
  INBOUND: 'Công văn đến',
  OUTBOUND: 'Công văn đi',
};

export const APPROVAL_KIND_LABEL: Record<string, string> = {
  TRANSFER: 'Chuyển giao hồ sơ',
  DELEGATION: 'Uỷ quyền xác minh',
};

export const APPROVAL_STATE_LABEL: Record<string, string> = {
  OPEN: 'Chờ duyệt',
  RETURNED: 'Đã trả lại, chờ bổ sung',
  REJECTED: 'Đã từ chối',
};

export const REPORT_DOMAIN_LABEL: Record<string, string> = {
  VIBANG: 'Vi bằng',
  TONG_DAT: 'Tống đạt',
  XAC_MINH: 'Xác minh',
  THI_HANH_AN: 'Tổ chức thi hành án',
  CONG_VAN: 'Công văn',
  VAT_TU: 'Vật tư',
  LAO_DONG: 'Nhân sự',
};
export const REPORT_UNIT_LABEL: Record<string, string> = {
  CASE: 'Hồ sơ',
  NUMBER: 'Số Vi bằng đã cấp',
  REQUEST: 'Yêu cầu tống đạt',
  DOCUMENT: 'Văn bản tống đạt',
  ROUND: 'Đợt xác minh',
  OBLIGATION: 'Nghĩa vụ thi hành án',
  CORRESPONDENCE: 'Công văn',
  MOVEMENT: 'Số lần xuất nhập',
  QUANTITY: 'Tổng số lượng',
  PERSON: 'Người',
};
const REQUEST_STATUS_LABEL: Record<string, string> = { OPEN: 'Đang mở', CLOSED: 'Đã đóng' };

const STOCK_MOVEMENT_LABEL: Record<string, string> = {
  RECEIPT: 'Nhập kho',
  ISSUE: 'Xuất kho',
  ADJUSTMENT: 'Điều chỉnh',
};
const LABOUR_STATUS_LABEL: Record<string, string> = { ACTIVE: 'Đang làm việc', LEFT: 'Đã nghỉ' };

/** Nhãn trạng thái theo đúng miền và đơn vị đếm; mã lạ giữ nguyên. */
export function reportStatusLabel(domain: string, unit: string, status: string): string {
  if (domain === 'CONG_VAN') {
    const [direction = '', state = ''] = status.split(':');
    return `${CORRESPONDENCE_DIRECTION_LABEL[direction] ?? direction}: ${CORRESPONDENCE_STATUS_LABEL[state] ?? state}`;
  }
  if (domain === 'VAT_TU') return STOCK_MOVEMENT_LABEL[status] ?? status;
  if (domain === 'LAO_DONG') return LABOUR_STATUS_LABEL[status] ?? status;
  const map =
    domain === 'VIBANG' && unit === 'CASE'
      ? CASE_STATUS_LABEL
      : domain === 'VIBANG'
        ? { ALLOCATED: 'Đã cấp' }
        : domain === 'TONG_DAT' && unit === 'REQUEST'
          ? REQUEST_STATUS_LABEL
          : domain === 'TONG_DAT'
            ? SERVICE_STATUS_LABEL
            : domain === 'XAC_MINH' && unit === 'ROUND'
              ? ROUND_STATUS_LABEL
              : domain === 'XAC_MINH'
                ? VERIFICATION_STATUS_LABEL
                : unit === 'OBLIGATION'
                  ? OBLIGATION_STATUS_LABEL
                  : ENFORCEMENT_STATUS_LABEL;
  return map[status] ?? status;
}

export const ROLE_LABEL: Record<string, string> = {
  ADMIN: 'Admin',
  TRUONG_VP: 'Trưởng văn phòng',
  THU_KY: 'Thư ký',
  THV: 'Thừa hành viên',
  VAN_THU: 'Văn thư',
  KE_TOAN: 'Kế toán',
  THANH_VIEN: 'Thành viên',
};

export const ACCESS_KIND_LABEL: Record<string, string> = {
  GRANT_ROLE: 'Cấp vai trò',
  REVOKE_ROLE: 'Gỡ vai trò',
  SET_LEGAL_SIGNER: 'Quyền ký pháp lý',
  GRANT_BRANCH: 'Cấp chi nhánh',
  REVOKE_BRANCH: 'Thu hồi chi nhánh',
  ADD_MEMBER: 'Thêm thành viên',
};
export const ACCESS_STATUS_LABEL: Record<string, string> = {
  PENDING: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  REJECTED: 'Bị từ chối',
  WITHDRAWN: 'Đã rút',
};

export const HISTORY_KIND_LABEL: Record<string, string> = {
  CASE_CREATED: 'Tiếp nhận hồ sơ',
  THV_ASSIGNED: 'Phân công THV',
  THV_CHANGED: 'Đổi THV phụ trách',
  MISA_CONFIRMED_FULL: 'Xác nhận thanh toán đủ (MISA)',
  MISA_REVOKE_PROPOSED: 'Đề nghị thu hồi xác nhận MISA',
  MISA_REVOKED: 'Thu hồi xác nhận MISA',
  MISA_REVOKE_REJECTED: 'Từ chối thu hồi MISA',
  NUMBER_ALLOCATED: 'Cấp số Vi bằng',
  DOCUMENT_ADDED: 'Thêm tài liệu',
  SIGNED: 'THV ký',
  STAMPED: 'Văn thư đóng dấu',
  HANDOVER: 'Bàn giao kết quả',
  CHANGE_REQUESTED: 'Đề nghị sửa hồ sơ',
  CHANGE_APPROVED: 'Duyệt đề nghị sửa',
  CHANGE_REJECTED: 'Từ chối đề nghị sửa',
  REJECTED: 'Từ chối yêu cầu lập Vi bằng',
  COPY_ISSUED: 'Cấp bản sao',
  CONTACT_REMINDER: 'Nhắc khách đến nhận',
  CONTACT_RESULT: 'Báo kết quả cho khách',
  N11_PROPOSED: 'Đề nghị sửa lỗi kỹ thuật N-11',
  N11_APPLIED: 'Áp dụng sửa lỗi N-11',
  CANCELLED: 'Xóa hồ sơ',
};

export const MISA_STATUS_LABEL: Record<string, string> = {
  CONFIRMED_FULL: 'Đã xác nhận thanh toán đủ',
  PENDING: 'Chờ xác nhận',
  REVOKED: 'Đã thu hồi',
};
