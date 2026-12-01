# Danh mục thử tiện ích eTHV (sandbox, dữ liệu giả)

Chỉ làm trên **môi trường thử** (Legal Office dev, dữ liệu giả) và **trang eTHV giả** hoặc môi trường thử do Sở/Kyta cấp. **Không đăng nhập, không thử trên eTHV thật** khi chưa có văn bản cho phép. Không đưa CCCD, số thẻ, ngày sinh, tên người thật vào hồ sơ thử, ảnh chụp, báo cáo hay log.

## A. Chuẩn bị

- [ ] Tạo khóa Ed25519 **riêng cho dev** (`openssl genpkey -algorithm ed25519`), đặt `ETHV_SIGNING_KEY` ở môi trường dev; **không** đặt ở production.
- [ ] `GET /dms/ethv/public-keys` trả khóa; dán vào trang tùy chọn tiện ích.
- [ ] Cấu hình tiện ích: địa chỉ dev, địa chỉ trang eTHV giả, tenant dev. Trình duyệt hỏi quyền cho đúng hai origin.
- [ ] Hồ sơ Vi bằng thử, đã ghi sổ, có "Số vi bằng" và "Ngày lập".

## B. Luồng chính

- [ ] Hồ sơ chưa đủ điều kiện (nháp, đã hủy): nút "Đẩy sang eTHV" không cấp phiếu, thông báo rõ lý do.
- [ ] Bấm nút: tiện ích mở trang eTHV, điền đúng 5 ô; mọi ô đọc lại khớp; nút Gửi không bị chặn.
- [ ] Nhân viên bấm Gửi (trên trang giả): tiện ích đọc mã khai báo, Legal Office hiện "Đã khai báo", trạng thái khớp.
- [ ] Phiếu hết hạn (chờ > 10 phút rồi dùng): bị từ chối, không điền.
- [ ] Dùng lại phiếu đã `begin`: bị từ chối.
- [ ] Sửa nội dung hồ sơ (bằng yêu cầu sửa đổi được duyệt) sau khi cấp phiếu: `begin` trả `ETHV_NOT_READY`, không điền.
- [ ] Hồ sơ đã khai báo: không cấp phiếu mới; Admin "Mở lại" (có lý do) thì cấp lại được; nhân viên thường không thấy nút.
- [ ] Hồ sơ quá hạn: bắt xác nhận quá hạn, nhật ký ghi `OVERDUE_ACKED`.

## C. Bảo vệ và lỗi

- [ ] Phiếu sửa một ký tự: chữ ký sai, từ chối.
- [ ] Phiếu của tenant khác / origin lạ: từ chối.
- [ ] Trang eTHV giả đổi nhãn một ô: tiện ích không điền ô đó, báo rõ.
- [ ] Trang giả có hai ô cùng nhãn: không điền (mơ hồ).
- [ ] Ô bị trang giả tự đổi giá trị sau khi điền: phát hiện MISMATCH, nút Gửi bị chặn.
- [ ] Mất kết nối API giữa chừng: tiện ích báo lỗi, không để phiếu "treo" mà vẫn điền.
- [ ] Lịch sử (`ethv-events`) có đủ ISSUED / BEGUN / COMPLETED_*.

## D. Đối chiếu

- [ ] Trang danh sách giả với: 1 dòng khớp, 1 dòng không có ở Legal Office, 1 dòng lệch nội dung, 1 hồ sơ Legal Office đã khai báo nhưng không có trên danh sách, 1 hồ sơ chưa khai báo quá hạn. Báo cáo đối chiếu phân loại đúng cả 5.

## E. Việc cần có eTHV thật (khi được phép)

Cần ảnh chụp **đã che dữ liệu cá nhân** để chỉnh `src/form/labels.ts` và bộ đọc:

- [ ] Form "Khai báo Vi bằng" đầy đủ, gồm ô "Tệp đính kèm" và các danh sách chọn (giá trị từng mục).
- [ ] Màn kết quả sau khi gửi (thành công và lỗi), vị trí mã khai báo.
- [ ] Danh sách đã khai báo và màn chi tiết một bản ghi.
- [ ] Ba form còn lại nếu muốn mở rộng.
