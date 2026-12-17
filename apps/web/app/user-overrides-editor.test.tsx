import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UserOverridesEditor } from '../components/permissions/UserOverridesEditor';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

afterEach(cleanup);

const BASE = ['vtden.read.all'];

function editor(current: readonly string[], canEdit = true) {
  render(
    <UserOverridesEditor
      officeId="o1"
      userId="u1"
      baseline={BASE}
      current={current}
      groupOnly={[]}
      canEdit={canEdit}
    />,
  );
}

const back = () =>
  screen.getByRole('button', { name: 'Quay về đúng theo nhóm' }) as HTMLButtonElement;
const save = () => screen.getByRole('button', { name: 'Lưu quyền riêng' }) as HTMLButtonElement;

describe('UserOverridesEditor: nút "Quay về đúng theo nhóm"', () => {
  it('chưa có quyền riêng nào (đúng theo nhóm): không có gì để quay về nên nút mờ', () => {
    editor(BASE);
    expect(back().disabled).toBe(true);
    expect(save().disabled).toBe(true);
  });

  it('đang có "Thêm riêng": nút bấm được; bấm thì trở về nhóm, chờ bấm Lưu mới áp dụng', () => {
    editor([...BASE, 'vtden.read.own']);
    expect(back().disabled).toBe(false);
    expect(save().disabled).toBe(true);
    fireEvent.click(back());
    expect(back().disabled).toBe(true);
    expect(save().disabled).toBe(false);
    expect(screen.getByText(/Chưa lưu/)).toBeTruthy();
  });

  it('đang có "Bớt riêng" (bỏ một quyền của nhóm): nút bấm được', () => {
    editor([]);
    expect(back().disabled).toBe(false);
    fireEvent.click(back());
    expect(back().disabled).toBe(true);
    expect(save().disabled).toBe(false);
  });

  it('không có quyền sửa thì không hiện nút', () => {
    editor([...BASE, 'vtden.read.own'], false);
    expect(screen.queryByRole('button', { name: 'Quay về đúng theo nhóm' })).toBeNull();
  });
});
