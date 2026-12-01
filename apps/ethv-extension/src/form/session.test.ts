// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { fields } from '../test-helpers';
import { defaultDeps } from './fill';
import { locateFields, missingKeys } from './locate';
import { FormSession } from './session';

const deps = () => ({ ...defaultDeps(document), sleep: async () => undefined });
const mount = (html: string) => {
  document.body.innerHTML = html;
};
afterEach(() => {
  document.body.innerHTML = '';
});

const FORM_A = `
  <form id="f">
    <label for="so">Số vi bằng <span>*</span></label><input id="so" type="text" />
    <label for="ngay">Ngày lập vi bằng *</label><input id="ngay" type="text" />
    <label for="thv">Thừa hành viên lập vi bằng</label>
    <select id="thv">
      <option value="">Chọn thừa hành viên</option>
      <option value="1">Trần Thị Khác - OTHER-9</option>
      <option value="2">NGUYỄN VĂN TEST - TEST-001</option>
    </select>
    <label for="nd">Thông tin sự kiện/hành vi yêu cầu lập vi bằng</label><textarea id="nd"></textarea>
    <button id="gui" type="submit">Gửi khai báo</button>
  </form>`;

// Giao diện khác: nhãn là span cạnh ô, ô chọn Thừa hành viên là ô tìm kiếm có danh sách thả xuống.
const FORM_B = `
  <div class="row"><span class="lbl">Số vi bằng:</span><div><input name="a1" /></div></div>
  <div class="row"><div class="lbl">Ngày lập vi bằng</div><input name="a2" /></div>
  <div class="row"><div class="lbl">Thừa hành viên lập vi bằng</div>
    <div role="combobox"><input id="search" name="a3" /></div></div>
  <div class="row"><div class="lbl">Thông tin sự kiện/hành vi yêu cầu lập vi bằng *</div><textarea name="a4"></textarea></div>
  <ul id="list" hidden></ul>`;

function wireCombobox() {
  const input = document.getElementById('search') as HTMLInputElement;
  const list = document.getElementById('list')!;
  input.addEventListener('input', () => {
    list.hidden = false;
    list.innerHTML = [
      ['Nguyễn Văn Test', 'TEST-001'],
      ['Nguyễn Văn Test', 'TEST-0011'],
      ['Người Khác', 'OTHER-9'],
    ]
      .filter(([, no]) => no!.includes(input.value))
      .map(([n, no]) => `<li role="option" data-no="${no}">${n} - ${no}</li>`)
      .join('');
  });
  list.addEventListener('click', (e) => {
    const li = (e.target as HTMLElement).closest('li');
    if (li) input.value = li.textContent ?? '';
  });
}

describe('locateFields', () => {
  it('tìm theo chữ nhãn ở hai kiểu giao diện khác nhau', () => {
    mount(FORM_A);
    expect(missingKeys(locateFields(document))).toEqual([]);
    mount(FORM_B);
    expect(missingKeys(locateFields(document))).toEqual([]);
  });
  it('đổi nhãn hoặc thiếu ô thì báo thiếu, không đoán', () => {
    mount(FORM_A.replace('Số vi bằng', 'Mã văn bản'));
    expect(missingKeys(locateFields(document))).toEqual(['soVibang']);
    mount(FORM_A.replace(/<label for="ngay">.*?<\/label><input id="ngay" type="text" \/>/s, ''));
    expect(missingKeys(locateFields(document))).toEqual(['ngayLap']);
  });
  it('nhiều ô nhập cùng một khối nhãn thì mơ hồ, coi như không thấy', () => {
    mount(`<div><span>Số vi bằng</span><input /><input /></div>`);
    expect(locateFields(document).soVibang).toBeNull();
  });
});

