import { describe, expect, it } from 'vitest';
import {
  decodeWords,
  encodeWords,
  highlightsFor,
  matchBoxes,
  phraseBoxes,
  wordsFromBboxHtml,
  wordsFromTsv,
} from './boxes';
import { searchTerms } from './text';

const HEAD = 'level\tpage\tblock\tpar\tline\tword\tleft\ttop\twidth\theight\tconf\ttext';
const tsv = (...rows: string[]) => [HEAD, ...rows].join('\n');

describe('wordsFromTsv', () => {
  it('đổi khung pixel sang tỷ lệ trang, bỏ dòng không phải chữ, chữ rỗng và conf âm', () => {
    const words = wordsFromTsv(
      tsv(
        '1\t1\t0\t0\t0\t0\t0\t0\t2000\t1000\t-1\t',
        '4\t1\t1\t1\t1\t0\t10\t10\t10\t10\t-1\t',
        '5\t1\t1\t1\t1\t1\t200\t100\t400\t50\t95\tNguyễn',
        '5\t1\t1\t1\t1\t2\t700\t100\t100\t50\t-1\tbỏ',
        '5\t1\t1\t1\t1\t3\t800\t100\t100\t50\t90\t ',
      ),
    );
    expect(words).toEqual([{ t: 'Nguyễn', x: 0.1, y: 0.1, w: 0.2, h: 0.05 }]);
  });
  it('không biết kích thước ảnh thì không trả khung (tránh toạ độ sai tỷ lệ)', () => {
    expect(wordsFromTsv(tsv('5\t1\t1\t1\t1\t1\t200\t100\t400\t50\t95\tabc'))).toEqual([]);
  });
});

describe('wordsFromBboxHtml', () => {
  const html = `<doc><page width="600.000000" height="800.000000">
<word xMin="60.0" yMin="80.0" xMax="120.0" yMax="96.0">Tống</word>
<word xMin="130.0" yMin="80.0" xMax="180.0" yMax="96.0">&amp;Đạt</word>
</page><page width="600" height="800"><word xMin="0" yMin="0" xMax="30" yMax="40">Trang2</word></page></doc>`;
  it('đọc từng trang, giải mã thực thể, đổi pt sang tỷ lệ', () => {
    const pages = wordsFromBboxHtml(html);
    expect(pages.map((p) => p.page)).toEqual([1, 2]);
    expect(pages[0]?.words[0]).toEqual({ t: 'Tống', x: 0.1, y: 0.1, w: 0.1, h: 0.02 });
    expect(pages[0]?.words[1]?.t).toBe('&Đạt');
    expect(pages[1]?.words).toHaveLength(1);
  });
  it('giới hạn số trang', () => {
    expect(wordsFromBboxHtml(html, 1)).toHaveLength(1);
  });
});

describe('mã hoá khung', () => {
  it('khứ hồi với sai số 1/10000, kẹp trong [0,1]', () => {
    const enc = encodeWords([
      { t: 'abc', x: 0.12345, y: 0.5, w: 0.2, h: 0.05 },
      { t: 'tràn', x: 1.5, y: -1, w: 0.1, h: 0.1 },
    ]);
    const back = decodeWords(enc);
    expect(back[0]).toMatchObject({ t: 'abc', x: 0.1235, y: 0.5, w: 0.2, h: 0.05 });
    expect(back[1]).toMatchObject({ x: 1, y: 0 });
  });
  it('bỏ qua dòng hỏng', () => {
    expect(decodeWords('rác\n1 2 3 4 ok\n1 2 3 x')).toHaveLength(1);
  });
});

describe('matchBoxes', () => {
  const w = (t: string, x = 0) => ({ t, x, y: 0, w: 0.1, h: 0.1 });
  it('khớp không dấu, không phân biệt hoa thường, bỏ dấu câu dính liền', () => {
    const words = [w('Nguyễn,', 0.1), w('VĂN', 0.2), w('Đạt.', 0.3), w('khác', 0.4)];
    expect(matchBoxes(words, searchTerms('nguyen dat')).map((b) => b.x)).toEqual([0.1, 0.3]);
  });
  it('chỉ từ khoá cuối khớp tiền tố, các từ trước phải khớp trọn từ', () => {
    const words = [w('nguyen', 0.1), w('nguyenxxx', 0.2), w('van', 0.3), w('vanthuy', 0.4)];
    expect(matchBoxes(words, ['van', 'nguy']).map((b) => b.x)).toEqual([0.1, 0.2, 0.3]);
  });
  it('không có từ khoá thì không tô gì', () => {
    expect(matchBoxes([w('abc')], [])).toEqual([]);
  });
});

describe('phraseBoxes', () => {
  const w = (t: string, x: number) => ({ t, x, y: 0, w: 0.05, h: 0.02 });
  const line = [
    w('Nghĩa', 0.1),
    w('vụ:', 0.2),
    w('Nguyễn', 0.3),
    w('Đức', 0.4),
    w('Nghĩa.', 0.5),
    w('Đức', 0.6),
  ];
  it('chỉ tô các chữ của đúng cụm, không tô chữ lẻ ngoài cụm', () => {
    expect(phraseBoxes(line, ['nguyen', 'duc', 'nghia']).map((b) => b.x)).toEqual([0.3, 0.4, 0.5]);
  });
  it('từ cuối khớp tiền tố, từ trước phải khớp trọn từ, đúng thứ tự', () => {
    expect(phraseBoxes(line, ['duc', 'ngh']).map((b) => b.x)).toEqual([0.4, 0.5]);
    expect(phraseBoxes(line, ['nguy', 'duc'])).toEqual([]);
    expect(phraseBoxes(line, ['nghia', 'duc']).map((b) => b.x)).toEqual([0.5, 0.6]);
  });
  it('chữ OCR dính nhiều mảnh vẫn khớp cụm, cụm có thể kéo qua hai dòng', () => {
    expect(
      phraseBoxes([w('nguyen,duc', 0.1), w('nghia', 0.2)], ['nguyen', 'duc', 'nghia']),
    ).toHaveLength(2);
  });
});

