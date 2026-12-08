import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DmsDomainTable } from '../components/DmsDomainTable';
import type { DmsBookRow, DmsBookSpec } from '../lib/dms';
import type { DmsSearchCase } from '../lib/dms-browse';
import { listLayoutFor, sttRange, vanThuLayout } from '../lib/dms-list-layout';

afterEach(() => cleanup());

const spec: DmsBookSpec = {
  code: 'S-02',
  domain: 'vibang',
  form: 'TP-THV-S-02',
  title: 'SỔ',
  source: 'case',
  columns: [
    { no: 1, heading: 'STT', key: 'stt' },
    { no: 2, heading: 'NGƯỜI YÊU CẦU', key: 'nguoi_yeu_cau' },
    { no: 3, heading: 'GHI CHÚ', key: 'ghi_chu' },
    { no: 4, heading: 'SỐ NGÀY', key: 'so_ngay_vi_bang' },
  ],
};
const bookRow: DmsBookRow = {
  stt: 6,
  case_id: 'c1',
  document_id: null,
  case_title: 'VB-1',
  case_attributes: {
    nguoi_yeu_cau: 'Cty CP Hòa Phát, Hà Nội',
    so_ngay_vi_bang: 'TEST-002/2026 ngày 24/10/2026',
  },
  doc_kind: null,
  doc_attributes: null,
};
const caseRow = (over: Partial<DmsSearchCase>): DmsSearchCase => ({
  id: 'c1',
  domain: 'vibang',
  title: 'VB-2610-0042',
  status: 'RECORDED',
  created_by: 'u1',
  created_at: '2026-10-24T03:00:00Z',
  recorded_at: '2026-10-25T03:00:00Z',
  document_count: 4,
  scan_count: 9,
  creator_name: null,
  branch_id: null,
  branch_name: null,
  doc_kinds: [],
  pending_count: 0,
  attributes: {},
  case_number: null,
  returned: false,
  phone: null,
  ...over,
});

