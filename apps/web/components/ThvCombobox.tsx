'use client';

import { useState } from 'react';
import type { DmsThvOption } from '../lib/dms';
import { Input } from './ui/field';

/** Tìm THV được chọn theo chữ trong ô: giữ THV đang chọn nếu chữ vẫn bắt đầu bằng tên đó (người dùng thêm số thẻ phía sau). */
export function thvIdForText(
  text: string,
  options: readonly DmsThvOption[],
  currentId: string | null,
): string | null {
  const t = text.trim().toLowerCase();
  if (t === '') return null;
  const exact = options.find((o) => o.label.trim().toLowerCase() === t);
  if (exact) return exact.userId;
  const cur = options.find((o) => o.userId === currentId);
  if (cur && t.startsWith(cur.label.trim().toLowerCase())) return cur.userId;
  return null;
}

/**
 * MỘT ô vừa chọn gợi ý Thừa hành viên vừa gõ tùy ý, cùng kiểu với các ô cột sổ khác. Chọn gợi ý thì chữ tự điền
 * và THV đó được ghi tên (lưu cùng "Lưu nháp"); gõ chữ khác thì chỉ ghi chữ vào sổ, không ghi tên THV nào.
 * Trang cha đọc THV đang chọn qua `onChange`.
 */
export function ThvCombobox({
  name,
  listId,
  defaultValue,
  options,
  currentId,
  confirmed,
  onChange,
}: {
  readonly name: string;
  readonly listId: string;
  readonly defaultValue: string;
  readonly options: readonly DmsThvOption[];
  readonly currentId: string | null;
  readonly confirmed: boolean | null;
  readonly onChange: (thvUserId: string | null) => void;
}) {
  const [picked, setPicked] = useState<string | null>(currentId);
  const pickedLabel = options.find((o) => o.userId === picked)?.label;
  return (
    <>
      <Input
        name={name}
        defaultValue={defaultValue}
        maxLength={2000}
        className="font-so"
        placeholder="Chọn gợi ý hoặc gõ"
        list={listId}
        autoComplete="off"
        onChange={(e) => {
          const next = thvIdForText(e.target.value, options, picked);
          setPicked(next);
          onChange(next);
        }}
      />
      <datalist id={listId}>
        {options.map((o) => (
          <option key={o.userId} value={o.label} />
        ))}
      </datalist>
      {pickedLabel ? (
        <span className="chip w-fit" data-tone={picked === currentId && confirmed ? 'ok' : 'warn'}>
          {picked === currentId && confirmed ? 'THV đã xác nhận' : 'Chờ THV xác nhận'}
        </span>
      ) : null}
    </>
  );
}
