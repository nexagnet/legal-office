import { FIELD_KEYS, type EthvFields, type FieldKey } from '../lib/types';
import type { Observed } from './fill';
import { normValue } from './text';

export interface Comparison {
  readonly match: boolean;
  readonly mismatch: readonly FieldKey[];
  readonly unobserved: readonly FieldKey[];
}

/** So giá trị đọc lại với phiếu (cùng cách chuẩn hóa như server: NFC, LF, bỏ khoảng trắng hai đầu; không đổi chữ). */
export function compareObserved(expected: EthvFields, observed: Observed): Comparison {
  const mismatch: FieldKey[] = [];
  const unobserved: FieldKey[] = [];
  for (const k of FIELD_KEYS) {
    const got = observed[k];
    if (got === null || got === undefined) unobserved.push(k);
    else if (normValue(got) !== normValue(expected[k])) mismatch.push(k);
  }
  return { match: mismatch.length === 0 && unobserved.length === 0, mismatch, unobserved };
}
