import type { ReactNode } from 'react';
import type { DmsThvOption } from '../lib/dms';
import { Avatar } from './ui/avatar';

const THV_KEY = 'thua_hanh_vien';

/** Họ tên đứng đầu chữ THV ghi trong sổ: bỏ số thẻ và phần phụ. */
export function leadingName(value: string): string {
  return (value.trim().split(/[,;(\n]|\s[-–—]\s/)[0] ?? '').trim();
}

/** Tài khoản của chữ THV trong sổ; không khớp, hoặc trùng tên mà không khớp số thẻ, thì không đoán. */
function thvIdOf(value: string, options: readonly DmsThvOption[]): string | null {
  const exact = options.find((o) => o.ledgerText === value);
  if (exact) return exact.userId;
  const key = (s: string) => leadingName(s).toLocaleLowerCase('vi-VN');
  const ids = new Set(
    options.filter((o) => key(o.ledgerText ?? o.label) === key(value)).map((o) => o.userId),
  );
  return ids.size === 1 ? [...ids][0]! : null;
}

/** Một người CÓ TÀI KHOẢN trên hệ thống trong lưới chi tiết hồ sơ: avatar ở dòng đầu, chữ giữ nguyên. */
export function DmsPersonValue({
  text,
  name,
  id,
}: {
  readonly text: string;
  readonly name: string;
  readonly id: string;
}) {
  return (
    <span className="flex items-start gap-2">
      <Avatar name={name} id={id} size="sm" className="font-[family-name:var(--font)]" />
      <span className="min-w-0 pt-0.5">{text}</span>
    </span>
  );
}

/**
 * Giá trị một cột sổ để hiển thị. Chỉ cột Thừa hành viên khớp được tài khoản mới có avatar; khách hàng (người yêu cầu, đương
 * sự...) không có tài khoản nên chỉ hiện chữ.
 */
export function bookPersonValue(
  key: string,
  value: string,
  thvOptions: readonly DmsThvOption[],
): ReactNode {
  if (key !== THV_KEY || !value) return value;
  const id = thvIdOf(value, thvOptions);
  return id ? <DmsPersonValue text={value} name={leadingName(value)} id={id} /> : value;
}
