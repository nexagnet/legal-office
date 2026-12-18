# Xuất sổ nghiệp vụ (S-01, S-02, S-04, S-05 và ba sổ Văn thư)

Sổ được in nộp Sở, nên **nội dung sổ không được phụ thuộc quyền của người xuất**. Chủ dự án chốt ngày 17/12/2026; làm ở migration `0171`.

## Quy tắc

1. Quyền riêng **"Xuất sổ nghiệp vụ"** (`dms.book.export`) trong Nhóm quyền. Có quyền thì xem trước và tải (PDF, Word, CSV) **đủ mọi dòng** của cả văn phòng, mọi chi nhánh, bất kể quyền xem hồ sơ. Admin mặc nhiên có.
2. Chỉ lấy **các cột của sổ**. Hàm `dms_book_rows_full` nhận danh sách khóa cột (từ `bookColumnKeys`) và không trả thuộc tính nào khác của hồ sơ (SĐT, ghi chú nội bộ...), không trả tệp. Có test chứng minh.
3. Không có quyền: **xem trước** theo quyền xem (có chữ đỏ ở đầu trang và chữ chìm "KHÔNG ĐẦY ĐỦ" trên mọi trang PDF, và hộp cảnh báo trên màn hình), **không tải được**. Chặn ở máy chủ (`dms_book_export_gate` trả `BOOK_EXPORT_FORBIDDEN`, HTTP 403, ghi dòng từ chối vào nhật ký kỹ thuật), nút trên giao diện chỉ mờ kèm lời giải thích.
4. Mặc định cấp cho: nhóm mẫu "Văn thư" và mọi nhóm đang giữ quyền ghi (`draft`/`confirm`) ở ba sổ Văn thư, nhóm Admin hệ thống; văn phòng mới có sẵn qua nhóm mẫu. THV và thư ký không có. Admin cấp thêm cho nhóm hoặc tài khoản bất kỳ.
5. Hồ sơ hủy giữa sổ vẫn là một dòng ghi "hủy" (quy tắc cũ). Bộ lọc ẩn hồ sơ hủy (PR #589, #592, #593) chỉ áp dụng cho danh sách hồ sơ, không áp dụng cho sổ (có test).

## API

| Gọi | Kết quả |
| --- | --- |
| `GET /dms/books/:book?format=json` | Dòng được **xem theo quyền** (dùng cho trang chi tiết hồ sơ). Không phải bản xuất. |
| `GET /dms/books/:book?format=pdf&preview=1` | Xem trước. Có quyền xuất: đủ dòng. Không có: dòng được xem + cảnh báo. Không ghi nhật ký xuất. |
| `GET /dms/books/:book?format=pdf\|docx\|csv` | **Bản xuất**: cần quyền xuất, luôn đủ dòng (CSV không còn bị cắt ở 500 dòng), ghi nhật ký. |
| `GET /dms/books/:book/check` | `allowed` và kết quả tự kiểm tra; người không có quyền chỉ nhận `allowed: false`. |

## Tự kiểm tra

`dms_book_export_check` trả STT cuối của bộ đếm, số dòng hiện hành và STT đầu tiên của sổ năm đó. API (`book-completeness.ts`) đối chiếu với các dòng đã lấy: STT nào trong khoảng [đầu, cuối] mà không có dòng thì là **thiếu**. Phần trước STT đầu tiên (sổ giấy dùng trước khi lên hệ thống) không tính. Thiếu thì trang xem trước báo đỏ; nhật ký xuất sổ (`dms.book.export`) ghi người xuất, định dạng, số dòng, `complete`, `missing` (số STT thiếu), `last_stt`.

## Chưa làm

"Chốt sổ" theo năm/quyển (đóng băng sổ sau khi nộp) để sau.

## Bản Word (.docx)

Cùng bộ dòng với PDF (đã lấy đủ ở API). Bốn sổ nghiệp vụ S-01/S-02/S-04/S-05 xuất đủ **bìa 1, bìa 2 rồi các trang ruột** như PDF (ba phần Word; chỉ phần ruột đánh số lại từ 1; "Tổng số trang" ở bìa 2 là trường Word tự tính, nếu chưa cập nhật thì bấm F9). Ba sổ Văn thư không có bìa, giống PDF. Chỉ đã kiểm bằng LibreOffice, chưa mở bằng Word thật.
