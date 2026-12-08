import { Input } from './ui/field';

/**
 * Ô nhập cho cột "số, ngày, tháng, năm" của sổ: số hồ sơ do hệ thống tự cấp nên chỉ hiện làm chữ mờ phía trước,
 * người dùng chỉ nhập ngày tháng năm. Giá trị lưu chỉ là phần ngày; số được ghép khi hiển thị và xuất sổ.
 */
export function NumberDateInput({
  name,
  prefix,
  defaultValue,
}: {
  readonly name: string;
  /** Chữ mờ phía trước, ví dụ "037/2026/VB-THV ngày" hoặc "…/2026/VB-THV ngày" khi chưa cấp số. */
  readonly prefix: string;
  readonly defaultValue?: string;
}) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="font-so text-[13px] font-normal text-muted" data-testid="number-prefix">
        {prefix}
      </span>
      {/* Ô ngày hẹp quá thì xuống dòng dưới số, không bị cắt chữ. */}
      <Input
        name={name}
        defaultValue={defaultValue}
        maxLength={2000}
        className="font-so w-auto min-w-0 flex-1 basis-28"
        placeholder="dd/mm/yyyy"
        aria-label={`${prefix} (nhập ngày tháng năm)`}
      />
    </span>
  );
}
