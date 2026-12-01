// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DmsEthvPanel } from '../components/DmsEthvPanel';
import { DmsEthvPushButton } from '../components/DmsEthvPushButton';
import { DmsEthvStatus } from '../components/DmsEthvStatus';
import { EthvBridge } from '../components/EthvBridge';
import { EXT_SOURCE, PAGE_SOURCE, answerExtRequest, asExtRequest } from '../lib/ethv-bridge';
import { summarizeEthvEvents, type EthvEventRow, type EthvExport } from '../lib/dms-ethv';

/** jsdom không điền `source`/`origin` khi gọi postMessage, nên bản thử tự dựng thông điệp như trình duyệt thật. */
const fromExt = (data: Record<string, unknown>) =>
  window.dispatchEvent(
    new MessageEvent('message', {
      data: { source: EXT_SOURCE, v: 1, ...data },
      source: window,
      origin: window.location.origin,
    }),
  );

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ev = (event: string, over: Partial<EthvEventRow> = {}): EthvEventRow => ({
  id: 1,
  ticket_id: 't',
  event,
  actor_id: 'u',
  at: '2026-12-01T00:00:00Z',
  ethv_code: null,
  ethv_status: null,
  detail: null,
  ...over,
});

describe('summarizeEthvEvents', () => {
  it('chưa có sự kiện hoặc mới chỉ phát/bắt đầu thì chưa khai báo', () => {
    expect(summarizeEthvEvents([]).declared).toBe(false);
    expect(summarizeEthvEvents([ev('BEGUN'), ev('ISSUED')]).declared).toBe(false);
  });
  it('sự kiện hoàn tất mới nhất quyết định; mở lại thì về chưa khai báo', () => {
    const done = ev('COMPLETED_MISMATCH', {
      ethv_code: 'MA-1',
      detail: { mismatch: ['thvSoThe'], unobserved: [], contentChanged: false },
    });
    expect(summarizeEthvEvents([ev('BEGUN'), done])).toMatchObject({
      declared: true,
      code: 'MA-1',
      match: false,
      mismatch: ['thvSoThe'],
    });
    expect(summarizeEthvEvents([ev('REOPENED'), done]).declared).toBe(false);
    expect(
      summarizeEthvEvents([ev('COMPLETED_MATCH', { ethv_code: 'MA-2' }), ev('REOPENED'), done]),
    ).toMatchObject({
      declared: true,
      match: true,
    });
  });
});

