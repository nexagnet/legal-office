import { HttpException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { AuthenticatedActor } from '../http/actor';
import type { VibangRepo } from '../vibang/vibang.repo';
import { DmsEthvController, ethvPayloadHash, pickEthvScan } from './dms-ethv.controller';
import { generateKeyPairSync } from 'node:crypto';
import { loadEthvSigner, verifyEthvTicket } from './ethv-ticket';

const actor = { userId: 'u1', tenantId: 't1' } as AuthenticatedActor;
const CASE = '11111111-1111-4111-8111-111111111111';
const OFFICE = '22222222-2222-4222-8222-222222222222';
const THV = '33333333-3333-4333-8333-333333333333';

interface Fixture {
  caseRow?: Record<string, unknown> | null;
  extras?: Record<string, unknown>;
  cards?: Array<Record<string, unknown>>;
  docs?: Array<Record<string, unknown>>;
  files?: Record<string, Array<Record<string, unknown>>>;
  signer?: boolean;
  callResult?: { ok: boolean; code: string; label: string | null };
}

const keys = generateKeyPairSync('ed25519');
const signer = loadEthvSigner({
  ETHV_SIGNING_KEY: keys.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
})!;

function controller(fx: Fixture) {
  const calls: string[] = [];
  const callArgs: unknown[][] = [];
  const repo = {
    call: async (_t: string, fn: string, args: unknown[]) => {
      calls.push(fn);
      callArgs.push(args);
      return fx.callResult ?? { ok: true, code: 'ETHV_TICKET_ISSUED', label: String(args[3]) };
    },
    rows: async (_t: string, fn: string, args: unknown[]) => {
      calls.push(fn);
      if (fn === 'dms_get_case') return fx.caseRow ? [fx.caseRow] : [];
      if (fn === 'dms_case_extras')
        return [
          {
            case_id: CASE,
            case_number: '037/2026/VB-THV',
            returned: false,
            phone: null,
            created_by_name: null,
            voided: false,
            void_note: null,
            void_reason: null,
            ...fx.extras,
          },
        ];
      if (fn === 'of_search_thv_cards') return fx.cards ?? [];
      if (fn === 'dms_list_documents') return fx.docs ?? [];
      if (fn === 'dms_list_files') return fx.files?.[args[2] as string] ?? [];
      throw new Error(`unexpected ${fn}`);
    },
  } as unknown as VibangRepo;
  return { ctl: new DmsEthvController(repo, fx.signer === false ? null : signer), calls, callArgs };
}

const goodCase = {
  id: CASE,
  office_id: OFFICE,
  domain: 'vibang',
  status: 'RECORDED',
  thv_user_id: THV,
  attributes: {
    so_ngay_vi_bang: '2026-10-31',
    noi_dung_yeu_cau: 'Ghi nhận sự kiện A',
    nguoi_yeu_cau: 'Người yêu cầu giả',
  },
};
const goodCard = {
  user_id: THV,
  full_name: 'Nguyễn Văn Test',
  card_no: 'TEST-001',
  status: 'ACTIVE',
  effective_from: '2026-01-01',
  effective_to: null,
};

describe('DmsEthvController.ethvExport', () => {
  it('hồ sơ đủ: trả 5 ô đã chuẩn hóa, không lộ người yêu cầu, kèm scan và băm', async () => {
    const { ctl } = controller({
      caseRow: goodCase,
      cards: [{ ...goodCard, user_id: 'khac' }, goodCard],
      docs: [{ id: 'd1', is_official: true, scan_count: 1, created_at: '2026-10-31' }],
      files: {
        d1: [
          {
            id: 'f1',
            is_scan: true,
            version: 1,
            sha256: 'a'.repeat(64),
            mime: 'application/pdf',
            size_bytes: '1234',
          },
        ],
      },
    });
    const r = await ctl.ethvExport(actor, CASE);
    expect(r.ready).toBe(true);
    expect(r.fields).toEqual({
      soVibang: '37/2026/VB-THV',
      ngayLap: '31/10/2026',
      thvHoTen: 'Nguyễn Văn Test',
      thvSoThe: 'TEST-001',
      thongTinSuKien: 'Ghi nhận sự kiện A',
    });
    expect(r.scan).toEqual({
      fileId: 'f1',
      sha256: 'a'.repeat(64),
      mime: 'application/pdf',
      sizeBytes: 1234,
      downloadPath: '/dms/files/f1/download',
    });
    expect(r.payloadSha256).toBe(ethvPayloadHash(r.fields));
    expect(JSON.stringify(r)).not.toContain('Người yêu cầu giả');
  });

  it('bản nháp hoặc đã hủy thì không sẵn sàng', async () => {
    const draft = controller({ caseRow: { ...goodCase, status: 'DRAFT' }, cards: [goodCard] });
    expect((await draft.ctl.ethvExport(actor, CASE)).ready).toBe(false);
    const voided = controller({ caseRow: goodCase, cards: [goodCard], extras: { voided: true } });
    const r = await voided.ctl.ethvExport(actor, CASE);
    expect(r.ready).toBe(false);
    expect(r.issues.map((i) => i.code)).toContain('VOIDED');
  });

  it('chưa ghi Thừa hành viên hoặc không có thẻ: lỗi THV_MISSING và không gọi danh sách thẻ khi không có THV', async () => {
    const none = controller({ caseRow: { ...goodCase, thv_user_id: null } });
    const r1 = await none.ctl.ethvExport(actor, CASE);
    expect(r1.issues.map((i) => i.code)).toContain('THV_MISSING');
    expect(none.calls).not.toContain('of_search_thv_cards');
    const nocard = controller({ caseRow: goodCase, cards: [] });
    expect((await nocard.ctl.ethvExport(actor, CASE)).ready).toBe(false);
  });

  it('không thấy hồ sơ: 404; miền khác vi bằng: 422', async () => {
    const miss = controller({ caseRow: null });
    await expect(miss.ctl.ethvExport(actor, CASE)).rejects.toMatchObject({ status: 404 });
    const other = controller({ caseRow: { ...goodCase, domain: 'tongdat' } });
    const err = await other.ctl.ethvExport(actor, CASE).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getStatus()).toBe(422);
  });

  it('nội dung quá 1000 ký tự: không sẵn sàng và nội dung không bị cắt', async () => {
    const { ctl } = controller({
      caseRow: {
        ...goodCase,
        attributes: { ...goodCase.attributes, noi_dung_yeu_cau: 'a'.repeat(1001) },
      },
      cards: [goodCard],
    });
    const r = await ctl.ethvExport(actor, CASE);
    expect(r.ready).toBe(false);
    expect(r.fields.thongTinSuKien).toHaveLength(1001);
  });
});