describe('DmsDomainTable (Figma danh sách 4 nghiệp vụ)', () => {
  it('Vi bằng: 9 cột Figma + SĐT + Đã trả KQ, số hồ sơ, huy hiệu tài liệu/file/đủ scan, nút Xem · Tải', () => {
    const layout = listLayoutFor('vibang')!;
    expect(layout).toHaveLength(11);
    // 1144px của Figma + cột SĐT khách hàng (110) + Đã trả KQ (80).
    expect(layout.reduce((n, c) => n + c.width, 0)).toBe(1144 + 190);
    render(
      <DmsDomainTable
        rows={[
          caseRow({
            pending_count: 1,
            case_number: '030/2026/VB-THV',
            phone: '0912 345 678',
            returned: true,
          }),
        ]}
        caption="c"
        basePath="/dms/vi-bang"
        layout={layout}
        spec={spec}
        byCase={new Map([['c1', [bookRow]]])}
        sttLabel="STT"
        tableKey="t"
      />,
    );
    expect(screen.getAllByRole('columnheader')).toHaveLength(10);
    expect(screen.getByText('STT 6')).toBeTruthy();
    expect(screen.getByRole('link', { name: '030/2026/VB-THV' })).toBeTruthy();
    expect(screen.getByText('VB-2610-0042')).toBeTruthy();
    // Chip "Chờ duyệt sửa đổi" đã bỏ (N4).
    expect(screen.queryByText('Chờ duyệt')).toBeNull();
    expect(screen.getByText('0912 345 678')).toBeTruthy();
    const tick = screen.getByRole('checkbox', { name: 'Đã trả kết quả hồ sơ 030/2026/VB-THV' });
    expect((tick as HTMLInputElement).checked).toBe(true);
    // Không có quyền thêm tài liệu thì chỉ xem.
    expect((tick as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText('4 tài liệu')).toBeTruthy();
    expect(screen.getByText('9 file')).toBeTruthy();
    expect(screen.getByText('đủ scan')).toBeTruthy();
    expect(screen.getByText('Cty CP Hòa Phát')).toBeTruthy();
    expect(screen.getByText('Hà Nội')).toBeTruthy();
    expect(screen.getByText('TEST-002/2026')).toBeTruthy();
    expect(screen.getByText('24/10/2026')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Xem' }).getAttribute('href')).toBe('/dms/vi-bang/c1');
    expect(screen.getByRole('link', { name: 'Tải' }).getAttribute('href')).toBe(
      '/dms/vi-bang/c1?tab=scan',
    );
  });

  it('Nháp: chưa có STT, không dòng sổ, "Tiếp tục soạn" + "Hủy nháp" cho nháp của mình, "Chỉ xem (được cấp)" cho nháp người khác', () => {
    render(
      <DmsDomainTable
        rows={[
          caseRow({
            id: 'a',
            status: 'DRAFT',
            recorded_at: null,
            title: 'N1',
            created_by: 'u1',
            attributes: { nguoi_yeu_cau: 'Cty CP Hòa Phát', so_dien_thoai: '0988 111 222' },
          }),
          caseRow({ id: 'b', status: 'DRAFT', recorded_at: null, title: 'N2', created_by: 'u2' }),
        ]}
        caption="c"
        basePath="/dms/vi-bang"
        layout={listLayoutFor('vibang')!}
        spec={undefined}
        byCase={new Map()}
        sttLabel="STT"
        tableKey="t"
        draft={{ kind: 'nhap', userId: 'u1' }}
      />,
    );
    expect(screen.getAllByText('Chưa có STT')).toHaveLength(2);
    expect(screen.getByText('Cty CP Hòa Phát')).toBeTruthy();
    expect(screen.getByText('0988 111 222')).toBeTruthy();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.getAllByText('Bản nháp')).toHaveLength(2);
    expect(screen.getAllByText('Chưa ghi sổ')).toHaveLength(2);
    expect(screen.getAllByRole('link', { name: 'Tiếp tục soạn' })).toHaveLength(1);
    expect(screen.getAllByRole('link', { name: 'Hủy nháp' })).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Chỉ xem (được cấp)' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Tải scan lên' })).toBeNull();
  });

  it('Tống đạt: hai hàng tiêu đề, ba cột cơ quan gộp dưới "Cơ quan giao văn bản tống đạt"', () => {
    render(
      <DmsDomainTable
        rows={[caseRow({ domain: 'tongdat' })]}
        caption="c"
        basePath="/dms/tong-dat"
        layout={listLayoutFor('tongdat')!}
        spec={undefined}
        byCase={new Map()}
        sttLabel="STT"
        tableKey="t"
      />,
    );
    const group = screen.getByRole('columnheader', { name: 'Cơ quan giao văn bản tống đạt' });
    expect(group.getAttribute('colspan')).toBe('3');
    for (const name of ['Tòa án', 'Cơ quan THADS', 'Cơ quan kiểm sát'])
      expect(screen.getByRole('columnheader', { name })).toBeTruthy();
    expect(document.querySelectorAll('thead tr')).toHaveLength(2);
  });

  it('thiếu scan: huy hiệu đỏ, số file nhỏ bên dưới và nút Tải scan lên thay cho Xem', () => {
    render(
      <DmsDomainTable
        rows={[caseRow({ scan_count: 0 })]}
        caption="c"
        basePath="/dms/vi-bang"
        layout={listLayoutFor('vibang')!}
        spec={spec}
        byCase={new Map()}
        sttLabel="STT"
        tableKey="t"
      />,
    );
    const row = screen.getAllByRole('row')[1]!;
    expect(within(row).getByText('Thiếu scan')).toBeTruthy();
    expect(within(row).getByText('0 file')).toBeTruthy();
    expect(within(row).getByRole('link', { name: 'Tải scan lên' })).toBeTruthy();
    expect(within(row).queryByRole('link', { name: 'Tải' })).toBeNull();
  });

  it('bốn nghiệp vụ đều có bố cục tổng 1144px + 190px (SĐT, Đã trả KQ); Xác minh/Tổ chức gộp hai thông tin vào một ô', () => {
    for (const d of ['vibang', 'tongdat', 'xacminh', 'tochuc'])
      expect(listLayoutFor(d)!.reduce((n, c) => n + c.width, 0)).toBe(1144 + 190);
    const get = (k: string) => ({ ben_phai_thi_hanh_an: 'A', ben_duoc_thi_hanh_an: 'B' })[k] ?? '';
    const cell = listLayoutFor('tochuc')!.find((c) => c.id === 'ben')!.cell!(get, [get]);
    expect(cell).toEqual({ primary: 'Phải THA: A', secondary: 'Được THA: B' });
  });

  it('thứ tự cột theo sổ: Ghi chú ngay sau Thừa hành viên; Đã trả KQ, Tài liệu, Xem · Tải nằm sau cùng', () => {
    const ids = (d: string) => listLayoutFor(d)!.map((c) => c.id);
    const tail = ['returned', 'scan', 'actions'];
    for (const d of ['vibang', 'tongdat', 'xacminh', 'tochuc']) {
      const l = ids(d);
      expect(l.slice(-3)).toEqual(tail);
      expect(l[l.indexOf('thv') + 1]).toBe('ghi_chu');
    }
    expect(ids('xacminh').slice(1, 3)).toEqual(['phone', 'hd_qd']);
    expect(ids('tochuc').slice(1, 3)).toEqual(['phone', 'hd_qd']);
  });

  it('phông Times New Roman (font-so) chỉ ở tiêu đề và giá trị cột sổ; Đã trả KQ, Tài liệu, Xem · Tải giữ phông giao diện', () => {
    const { container } = render(
      <DmsDomainTable
        rows={[caseRow({ case_number: '030/2026/VB-THV' })]}
        caption="c"
        basePath="/dms/vi-bang"
        layout={listLayoutFor('vibang')!}
        spec={spec}
        byCase={new Map([['c1', [bookRow]]])}
        sttLabel="STT"
        tableKey="t-font"
      />,
    );
    const fontOf = (name: string) =>
      screen.getByRole('columnheader', { name: new RegExp(name) }).className.includes('font-so');
    expect(fontOf('Người yêu cầu lập vi bằng')).toBe(true);
    expect(fontOf('Ghi chú')).toBe(true);
    expect(fontOf('STT')).toBe(true);
    expect(fontOf('Đã trả KQ')).toBe(false);
    expect(fontOf('Tài liệu')).toBe(false);
    expect(fontOf('Xem')).toBe(false);
    const tds = [...container.querySelectorAll('tbody td')];
    const heads = [...container.querySelectorAll('thead th')];
    heads.slice(1).forEach((h, i) => {
      expect(tds[i]!.className.includes('font-so')).toBe(h.className.includes('font-so'));
    });
  });

  it('Tống đạt: dải STT (hồ sơ cũ nhiều dòng sổ)', () => {
    expect(sttRange([10, 11, 12, 13])).toBe('10–13');
    expect(sttRange([6])).toBe('6');
    expect(sttRange([])).toBe('—');
  });

  it('Tống đạt: mỗi hồ sơ một hàng phẳng giống 3 nghiệp vụ kia, tên cơ quan ở cột cơ quan, không có nút mở rộng', () => {
    const tdSpec: DmsBookSpec = {
      ...spec,
      code: 'S-01',
      domain: 'tongdat',
      source: 'case',
      columns: [
        { no: 1, heading: 'STT', key: 'stt' },
        { no: 2, heading: 'LOẠI', key: 'loai_van_ban' },
        { no: 3, heading: 'SỐ, NGÀY', key: 'so_ngay_van_ban', autoNumber: true },
        { no: 4, heading: 'Tòa án', key: 'co_quan_toa_an' },
        { no: 5, heading: 'Cơ quan THADS', key: 'co_quan_thads' },
        { no: 7, heading: 'NGÀY', key: 'ngay_tong_dat' },
      ],
    };
    const row: DmsBookRow = {
      ...bookRow,
      stt: 10,
      case_number: '010/2026/TĐ-TPL',
      document_id: null,
      case_attributes: {
        loai_van_ban: 'Giấy báo',
        so_ngay_van_ban: '10/10/2026',
        co_quan_toa_an: 'Tòa án nhân dân quận Hai Bà Trưng',
        ngay_tong_dat: '15/10/2026',
      },
    };
    render(
      <DmsDomainTable
        rows={[caseRow({ domain: 'tongdat', title: 'TĐ-1' })]}
        caption="c"
        basePath="/dms/tong-dat"
        layout={listLayoutFor('tongdat')!}
        spec={tdSpec}
        byCase={new Map([['c1', [row]]])}
        sttLabel="STT"
        tableKey="t"
      />,
    );
    expect(screen.getByText('STT 10')).toBeTruthy();
    expect(screen.getByText('Giấy báo')).toBeTruthy();
    expect(screen.getByText('010/2026/TĐ-TPL')).toBeTruthy();
    expect(screen.getByText('15/10/2026')).toBeTruthy();
    expect(screen.getByText('Tòa án nhân dân quận Hai Bà Trưng')).toBeTruthy();
    expect(screen.queryByText('✓')).toBeNull();
    expect(screen.queryByRole('button', { name: /dòng Sổ S-01/ })).toBeNull();
  });

  it('Văn thư: bố cục theo đúng thứ tự cột sổ + Scan + Xem · Tải, tổng 1144px, không có cột mã hồ sơ', () => {
    const vt: DmsBookSpec = {
      ...spec,
      code: 'VT-DEN',
      domain: 'vtden',
      columns: [
        { no: 1, heading: 'Ngày đến', key: 'ngay_den' },
        { no: 2, heading: 'Số đến', key: 'stt' },
        { no: 6, heading: 'Tên loại và trích yếu nội dung', key: 'title' },
      ],
    };
    const l = vanThuLayout(vt);
    expect(l.map((c) => c.id)).toEqual(['ngay_den', 'stt', 'title', 'scan', 'actions']);
    expect(l.reduce((n, c) => n + c.width, 0)).toBe(1144);
    render(
      <DmsDomainTable
        rows={[caseRow({ domain: 'vtden', scan_count: 2 })]}
        caption="c"
        basePath="/dms/van-ban-den"
        layout={l}
        spec={vt}
        byCase={new Map([['c1', [{ ...bookRow, stt: 4, case_title: 'Giấy mời' }]]])}
        sttLabel="Số đến"
        tableKey="t"
      />,
    );
    expect(screen.getByText('4')).toBeTruthy();
    expect(screen.getByText('Giấy mời')).toBeTruthy();
    expect(screen.getByText('2 scan')).toBeTruthy();
  });
});
