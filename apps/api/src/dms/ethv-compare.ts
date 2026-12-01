import { normalizeEthvContent, type EthvVibangFields } from './ethv-vibang';

export type EthvFieldKey = keyof EthvVibangFields;
export const ETHV_FIELD_KEYS: readonly EthvFieldKey[] = [
  'soVibang',
  'ngayLap',
  'thvHoTen',
  'thvSoThe',
  'thongTinSuKien',
];

/** Giá trị đọc lại từ eTHV sau khi gửi; null/thiếu = tiện ích không đọc được ô đó. */
export type EthvObserved = Partial<Record<EthvFieldKey, string | null>>;

export interface EthvComparison {
  readonly match: boolean;
  /** Ô đọc được nhưng khác nội dung hồ sơ. */
  readonly mismatch: readonly EthvFieldKey[];
  /** Ô không đọc lại được: không được coi là khớp. */
  readonly unobserved: readonly EthvFieldKey[];
}

const norm = (s: string): string => normalizeEthvContent(s);

/**
 * So giá trị đọc lại từ eTHV với 5 ô của hồ sơ (chỉ chuẩn hóa NFC, xuống dòng và khoảng trắng hai đầu; không đổi chữ). Chỉ trả tên ô,
 * không trả nội dung. Ô không đọc được tính là chưa xác nhận nên `match` = false.
 */
export function compareEthvObserved(
  expected: EthvVibangFields,
  observed: EthvObserved,
): EthvComparison {
  const mismatch: EthvFieldKey[] = [];
  const unobserved: EthvFieldKey[] = [];
  for (const k of ETHV_FIELD_KEYS) {
    const got = observed[k];
    if (got === null || got === undefined) {
      unobserved.push(k);
      continue;
    }
    if (norm(got) !== norm(expected[k])) mismatch.push(k);
  }
  return { match: mismatch.length === 0 && unobserved.length === 0, mismatch, unobserved };
}