describe('cầu nối với tiện ích', () => {
  it('chỉ hiểu lời nhờ đúng dạng', () => {
    expect(
      asExtRequest({ type: 'NEED_BEGIN', requestId: 'r', ticketId: 't', overdueAck: true }),
    ).toMatchObject({
      type: 'NEED_BEGIN',
      overdueAck: true,
    });
    expect(asExtRequest({ type: 'NEED_BEGIN', requestId: 'r' })).toBeNull();
    expect(asExtRequest({ type: 'LA', requestId: 'r', ticketId: 't' })).toBeNull();
  });

  it('bắt đầu: gọi đúng đường API, chỉ trả biên nhận khi thành công', async () => {
    const post = vi
      .fn()
      .mockResolvedValue({ ok: true, json: { receipt: 'r1.a.b', overdue: true } });
    const out = await answerExtRequest(
      { type: 'NEED_BEGIN', requestId: 'r1', ticketId: 'tt', overdueAck: true },
      post,
    );
    expect(post).toHaveBeenCalledWith('/dms/ethv-tickets/tt/begin', { overdueAck: true });
    expect(out).toMatchObject({
      source: PAGE_SOURCE,
      type: 'BEGIN_RESULT',
      ok: true,
      receipt: 'r1.a.b',
      overdue: true,
    });
    const bad = await answerExtRequest(
      { type: 'NEED_BEGIN', requestId: 'r2', ticketId: 'tt', overdueAck: false },
      async () => ({
        ok: false,
        json: { code: 'ETHV_OVERDUE_ACK_REQUIRED', receipt: 'khong-duoc-chuyen' },
      }),
    );
    expect(bad).toMatchObject({ ok: false, code: 'ETHV_OVERDUE_ACK_REQUIRED' });
    expect(bad).not.toHaveProperty('receipt');
  });

  it('đối chiếu: gửi danh sách cho server, trả kết quả; quá 500 dòng thì bỏ', async () => {
    const post = vi.fn().mockResolvedValue({ ok: true, json: { checked: 1, matched: 1 } });
    const req = asExtRequest({
      type: 'NEED_RECONCILE',
      requestId: 'r',
      items: [{ soVibang: 'x' }],
    });
    expect(req).not.toBeNull();
    const out = await answerExtRequest(req!, post);
    expect(post).toHaveBeenCalledWith('/dms/ethv/reconcile', { items: [{ soVibang: 'x' }] });
    expect(out).toMatchObject({ type: 'RECONCILE_RESULT', ok: true, result: { matched: 1 } });
    expect(
      asExtRequest({ type: 'NEED_RECONCILE', requestId: 'r', items: new Array(501).fill({}) }),
    ).toBeNull();
  });

  it('hoàn tất: chuyển giá trị đọc lại cho server và trả kết quả khớp/lệch; lỗi mạng thì báo NETWORK', async () => {
    const post = vi.fn().mockResolvedValue({ ok: true, json: { match: false } });
    const out = await answerExtRequest(
      {
        type: 'NEED_COMPLETE',
        requestId: 'r',
        ticketId: 'tt',
        ethvCode: 'MA',
        ethvStatus: null,
        observed: { soVibang: 'x' },
      },
      post,
    );
    expect(post).toHaveBeenCalledWith('/dms/ethv-tickets/tt/complete', {
      ethvCode: 'MA',
      ethvStatus: null,
      observed: { soVibang: 'x' },
    });
    expect(out).toMatchObject({ type: 'COMPLETE_RESULT', ok: true, match: false });
    const net = await answerExtRequest(
      { type: 'NEED_BEGIN', requestId: 'r', ticketId: 'tt', overdueAck: false },
      async () => {
        throw new Error('mạng');
      },
    );
    expect(net).toMatchObject({ ok: false, code: 'NETWORK' });
  });

  it('EthvBridge trả lời lời nhờ từ tiện ích bằng postMessage cùng origin', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ receipt: 'r1.x.y', overdue: false }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const seen: Record<string, unknown>[] = [];
    window.addEventListener('message', (e) => {
      if ((e.data as { source?: string })?.source === PAGE_SOURCE)
        seen.push(e.data as Record<string, unknown>);
    });
    render(<EthvBridge />);
    fromExt({ type: 'NEED_BEGIN', requestId: 'r9', ticketId: 'tt', overdueAck: false });
    await waitFor(() => expect(seen.some((m) => m.type === 'BEGIN_RESULT')).toBe(true));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/dms/ethv-tickets/tt/begin',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(seen.find((m) => m.type === 'BEGIN_RESULT')).toMatchObject({
      requestId: 'r9',
      ok: true,
      receipt: 'r1.x.y',
    });
    vi.unstubAllGlobals();
  });
});

function extension(reply: (msg: Record<string, unknown>) => Record<string, unknown> | null) {
  const onMsg = (e: MessageEvent) => {
    const d = e.data as Record<string, unknown>;
    if (d?.source !== PAGE_SOURCE) return;
    const r = reply(d);
    if (r) setTimeout(() => fromExt(r), 0);
  };
  window.addEventListener('message', onMsg);
  return () => window.removeEventListener('message', onMsg);
}

