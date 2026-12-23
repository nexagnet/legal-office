import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bookPersonValue } from '../components/DmsPersonValue';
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

describe('Avatar chỉ cho người có tài khoản ở chi tiết hồ sơ', () => {
  it('cột THV khớp tài khoản thì hiện ảnh, giữ nguyên chữ sổ', () => {
    // Số thẻ viết kiểu cũ (không có dấu hai chấm) vẫn nhận ra theo họ tên.
    show('thua_hanh_vien', 'Nguyễn Đức Nghĩa (số thẻ 16.01.THV)');
    expect(screen.getByRole('img', { name: 'Nguyễn Đức Nghĩa' }).getAttribute('src')).toBe(
      '/api/people/u-nghia/avatar?v=3',
    );
    expect(screen.getByText('Nguyễn Đức Nghĩa (số thẻ 16.01.THV)')).toBeTruthy();
  });

  it('khách hàng và tên không khớp tài khoản nào chỉ hiện chữ', () => {
    show('nguoi_yeu_cau', 'Đào Thị Thuỷ - Thôn Chương Dương');
    show('nguoi_yeu_cau', 'Nguyễn Đức Nghĩa, Hà Nội');
    show('thua_hanh_vien', 'Lê Văn Bình (số thẻ: 00.00.THV)');
    expect(screen.queryByRole('img')).toBeNull();
  });
});
