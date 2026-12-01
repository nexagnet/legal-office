# Điền sẵn form Khai báo Vi bằng trên eTHV (hướng dẫn nhân viên)

> Tính năng đang ở bản thử: chỉ dùng khi văn phòng đã được cài tiện ích và Admin đã bật. Mọi ví dụ là hư cấu.

## Tiện ích làm gì và không làm gì

- **Làm:** điền sẵn các ô của form "Khai báo Vi bằng" trên eTHV từ hồ sơ Vi bằng **đã ghi sổ** trong Legal Office, rồi đọc lại để chắc ô nào cũng khớp; sau khi bạn gửi, ghi mã khai báo về hồ sơ.
- **Không làm:** không tự bấm Gửi, không đính kèm tệp (bạn đính kèm bản scan), không tự đăng nhập eTHV, không đổi dữ liệu hồ sơ.

## Các bước

1. Mở hồ sơ Vi bằng đã ghi sổ trong Legal Office. Ở khung **eTHV**, xem trạng thái: "Chưa khai báo", "Đã khai báo (mã …)", hoặc cảnh báo quá hạn.
2. Bấm **Đẩy sang eTHV**. Nếu quá hạn khai báo, phần mềm hỏi xác nhận (việc này được ghi nhật ký).
3. Tiện ích mở cổng eTHV. Đăng nhập eTHV **bằng tài khoản của bạn** nếu được hỏi, mở form "Khai báo Vi bằng".
4. Tiện ích điền sẵn và báo từng ô đã điền/đã khớp. **Phiếu chỉ có hiệu lực 10 phút**, dùng một lần.
5. **Tự kiểm lại toàn bộ form**, đính kèm bản scan, rồi tự bấm Gửi.
6. Khi eTHV hiện mã khai báo, tiện ích đọc và ghi về hồ sơ. Khung eTHV chuyển thành "Đã khai báo". Nếu có ô lệch, hồ sơ hiện cảnh báo lệch để Admin xem.

## Khi gặp sự cố

| Hiện tượng | Nghĩa là | Việc cần làm |
|---|---|---|
| "Phiếu hết hạn" | Quá 10 phút | Bấm Đẩy sang eTHV lại |
| "Hồ sơ đã thay đổi" | Nội dung hồ sơ vừa được sửa đổi sau khi cấp phiếu | Kiểm hồ sơ, cấp phiếu mới |
| Không điền một ô, báo "không nhận ra" | eTHV đổi giao diện hoặc nhãn mơ hồ | Điền tay ô đó, báo Admin để chỉnh tiện ích |
| Nút Gửi bị chặn, báo lệch | Một ô bị đổi sau khi điền | Kiểm và điền lại, hoặc làm mới trang rồi đẩy lại |
| Hồ sơ đã khai báo nhưng cần khai báo lại | Khai báo sai/bị trả | Nhờ **Admin** bấm "Mở lại" (phải ghi lý do) |

## Đối chiếu danh sách (Admin/Trưởng văn phòng)

Ở trang danh sách đã khai báo trên eTHV, chọn đối chiếu: Legal Office liệt kê hồ sơ khớp, hồ sơ có trên eTHV mà Legal Office không có, hồ sơ lệch nội dung, và hồ sơ đã ghi sổ **chưa khai báo** sắp theo hạn.

## Cài đặt (Admin/IT)

Xem `docs/engineering/ethv-extension.md`. Cần Chrome hoặc Edge từ phiên bản 137.
