# Tiện ích điền sẵn eTHV (mức 1)

Trạng thái: **đã code và thử trên trang giả, chưa thử trên eTHV thật.** Kế hoạch gốc và nghiên cứu: `reports/ke-hoach-tien-ich-ethv-muc-1-2026-12-01.md`, `reports/nghien-cuu-tich-hop-so-tu-phap-2026-12-01.md` (thư mục `/mnt/project-files/reports/` của dự án, không nằm trong repo).

## Mục tiêu và giới hạn

- Cổng eTHV (Sở Tư pháp, Kyta/FPT IS) **không có API**. Tiện ích Chrome/Edge chỉ **điền sẵn** form "Khai báo Vi bằng" từ hồ sơ đã ghi sổ trong Legal Office; **nhân viên tự kiểm và tự bấm Gửi**. Tiện ích không bao giờ bấm Gửi.
- Chỉ Vi bằng. Ba form còn lại (Tống đạt, Xác minh, Tổ chức) chưa làm vì chưa có ảnh chụp form.
- **Mã tiện ích đọc được** (JavaScript trong máy nhân viên). Bảo vệ thật nằm ở máy chủ: phiếu ký số dùng một lần, kiểm lại khi "bắt đầu", đối chiếu hai chiều. Ai sao chép tiện ích cũng không tạo được phiếu hợp lệ nếu không có khóa riêng ở API.
- Chưa đính kèm bản scan tự động (chưa có ảnh ô "Tệp đính kèm"); nhân viên đính kèm tay.

## Kiến trúc

```
Legal Office (web)          Tiện ích (MV3)                 eTHV
  nút "Đẩy sang eTHV"  ──postMessage──▶ content-lo.ts
  EthvBridge (web)      ◀──────────────  background.ts (Core)
  gọi API bằng cookie                    │ lưu phiếu trong chrome.storage.session
                                         ▼
                                      content-ethv.ts  ──▶ điền form, đọc lại, đọc mã sau khi gửi
```

- **Tiện ích không gọi API.** Cookie phiên là HttpOnly + SameSite=Strict và API kiểm Origin. Trang Legal Office (đã đăng nhập) gọi API rồi chuyển kết quả cho tiện ích qua `window.postMessage` (cùng origin; content script ↔ trang).
- Content script chỉ được đăng ký **động** cho đúng hai origin cấu hình (Legal Office, eTHV), sau khi quản trị viên cấp quyền host trong trang tùy chọn.
- Chrome ≥ 137 (cần Ed25519 trong WebCrypto).

## Giao thức phiếu (ticket)

1. `POST /dms/cases/:id/ethv-tickets` (cần quyền xem hồ sơ + quyền đẩy eTHV; Admin có mọi quyền): API tính lại dữ liệu xuất, kiểm điều kiện (đã ghi sổ, không bị hủy, đúng nghiệp vụ Vi bằng, chưa khai báo hoặc đã được Admin cho khai báo lại), ghi `ISSUED` (phiếu cũ của hồ sơ → `SUPERSEDED`), ký phiếu `v1.<payload>.<chữ ký>` Ed25519, hạn **600 giây**.
2. Tiện ích kiểm chữ ký bằng khóa công khai cấu hình, kiểm hạn, tenant, origin, phiên bản; sai một điều là từ chối, không điền.
3. Trước khi điền: `POST /dms/ethv-tickets/:id/begin` (`{overdueAck?}`). API tính lại dữ liệu xuất lần nữa (phát hiện hồ sơ vừa đổi → 422 `ETHV_NOT_READY`), kiểm phiếu còn hiệu lực và đúng người, ghi `BEGUN` (và `OVERDUE_ACKED` nếu quá hạn), trả **biên nhận** `r1.…` (hạn 1800 giây). Phiếu chỉ dùng được một lần: `begin` lần hai bị từ chối. **Biên nhận chỉ có tác dụng ở phía tiện ích** (nó chứng minh cho tiện ích rằng server đã cho phép); `complete` không kiểm biên nhận mà dựa vào trạng thái `BEGUN` và chủ phiếu ở server.
4. Tiện ích điền form theo nhãn, **đọc lại** từng ô, so với dữ liệu phiếu. Lệch → trạng thái MISMATCH, chặn nút Gửi ở pha capture.
5. Sau khi nhân viên bấm Gửi và eTHV hiện mã khai báo, tiện ích đọc lại 5 trường trên màn hình kết quả rồi `POST /dms/ethv-tickets/:id/complete` (`{ethvCode, ethvStatus?, observed{…}}`). API so sánh (`compareEthvObserved`) → `COMPLETED_MATCH` hoặc `COMPLETED_MISMATCH` (kèm chi tiết lệch, trường chưa đọc được, nội dung hồ sơ đã đổi sau khi cấp phiếu).
6. Hồ sơ đã `COMPLETED_*` thì không cấp phiếu mới. **Admin** có thể "Mở lại cho khai báo lại" (`POST /dms/cases/:id/ethv-reopen`, bắt buộc lý do, ghi nhật ký); hàm DB tên `dms_ethv_allow_redeclare` (tên chứa "reopen" bị test bảo vệ chặn).

