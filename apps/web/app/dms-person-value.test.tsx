import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bookPersonValue, leadingName } from '../components/DmsPersonValue';
import type { DmsThvOption } from '../lib/dms';

vi.mock('../lib/avatar-versions', () => ({
  subscribeAvatars: () => () => {},
  avatarVersionSnapshot: (id: string) => (id === 'u-nghia' ? 3 : null),
  requestAvatar: () => {},
}));

afterEach(cleanup);

const options: DmsThvOption[] = [
  {
    userId: 'u-nghia',
    label: 'Nghĩa (n@x.vn)',
    ledgerText: 'Nguyễn Đức Nghĩa (số thẻ: 16.01.THV)',
  },
];
const show = (key: string, value: string) =>
  render(<div>{bookPersonValue(key, value, options)}</div>);

describe('Avatar cho giá trị là con người ở chi tiết hồ sơ', () => {
  it('tách họ tên khỏi địa chỉ, số thẻ, người thứ hai', () => {
    expect(leadingName('Đào Thị Thuỷ - Thôn Chương Dương, Hà Nội')).toBe('Đào Thị Thuỷ');
    expect(leadingName('Nguyễn Đức Nghĩa (số thẻ 16.01.THV)')).toBe('Nguyễn Đức Nghĩa');
    expect(leadingName('Ông Trần Văn A và bà Lê Thị B')).toBe('Trần Văn A');
  });

  it('cột THV khớp được người thì hiện ảnh, giữ nguyên chữ sổ', () => {
    // Số thẻ viết kiểu cũ (không có dấu hai chấm) vẫn nhận ra theo họ tên.
    show('thua_hanh_vien', 'Nguyễn Đức Nghĩa (số thẻ 16.01.THV)');
    expect(screen.getByRole('img', { name: 'Nguyễn Đức Nghĩa' }).getAttribute('src')).toBe(
      '/api/people/u-nghia/avatar?v=3',
    );
    expect(screen.getByText('Nguyễn Đức Nghĩa (số thẻ 16.01.THV)')).toBeTruthy();
  });

  it('cá nhân yêu cầu có avatar chữ viết tắt; tổ chức và cột khác chỉ hiện chữ', () => {
    show('nguoi_yeu_cau', 'Đào Thị Thuỷ - Thôn Chương Dương');
    expect(screen.getByRole('img', { name: 'Đào Thị Thuỷ' }).textContent).toBe('ĐT');
    show('nguoi_yeu_cau', 'Công ty CP Hòa Phát, 12 Lê Duẩn');
    show('dia_chi_noi_lap', 'Xóm 3, thôn Chương Dương');
    expect(screen.getAllByRole('img')).toHaveLength(1);
  });
});