describe('pickEthvScan', () => {
  const f = (id: string, version: number, isScan = true) => ({
    id,
    is_scan: isScan,
    version,
    sha256: 'b'.repeat(64),
    mime: 'application/pdf',
    size_bytes: 10,
  });
  it('ưu tiên tài liệu chính thức và phiên bản scan cao nhất', () => {
    const picked = pickEthvScan([
      { id: 'd1', is_official: false, scan_count: 1, created_at: 'x', files: [f('khac', 9)] },
      {
        id: 'd2',
        is_official: true,
        scan_count: 2,
        created_at: 'x',
        files: [f('v1', 1), f('v2', 2), f('khong-scan', 5, false)],
      },
    ]);
    expect(picked?.fileId).toBe('v2');
  });
  it('không có scan thì null', () => {
    expect(pickEthvScan([])).toBeNull();
    expect(
      pickEthvScan([
        { id: 'd', is_official: true, scan_count: 0, created_at: 'x', files: [f('a', 1, false)] },
      ]),
    ).toBeNull();
  });
});

describe('DmsEthvController.issueTicket', () => {
  const ready = (over: Fixture = {}): Fixture => ({
    caseRow: goodCase,
    cards: [goodCard],
    docs: [{ id: 'd1', is_official: true, scan_count: 1, created_at: 'x' }],
    files: {
      d1: [
        {
          id: 'f1',
          is_scan: true,
          version: 1,
          sha256: 'c'.repeat(64),
          mime: 'application/pdf',
          size_bytes: 10,
        },
      ],
    },
    ...over,
  });

  it('phát phiếu ký được: kiểm lại bằng khóa công khai thấy đủ 5 ô, hạn 10 phút, băm khớp', async () => {
    const { ctl, callArgs } = controller(ready());
    const r = await ctl.issueTicket(actor, CASE);
    const check = verifyEthvTicket(
      r.ticket,
      { [signer.kid]: keys.publicKey },
      Math.floor(Date.now() / 1000),
    );
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.payload).toMatchObject({
      tid: r.ticketId,
      tenant: 't1',
      actor: 'u1',
      case: CASE,
      fields: { soVibang: '37/2026/VB-THV', thvSoThe: 'TEST-001' },
    });
    expect(check.payload.exp - check.payload.iat).toBe(600);
    expect(check.payload.fh).toBe(ethvPayloadHash(check.payload.fields));
    expect(check.payload.scan).toMatchObject({
      sha256: 'c'.repeat(64),
      path: '/dms/files/f1/download',
    });
    // DB nhận đúng mã phiếu, băm nội dung, băm scan.
    expect(callArgs[0]!.slice(0, 7)).toEqual([
      't1',
      'u1',
      CASE,
      r.ticketId,
      check.payload.fh,
      'c'.repeat(64),
      new Date(check.payload.exp * 1000).toISOString(),
    ]);
  });

  it('tính năng tắt (không có khóa) thì 503 và không đụng DB', async () => {
    const { ctl, calls } = controller(ready({ signer: false }));
    await expect(ctl.issueTicket(actor, CASE)).rejects.toMatchObject({ status: 503 });
    expect(calls).toEqual([]);
  });

  it('hồ sơ chưa sẵn sàng thì 422 kèm lỗi và không phát phiếu', async () => {
    const { ctl, calls } = controller(ready({ cards: [] }));
    const err = (await ctl.issueTicket(actor, CASE).catch((e: unknown) => e)) as HttpException;
    expect(err.getStatus()).toBe(422);
    expect(JSON.stringify(err.getResponse())).toContain('THV_MISSING');
    expect(calls).not.toContain('dms_ethv_ticket_issue');
  });

  it('DB từ chối (đã khai báo) thì 409 và không trả phiếu', async () => {
    const { ctl } = controller(
      ready({ callResult: { ok: false, code: 'ETHV_ALREADY_DECLARED', label: null } }),
    );
    await expect(ctl.issueTicket(actor, CASE)).rejects.toMatchObject({ status: 409 });
  });

  it('public-keys: trả khóa công khai; tính năng tắt thì 503', () => {
    expect(controller(ready()).ctl.publicKeys().keys[0]).toMatchObject({
      kid: signer.kid,
      alg: 'Ed25519',
    });
    expect(() => controller(ready({ signer: false })).ctl.publicKeys()).toThrow();
  });
});
