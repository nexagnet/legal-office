// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { fields } from '../test-helpers';
import { readDeclaration, readDeclaredList } from './reader';

afterEach(() => {
  document.body.innerHTML = '';
});

const TABLE = (rows: string) => `<table>
  <thead><tr><th>Mã khai báo</th><th>Số vi bằng</th><th>Ngày lập vi bằng</th><th>Thừa hành viên lập vi bằng</th><th>Trạng thái</th></tr></thead>
  <tbody>${rows}</tbody></table>`;
const ROW_OK = `<tr><td>KB-1</td><td>37/2026/VB-THV</td><td>31/10/2026</td><td>NGUYỄN VĂN TEST - TEST-001</td><td>Chờ duyệt</td></tr>`;
const ROW_OTHER = `<tr><td>KB-2</td><td>38/2026/VB-THV</td><td>01/11/2026</td><td>Người Khác - OTHER-9</td><td>Đã tiếp nhận</td></tr>`;

describe('readDeclaration', () => {
  it('đọc đúng dòng có số vi bằng của hồ sơ trong bảng, bỏ qua dòng khác', () => {
    document.body.innerHTML = TABLE(ROW_OTHER + ROW_OK);
    const r = readDeclaration(document, fields)!;
    expect(r.code).toBe('KB-1');
    expect(r.status).toBe('Chờ duyệt');
    expect(r.observed).toMatchObject({
      soVibang: '37/2026/VB-THV',
      ngayLap: '31/10/2026',
      thvHoTen: fields.thvHoTen,
      thvSoThe: fields.thvSoThe,
      thongTinSuKien: null,
    });
  });
  it('không có dòng của hồ sơ thì null; hai dòng trùng số thì mơ hồ nên null', () => {
    document.body.innerHTML = TABLE(ROW_OTHER);
    expect(readDeclaration(document, fields)).toBeNull();
    document.body.innerHTML = TABLE(ROW_OK + ROW_OK);
    expect(readDeclaration(document, fields)).toBeNull();
  });
  it('ngày lệch được trả nguyên văn để server báo lệch', () => {
    document.body.innerHTML = TABLE(ROW_OK.replace('31/10/2026', '30/10/2026'));
    expect(readDeclaration(document, fields)!.observed.ngayLap).toBe('30/10/2026');
  });
  it('đọc được cả màn chi tiết dạng nhãn - giá trị', () => {
    document.body.innerHTML = `<dl>
      <dt>Mã khai báo</dt><dd>KB-9</dd>
      <dt>Số vi bằng</dt><dd>37/2026/VB-THV</dd>
      <dt>Ngày lập vi bằng</dt><dd>31/10/2026</dd>
      <dt>Trạng thái</dt><dd>Đã tiếp nhận</dd></dl>`;
    const r = readDeclaration(document, fields)!;
    expect(r).toMatchObject({ code: 'KB-9', status: 'Đã tiếp nhận' });
    expect(r.observed.soVibang).toBe('37/2026/VB-THV');
  });
  it('màn chi tiết của hồ sơ khác thì không nhận', () => {
    document.body.innerHTML = `<dl><dt>Mã khai báo</dt><dd>KB-9</dd><dt>Số vi bằng</dt><dd>99/2026/VB-THV</dd></dl>`;
    expect(readDeclaration(document, fields)).toBeNull();
  });
});

describe('readDeclaredList', () => {
  it('đọc mọi dòng của bảng đã khai báo; không có bảng như vậy thì rỗng', () => {
    document.body.innerHTML = TABLE(ROW_OTHER + ROW_OK);
    expect(readDeclaredList(document)).toEqual([
      { soVibang: '38/2026/VB-THV', ngayLap: '01/11/2026', code: 'KB-2', status: 'Đã tiếp nhận' },
      { soVibang: '37/2026/VB-THV', ngayLap: '31/10/2026', code: 'KB-1', status: 'Chờ duyệt' },
    ]);
    document.body.innerHTML = '<table><tr><th>Tên</th></tr><tr><td>x</td></tr></table>';
    expect(readDeclaredList(document)).toEqual([]);
  });
  it('đọc dư 1 dòng so với mức tối đa để biết danh sách bị cắt', () => {
    const rows = Array.from(
      { length: 600 },
      (_, i) =>
        `<tr><td>KB-${i}</td><td>${i + 1}/2026/VB-THV</td><td>x</td><td>y</td><td>z</td></tr>`,
    ).join('');
    document.body.innerHTML = TABLE(rows);
    expect(readDeclaredList(document)).toHaveLength(501);
  });
});
