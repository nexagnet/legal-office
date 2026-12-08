// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { PermissionTree } from '../components/permissions/PermissionTree';
import { PERMISSION_ACTIONS, PERMISSION_ACTIONS_SHOWN } from '../lib/permission-model';

afterEach(cleanup);

const codes = (domain: string, actions: readonly (readonly [string, string])[]) =>
  actions.flatMap(([a]) => [`${domain}.${a}.own`, `${domain}.${a}.all`]);

let latest = new Set<string>();

function Harness({ baseline, initial }: { baseline: Set<string>; initial: Set<string> }) {
  const [value, setValue] = useState<ReadonlySet<string>>(initial);
  latest = new Set(value);
  return <PermissionTree baseline={baseline} value={value} onChange={(n) => setValue(n)} />;
}

const block = (title: string) => screen.getByText(title).closest('details') as HTMLElement;

describe('PermissionTree: Chọn hết / Bỏ hết theo nghiệp vụ', () => {
  it('Bỏ hết bỏ mọi quyền của nghiệp vụ ở cả hai cột, kể cả quyền ẩn mà nhóm cho, và không đụng nghiệp vụ khác', () => {
    const vb = [...codes('vibang', PERMISSION_ACTIONS)];
    const td = codes('tongdat', PERMISSION_ACTIONS_SHOWN);
    const base = new Set([...vb, ...td]);
    render(<Harness baseline={base} initial={new Set(base)} />);
    fireEvent.click(within(block('Vi bằng')).getByRole('button', { name: 'Bỏ hết' }));
    expect([...latest].filter((c) => c.startsWith('vibang.'))).toEqual([]);
    expect(td.every((c) => latest.has(c))).toBe(true);
    expect(within(block('Vi bằng')).getByText('Đang có 0/5 hành động')).toBeTruthy();
    // Ô bị bỏ của nhóm hiện "Bỏ riêng" ở cả hai cột.
    expect(within(block('Vi bằng')).getAllByText('Bỏ riêng')).toHaveLength(10);
  });

  it('Chọn hết chỉ tick "Mọi hồ sơ" của 5 hành động (đã gồm hồ sơ do mình tạo), ô "do tôi tạo" mờ và không bị tick thừa', () => {
    render(<Harness baseline={new Set()} initial={new Set()} />);
    fireEvent.click(within(block('Tống đạt')).getByRole('button', { name: 'Chọn hết' }));
    const mine = [...latest].filter((c) => c.startsWith('tongdat.'));
    expect(mine).toHaveLength(5);
    expect(mine.every((c) => c.endsWith('.all'))).toBe(true);
    expect(within(block('Tống đạt')).getAllByText('Thêm riêng')).toHaveLength(5);
    expect(within(block('Tống đạt')).getAllByText(/Đã gồm trong/)).toHaveLength(5);
    expect(within(block('Tống đạt')).getByText('Đang có 5/5 hành động')).toBeTruthy();
  });

  it('Chọn hết giữ nguyên quyền "do tôi tạo" đã có sẵn, Bỏ hết bỏ cả hai cột', () => {
    const base = new Set(['vtdi.read.own', 'vtdi.draft.own']);
    render(<Harness baseline={base} initial={new Set(base)} />);
    const b = block('Văn thư · Văn bản đi');
    fireEvent.click(within(b).getByRole('button', { name: 'Chọn hết' }));
    expect(latest.has('vtdi.read.own')).toBe(true);
    expect(latest.has('vtdi.read.all')).toBe(true);
    fireEvent.click(within(b).getByRole('button', { name: 'Bỏ hết' }));
    expect(latest.size).toBe(0);
  });

  it('Bỏ hết rồi Chọn hết: đủ 5 hành động có "Mọi hồ sơ"', () => {
    const base = new Set(codes('vtden', PERMISSION_ACTIONS_SHOWN).slice(0, 3));
    render(<Harness baseline={base} initial={new Set(base)} />);
    const b = block('Văn thư · Văn bản đến');
    fireEvent.click(within(b).getByRole('button', { name: 'Bỏ hết' }));
    expect(latest.size).toBe(0);
    fireEvent.click(within(b).getByRole('button', { name: 'Chọn hết' }));
    expect(latest.size).toBe(5);
    expect(
      codes('vtden', PERMISSION_ACTIONS_SHOWN)
        .filter((c) => c.endsWith('.all'))
        .every((c) => latest.has(c)),
    ).toBe(true);
  });
});
