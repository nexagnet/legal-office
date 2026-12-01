// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EthvBatchCreate } from '../components/EthvBatchCreate';
import { EthvBatchRunner } from '../components/EthvBatchRunner';
import { EthvBatchSwitch } from '../components/EthvBatchSwitch';
import { batchNeedsAttention, type EthvBatchDetail } from '../lib/ethv-batch';
import * as push from '../lib/ethv-push';

const detail = (over: Partial<EthvBatchDetail['batch']> = {}, nextSeq: number | null = 1) =>
  ({
    batch: {
      id: 'b1',
      officeId: 'o1',
      createdBy: 'u1',
      createdAt: '2026-12-01T00:00:00Z',
      cap: 5,
      status: 'RUNNING',
      total: 2,
      done: 0,
      needsReview: 0,
      switchOn: true,
      ...over,
    },
    blocker: null,
    nextSeq,
    items: [
      {
        seq: 1,
        caseId: 'c1',
        caseNumber: 'VB-1',
        status: 'PENDING',
        attempts: 0,
        visible: true,
      },
      {
        seq: 2,
        caseId: 'c2',
        caseNumber: 'VB-2',
        status: 'PENDING',
        attempts: 0,
        visible: true,
      },
    ],
    events: [
      {
        id: 1,
        event: 'APPROVED',
        caseId: null,
        actorId: 'u1',
        at: '2026-12-01T00:00:00Z',
        detail: { count: 2 },
      },
    ],
  }) satisfies EthvBatchDetail;

const json = (status: number, body: unknown) =>
  Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('batchNeedsAttention', () => {
  it('cảnh báo khi cần xem lại, tạm dừng hoặc công tắc tắt', () => {
    expect(batchNeedsAttention('NEEDS_REVIEW')).toBe(true);
    expect(batchNeedsAttention('PAUSED')).toBe(true);
    expect(batchNeedsAttention('SWITCHED_OFF')).toBe(true);
    expect(batchNeedsAttention('RUNNING')).toBe(false);
    expect(batchNeedsAttention('FINISHED')).toBe(false);
  });
});

