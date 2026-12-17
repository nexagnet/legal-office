// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThvAssignAdmin } from '../components/ThvAssignAdmin';
import { DmsThvAssigneePanel } from '../components/DmsThvAssigneePanel';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));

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
const mode = { mode: 'MANUAL' as const, changedAt: null, changedByLabel: null, reason: null };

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

const pending = [
  {
    id: 'p1',
    case_id: 'c1',
    domain: 'vibang',
    case_number: null,
    title: 'Hồ sơ nháp 1',
    thv_label: 'Nguyễn A',
    assigned_by_label: 'Văn thư X',
    assigned_at: '2026-12-17T01:00:00Z',
    valid: true,
  },
];

describe('Quản trị > Gắn THV', () => {
  it('Cấp tay: duyệt yêu cầu đã chọn gọi một lần với danh sách mã', async () => {
    const calls = stub();
    render(
      <ThvAssignAdmin
        officeId="o1"
        mode={mode}
        pending={pending}
        stale={[]}
        unassigned={[]}
        options={options}
      />,
    );
    expect(screen.getByText(/Đang để:/).textContent).toContain('Cấp tay');
    fireEvent.click(screen.getByLabelText('Chọn tất cả yêu cầu'));
    fireEvent.click(screen.getByRole('button', { name: 'Cấp quyền (1)' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ method: 'POST', url: '/api/dms/thv/assign-decide' });
    expect(calls[0]!.body).toEqual({ ids: ['p1'], approve: true });
  });

  it('từ chối bắt buộc nhập lý do', async () => {
    const calls = stub();
    render(
      <ThvAssignAdmin
        officeId="o1"
        mode={mode}
        pending={pending}
        stale={[]}
        unassigned={[]}
        options={options}
      />,
    );
    fireEvent.click(screen.getByLabelText('Chọn tất cả yêu cầu'));
    fireEvent.click(screen.getByRole('button', { name: 'Từ chối (1)' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = screen.getByRole('button', { name: 'Từ chối' });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(dialog.querySelector('input')!, { target: { value: 'Sai THV' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.body).toEqual({ ids: ['p1'], approve: false, note: 'Sai THV' });
  });

  it('đổi công tắc phải có lý do và gửi đúng chế độ mới', async () => {
    const calls = stub();
    render(
      <ThvAssignAdmin
        officeId="o1"
        mode={mode}
        pending={[]}
        stale={[]}
        unassigned={[]}
        options={options}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Chuyển sang Tự động' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(dialog.querySelector('input')!, { target: { value: 'Văn phòng nhỏ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Chuyển' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ method: 'PUT', url: '/api/dms/thv/assign-mode' });
    expect(calls[0]!.body).toEqual({ officeId: 'o1', mode: 'AUTO', reason: 'Văn phòng nhỏ' });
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
    render(
      <ThvAssignAdmin
        officeId="o1"
        mode={mode}
        pending={[]}
        stale={[]}
        unassigned={unassigned}
        options={options}
      />,
    );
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
        assignee={{ ...base, status: 'PENDING', valid: false }}
        recorded={false}
        isAdmin={false}
        isMe={false}
        options={options}
      />,
    );
    expect(screen.getByText('Chờ Admin cấp')).toBeTruthy();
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
