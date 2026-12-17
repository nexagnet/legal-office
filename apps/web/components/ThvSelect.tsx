'use client';

import { useState } from 'react';
import type { DmsThvAssignMode, DmsThvOption } from '../lib/dms';
import { ConfirmModal } from './ui/confirm-modal';
import { Select } from './ui/field';

/** Chữ ghi vào sổ khi chọn một THV: "Họ tên (số thẻ: N)" (không có Thẻ thì chỉ họ tên). */
export const thvLedgerText = (o: DmsThvOption): string => o.ledgerText ?? o.label;

/** Chi nhánh của THV: dòng phụ nhỏ xám dưới tên trong danh sách, chỉ khi văn phòng có từ 2 chi nhánh trở lên. */
export function thvBranchHint(o: DmsThvOption): string {
  return (o.officeBranchCount ?? 0) > 1 && o.branchNames ? o.branchNames : '';
}

/** Một dòng của danh sách chọn THV: dòng chính là "Họ tên (số thẻ: N)", chi nhánh ở dòng phụ. */
export function ThvOptionItem({ o }: { readonly o: DmsThvOption }) {
  return (
    <option value={o.userId} data-hint={thvBranchHint(o) || undefined}>
      {thvLedgerText(o)}
    </option>
  );
}

const LEGACY = '__legacy';

/**
 * Cột "Thừa hành viên" của sổ: CHỈ CHỌN trong danh sách THV có Thẻ còn hiệu lực của văn phòng (mọi chi nhánh), không gõ lại.
 * Chữ ghi vào cột sổ là "Họ tên (số thẻ: N)". Nếu người dùng có quyền gắn THV phụ trách thì chọn xong hiện hộp xác nhận
 * báo THV sẽ vào tải bản scan lên nếu có quyền; đồng ý mới đổi. Hồ sơ cũ có chữ gõ tay thì giữ nguyên chữ đó đến khi chọn lại.
 * Giá trị gửi đi: ô ẩn `name` (chữ vào sổ) và `name__id` (mã THV; rỗng nếu không chọn hoặc là chữ cũ).
 */
export function ThvSelect({
  name,
  defaultValue = '',
  defaultUserId = '',
  options,
  canAssign = false,
  mode = 'MANUAL',
}: {
  readonly name: string;
  readonly defaultValue?: string;
  /** THV đang được gắn của hồ sơ (nếu có), để chọn sẵn đúng người. */
  readonly defaultUserId?: string;
  readonly options: readonly DmsThvOption[];
  readonly canAssign?: boolean;
  readonly mode?: DmsThvAssignMode;
}) {
  const initial = (() => {
    const byId = options.find((o) => o.userId === defaultUserId);
    if (byId) return byId.userId;
    const byText = defaultValue
      ? options.find((o) => thvLedgerText(o) === defaultValue)
      : undefined;
    if (byText) return byText.userId;
    return defaultValue ? LEGACY : '';
  })();
  const [value, setValue] = useState(initial);
  const [asking, setAsking] = useState<DmsThvOption | null>(null);
  const picked = options.find((o) => o.userId === value);
  const ledger = picked ? thvLedgerText(picked) : value === LEGACY ? defaultValue : '';

  function change(next: string) {
    const opt = options.find((o) => o.userId === next);
    // Gắn người mới thì báo cho người tạo biết THV sẽ vào làm gì; gỡ chọn hoặc quay về chữ cũ thì không cần hỏi.
    if (opt && canAssign && next !== initial) setAsking(opt);
    else setValue(next);
  }

  return (
    <>
      <Select value={value} onChange={(e) => change(e.target.value)} className="font-so">
        <option value="">— Chưa chọn —</option>
        {initial === LEGACY ? (
          <option value={LEGACY}>{defaultValue} (chữ nhập tay cũ)</option>
        ) : null}
        {options.map((o) => (
          <ThvOptionItem key={o.userId} o={o} />
        ))}
      </Select>
      <input type="hidden" name={name} value={ledger} />
      <input type="hidden" name={`${name}__id`} value={picked?.userId ?? ''} />
      <ConfirmModal
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
        title="Gắn thừa hành viên phụ trách"
        description={asking ? thvLedgerText(asking) : undefined}
        confirmLabel="Đồng ý gắn"
        onConfirm={() => {
          if (asking) setValue(asking.userId);
          setAsking(null);
        }}
      >
        <p className="m-0 text-sm">
          Thừa hành viên này sẽ vào xem hồ sơ, tải tệp và tải bản scan lên nếu có quyền.
        </p>
        <p className="m-0 rounded-lg bg-[#eef3fb] px-3 py-2 text-[13px]">
          {mode === 'AUTO'
            ? 'Văn phòng đang để chế độ Tự động: quyền có hiệu lực ngay khi bạn lưu.'
            : 'Văn phòng đang để chế độ Cấp tay: Admin duyệt xong thừa hành viên mới có quyền. Hồ sơ vẫn lưu và ghi sổ bình thường.'}
        </p>
      </ConfirmModal>
    </>
  );
}