describe('EthvBatchRunner', () => {
  it('phát hồ sơ kế tiếp và đẩy phiếu sang tiện ích; không tự bấm Gửi', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation((url) =>
      String(url).endsWith('/next')
        ? (json(200, { ticket: 'v1.x.y', seq: 1, total: 2 }) as never)
        : (json(200, detail()) as never),
    );
    const pushSpy = vi.spyOn(push, 'pushTicketToExtension').mockResolvedValue({ ok: true });
    render(<EthvBatchRunner initial={detail()} userId="u1" isAdmin={false} />);
    fireEvent.click(screen.getByRole('button', { name: /Phát hồ sơ kế tiếp/ }));
    await waitFor(() => expect(pushSpy).toHaveBeenCalledWith('v1.x.y', 'u1'));
    expect(await screen.findByText(/tự bấm Gửi/)).toBeTruthy();
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/batches/b1/next'))).toBe(true);
  });

  it('máy chủ từ chối thì báo lỗi, không đẩy phiếu và tắt tự phát', async () => {
    vi.mocked(fetch).mockImplementation((url) =>
      String(url).endsWith('/next')
        ? (json(409, { code: 'ETHV_BATCH_DAILY_CAP' }) as never)
        : (json(200, detail()) as never),
    );
    const pushSpy = vi.spyOn(push, 'pushTicketToExtension').mockResolvedValue({ ok: true });
    render(<EthvBatchRunner initial={detail()} userId="u1" isAdmin={false} />);
    fireEvent.click(screen.getByLabelText(/Tự phát hồ sơ kế tiếp/));
    fireEvent.click(screen.getByRole('button', { name: /Phát hồ sơ kế tiếp/ }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(pushSpy).not.toHaveBeenCalled();
    expect((screen.getByLabelText(/Tự phát hồ sơ kế tiếp/) as HTMLInputElement).checked).toBe(
      false,
    );
  });

  it('tiện ích từ chối thì hiện lý do', async () => {
    vi.mocked(fetch).mockImplementation((url) =>
      String(url).endsWith('/next')
        ? (json(200, { ticket: 'v1.x.y', seq: 1, total: 2 }) as never)
        : (json(200, detail()) as never),
    );
    vi.spyOn(push, 'pushTicketToExtension').mockResolvedValue({
      ok: false,
      message: 'Tiện ích không trả lời. Tải lại trang rồi thử lại.',
    });
    render(<EthvBatchRunner initial={detail()} userId="u1" isAdmin={false} />);
    fireEvent.click(screen.getByRole('button', { name: /Phát hồ sơ kế tiếp/ }));
    expect(await screen.findByText(/Tiện ích không trả lời/)).toBeTruthy();
  });

  it('lô tạm dừng hoặc cần xem lại: cảnh báo và không cho phát tiếp', () => {
    render(
      <EthvBatchRunner
        initial={detail({ status: 'NEEDS_REVIEW', needsReview: 1 })}
        userId="u1"
        isAdmin={false}
      />,
    );
    expect(screen.getByRole('alert').textContent).toMatch(/Cần xem lại/);
    expect(
      (screen.getByRole('button', { name: /Phát hồ sơ kế tiếp/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('điều khiển lô chỉ dành cho Admin và bắt buộc có lý do', async () => {
    const { unmount } = render(<EthvBatchRunner initial={detail()} userId="u1" isAdmin={false} />);
    expect(screen.queryByText(/Điều khiển lô/)).toBeNull();
    unmount();

    vi.mocked(fetch).mockImplementation((url) =>
      String(url).endsWith('/control')
        ? (json(200, { ok: true, code: 'ETHV_BATCH_DID_PAUSE' }) as never)
        : (json(200, detail({ status: 'PAUSED' })) as never),
    );
    render(<EthvBatchRunner initial={detail()} userId="u1" isAdmin />);
    const pause = screen.getByRole('button', { name: 'Tạm dừng' }) as HTMLButtonElement;
    expect(pause.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: 'Kiểm tra thủ công' } });
    expect(pause.disabled).toBe(false);
    fireEvent.click(pause);
    await waitFor(() => {
      const call = vi.mocked(fetch).mock.calls.find(([u]) => String(u).endsWith('/control'));
      expect(call).toBeTruthy();
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({
        action: 'PAUSE',
        reason: 'Kiểm tra thủ công',
      });
    });
  });
});

describe('EthvBatchSwitch', () => {
  it('bật/tắt cần lý do và gửi đúng giá trị đảo', async () => {
    vi.mocked(fetch).mockImplementation(() => json(200, { ok: true }) as never);
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    render(<EthvBatchSwitch officeId="o1" enabled />);
    const btn = screen.getByRole('button', { name: /Tắt \(dừng khẩn cấp\)/ }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Lý do/), { target: { value: 'Nghi sai' } });
    fireEvent.click(btn);
    await waitFor(() => expect(reload).toHaveBeenCalled());
    const call = vi.mocked(fetch).mock.calls[0];
    expect(String(call?.[0])).toBe('/api/dms/offices/o1/ethv-switch');
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ enabled: false, reason: 'Nghi sai' });
  });
});

describe('EthvBatchCreate', () => {
  it('công tắc tắt thì không cho tạo lô', () => {
    render(<EthvBatchCreate officeId="o1" cap={5} switchOn={false} />);
    expect(screen.getByText(/Bật công tắc/)).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('chọn tối đa theo hạn mức; xem trước rồi mới duyệt; hồ sơ chưa sẵn sàng chặn duyệt', async () => {
    vi.mocked(fetch).mockImplementation((url) => {
      const u = String(url);
      if (u.endsWith('/reconcile'))
        return json(200, {
          missingOnEthv: [
            { caseId: 'c1', caseNumber: 'VB-1', dueDate: '2026-12-03', overdue: false },
            { caseId: 'c2', caseNumber: 'VB-2', dueDate: '2026-12-04', overdue: true },
          ],
        }) as never;
      if (u.endsWith('/preview'))
        return json(200, {
          items: [
            {
              caseId: 'c1',
              soVibang: '01/2026',
              ngayLap: '2026-12-01',
              ready: false,
              issues: [{ code: 'X', severity: 'error', message: 'Thiếu thừa hành viên' }],
              dueDate: '2026-12-03',
              overdue: false,
              hasScan: false,
            },
          ],
        }) as never;
      return json(200, {}) as never;
    });
    render(<EthvBatchCreate officeId="o1" cap={1} switchOn />);
    const first = (await screen.findByLabelText(/VB-1/)) as HTMLInputElement;
    const second = screen.getByLabelText(/VB-2/) as HTMLInputElement;
    fireEvent.click(first);
    fireEvent.click(second);
    expect(first.checked).toBe(true);
    expect(second.checked).toBe(false); // vượt hạn mức 1
    const approve = screen.getByRole('button', { name: /Duyệt lô/ }) as HTMLButtonElement;
    expect(approve.disabled).toBe(true); // chưa xem trước
    fireEvent.click(screen.getByRole('button', { name: 'Xem trước' }));
    expect(await screen.findByText(/Thiếu thừa hành viên/)).toBeTruthy();
    expect(approve.disabled).toBe(true); // hồ sơ chưa sẵn sàng
  });
});
