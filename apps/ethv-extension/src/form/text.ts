/** Chuẩn hóa chữ để so nhãn và giá trị: NFC, bỏ dấu sao/dấu hai chấm cuối, gộp khoảng trắng, không phân biệt hoa thường. */
export function norm(s: string): string {
  return s
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\s*:]+$/g, '')
    .toLowerCase();
}

/** Bỏ dấu tiếng Việt (để so họ tên khi eTHV hiển thị khác dấu hoặc viết hoa). */
export function stripDiacritics(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFC');
}

/** Giá trị ô nhiều dòng: đưa xuống dòng về LF, NFC, bỏ khoảng trắng hai đầu (giống phía server). */
export function normValue(s: string): string {
  return s.replace(/\r\n?/g, '\n').normalize('NFC').trim();
}

export function sameValue(a: string, b: string): boolean {
  return normValue(a) === normValue(b);
}

/** DD/MM/YYYY sang YYYY-MM-DD; null nếu không đúng dạng. */
export function ddmmyyyyToIso(s: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}
