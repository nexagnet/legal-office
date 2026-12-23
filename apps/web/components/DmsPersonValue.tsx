import type { ReactNode } from 'react';
import { looksLikeOrganization } from '../lib/avatar';
import type { DmsThvOption } from '../lib/dms';
import { Avatar } from './ui/avatar';

const THV_KEY = 'thua_hanh_vien';

/** Cột sổ ghi tên một bên (cá nhân hoặc tổ chức); cá nhân mới có avatar. */
const PARTY_KEYS: ReadonlySet<string> = new Set([
  'nguoi_yeu_cau',
  'nguoi_yeu_cau_thi_hanh_an',
  'nguoi_phai_thi_hanh_an',
  'ben_phai_thi_hanh_an',
  'ben_duoc_thi_hanh_an',
]);

/** Họ tên đứng đầu một ô sổ: bỏ địa chỉ, số thẻ, người thứ hai và chữ "Ông/Bà". */
export function leadingName(value: string): string {
  const head = value.trim().split(/[,;(\n]|\s[-–—]\s|\svà\s/)[0] ?? '';
  return head.replace(/^(ông|bà)\s*[:.]?\s+/i, '').trim();
}

/** Mã người của chữ THV trong sổ, để lấy đúng ảnh và màu. Trùng tên mà không khớp số thẻ thì không đoán. */
function thvIdOf(value: string, options: readonly DmsThvOption[]): string | null {
  const exact = options.find((o) => o.ledgerText === value);
  if (exact) return exact.userId;
  const key = (s: string) => leadingName(s).toLocaleLowerCase('vi-VN');
  const ids = new Set(
    options.filter((o) => key(o.ledgerText ?? o.label) === key(value)).map((o) => o.userId),
  );
  return ids.size === 1 ? [...ids][0]! : null;
}

/** Một giá trị là con người trong lưới chi tiết hồ sơ: avatar ở dòng đầu, chữ giữ nguyên. */
export function DmsPersonValue({
  text,
  name,
  id,
}: {
  readonly text: string;
  readonly name: string;
  readonly id?: string | null;
}) {
  return (
    <span className="flex items-start gap-2">
      <Avatar name={name} id={id} size="sm" className="font-[family-name:var(--font)]" />
      <span className="min-w-0 pt-0.5">{text}</span>
    </span>
  );
}

/** Giá trị một cột sổ để hiển thị: thêm avatar nếu là con người, còn lại trả nguyên chữ. */
export function bookPersonValue(
  key: string,
  value: string,
  thvOptions: readonly DmsThvOption[],
): ReactNode {
  const isThv = key === THV_KEY;
  if (!isThv && !PARTY_KEYS.has(key)) return value;
  const name = leadingName(value);
  if (!name || (!isThv && looksLikeOrganization(name))) return value;
  return <DmsPersonValue text={value} name={name} id={isThv ? thvIdOf(value, thvOptions) : null} />;
}
