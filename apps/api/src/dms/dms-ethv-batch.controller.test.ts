import { generateKeyPairSync } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthenticatedActor } from '../http/actor';
import type { VibangRepo } from '../vibang/vibang.repo';
import { loadEthvSigner } from './ethv-ticket';

vi.mock('./dms-ethv.controller', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./dms-ethv.controller')>()),
  computeEthvExport: vi.fn(),
  loadWorkingCalendar: vi.fn(async () => ({ workingWeekdays: [1, 2, 3, 4, 5], holidays: [] })),
}));

import { computeEthvExport } from './dms-ethv.controller';
import { DmsEthvBatchController, ethvBatchLimits } from './dms-ethv-batch.controller';

const actor = { userId: 'u1', tenantId: 't1' } as AuthenticatedActor;
const BATCH = '11111111-1111-4111-8111-111111111111';
const OFFICE = '22222222-2222-4222-8222-222222222222';
const C1 = '33333333-3333-4333-8333-333333333333';
const C2 = '44444444-4444-4444-8444-444444444444';

const signer = loadEthvSigner({
  ETHV_SIGNING_KEY: generateKeyPairSync('ed25519')
    .privateKey.export({ type: 'pkcs8', format: 'der' })
    .toString('base64'),
})!;

const sha = (c: string) => c.repeat(64);
const computed = (caseId: string, ngayLap: string, ready = true) => ({
  caseId,
  officeId: OFFICE,
  ready,
  fields: {
    soVibang: `${caseId.slice(0, 2)}/2026/VB-THV`,
    ngayLap,
    thvHoTen: 'A',
    thvSoThe: 'T1',
    thongTinSuKien: 'x',
  },
  issues: ready ? [] : [{ code: 'THV_CARD_EXPIRED', severity: 'error' }],
  contentLength: 1,
  payloadSha256: sha('a'),
  scan: null,
});

interface Fx {
  peek?: Array<Record<string, unknown>>;
  callResult?: { ok: boolean; code: string; label: string | null };
}
function make(fx: Fx, withSigner = true) {
  const calls: Array<{ fn: string; args: unknown[] }> = [];
  const repo = {
    call: async (_t: string, fn: string, args: unknown[]) => {
      calls.push({ fn, args });
      return fx.callResult ?? { ok: true, code: 'ETHV_BATCH_APPROVED', label: null };
    },
    rows: async (_t: string, fn: string) => {
      if (fn === 'dms_ethv_batch_peek') return fx.peek ?? [];
      return [];
    },
  } as unknown as VibangRepo;
  return { c: new DmsEthvBatchController(repo, withSigner ? signer : null), calls };
}
const fails = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpException)
      return { status: e.getStatus(), body: e.getResponse() as Record<string, unknown> };
    throw e;
  }
  throw new Error('expected failure');
};
const peekRow = (over: Record<string, unknown> = {}) => ({
  status: 'RUNNING',
  case_id: C1,
  seq: 1,
  total: 2,
  done: 0,
  payload_sha256: sha('a'),
  scan_sha256: null,
  blocker: null,
  ...over,
});

beforeEach(() => vi.mocked(computeEthvExport).mockReset());

describe('ethvBatchLimits', () => {
  it('mặc định 5 mỗi lô, 20 mỗi ngày; đọc biến môi trường; trần cứng; giá trị sai thì dùng mặc định', () => {
    expect(ethvBatchLimits({})).toEqual({ perBatch: 5, perDay: 20 });
    expect(ethvBatchLimits({ ETHV_BATCH_CAP: '8', ETHV_BATCH_DAILY_CAP: '50' })).toEqual({
      perBatch: 8,
      perDay: 50,
    });
    expect(ethvBatchLimits({ ETHV_BATCH_CAP: '999', ETHV_BATCH_DAILY_CAP: '99999' })).toEqual({
      perBatch: 20,
      perDay: 200,
    });
    expect(ethvBatchLimits({ ETHV_BATCH_CAP: '0', ETHV_BATCH_DAILY_CAP: 'x' })).toEqual({
      perBatch: 5,
      perDay: 20,
    });
  });
});

