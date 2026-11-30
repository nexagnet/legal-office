import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OfficeSettingsForm } from '../components/OfficeSettingsForm';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn() } }));

afterEach(cleanup);

const props = {
  officeId: 'o1',
  legalName: 'A',
  displayName: 'B',
  logoVersion: null,
  branches: [],
};

describe('Cài đặt văn phòng', () => {
  it('nút Lưu nằm trong thẻ Thông tin pháp lý (không nằm ở page-head bị ẩn ở vùng Quản trị)', () => {
    render(<OfficeSettingsForm {...props} canEdit />);
    const save = screen.getByRole('button', { name: 'Lưu thay đổi' });
    expect(save.closest('.page-head')).toBeNull();
    expect(save.closest('section.form')).not.toBeNull();
    expect(save).toHaveProperty('type', 'submit');
  });

  it('không có nút Lưu khi không phải Admin', () => {
    render(<OfficeSettingsForm {...props} canEdit={false} />);
    expect(screen.queryByRole('button', { name: 'Lưu thay đổi' })).toBeNull();
  });
});
