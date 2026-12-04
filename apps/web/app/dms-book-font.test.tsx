import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AttrInput } from '../components/AttrInput';
import { NumberDateInput } from '../components/NumberDateInput';
import { InfoGrid } from '../components/ui/case-detail';

afterEach(cleanup);

// Chủ dự án (04/12/2026): Times New Roman chỉ cho các trường ghi vào sổ S-0x; phần còn lại của giao diện giữ phông riêng.
describe('phông chữ của trường ghi sổ S-0x', () => {
  it('ô nhập cột sổ dùng lớp font-so (Times New Roman)', () => {
    render(<AttrInput name="nguoi_yeu_cau" />);
    expect(screen.getByRole('textbox').className).toContain('font-so');
  });

  it('ô số, ngày của cột tự cấp số cũng dùng font-so', () => {
    render(<NumberDateInput name="so_ngay_vi_bang" prefix="037/2026/VB-THV ngày" />);
    expect(screen.getByRole('textbox').className).toContain('font-so');
    expect(screen.getByTestId('number-prefix').className).toContain('font-so');
  });

  it('giá trị đọc của nội dung sổ dùng font-so, thông tin chung thì không', () => {
    const { container, rerender } = render(<InfoGrid bookFont items={[['Cột', 'Giá trị']]} />);
    expect(container.querySelector('dd')!.className).toContain('font-so');
    rerender(<InfoGrid items={[['Cột', 'Giá trị']]} />);
    expect(container.querySelector('dd')!.className).not.toContain('font-so');
  });
});
