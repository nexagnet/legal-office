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

## Khai báo theo lô (Admin duyệt, nhân viên chạy)

Dùng khi có nhiều vi bằng cần khai báo. **Bạn vẫn tự bấm Gửi trên eTHV cho từng hồ sơ.**

1. **Admin:** vào *Quản trị → Khai báo eTHV theo lô*. Công tắc mặc định **TẮT**; bật (ghi lý do) mới tạo được lô.
2. Admin chọn hồ sơ (tối đa theo hạn mức, hạn khai báo gần nhất xếp trước), bấm *Xem trước*, rồi *Duyệt lô (một lần)*. Hồ sơ nào chưa đủ điều kiện thì không duyệt được.
3. **Nhân viên:** mở trang lô, giữ mở. Bấm *Phát hồ sơ kế tiếp và đẩy sang eTHV*, sang eTHV mở form "Khai báo Vi bằng", bấm *Điền sẵn vào form* của tiện ích, **kiểm lại rồi tự bấm Gửi**. Xong hồ sơ này mới phát được hồ sơ kế tiếp.
4. Nếu hồ sơ bị sửa sau khi duyệt, hoặc kết quả không rõ, hoặc có chỗ lệch, lô chuyển **"Cần xem lại"** (khung đỏ) và dừng. **Không tự thử lại.** Admin đối chiếu trên eTHV rồi bấm *Xác nhận đã xem* (ghi lý do); hồ sơ đó rời lô và được duyệt lô mới nếu cần.
5. **Dừng khẩn cấp:** Admin tắt công tắc (mọi lô dừng ngay), hoặc *Tạm dừng*/*Dừng hẳn* ở từng lô. Mọi thao tác ghi nhật ký.

Giới hạn: mỗi lô tối đa 5 hồ sơ, mỗi ngày tối đa 20 hồ sơ cho cả văn phòng (Admin hệ thống chỉnh được). Cảnh báo hiện ngay trên trang lô; chưa gửi email.

## Đối chiếu danh sách (Admin/Trưởng văn phòng)

Ở trang danh sách đã khai báo trên eTHV, chọn đối chiếu: Legal Office liệt kê hồ sơ khớp, hồ sơ có trên eTHV mà Legal Office không có, hồ sơ lệch nội dung, và hồ sơ đã ghi sổ **chưa khai báo** sắp theo hạn.

## Cài đặt (Admin/IT)

Xem `docs/engineering/ethv-extension.md`. Cần Chrome hoặc Edge từ phiên bản 137.
