# Thông báo trong ứng dụng và thư điện tử

Cập nhật 17/12/2026 (migration 0160 đến 0163 và 0165). Chủ dự án yêu cầu: sự kiện quan trọng phải báo cho người liên quan, trong ứng dụng và qua email.

## Hai kênh

| Kênh | Nơi lưu | Ai thấy |
|---|---|---|
| Thông báo trong ứng dụng | bảng `app_notifications` | chính người nhận, ở `/thong-bao` và chấm đỏ trên chuông |
| Thư email | bảng `mail_outbox` (hàng đợi) | người nhận, nếu tài khoản có email hợp lệ và đã cấu hình SMTP |

Nhắc hạn (`office_notifications`, thư tóm tắt 7:30 sáng) là cơ chế riêng có từ trước, giữ nguyên.

## Quy tắc

- Mọi sự kiện đều có thông báo trong ứng dụng. Thư chỉ cho sự kiện quan trọng.
- Hai loại thư: **security** (tài khoản, bảo mật, luôn gửi, không giới hạn theo người) và **work** (việc hồ sơ; mỗi người tắt được ở trang Thông báo, mặc định bật).
- Nội dung thư ngắn, tiếng Việt đời thường, kèm đường dẫn mở đúng chỗ. **Không chứa nội dung vi bằng hay thông tin khách hàng**: chỉ số hồ sơ, tên nghiệp vụ, tên nhân viên. Không bao giờ gửi mật khẩu.
- **Không có chữ kỹ thuật** (mã quyền như `dms.scan.delete`, mã nội bộ, UUID, tên bảng). Mỗi thông báo nói rõ: chuyện gì xảy ra, ai làm, ảnh hưởng gì, việc cần làm tiếp theo. Tên quyền dùng đúng tên trên giao diện (ví dụ "Xóa file scan"); tên mục dùng đúng tên menu ("Tài khoản", "Nhóm quyền", "Gắn THV", "Lịch sử hoạt động", "Nhật ký thư"). Có test quét mọi thông báo và thư (`notice-texts.itest.ts`) để chữ kỹ thuật không lọt lại.
- Thao tác nghiệp vụ chỉ ghi một dòng vào hàng đợi (cùng giao dịch với thao tác), không chờ SMTP. Hỏng SMTP không làm hỏng hay chậm việc của người dùng.
- Tiến trình nền trong API (30 giây một lượt) lấy từng lô, gửi, **lỗi thì hẹn thử lại sau 2, 4, 8, 16 phút, tối đa 5 lần** rồi đánh dấu `FAILED` (còn dòng để tra). Lỗi được ghi ở log (đã bỏ địa chỉ email) và cột `last_error`.
- Giới hạn: thư work tối đa 100 thư/giờ cho cả văn phòng và 10 thư/giờ cho mỗi người; vượt thì nằm chờ lượt sau, không mất.
- Người chưa có email hợp lệ: thư bị bỏ qua (`SKIPPED`, `NO_EMAIL`), vẫn có thông báo trong ứng dụng.
- Chưa cấu hình SMTP: thư đến hạn bị bỏ qua (`SKIPPED`, `NO_SMTP`) và ghi log một dòng. Ứng dụng chạy bình thường. Thư bỏ qua không được phát lại khi cấu hình SMTP sau đó (tránh phát ào ạt thư cũ).
- Thư đã xử lý xong được dọn sau 90 ngày; thông báo trong ứng dụng giữ lại.

## Sự kiện đã nối

| Sự kiện | Người nhận | Loại thư |
|---|---|---|
| Tạo tài khoản mới | người đó (tên đăng nhập, nhắc đổi mật khẩu lần đầu) và các Admin khác | security |
| Tạm khóa / mở khóa tài khoản; cho nghỉ việc / khôi phục | người đó và các Admin khác | security |
| Admin sửa email đăng nhập (0162) | địa chỉ cũ (báo đã đổi), địa chỉ mới (hướng dẫn), các Admin khác | security |
| Được thêm / bị gỡ khỏi nhóm quyền (0163) | người đó | security |
| Quyền riêng được cấp, thu hoặc kết thúc (0163) | người đó và các Admin khác | security |
| Gắn / đổi / gỡ THV phụ trách (0161; từ 0170 không còn bước duyệt: gắn xong THV có quyền ngay) | THV được gắn hoặc bị gỡ | work |
| Xin quyền sửa hồ sơ đã ghi sổ; duyệt / từ chối / kết thúc (0163) | Admin (khi xin); người xin (khi có kết quả) | work |
| Xóa hồ sơ đã ghi sổ (0163) | các Admin khác và người tạo hồ sơ (lý do chỉ nằm trong nhật ký, không đưa vào thư) | security / work |
| Thẻ THV sắp hết hạn (30 ngày) và đã hết hạn (0163) | THV đó và các Admin; mỗi thẻ mỗi giai đoạn báo một lần | security |
| Ổ đĩa máy chủ gần đầy (từ 85%, 0163) | mọi Admin, tối đa một lần mỗi ngày | security |