describe('highlightsFor', () => {
  const rows = [
    { page: 1, words: '10 10 100 20 xin' },
    { page: 3, words: '10 10 100 20 Tống\n200 10 100 20 đạt' },
  ];
  it('trả các trang có chữ khớp theo thứ tự trang', () => {
    const h = highlightsFor(rows, 'tong dat');
    expect(h.indexed).toBe(true);
    expect(h.pages).toHaveLength(1);
    expect(h.pages[0]).toMatchObject({ page: 3 });
    expect(h.pages[0]?.boxes).toHaveLength(2);
  });
  it('nhiều từ khoá: có trang chứa đúng cụm thì chỉ trả trang đó và chỉ tô cụm', () => {
    const r = [
      { page: 1, words: '10 10 100 20 nghĩa\n200 10 100 20 vụ' },
      {
        page: 2,
        words: '10 10 100 20 Nguyễn\n200 10 100 20 Đức\n400 10 100 20 Nghĩa\n600 10 100 20 Đức',
      },
    ];
    const h = highlightsFor(r, 'nguyễn đức nghĩa');
    expect(h.pages.map((p) => p.page)).toEqual([2]);
    expect(h.pages[0]?.boxes).toHaveLength(3);
  });
  it('nhiều từ khoá nhưng không trang nào có đúng cụm thì tô từng chữ khớp', () => {
    const r = [{ page: 1, words: '10 10 100 20 Nguyễn\n200 10 100 20 văn\n400 10 100 20 Nghĩa' }];
    expect(highlightsFor(r, 'nguyễn nghĩa').pages[0]?.boxes).toHaveLength(2);
  });
  it('chưa có khung lưu thì indexed = false', () => {
    expect(highlightsFor([], 'tong')).toEqual({ indexed: false, pages: [] });
  });
});

describe('phraseBoxes / highlightsFor: nhiều tình huống', () => {
  const w = (t: string, x: number, y = 0) => ({ t, x, y, w: 0.05, h: 0.02 });
  it('cụm kéo qua hai dòng (hết dòng sang dòng sau) vẫn tô đủ các chữ', () => {
    const words = [w('Nguyễn', 0.8, 0.1), w('Đức', 0.9, 0.1), w('Nghĩa', 0.1, 0.13)];
    expect(phraseBoxes(words, ['nguyen', 'duc', 'nghia'])).toHaveLength(3);
  });
  it('cụm lặp nhiều lần trên trang: tô cả hai lần, mỗi chữ một khung', () => {
    const words = [w('Đức', 0.1), w('Nghĩa', 0.2), w('và', 0.3), w('Đức', 0.4), w('Nghĩa', 0.5)];
    expect(phraseBoxes(words, ['duc', 'nghia']).map((b) => b.x)).toEqual([0.1, 0.2, 0.4, 0.5]);
  });
  it('chữ chen giữa cụm thì không phải cụm', () => {
    const words = [w('Nguyễn', 0.1), w('văn', 0.2), w('Đức', 0.3)];
    expect(phraseBoxes(words, ['nguyen', 'duc'])).toEqual([]);
  });
  it('ký tự rác không có chữ/số (~~~, |||) chen giữa bị bỏ qua, cụm vẫn khớp; không có từ khoá thì rỗng', () => {
    const words = [w('~~~', 0.1), w('Đức', 0.2), w('|||', 0.3), w('Nghĩa', 0.4)];
    expect(phraseBoxes(words, ['duc', 'nghia']).map((b) => b.x)).toEqual([0.2, 0.4]);
    expect(phraseBoxes(words, [])).toEqual([]);
    expect(phraseBoxes([], ['duc', 'nghia'])).toEqual([]);
  });
  it('số hồ sơ có dấu gạch chéo: các mảnh liền nhau là một cụm', () => {
    const words = [w('038/2026/VB-TPL', 0.1)];
    expect(phraseBoxes(words, ['038', '2026', 'vb', 'tpl'])).toHaveLength(1);
  });
  it('nhiều trang có cụm: trả đủ các trang đó theo thứ tự trang, bỏ trang chỉ có chữ lẻ', () => {
    const rows = [
      { page: 5, words: '10 10 100 20 Đức\n200 10 100 20 Nghĩa' },
      { page: 2, words: '10 10 100 20 Đức' },
      { page: 3, words: '10 10 100 20 Đức\n200 10 100 20 Nghĩa' },
    ];
    const h = highlightsFor(rows, 'đức nghĩa');
    expect(h.pages.map((p) => p.page)).toEqual([3, 5]);
  });
  it('gõ không dấu hay có dấu cho cùng khung', () => {
    const rows = [{ page: 1, words: '10 10 100 20 Nguyễn\n200 10 100 20 Đức' }];
    expect(highlightsFor(rows, 'nguyen duc')).toEqual(highlightsFor(rows, 'NGUYỄN ĐỨC'));
  });
  it('truy vấn chỉ toàn ký tự đặc biệt thì không tô gì', () => {
    const rows = [{ page: 1, words: '10 10 100 20 Đức' }];
    expect(highlightsFor(rows, '!!! ???').pages).toEqual([]);
  });
});
