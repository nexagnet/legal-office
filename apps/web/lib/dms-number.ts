/**
 * Hàm thuần cho cột "số, ngày" của sổ (số hồ sơ tự cấp + ngày người nhập). Tách khỏi `lib/dms.ts` vì file đó dùng
 * `next/headers` (chỉ chạy ở server), còn các form client cần những hàm này.
 */
const DATE_ONLY = /^(ngày\s*)?\d{1,2}\s*[/\-.]\s*\d{1,2}\s*[/\-.]\s*\d{4}$/i;

/** Ghép số hồ sơ tự cấp với ngày người nhập ("037/2026/VB-THV ngày 31/10/2026"); giống `withCaseNumber` của API. */
export function withCaseNumber(caseNumber: string | null | undefined, entered: string): string {
  const n = (caseNumber ?? '').trim();
  const v = entered.trim();
  if (n === '') return v;
  if (v === '') return n;
  if (!DATE_ONLY.test(v)) return v;
  return `${n} ngày ${v.replace(/^ngày\s*/i, '')}`;
}

/** Ký hiệu cuối số hồ sơ, giống `dms_case_number_format` (0118): Vi bằng là VB-THV, Xác minh HĐDV-XM, Tổ chức THA HĐDV-THA, Tống đạt TĐ-TPL (0138). */
const CODE_OF_DOMAIN: Readonly<Record<string, string>> = {
  vibang: 'VB-THV',
  tongdat: 'TĐ-TPL',
  xacminh: 'HĐDV-XM',
  tochuc: 'HĐDV-THA',
};

/** Chữ mờ đặt trước ô ngày: số hồ sơ thật nếu đã có, chưa có (bản nháp) thì dạng "…/2026/VB-THV ngày". */
export function numberPrefix(domain: string, year: number, caseNumber?: string | null): string {
  const n = (caseNumber ?? '').trim();
  return `${n !== '' ? n : `…/${year}/${CODE_OF_DOMAIN[domain] ?? '?'}`} ngày`;
}

/** Giá trị đưa vào ô ngày: bỏ chữ "ngày" ở đầu nếu giá trị chỉ là ngày; giá trị cũ có cả số nhập tay giữ nguyên. */
export const dateOnly = (v: unknown): string => {
  const s = v === null || v === undefined ? '' : String(v).trim();
  return DATE_ONLY.test(s) ? s.replace(/^ngày\s*/i, '') : s;
};

/** Ví dụ số hồ sơ theo nghiệp vụ, để giải thích trên màn tạo hồ sơ (STT 30 → "030/2026/VB-THV"; mỗi nghiệp vụ ký hiệu riêng). */
export function caseNumberExample(domain: string, year: number): string {
  return `030/${year}/${CODE_OF_DOMAIN[domain] ?? '?'}`;
}
