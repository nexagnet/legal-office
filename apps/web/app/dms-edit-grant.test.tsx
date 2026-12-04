import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DmsDomainTable } from '../components/DmsDomainTable';
import { DmsEditGrantPanel, DmsEditGrantRequest } from '../components/DmsEditGrant';
import type { DmsBookSpec, DmsEditGrant } from '../lib/dms';
import type { DmsSearchCase } from '../lib/dms-browse';
import { listLayoutFor } from '../lib/dms-list-layout';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const pending: DmsEditGrant = {
  grant_id: 'g1',
  status: 'PENDING',
  requested_by: 'u2',
  requested_by_name: 'Nguyễn Văn A',
  requested_at: '2026-12-04T03:00:00Z',
  reason: 'Sai tên khách',
  expires_at: null,
};
const approved: DmsEditGrant = {
  ...pending,
  status: 'APPROVED',
  expires_at: '2026-12-05T03:00:00Z',
};

const spec: DmsBookSpec = {
  domain: 'vibang',
  code: 'S-02',
  form: 'TP-THV-S-02',
  title: 'SỔ',
  source: 'case',
  columns: [{ no: 1, heading: 'SỐ NGÀY', key: 'so_ngay_vi_bang' }],
};
const row = (over: Partial<DmsSearchCase>): DmsSearchCase =>
  ({
    id: 'c1',
    domain: 'vibang',
    title: 'VB-1',
    status: 'RECORDED',
    created_by: 'u1',
    created_at: '2026-10-24T03:00:00Z',
    recorded_at: '2026-10-25T03:00:00Z',
    document_count: 1,
    scan_count: 1,
    creator_name: null,
    branch_id: null,
    branch_name: null,
    doc_kinds: [],
    pending_count: 0,
    attributes: {},
    case_number: '030/2026/VB-THV',
    returned: false,
    phone: null,
    ...over,
  }) as DmsSearchCase;

describe('Cột "Đã trả KQ" với quyền sửa tạm thời', () => {
  it('hiện avatar người xin: chờ duyệt (nét đứt) và đang được sửa (nét liền), bấm vào mở hồ sơ', () => {
    render(
      <DmsDomainTable
        rows={[row({ edit_grant: pending }), row({ id: 'c2', edit_grant: approved })]}
        caption="c"
        basePath="/dms/vi-bang"
        layout={listLayoutFor('vibang')!}
        spec={spec}
        byCase={new Map()}
        sttLabel="STT"
        tableKey="t"
      />,
    );
    const wait = screen.getByRole('link', {
      name: 'Nguyễn Văn A xin sửa tạm thời, chờ Admin duyệt',
    });
    expect(wait.getAttribute('data-state')).toBe('pending');
    expect(wait.getAttribute('href')).toBe('/dms/vi-bang/c1');
    const active = screen.getByRole('link', { name: /Nguyễn Văn A được sửa tạm thời đến/ });
    expect(active.getAttribute('data-state')).toBe('active');
    expect(wait.textContent).toContain('Chờ duyệt sửa');
    expect(active.textContent).toContain('Đang được sửa');
    // Nhãn nằm ở cột STT · Mã hồ sơ, không chung ô với ô tích "Đã trả kết quả".
    expect(wait.closest('th')).toBeTruthy();
    expect(wait.closest('td')).toBeNull();
    // Ô tích "Đã trả kết quả" vẫn còn ở cả hai dòng.
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
  });

  it('hồ sơ không có yêu cầu thì không có avatar', () => {
    render(
      <DmsDomainTable
        rows={[row({ edit_grant: null })]}
        caption="c"
        basePath="/dms/vi-bang"
        layout={listLayoutFor('vibang')!}
        spec={spec}
        byCase={new Map()}
        sttLabel="STT"
        tableKey="t"
      />,
    );
    expect(screen.queryByRole('link', { name: /sửa tạm thời/ })).toBeNull();
  });
});

describe('Xin / duyệt / kết thúc quyền sửa tạm thời', () => {
  const ok = () => vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });

  it('nhân viên phải nhập lý do rồi gửi yêu cầu', async () => {
    const fetchMock = ok();
    vi.stubGlobal('fetch', fetchMock);
    render(<DmsEditGrantRequest caseId="c1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Xin sửa tạm thời' }));
    fireEvent.change(screen.getByLabelText('Lý do cần sửa'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi yêu cầu' }));
    expect(screen.getByText('Cần nhập lý do xin sửa.')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Lý do cần sửa'), { target: { value: 'Sai tên' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi yêu cầu' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/dms/cases/c1/edit-grants');
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ reason: 'Sai tên' });
  });

  it('Admin duyệt kèm thời hạn đã chọn, hoặc từ chối', async () => {
    const fetchMock = ok();
    vi.stubGlobal('fetch', fetchMock);
    render(<DmsEditGrantPanel grant={pending} isAdmin mine={false} />);
    fireEvent.change(screen.getByLabelText('Thời hạn cho sửa'), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: 'Duyệt' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/dms/edit-grants/g1/decision');
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ approve: true, hours: 8 });
    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'Từ chối' }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Từ chối' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toEqual({ approve: false });
  });

  it('người xin rút yêu cầu chờ; người được cấp kết thúc; Admin thu hồi; người khác chỉ đọc', async () => {
    const fetchMock = ok();
    vi.stubGlobal('fetch', fetchMock);
    const { rerender } = render(<DmsEditGrantPanel grant={pending} isAdmin={false} mine />);
    expect(screen.queryByRole('button', { name: 'Duyệt' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Rút yêu cầu' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/dms/edit-grants/g1/end');
    rerender(<DmsEditGrantPanel grant={approved} isAdmin={false} mine />);
    expect(screen.getByRole('button', { name: 'Kết thúc sửa' })).toBeTruthy();
    rerender(<DmsEditGrantPanel grant={approved} isAdmin mine={false} />);
    expect(screen.getByRole('button', { name: 'Thu hồi quyền sửa' })).toBeTruthy();
    rerender(<DmsEditGrantPanel grant={approved} isAdmin={false} mine={false} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('hiện thông báo lỗi của máy chủ', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue({ ok: false, json: async () => ({ code: 'EDIT_GRANT_NOT_PENDING' }) }),
    );
    render(<DmsEditGrantPanel grant={pending} isAdmin mine={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Từ chối' }));
    await screen.findByText('Yêu cầu này đã được xử lý rồi.');
  });
});