Dữ liệu ghi nhận theo sự kiện bất biến (`dms_ethv_events`), trạng thái là hàm suy ra (`dms_ethv_ticket_state`), nên không xóa/sửa được lịch sử. Số khóa trùng (`dms_ethv_number_key`) ngăn khai báo hai lần cùng số vi bằng.

### Quá hạn

Hạn khai báo = ngày lập vi bằng + **3 ngày làm việc** theo lịch văn phòng (`of_search_calendar`), tính theo giờ Việt Nam (UTC+7). Quá hạn **không chặn cứng**; cần `overdueAck` và được ghi vào nhật ký. *(Con số 3 ngày là giả định từ kế hoạch, cần đối chiếu văn bản pháp luật.)*

## Đối chiếu hai chiều

`POST /dms/ethv/reconcile` (tối đa 500 dòng): tiện ích đọc danh sách trên eTHV, trang Legal Office gửi lên API, API trả:

- `matched`: khớp mã và nội dung.
- `notInLegalOffice`: có trên eTHV, Legal Office không có số này.
- `notRecordedHere`: Legal Office có hồ sơ đã khai báo nhưng không thấy trên danh sách eTHV.
- `differs`: cùng số, khác nội dung.
- `missingOnEthv`: hồ sơ đã ghi sổ **chưa** khai báo, sắp theo hạn (dùng để nhắc việc).

## API tóm tắt

| Phương thức | Đường dẫn | Ghi chú |
|---|---|---|
| GET | `/dms/cases/:id/ethv-export` | Dữ liệu sẽ điền (xem trước) |
| GET | `/dms/ethv/public-keys` | Khóa công khai để dán vào tiện ích |
| POST | `/dms/cases/:id/ethv-tickets` | Cấp phiếu |
| POST | `/dms/ethv-tickets/:ticketId/begin` | Nhận biên nhận |
| POST | `/dms/ethv-tickets/:ticketId/complete` | Ghi mã sau khi gửi |
| POST | `/dms/cases/:id/ethv-reopen` | Admin, cần lý do |
| POST | `/dms/ethv/reconcile` | Đối chiếu danh sách |
| GET | `/dms/cases/:id/ethv-events` | Lịch sử |

Migration: `0141` (bảng phiếu/sự kiện, cấp phiếu), `0142` (begin/complete, mở lại), `0143` (tổng quan để đối chiếu).

## Cấu hình khóa (CHƯA bật trên production)