Các sự kiện của 0163 gắn bằng **trigger** (không đổi hàm nghiệp vụ nào). Tạo tài khoản mới bọc `app.notify_quiet` để người vừa được tạo không nhận thêm thư "nhóm quyền đổi".

Quên mật khẩu vẫn gửi trực tiếp như trước (link dùng một lần, hết hạn nhanh, không đi qua hàng đợi). Admin có nút **Gửi lại thư đặt mật khẩu** ở trang chi tiết tài khoản (`POST /auth/users/:id/reset-mail`), dùng đúng luồng này.

Mật khẩu ban đầu do Admin nhập khi tạo tài khoản và đưa riêng cho người dùng; thư chỉ ghi tên đăng nhập và dặn đổi mật khẩu, không có mật khẩu.

## Gộp thư khi quá giới hạn (0163)

Trước mỗi lượt gửi, nếu một người có hơn 10 thư work đang chờ, hoặc văn phòng đã chạm trần giờ và người đó có từ 2 thư chờ, các thư đó chuyển thành `SKIPPED` (`DIGESTED`) và thay bằng **một** thư tóm tắt ("Bạn có N thông báo mới", liệt kê 8 tiêu đề đầu). Thông báo trong ứng dụng vẫn đủ từng dòng. Thư security không bao giờ bị gộp.

## Nhật ký thư cho Admin (0163)

Quản trị > **Nhật ký thư**: thư 7 ngày gần nhất theo trạng thái (đang chờ, đã gửi, lỗi, bỏ qua), số lần thử, lý do (đã bỏ địa chỉ email), nút **Gửi lại** cho thư lỗi hoặc bị bỏ qua. Phía trên là danh sách người **chưa có email** (chỉ nhận thông báo trong ứng dụng). Không hiện nội dung thư.

## Việc định kỳ mỗi giờ (trong API)

Quét thẻ THV sắp/đã hết hạn và kiểm dung lượng ổ đĩa (`DISK_CHECK_PATH`, mặc định `FILE_STORE_DIR` rồi `/`; ngưỡng `DISK_ALERT_PERCENT`, mặc định 85). Cả hai tự khử trùng trong DB nên chạy lặp không báo trùng. Việc giám sát hạ tầng khác (RAM, sao lưu, dịch vụ chết) vẫn do `deploy/scripts/monitor.sh` và webhook cảnh báo lo, không đổi.

## Cấu hình để bật thư thật

Production hiện **chưa có SMTP** nên chưa gửi được thư. Cần:

1. Một dịch vụ gửi thư hỗ trợ SMTP (ví dụ hộp thư công ty của văn phòng, Google Workspace dùng mật khẩu ứng dụng, Brevo, Amazon SES). Chủ dự án chọn và cấp thông tin: máy chủ, cổng, tên đăng nhập, mật khẩu, địa chỉ gửi đi (From).
2. Biến `MAIL_SETTINGS_KEY` trên server (32 byte base64) để mã hóa mật khẩu SMTP lưu trong DB (đã có chỗ trong `deploy/env.example`).
3. Admin vào **Quản trị > Email**, nhập cấu hình, bấm gửi thư thử. Không cần deploy lại.
4. Đặt `PUBLIC_WEB_URL` đúng tên miền để nút trong thư mở đúng trang (production đã đặt).

Biến môi trường tùy chọn (đều có mặc định, không cần đặt): `MAIL_QUEUE=off` (tắt tiến trình gửi), `MAIL_TENANT_IDS` (mặc định dùng `REMINDER_TENANT_IDS`), `MAIL_MAX_PER_HOUR` (100), `MAIL_MAX_PER_USER_PER_HOUR` (10), `MAIL_MAX_ATTEMPTS` (5), `MAIL_QUEUE_BATCH` (20), `MAIL_KEEP_DAYS` (90), `DISK_ALERT_PERCENT` (85), `DISK_CHECK_PATH`.

