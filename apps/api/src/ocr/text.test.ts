import { describe, expect, it } from 'vitest';
import { searchTerms, snippetAround, toSearchText, toTsQuery } from './text';

describe('chuẩn hoá tìm kiếm không dấu', () => {
  it('bỏ dấu tiếng Việt, đ thành d, giữ nguyên độ dài', () => {
    const s = 'Đặng Thị Hương, phố Huế — Hai Bà Trưng';
    const f = toSearchText(s);
    expect(f).toBe('dang thi huong, pho hue — hai ba trung');
    expect(f.length).toBe(s.length);
  });
  it('chuỗi dựng sẵn và chuỗi tổ hợp cho cùng kết quả', () => {
    expect(toSearchText('ệ'.normalize('NFD'))).toBe(toSearchText('ệ'.normalize('NFC')));
  });
  it('tsquery chỉ chứa từ an toàn, từ cuối khớp tiền tố', () => {
    expect(toTsQuery("Tống đạt'; DROP TABLE x & | !")).toBe('tong & dat & drop & table & x:*');
    expect(toTsQuery('  !!! ')).toBe('');
    expect(searchTerms('a a b')).toEqual(['a', 'b']);
  });
  it('đoạn trích lấy từ văn bản gốc có dấu', () => {
    const t = 'Biên bản tống đạt số 125/2026 cho ông Nguyễn Văn An';
    const s = snippetAround(t, ['nguyen'], 10);
    expect(s).toContain('Nguyễn Văn');
    expect(s.startsWith('…')).toBe(true);
  });
});

describe('snippetAround: ưu tiên đúng cụm', () => {
  const t = `${'Nghĩa vụ của các bên. '.repeat(8)}Thừa hành viên lập vi bằng: Nguyễn Đức Nghĩa. ${'Hết. '.repeat(30)}`;
  it('nhiều từ khoá thì cắt quanh đúng cụm, không quanh chữ lẻ xuất hiện sớm hơn', () => {
    const s = snippetAround(t, ['nguyen', 'duc', 'nghia'], 20);
    expect(s).toContain('Nguyễn Đức Nghĩa');
  });
  it('không có đúng cụm thì quay về từ khoá xuất hiện sớm nhất', () => {
    expect(snippetAround('abc nguyen xyz duc', ['duc', 'nguyen'], 12)).toContain('nguyen');
  });
});

describe('searchTerms / toTsQuery: nhiều kiểu gõ', () => {
  it.each([
    ['nguyễn đức nghĩa', 'nguyen & duc & nghia:*'],
    ['Nguyễn Đức Nghĩa', 'nguyen & duc & nghia:*'],
    ['NGUYEN DUC NGHIA', 'nguyen & duc & nghia:*'],
    ['  nguyễn   đức\tnghĩa  ', 'nguyen & duc & nghia:*'],
    ['đức', 'duc:*'],
    ['038/2026/VB-TPL', '038 & 2026 & vb & tpl:*'],
    ['Đào Thị Thuý', 'dao & thi & thuy:*'],
  ])('%s -> %s', (q, expected) => {
    expect(toTsQuery(q)).toBe(expected);
  });
  it('gõ chuỗi tổ hợp (NFD, kiểu một số bàn phím) ra cùng truy vấn với chuỗi dựng sẵn', () => {
    const q = 'nguyễn đức nghĩa';
    expect(toTsQuery(q.normalize('NFD'))).toBe(toTsQuery(q.normalize('NFC')));
  });
  it('tối đa 8 từ khoá, bỏ trùng, giữ thứ tự gõ', () => {
    expect(searchTerms('a1 b2 c3 d4 e5 f6 g7 h8 i9 j10')).toHaveLength(8);
    expect(searchTerms('đức nghĩa đức')).toEqual(['duc', 'nghia']);
  });
});

describe('snippetAround: nhiều tình huống', () => {
  it('cụm có dấu câu và xuống dòng xen giữa vẫn là một cụm', () => {
    const t = `${'xxxx '.repeat(40)}Nguyễn,\n  Đức - Nghĩa ${'yyyy '.repeat(40)}`;
    expect(snippetAround(t, ['nguyen', 'duc', 'nghia'], 15)).toContain('Nguyễn, Đức - Nghĩa');
  });
  it('từ cuối khớp tiền tố trong cụm', () => {
    const t = `${'zzzz '.repeat(30)}ông Nguyễn Đức Nghiêm ${'kkkk '.repeat(30)}`;
    expect(snippetAround(t, ['duc', 'nghi'], 12)).toContain('Đức Nghiêm');
  });
  it('từ khoá không có trong văn bản thì lấy đầu văn bản, không lỗi', () => {
    expect(snippetAround('Văn bản ngắn', ['khongco'], 70)).toBe('Văn bản ngắn');
    expect(snippetAround('', ['a'], 70)).toBe('');
  });
  it('từ đứng trước phải khớp trọn từ: "ao đức" không khớp "Bảo Đức" mà tìm đúng chỗ có "ao Đức"', () => {
    const t = `Bảo Đức ${'bbbb '.repeat(30)}ao Đức`;
    const s = snippetAround(t, ['ao', 'duc'], 10);
    expect(s).toContain('ao Đức');
    expect(s).not.toContain('Bảo');
  });
});
