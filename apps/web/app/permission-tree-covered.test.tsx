// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { PermissionTree } from '../components/permissions/PermissionTree';

afterEach(cleanup);

let latest = new Set<string>();

function Harness({ baseline, initial }: { baseline: Set<string>; initial: Set<string> }) {
  const [value, setValue] = useState<ReadonlySet<string>>(initial);
  latest = new Set(value);
  return <PermissionTree baseline={baseline} value={value} onChange={(n) => setValue(n)} />;
}

const block = (title: string) => screen.getByText(title).closest('details') as HTMLElement;
const box = (title: string, code: string) =>
  within(block(title)).getByLabelText(
    // aria-label là nhãn quyền đầy đủ; tìm theo hành động và phạm vi.
    code,
  ) as HTMLInputElement;

describe('PermissionTree: "Mọi hồ sơ" đã gồm "Hồ sơ do tôi tạo"', () => {
  it('có "Mọi hồ sơ" thì ô "do tôi tạo" cùng dòng bị khóa và ghi "Đã gồm trong…"', () => {
    const base = new Set(['vtden.read.all']);
    render(<Harness baseline={base} initial={new Set(base)} />);
    const own = box(
      'Văn thư · Văn bản đến',
      'Văn thư · Văn bản đến · Xem hồ sơ (Hồ sơ do tôi tạo)',
    );
    expect(own.disabled).toBe(true);
    expect(own.closest('label')?.getAttribute('data-covered')).toBe('true');
    expect(
      within(own.closest('label') as HTMLElement).getByText(
        /Đã gồm trong .*Mọi hồ sơ của văn phòng/,
      ),
    ).toBeTruthy();
    // Hành động khác chưa có "Mọi hồ sơ" thì ô vẫn tích được.
    const other = box(
      'Văn thư · Văn bản đến',
      'Văn thư · Văn bản đến · Tải tệp, in (Hồ sơ do tôi tạo)',
    );
    expect(other.disabled).toBe(false);
  });

  it('tick "Mọi hồ sơ" thì ô "do tôi tạo" mờ ngay; bỏ tick thì dùng lại được', () => {
    render(<Harness baseline={new Set()} initial={new Set()} />);
    const t = 'Vi bằng';
    const own = () => box(t, 'Vi bằng · Xem hồ sơ (Hồ sơ do tôi tạo)');
    expect(own().disabled).toBe(false);
    fireEvent.click(box(t, 'Vi bằng · Xem hồ sơ (Mọi hồ sơ của văn phòng)'));
    expect(own().disabled).toBe(true);
    fireEvent.click(box(t, 'Vi bằng · Xem hồ sơ (Mọi hồ sơ của văn phòng)'));
    expect(own().disabled).toBe(false);
  });

  it('quyền riêng thừa có sẵn trong dữ liệu chỉ hiển thị: vẫn giữ trong tập quyền, không bị xóa', () => {
    const base = new Set(['vtdi.draft.all', 'vtdi.draft.own']);
    render(<Harness baseline={base} initial={new Set(base)} />);
    const own = box(
      'Văn thư · Văn bản đi',
      'Văn thư · Văn bản đi · Tạo, sửa, hủy bản nháp (Hồ sơ do tôi tạo)',
    );
    expect(own.disabled).toBe(true);
    expect(own.checked).toBe(true);
    fireEvent.click(own);
    expect(latest.has('vtdi.draft.own')).toBe(true);
    expect(latest.has('vtdi.draft.all')).toBe(true);
  });

  it('có lời giải thích đời thường phía trên bảng', () => {
    render(<Harness baseline={new Set()} initial={new Set()} />);
    expect(
      within(block('Tống đạt')).getByText(/đã gồm cả hồ sơ do chính người đó tạo/),
    ).toBeTruthy();
  });
});
