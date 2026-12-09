import type { DmsThvOption } from '../lib/dms';
import { Input } from './ui/field';

/** Chữ ghi vào sổ khi chọn một THV: "Họ tên (số thẻ: N)" (không có Thẻ thì chỉ họ tên). */
export const thvLedgerText = (o: DmsThvOption): string => o.ledgerText ?? o.label;

/**
 * MỘT ô vừa chọn gợi ý Thừa hành viên vừa gõ tùy ý, cùng kiểu với các ô cột sổ khác. Chọn gợi ý thì ô tự điền
 * "Họ tên (số thẻ: N)"; sửa lại thoải mái. Chỉ ghi chữ vào cột sổ, không ghi tên THV riêng và không có bước THV xác nhận.
 * Danh sách THV của văn phòng nằm trong datalist nên bấm vào ô (hoặc gõ vài chữ) là thấy.
 */
export function ThvCombobox({
  name,
  listId,
  defaultValue,
  options,
}: {
  readonly name: string;
  readonly listId: string;
  readonly defaultValue?: string;
  readonly options: readonly DmsThvOption[];
}) {
  return (
    <>
      <Input
        name={name}
        defaultValue={defaultValue}
        maxLength={2000}
        className="font-so"
        placeholder="Chọn THV trong danh sách hoặc gõ"
        list={listId}
        autoComplete="off"
      />
      <datalist id={listId}>
        {options.map((o) => (
          <option key={o.userId} value={thvLedgerText(o)} />
        ))}
      </datalist>
    </>
  );
}
