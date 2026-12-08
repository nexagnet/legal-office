import { searchTerms, toSearchText } from './text';

/** Khung một chữ trên trang, tính theo tỷ lệ 0..1 của chiều rộng/cao trang (không phụ thuộc độ phân giải lúc dựng ảnh). */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
export interface OcrWord extends Box {
  readonly t: string;
}
export interface PageWords {
  readonly page: number;
  readonly words: readonly OcrWord[];
}

/** Số nguyên 0..SCALE cho mỗi toạ độ để cột lưu gọn (khoảng 25 byte một chữ). */
const SCALE = 10_000;
const MAX_WORD_LEN = 60;
/** Chặn trang quá đông chữ (ảnh nhiễu) để bảng không phình. */
const MAX_WORDS_PER_PAGE = 4000;
/** PDF có lớp chữ: không lưu toạ độ quá số trang này (tài liệu dài vẫn tìm được, chỉ không tô sáng phần sau). */
export const MAX_BOX_PAGES = 300;

const unit = (v: number): number => Math.max(0, Math.min(SCALE, Math.round(v * SCALE)));

function pushWord(out: OcrWord[], t: string, x: number, y: number, w: number, h: number): void {
  const text = t.trim();
  if (!text || /\s/.test(text) || out.length >= MAX_WORDS_PER_PAGE) return;
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return;
  out.push({ t: text.slice(0, MAX_WORD_LEN), x, y, w, h });
}

/**
 * Chữ và khung từ TSV của Tesseract (một trang ảnh). Dòng mức 1 cho kích thước ảnh, mức 5 là từng chữ (bỏ conf < 0 và chữ rỗng).
 * Trả mảng rỗng nếu không biết kích thước ảnh.
 */
export function wordsFromTsv(tsv: string): OcrWord[] {
  let width = 0;
  let height = 0;
  const rows: string[][] = [];
  for (const line of tsv.split('\n').slice(1)) {
    const c = line.replace(/\r$/, '').split('\t');
    if (c.length < 12) continue;
    if (c[0] === '1') {
      width = Number(c[8]);
      height = Number(c[9]);
    } else if (c[0] === '5') rows.push(c);
  }
  if (!(width > 0) || !(height > 0)) return [];
  const out: OcrWord[] = [];
  for (const c of rows) {
    if (Number(c[10]) < 0) continue;
    pushWord(
      out,
      c.slice(11).join('\t'),
      Number(c[6]) / width,
      Number(c[7]) / height,
      Number(c[8]) / width,
      Number(c[9]) / height,
    );
  }
  return out;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeEntities = (s: string): string =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return Number.isInteger(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });

/** Chữ và khung từ đầu ra `pdftotext -bbox` (lớp chữ có sẵn của PDF). Toạ độ gốc là điểm (pt), đổi sang tỷ lệ trang. */
export function wordsFromBboxHtml(html: string, maxPages = MAX_BOX_PAGES): PageWords[] {
  const pages: PageWords[] = [];
  const pageRe = /<page\s+width="([\d.]+)"\s+height="([\d.]+)"\s*>([\s\S]*?)<\/page>/g;
  let m: RegExpExecArray | null;
  while ((m = pageRe.exec(html)) && pages.length < maxPages) {
    const width = Number(m[1]);
    const height = Number(m[2]);
    const words: OcrWord[] = [];
    if (width > 0 && height > 0) {
      const wordRe =
        /<word\s+xMin="([\d.]+)"\s+yMin="([\d.]+)"\s+xMax="([\d.]+)"\s+yMax="([\d.]+)"\s*>([^<]*)<\/word>/g;
      let w: RegExpExecArray | null;
      while ((w = wordRe.exec(m[3] ?? ''))) {
        const x0 = Number(w[1]);
        const y0 = Number(w[2]);
        pushWord(
          words,
          decodeEntities(w[5] ?? ''),
          x0 / width,
          y0 / height,
          (Number(w[3]) - x0) / width,
          (Number(w[4]) - y0) / height,
        );
      }
    }
    pages.push({ page: pages.length + 1, words });
  }
  return pages;
}

/** Một trang thành chuỗi lưu trong DB: mỗi chữ một dòng "x y w h chữ" (số nguyên 0..10000). */
export function encodeWords(words: readonly OcrWord[]): string {
  return words
    .map(
      (w) => `${unit(w.x)} ${unit(w.y)} ${Math.max(1, unit(w.w))} ${Math.max(1, unit(w.h))} ${w.t}`,
    )
    .join('\n');
}

export function decodeWords(encoded: string): OcrWord[] {
  const out: OcrWord[] = [];
  for (const line of encoded.split('\n')) {
    const m = /^(\d+) (\d+) (\d+) (\d+) (.+)$/.exec(line);
    if (!m) continue;
    out.push({
      x: Number(m[1]) / SCALE,
      y: Number(m[2]) / SCALE,
      w: Number(m[3]) / SCALE,
      h: Number(m[4]) / SCALE,
      t: m[5] ?? '',
    });
  }
  return out;
}

/**
 * Các khung cần tô sáng cho từ khoá tìm kiếm (đã bỏ dấu bằng `searchTerms`). Cùng cách tách từ với chỉ mục tìm:
 * chữ khớp khi một mảnh [a-z0-9]+ (sau bỏ dấu) bằng một từ khoá, riêng từ khoá cuối khớp tiền tố như `toTsQuery`.
 */
export function matchBoxes(words: readonly OcrWord[], terms: readonly string[]): Box[] {
  if (terms.length === 0) return [];
  const last = terms[terms.length - 1] as string;
  const exact = new Set(terms);
  const out: Box[] = [];
  for (const w of words) {
    const pieces = toSearchText(w.t).match(/[a-z0-9]+/g) ?? [];
    if (pieces.some((p) => exact.has(p) || p.startsWith(last)))
      out.push({ x: w.x, y: w.y, w: w.w, h: w.h });
  }
  return out;
}

export interface HighlightPage {
  readonly page: number;
  readonly boxes: readonly Box[];
}

/** Gom khung khớp theo trang; chỉ giữ trang có khớp. `rows` là các dòng (page, words) đã lưu. */
export function highlightPages(
  rows: readonly { readonly page: number; readonly words: string }[],
  query: string,
): HighlightPage[] {
  const terms = searchTerms(query);
  return rows
    .map((r) => ({ page: r.page, boxes: matchBoxes(decodeWords(r.words), terms) }))
    .filter((p) => p.boxes.length > 0)
    .sort((a, b) => a.page - b.page);
}

export interface Highlights {
  /** Kết quả OCR của tệp này có lưu khung chữ (OCR sau khi có tính năng). false: chỉ mở được tệp, chưa tô sáng được. */
  readonly indexed: boolean;
  readonly pages: readonly HighlightPage[];
}

export function highlightsFor(
  rows: readonly { readonly page: number; readonly words: string }[],
  query: string,
): Highlights {
  return { indexed: rows.length > 0, pages: highlightPages(rows, query) };
}
