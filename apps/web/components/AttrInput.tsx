import { Input } from './ui/field';

/**
 * Gợi ý giá trị cho vài cột sổ cần lọc theo nghiệp vụ (hình thức tống đạt, kết quả xác minh, kết quả thi hành án).
 * Chỉ là gợi ý: người nhập vẫn gõ tự do được, giá trị cũ giữ nguyên. Gợi ý thống nhất cách ghi thì bộ lọc "Hình thức",
 * "Kết quả" gom được đúng, không bị tách thành nhiều cách viết.
 */
export const ATTR_SUGGESTIONS: Readonly<Record<string, readonly string[]>> = {
  hinh_thuc_tong_dat: ['Trực tiếp', 'Niêm yết', 'Qua bưu chính', 'Qua phương tiện điện tử'],
  ket_qua_xac_minh: ['Xác minh được tài sản', 'Không xác minh được', 'Đang xác minh'],
  ket_qua_thi_hanh_an: ['Thi hành xong', 'Đang thi hành', 'Đình chỉ thi hành', 'Chấm dứt thi hành'],
};

/** Gợi ý cách điền cho cột nhập tên (Tống đạt: tên cơ quan giao văn bản; trước kia chỉ đánh dấu ✓). */
const ATTR_PLACEHOLDERS: Readonly<Record<string, string>> = {
  co_quan_toa_an: 'Tên Tòa án giao văn bản',
  co_quan_thads: 'Tên cơ quan THADS giao văn bản',
  co_quan_kiem_sat: 'Tên cơ quan kiểm sát giao văn bản',
};

export function AttrInput({
  name,
  defaultValue,
  tick,
  onBlur,
}: {
  readonly name: string;
  readonly defaultValue?: string;
  readonly tick?: boolean;
  readonly onBlur?: (e: React.FocusEvent<HTMLInputElement>) => void;
}) {
  const options = ATTR_SUGGESTIONS[name];
  const listId = options ? `sg-${name}` : undefined;
  return (
    <>
      <Input
        name={name}
        defaultValue={defaultValue}
        maxLength={2000}
        className="font-so"
        placeholder={
          tick
            ? 'Gõ x nếu có'
            : (ATTR_PLACEHOLDERS[name] ?? (options ? 'Chọn gợi ý hoặc gõ' : undefined))
        }
        list={listId}
        onBlur={onBlur}
      />
      {options ? (
        <datalist id={listId}>
          {options.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
      ) : null}
    </>
  );
}