## Tên và logo văn phòng trong thư và trang đăng nhập (0165)

- Khung mọi thư (thông báo, đặt lại mật khẩu, nhắc hạn, thư thử) lấy **tên và logo từ Cài đặt văn phòng** (hàm `office_brand`, cùng quy tắc chọn tên với thanh bên: tên hiển thị, rồi tên pháp lý, rồi tên gốc). Không còn chữ "Legal Office" hay ô "LO".
- Logo trong thư là ảnh **công khai, địa chỉ ổn định**: `<PUBLIC_WEB_URL>/api/public/brand/logo?tenantId=...&officeId=...&v=<mốc đổi logo>` (đổi logo thì đổi `v`). Chỉ nhúng khi `PUBLIC_WEB_URL` là `https://`; không thì, và khi văn phòng chưa cấu hình logo, khung thư vẽ ô chữ cái đầu của tên văn phòng. Hộp thư (Gmail, Outlook) tải ảnh qua máy chủ của họ nên địa chỉ phải ra được Internet; một số hộp thư mặc định chặn ảnh cho tới khi người nhận bấm cho phép. Outlook bản máy tính không hiện ảnh WebP: dùng PNG hoặc JPG.
- **Địa chỉ trong thư và nút bấm lấy từ `PUBLIC_WEB_URL` của máy chủ API** (không suy ra từ nơi nào khác). Mỗi môi trường phải đặt đúng tên miền của chính nó (dev: địa chỉ dev; production: tên miền văn phòng), nếu không nút trong thư dẫn sang nơi khác.
- Trang đăng nhập (và quên/đặt lại mật khẩu) chưa có phiên nên lấy tên/logo qua hai đường **không cần đăng nhập**: `GET /public/brand?tenantId=` (chỉ `{name, logo}`) và `GET /public/brand/logo?tenantId=&officeId=` (ảnh jpeg/png/webp, `nosniff`, lưu đệm theo `v`). Không trả dữ liệu nào khác; mã tenant lạ hoặc khóa logo ngoài thư mục logo của văn phòng thì 404. Máy chủ web lấy `TENANT_ID` của chính nó để hỏi; biểu tượng tab của trang đăng nhập cũng dùng logo này.
- Tên quyền dùng trong thư: hàm SQL `dms_permission_label` / `dms_permission_effect`, khớp từng chữ với `apps/web/lib/permission-model.ts` (test đối chiếu mọi mã quyền). **Thêm mã quyền mới thì thêm nhãn ở cả hai nơi.**

## Cho người viết mã

- Trong SQL: `app_notify(tenant, user, office, kind, title, body, link, case, mail_class)` ghi thông báo và (nếu `mail_class` là `security` hoặc `work`) một dòng hàng đợi. `app_notify_admins(...)` báo cho mọi người có quyền duyệt phân quyền trong văn phòng. Hai hàm này không có đường HTTP.
- Kiểu bọc hàm để thêm thông báo mà không đổi hành vi cũ: đổi tên hàm cũ thành `*_core`, tạo hàm mới cùng chữ ký gọi hàm lõi rồi `app_notify` (xem cuối 0160).
- `kind` dạng `nhóm.sự_kiện` (ví dụ `account.created`); `link` là đường dẫn tương đối bắt đầu bằng `/`.
- Test: `apps/api/src/db/notify-mail-queue.itest.ts` (hàng đợi, mailer giả), `member-email.itest.ts` (0162), `mail-events-digest.itest.ts` (0163: sự kiện, gộp thư, nhật ký).
- Viết chữ thông báo cho người không rành kỹ thuật: câu đầu nói chuyện gì xảy ra và ai làm, câu sau nói ảnh hưởng và việc cần làm; dùng `dms_permission_label` thay cho mã quyền; không đưa lý do trong nhật ký, tên khách hàng hay mã nội bộ vào chữ. Nút trong thư lấy chữ theo `link` (`buttonLabel` ở `apps/api/src/mail/notice.ts`).
- Xem thử thư: `pnpm --filter @legal-office/api build && node apps/api/dist/mail/preview.cli.js <thư-mục>` ra các tệp HTML mẫu (có logo, không logo).
- Thêm sự kiện mới: ưu tiên trigger `AFTER INSERT/UPDATE` trên bảng sự kiện; nếu thao tác tự gom nhiều thay đổi (tạo tài khoản) thì bọc `set_config('app.notify_quiet','1',true)` quanh đoạn đó.
