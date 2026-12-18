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
        case_status: 'DRAFT',
        case_number: null,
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
        case_status: 'DRAFT',
        case_number: null,
      },
    ];
    render(<ThvAssignAdmin officeId="o1" stale={[]} unassigned={unassigned} options={options} />);
    const opt = screen.getByRole('option', { name: 'Nguyễn A (số thẻ: 01)' });
    expect(opt.getAttribute('data-hint')).toBe('Bắc');
    fireEvent.click(screen.getByLabelText('Chọn tất cả hồ sơ đang lọc'));
    fireEvent.click(screen.getByRole('button', { name: 'Gán theo gợi ý (1)' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ url: '/api/dms/thv/assign-bulk' });
    expect(calls[0]!.body).toEqual({ officeId: 'o1', caseIds: ['c1'], thvUserId: 't1' });
  });
});

describe('Gắn THV hàng loạt: tình trạng, bộ lọc, chọn tất cả', () => {
  const row = (
    id: string,
    status: 'DRAFT' | 'RECORDED',
    by: string,
    hint: string | null = null,
  ) => ({
    case_id: id,
    domain: 'vibang',
    title: `Hồ sơ ${id}`,
    created_by_label: by,
    created_at: '2026-12-01T00:00:00Z',
    ledger_text: null,
    suggested_thv: hint,
    suggested_label: hint ? 'Nguyễn A' : null,
    case_status: status,
    case_number: status === 'RECORDED' ? `00${id.slice(1)}/2026/VB-THV` : null,
  });
  const rows = [
    row('c1', 'DRAFT', 'VT 1'),
    row('c2', 'DRAFT', 'VT 2'),
    row('c3', 'RECORDED', 'VT 1', 't1'),
    row('c4', 'RECORDED', 'VT 2'),
  ];

  it('mỗi dòng cho biết bản nháp hay đã ghi sổ', () => {
    stub();
    render(<ThvAssignAdmin officeId="o1" stale={[]} unassigned={rows} options={options} />);
    expect(screen.getAllByText('Bản nháp').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('Đã ghi sổ').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/003\/2026\/VB-THV/)).toBeTruthy();
  });

  it('lọc theo tình trạng rồi chọn tất cả: chỉ gán các dòng đang lọc, không cần lý do với bản nháp', async () => {
    const calls = stub('2:0');
    render(<ThvAssignAdmin officeId="o1" stale={[]} unassigned={rows} options={options} />);
    fireEvent.change(screen.getByLabelText('Tình trạng'), { target: { value: 'DRAFT' } });
    expect(screen.getByText(/Đang lọc 2 \/ 4 hồ sơ/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Chọn tất cả hồ sơ đang lọc'));
    expect(screen.getByText(/đã chọn 2/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Gán cho THV'), { target: { value: 't2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gán (2)' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.body).toEqual({ officeId: 'o1', caseIds: ['c1', 'c2'], thvUserId: 't2' });
  });

  it('đổi bộ lọc không làm gán nhầm hồ sơ đang bị ẩn', () => {
    stub();
    render(<ThvAssignAdmin officeId="o1" stale={[]} unassigned={rows} options={options} />);
    fireEvent.click(screen.getByLabelText('Chọn tất cả hồ sơ đang lọc'));
    expect(screen.getByText(/đã chọn 4/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Người tạo'), { target: { value: 'VT 1' } });
    expect(screen.getByText(/đã chọn 2/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('THV gợi ý'), { target: { value: '__none' } });
    expect(screen.getByText(/đã chọn 1/)).toBeTruthy();
  });

  it('chọn lẫn hồ sơ đã ghi sổ: hỏi lý do rồi gửi kèm lý do', async () => {
    const calls = stub('4:0');
    render(<ThvAssignAdmin officeId="o1" stale={[]} unassigned={rows} options={options} />);
    fireEvent.click(screen.getByLabelText('Chọn tất cả hồ sơ đang lọc'));
    fireEvent.change(screen.getByLabelText('Gán cho THV'), { target: { value: 't1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gán (4)' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('2 hồ sơ đã ghi sổ');
    expect(calls).toHaveLength(0);
    fireEvent.change(dialog.querySelector('input,textarea')!, {
      target: { value: 'Bổ sung THV phụ trách' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Gán', hidden: false }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.body).toEqual({
      officeId: 'o1',
      caseIds: ['c1', 'c2', 'c3', 'c4'],
      thvUserId: 't1',
      reason: 'Bổ sung THV phụ trách',
    });
  });

  it('hơn 200 hồ sơ: tự chia lô 200 và cộng dồn kết quả', async () => {
    const calls = stub('200:0');
    const many = Array.from({ length: 250 }, (_, i) => row(`c${i + 1}`, 'DRAFT', 'VT 1'));
    render(<ThvAssignAdmin officeId="o1" stale={[]} unassigned={many} options={options} />);
    fireEvent.click(screen.getByLabelText('Chọn tất cả hồ sơ đang lọc'));
    fireEvent.change(screen.getByLabelText('Gán cho THV'), { target: { value: 't1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gán (250)' }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect((calls[0]!.body.caseIds as string[]).length).toBe(200);
    expect((calls[1]!.body.caseIds as string[]).length).toBe(50);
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