describe('DmsEthvPushButton', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue({ ok: true, json: async () => ({ ticket: 'v1.a.b', ticketId: 't' }) }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('không có tiện ích: không hiện nút, chỉ gợi ý dùng sao chép', async () => {
    render(<DmsEthvPushButton caseId="c1" userId="u1" />);
    await waitFor(() => expect(screen.getByText(/Chưa phát hiện tiện ích/)).toBeTruthy(), {
      timeout: 3000,
    });
    expect(screen.queryByRole('button', { name: 'Đẩy sang eTHV' })).toBeNull();
  });

  it('có tiện ích: xin phiếu, chuyển cho tiện ích kèm người đang đăng nhập và báo thành công', async () => {
    let pushed: Record<string, unknown> | null = null;
    const off = extension((m) => {
      if (m.type === 'PING') return { type: 'READY', version: '0.1.0' };
      if (m.type === 'PUSH') {
        pushed = m;
        return { type: 'PUSH_RESULT', ok: true };
      }
      return null;
    });
    render(<DmsEthvPushButton caseId="c1" userId="u1" />);
    const btn = await screen.findByRole('button', { name: 'Đẩy sang eTHV' });
    await act(async () => fireEvent.click(btn));
    await waitFor(() => expect(screen.getByText(/Đã chuyển phiếu cho tiện ích/)).toBeTruthy());
    expect(pushed).toMatchObject({ ticket: 'v1.a.b', actorId: 'u1' });
    off();
  });

  it('tiện ích từ chối phiếu thì nói rõ lý do', async () => {
    const off = extension((m) =>
      m.type === 'PING'
        ? { type: 'READY', version: '0.1.0' }
        : m.type === 'PUSH'
          ? { type: 'PUSH_RESULT', ok: false, reason: 'TENANT_MISMATCH' }
          : null,
    );
    render(<DmsEthvPushButton caseId="c1" userId="u1" />);
    const go = await screen.findByRole('button', { name: 'Đẩy sang eTHV' });
    await act(async () => fireEvent.click(go));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('văn phòng khác'));
    off();
  });

  it('server từ chối phát phiếu (hồ sơ chưa đủ điều kiện) thì báo bằng tiếng Việt', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, json: async () => ({ code: 'ETHV_NOT_READY' }) }),
    );
    const off = extension((m) => (m.type === 'PING' ? { type: 'READY', version: '0.1.0' } : null));
    render(<DmsEthvPushButton caseId="c1" userId="u1" />);
    const go = await screen.findByRole('button', { name: 'Đẩy sang eTHV' });
    await act(async () => fireEvent.click(go));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('chưa đủ điều kiện'),
    );
    off();
  });
});

const exp = (over: Partial<EthvExport> = {}): EthvExport => ({
  caseId: 'c1',
  ready: true,
  fields: {
    soVibang: '1/2026/VB-THV',
    ngayLap: '01/12/2026',
    thvHoTen: 'A',
    thvSoThe: 'T1',
    thongTinSuKien: 'x',
  },
  issues: [],
  contentLength: 1,
  noteMax: 1000,
  scan: null,
  ...over,
});

describe('DmsEthvStatus / panel', () => {
  it('chưa khai báo; đã khai báo lệch thì cảnh báo đỏ kèm tên ô', () => {
    const base = {
      code: null,
      status: null,
      at: null,
      match: null,
      mismatch: [],
      unobserved: [],
      contentChanged: false,
    };
    const { rerender } = render(
      <DmsEthvStatus caseId="c1" declaration={{ ...base, declared: false }} isAdmin={false} />,
    );
    expect(screen.getByText('Chưa khai báo lên eTHV.')).toBeTruthy();
    rerender(
      <DmsEthvStatus
        caseId="c1"
        declaration={{
          ...base,
          declared: true,
          code: 'MA-1',
          match: false,
          mismatch: ['thvSoThe'],
          at: '2026-12-01T00:00:00Z',
        }}
        isAdmin
      />,
    );
    expect(screen.getByRole('alert').textContent).toContain('Số thẻ');
    expect(screen.getByRole('button', { name: 'Mở lại' })).toBeTruthy();
  });

  it('chỉ Admin thấy nút mở lại, và cần lý do', () => {
    const d = {
      declared: true,
      code: 'MA',
      status: null,
      at: null,
      match: true,
      mismatch: [],
      unobserved: [],
      contentChanged: false,
    };
    render(<DmsEthvStatus caseId="c1" declaration={d} isAdmin={false} />);
    expect(screen.queryByRole('button', { name: 'Mở lại' })).toBeNull();
    cleanup();
    render(<DmsEthvStatus caseId="c1" declaration={d} isAdmin />);
    expect((screen.getByRole('button', { name: 'Mở lại' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('hồ sơ chưa sẵn sàng hoặc đã khai báo thì panel không có nút Đẩy', () => {
    render(<DmsEthvPanel data={exp({ ready: false })} userId="u1" />);
    expect(screen.queryByText(/Chưa phát hiện tiện ích/)).toBeNull();
  });
});