- API: biến `ETHV_SIGNING_KEY` (PEM PKCS#8 hoặc DER base64, Ed25519) và `ETHV_SIGNING_KID` (mặc định `k1`). **Không đặt = tính năng cấp phiếu trả 503.** Khóa riêng không bao giờ vào repo, log, báo cáo, chat.
- Tạo khóa thử trên máy dev: `openssl genpkey -algorithm ed25519`, giữ ngoài repo. Khóa production chỉ tạo và đặt sau khi chủ dự án đồng ý.
- Tiện ích: dán nội dung `GET /dms/ethv/public-keys` (`{"keys":[{"kid","spki"}]}`) vào trang tùy chọn. Xoay khóa: thêm khóa mới (kid mới) vào API và tiện ích trước, rồi mới bỏ khóa cũ.

## Cài đặt và cấu hình tiện ích

1. `pnpm --filter @legal-office/ethv-extension build` → thư mục `apps/ethv-extension/dist`.
2. Chrome/Edge → Tiện ích mở rộng → bật Chế độ nhà phát triển → "Tải tiện ích đã giải nén" → chọn `dist`. (Phân phối cho máy nhân viên: chọn cách đóng gói/chính sách doanh nghiệp là việc còn mở, xem `docs/handover/06-viec-dang-do.md` mục G.)
3. Mở trang tùy chọn: nhập địa chỉ Legal Office, địa chỉ cổng eTHV, mã văn phòng (tenant), khóa công khai; bấm "Lưu và cấp quyền" (trình duyệt hỏi cấp quyền cho hai origin).

Nâng phiên bản: sửa đồng thời `src/manifest.json` và `src/lib/version.ts` (script build từ chối nếu lệch).

## Tìm nhãn trên form

`src/form/labels.ts` giữ nhãn cần tìm (khớp đúng: "số vi bằng", "ngày lập vi bằng", "thừa hành viên lập vi bằng"; tiền tố "thông tin sự kiện"; nút Gửi: gửi / gửi khai báo / khai báo / gửi đi). Nguyên tắc: **nhận ra trước khi điền**; nhãn mơ hồ hoặc không thấy → không điền ô đó và báo, không đoán. Nhãn trên là suy đoán từ ảnh màn hình đã có; **phải đối chiếu lại với eTHV thật** (danh mục `docs/engineering/ethv-extension-sandbox-checklist.md`).

## Kiểm thử

```sh
pnpm --filter @legal-office/ethv-extension lint
pnpm --filter @legal-office/ethv-extension typecheck
pnpm --filter @legal-office/ethv-extension test        # đơn vị (jsdom)
pnpm --filter @legal-office/ethv-extension test:e2e    # Chromium thật + tiện ích + trang giả eTHV/Legal Office
```

- Trang giả nằm ở `e2e/forms.ts`, `e2e/server.ts`; **không bao giờ** trỏ test vào eTHV thật và không dùng dữ liệu thật.
- Test hợp đồng (`src/test-helpers.ts`) dùng chính bộ ký của API để chắc chữ ký tiện ích kiểm được khớp.
- Test API: `apps/api/src/dms/ethv-*.test.ts`, và tích hợp trong `src/db/dms.http.itest.ts` (job `db-integration`).
- Web: `apps/web/app/dms-ethv-push.test.tsx`.

## Đã biết chưa làm / chưa kiểm

- Kiểm trùng mã khai báo và trùng số vi bằng dùng `SELECT EXISTS` trong giao dịch khóa theo hàng hồ sơ, **không có ràng buộc duy nhất**: hai hồ sơ khác nhau hoàn tất cùng lúc với cùng mã vẫn có thể cùng qua (xác suất thấp). Cân nhắc advisory lock theo (tenant, mã) nếu cần chắc chắn.
- Đối chiếu: số vi bằng trùng giữa nhiều hồ sơ được báo "mơ hồ"; danh sách eTHV hơn 500 dòng thì tiện ích **không** đối chiếu (tránh báo oan "thiếu trên eTHV").
- Chưa thử trên eTHV thật (nhãn, kiểu ô, bảng kết quả, màn chi tiết, thông báo thành công/lỗi).
- Chưa đính kèm scan; chưa hỗ trợ Tống đạt, Xác minh THA, Tổ chức THA.
- D1: số vi bằng pháp lý và số hồ sơ tự cấp của hệ thống là hai khái niệm; hiện đối chiếu theo "số khóa" (`dms_ethv_number_key`) từ số vi bằng nhập ở hồ sơ. Cần chủ dự án/khách xác nhận.
- Chưa bật khóa ký trên production; chưa phân phối tiện ích cho máy nhân viên.