describe('DmsEthvBatchController.next', () => {
  it('không có khóa ký thì 503, không đụng DB', async () => {
    const { c, calls } = make({}, false);
    expect((await fails(c.next(actor, BATCH))).status).toBe(503);
    expect(calls).toEqual([]);
  });
  it('lô lạ hoặc không xem được thì 404', async () => {
    const { c } = make({ peek: [] });
    expect((await fails(c.next(actor, BATCH))).status).toBe(404);
  });
  it.each([
    ['PAUSED', 'ETHV_BATCH_PAUSED'],
    ['STOPPED', 'ETHV_BATCH_STOPPED'],
    ['SWITCHED_OFF', 'ETHV_BATCH_SWITCHED_OFF'],
    ['NEEDS_REVIEW', 'ETHV_BATCH_NEEDS_REVIEW'],
    ['FINISHED', 'ETHV_BATCH_FINISHED'],
  ])('lô %s thì 409 %s và không tính lại hồ sơ', async (status, code) => {
    const { c } = make({ peek: [peekRow({ status, case_id: null, seq: null })] });
    const r = await fails(c.next(actor, BATCH));
    expect(r.status).toBe(409);
    expect(r.body.code).toBe(code);
    expect(computeEthvExport).not.toHaveBeenCalled();
  });
  it('hồ sơ trước còn đang làm thì chưa phát phiếu kế tiếp', async () => {
    const { c } = make({ peek: [peekRow({ case_id: null, blocker: 'ITEM_IN_PROGRESS' })] });
    expect((await fails(c.next(actor, BATCH))).body.code).toBe('ETHV_BATCH_ITEM_IN_PROGRESS');
  });
  it('hồ sơ không còn sẵn sàng: ghi BLOCKED rồi dừng, không phát phiếu', async () => {
    vi.mocked(computeEthvExport).mockResolvedValue(computed(C1, '05/11/2026', false) as never);
    const { c, calls } = make({ peek: [peekRow()] });
    const r = await fails(c.next(actor, BATCH));
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('ETHV_BATCH_NEEDS_REVIEW');
    expect(calls.map((x) => x.fn)).toEqual(['dms_ethv_batch_block']);
    expect(calls[0]!.args.slice(2)).toEqual([BATCH, C1, 'NOT_READY']);
  });
  it('DB từ chối (nội dung đổi) thì lỗi được chuyển nguyên mã', async () => {
    vi.mocked(computeEthvExport).mockResolvedValue(computed(C1, '05/11/2026') as never);
    const { c } = make({
      peek: [peekRow()],
      callResult: { ok: false, code: 'ETHV_BATCH_CONTENT_CHANGED', label: null },
    });
    const r = await fails(c.next(actor, BATCH));
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('ETHV_BATCH_CONTENT_CHANGED');
  });
  it('thành công: gọi hàm phát phiếu theo lô với băm hiện hành và hạn mức ngày; trả phiếu ký', async () => {
    vi.mocked(computeEthvExport).mockResolvedValue(computed(C1, '05/11/2026') as never);
    const { c, calls } = make({
      peek: [peekRow()],
      callResult: { ok: true, code: 'ETHV_TICKET_ISSUED', label: 'x' },
    });
    const r = await c.next(actor, BATCH);
    expect(r).toMatchObject({ batchId: BATCH, caseId: C1, seq: 1, total: 2 });
    expect(r.ticket).toMatch(/^v1\.[\w-]+\.[\w-]+$/);
    expect(calls).toHaveLength(1);
    const a = calls[0]!.args;
    expect(calls[0]!.fn).toBe('dms_ethv_batch_issue');
    expect(a[3]).toBe(C1);
    expect(a[4]).toBe(r.ticketId);
    expect(a[5]).toBe(sha('a'));
    expect(a[8]).toBe(20);
  });
});

describe('DmsEthvBatchController.create', () => {
  it('vượt hạn mức mỗi lô thì 422 và không đụng DB', async () => {
    const { c, calls } = make({});
    const many = Array.from({ length: 6 }, (_, i) => `00000000-0000-4000-8000-00000000000${i}`);
    const r = await fails(c.create(actor, { officeId: OFFICE, caseIds: many }));
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('ETHV_BATCH_TOO_LARGE');
    expect(calls).toEqual([]);
  });
  it('có hồ sơ chưa sẵn sàng thì không tạo lô nào', async () => {
    vi.mocked(computeEthvExport)
      .mockResolvedValueOnce(computed(C1, '05/11/2026') as never)
      .mockResolvedValueOnce(computed(C2, '05/11/2026', false) as never);
    const { c, calls } = make({});
    const r = await fails(c.create(actor, { officeId: OFFICE, caseIds: [C1, C2] }));
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('ETHV_NOT_READY');
    expect(calls).toEqual([]);
  });
  it('sắp thứ tự chạy theo hạn gần nhất trước rồi truyền băm đã duyệt cho DB', async () => {
    vi.mocked(computeEthvExport)
      .mockResolvedValueOnce(computed(C1, '10/11/2026') as never)
      .mockResolvedValueOnce(computed(C2, '03/11/2026') as never);
    const { c, calls } = make({});
    const r = await c.create(actor, { officeId: OFFICE, caseIds: [C1, C2] });
    expect(r.count).toBe(2);
    expect(calls[0]!.fn).toBe('dms_ethv_batch_create');
    expect(calls[0]!.args[4]).toEqual([C2, C1]);
    expect(calls[0]!.args[5]).toEqual([sha('a'), sha('a')]);
    expect(calls[0]!.args[7]).toBe(5);
  });
  it('trùng hồ sơ trong danh sách thì 422', async () => {
    const { c } = make({});
    expect((await fails(c.create(actor, { officeId: OFFICE, caseIds: [C1, C1] }))).status).toBe(
      422,
    );
  });
});
