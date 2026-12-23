// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThvAssignAdmin } from '../components/ThvAssignAdmin';
import { DmsThvAssigneePanel } from '../components/DmsThvAssigneePanel';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
// Avatar tự tra ảnh qua fetch; chặn để `calls` chỉ còn lời gọi của màn đang thử.
vi.mock('../lib/avatar-versions', () => ({
  subscribeAvatars: () => () => {},
  avatarVersionSnapshot: () => null,
  requestAvatar: () => {},
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  refresh.mockClear();
});

const options = [
  {
    userId: 't1',
    label: 'A',
    ledgerText: 'Nguyễn A (số thẻ: 01)',
    branchNames: 'Bắc',
    officeBranchCount: 2,
  },
  {
    userId: 't2',
    label: 'B',
    ledgerText: 'Trần B (số thẻ: 02)',
    branchNames: 'Nam',
    officeBranchCount: 2,
  },
];

function stub(label = '1:0') {
  const calls: { method: string; url: string; body: Record<string, unknown> }[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    calls.push({
      method: String(init?.method),
      url: String(input),
      body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
    });
    return new Response(JSON.stringify({ code: 'OK', label }), { status: 200 });
  });
  return calls;
}

describe('Quản trị > Gắn THV', () => {
  it('không còn công tắc Tự động / Cấp tay và hàng chờ duyệt', () => {
    stub();
    render(<ThvAssignAdmin officeId="o1" stale={[]} unassigned={[]} options={options} />);
    expect(screen.queryByText(/Cấp tay/)).toBeNull();
    expect(screen.queryByText(/Chờ cấp quyền/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Chuyển sang/ })).toBeNull();
    expect(screen.getByText(/Cần chuyển THV/)).toBeTruthy();
  });

  it('bản nháp chưa có THV: gán theo gợi ý gom theo từng THV; chi nhánh hiện ngắn trong danh sách chọn', async () => {
    const calls = stub();
    const unassigned = [
      {
        case_id: 'c1',
        domain: 'vibang',
        title: 'Cũ 1',
        created_by_label: 'VT',
        created_at: '2026-12-01T00:00:00Z',
        ledger_text: 'Nguyễn A (số thẻ: 01)',
        suggested_thv: 't1',
        suggested_label: 'Nguyễn A',
      },
      {
        case_id: 'c2',
        domain: 'vibang',
        title: 'Cũ 2',
        created_by_label: 'VT',
        created_at: '2026-12-01T00:00:00Z',
        ledger_text: null,
        suggested_thv: null,
        suggested_label: null,
      },
    ];
    render(<ThvAssignAdmin officeId="o1" stale={[]} unassigned={unassigned} options={options} />);
    const opt = screen.getByRole('option', { name: 'Nguyễn A (số thẻ: 01)' });
    expect(opt.getAttribute('data-hint')).toBe('Bắc');
    fireEvent.click(screen.getByLabelText('Chọn tất cả bản nháp'));
    fireEvent.click(screen.getByRole('button', { name: 'Gán theo gợi ý (1)' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ url: '/api/dms/thv/assign-bulk' });
    expect(calls[0]!.body).toEqual({ officeId: 'o1', caseIds: ['c1'], thvUserId: 't1' });
  });
});

describe('THV phụ trách trên hồ sơ', () => {
  const base = {
    thvUserId: 't1',
    thvLabel: 'Nguyễn A',
    assignedByLabel: 'VT',
    assignedAt: '2026-12-17T01:00:00Z',
    assignId: 'a1',
  };
  it('hiện tình trạng và cảnh báo đỏ khi THV không còn hợp lệ', () => {
    render(
      <DmsThvAssigneePanel
        caseId="c1"
        assignee={{ ...base, status: 'ACTIVE', valid: false }}
        recorded={false}
        isAdmin={false}
        isMe={false}
        options={options}
      />,
    );
    expect(screen.getByText('Đang có quyền')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Nhờ Admin chuyển');
    expect(screen.queryByRole('button', { name: 'Đổi THV' })).toBeNull();
  });

  it('hồ sơ đã ghi sổ: chỉ Admin có nút Đổi THV, bắt buộc lý do', async () => {
    const calls = stub();
    render(
      <DmsThvAssigneePanel
        caseId="c1"
        assignee={{ ...base, status: 'ACTIVE', valid: true }}
        recorded
        isAdmin
        isMe={false}
        options={options}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Đổi THV' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(dialog.querySelector('select')!, { target: { value: 't2' } });
    fireEvent.change(dialog.querySelector('input')!, { target: { value: 'THV cũ đi vắng' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Đổi THV' }).at(-1)!);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ method: 'PUT', url: '/api/dms/cases/c1/thv-assignee' });
    expect(calls[0]!.body).toEqual({ thvUserId: 't2', ack: true, reason: 'THV cũ đi vắng' });
  });
});
