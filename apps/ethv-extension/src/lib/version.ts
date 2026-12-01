/** Phiên bản tiện ích. Phải trùng `version` trong manifest (build kiểm). */
export const EXTENSION_VERSION = '0.1.0';

/** So sánh phiên bản dạng a.b.c; phần thiếu coi là 0. Trả âm/0/dương. Chuỗi không hợp lệ thì NaN. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.');
  const pb = b.split('.');
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i += 1) {
    const x = Number(pa[i] ?? '0');
    const y = Number(pb[i] ?? '0');
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0) return Number.NaN;
    if (x !== y) return x - y;
  }
  return 0;
}