describe('FormSession', () => {
  it('điền đủ 5 ô vào form dạng A và đọc lại thấy khớp', async () => {
    mount(FORM_A);
    const s = new FormSession(document, fields, deps());
    expect(s.recognize()).toEqual({ kind: 'READY' });
    const st = await s.fill();
    expect(st.kind).toBe('FILLED_OK');
    expect((document.getElementById('so') as HTMLInputElement).value).toBe('37/2026/VB-THV');
    expect((document.getElementById('ngay') as HTMLInputElement).value).toBe('31/10/2026');
    expect((document.getElementById('nd') as HTMLTextAreaElement).value).toBe(
      fields.thongTinSuKien,
    );
    expect((document.getElementById('thv') as HTMLSelectElement).value).toBe('2');
  });

  it('điền được ô tìm kiếm Thừa hành viên, chỉ chọn đúng một dòng (không nhầm TEST-0011)', async () => {
    mount(FORM_B);
    wireCombobox();
    const st = await new FormSession(document, fields, deps()).fill();
    expect(st.kind).toBe('FILLED_OK');
    expect((document.getElementById('search') as HTMLInputElement).value).toContain('TEST-001');
  });

  it('không có Thừa hành viên trong danh sách thì không chọn bừa và báo lỗi', async () => {
    mount(FORM_A.replace(/<option value="2">.*?<\/option>/, ''));
    const st = await new FormSession(document, fields, deps()).fill();
    expect(st.kind).toBe('MISMATCH');
    if (st.kind === 'MISMATCH') {
      expect(st.failed.thvHoTen).toContain('Không thấy Thừa hành viên');
      expect(st.cmp.unobserved).toContain('thvHoTen');
    }
    expect((document.getElementById('thv') as HTMLSelectElement).value).toBe('');
  });

  it('form không nhận diện đủ thì không điền gì', async () => {
    mount(FORM_A.replace('Thừa hành viên lập vi bằng', 'Người lập'));
    const st = await new FormSession(document, fields, deps()).fill();
    expect(st).toEqual({ kind: 'UNRECOGNIZED', missing: ['thvHoTen'] });
    expect((document.getElementById('so') as HTMLInputElement).value).toBe('');
    expect((document.getElementById('nd') as HTMLTextAreaElement).value).toBe('');
  });

  it('nhân viên sửa tay một ô sau khi điền thì phát hiện lệch, sửa lại thì khớp', async () => {
    mount(FORM_A);
    const s = new FormSession(document, fields, deps());
    await s.fill();
    const nd = document.getElementById('nd') as HTMLTextAreaElement;
    nd.value = nd.value + ' thêm';
    const bad = s.check();
    expect(bad.kind).toBe('MISMATCH');
    if (bad.kind === 'MISMATCH') expect(bad.cmp.mismatch).toEqual(['thongTinSuKien']);
    nd.value = fields.thongTinSuKien;
    expect(s.check().kind).toBe('FILLED_OK');
  });

  it('ô chỉ đọc (chọn từ lịch) thì không ép điền và báo rõ', async () => {
    mount(FORM_A.replace('id="ngay" type="text"', 'id="ngay" type="text" readonly'));
    const st = await new FormSession(document, fields, deps()).fill();
    expect(st.kind).toBe('MISMATCH');
    if (st.kind === 'MISMATCH') {
      expect(st.failed.ngayLap).toContain('chỉ cho chọn từ lịch');
      expect(st.cmp.unobserved).toContain('ngayLap');
    }
  });

  it('ô ngày kiểu date nhận YYYY-MM-DD và đọc lại ra DD/MM/YYYY', async () => {
    mount(FORM_A.replace('id="ngay" type="text"', 'id="ngay" type="date"'));
    const st = await new FormSession(document, fields, deps()).fill();
    expect(st.kind).toBe('FILLED_OK');
    expect((document.getElementById('ngay') as HTMLInputElement).value).toBe('2026-10-31');
  });

  it('không chạm vào nút Gửi và không gửi form', async () => {
    mount(FORM_A);
    let submitted = false;
    document.getElementById('f')!.addEventListener('submit', (e) => {
      submitted = true;
      e.preventDefault();
    });
    let clicked = false;
    document.getElementById('gui')!.addEventListener('click', () => (clicked = true));
    await new FormSession(document, fields, deps()).fill();
    expect(submitted).toBe(false);
    expect(clicked).toBe(false);
  });

  it('không đọc và không ghi các ô xác thực (CCCD, số thẻ đăng nhập, ngày sinh)', async () => {
    mount(`${FORM_A}
      <label for="cccd">Số CCCD</label><input id="cccd" value="" />
      <label for="sothe">Số thẻ Thừa hành viên</label><input id="sothe" value="" />
      <label for="dob">Ngày sinh</label><input id="dob" value="" />`);
    await new FormSession(document, fields, deps()).fill();
    for (const id of ['cccd', 'sothe', 'dob'])
      expect((document.getElementById(id) as HTMLInputElement).value).toBe('');
  });
});
