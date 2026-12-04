import { HttpException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { AuthenticatedActor } from '../http/actor';
import type { VibangRepo } from '../vibang/vibang.repo';
import { DmsEthvController, ethvPayloadHash, pickEthvScan } from './dms-ethv.controller';
import { generateKeyPairSync, verify } from 'node:crypto';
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
  ticket?: Record<string, unknown> | null;
  overview?: Array<Record<string, unknown>>;
  holidays?: string[];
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
      if (fn === 'dms_edit_grants_for') return [];
      if (fn === 'of_search_thv_cards') return fx.cards ?? [];
      if (fn === 'dms_list_documents') return fx.docs ?? [];
      if (fn === 'dms_list_files') return fx.files?.[args[2] as string] ?? [];
      if (fn === 'dms_ethv_ticket_get') return fx.ticket ? [fx.ticket] : [];
      if (fn === 'dms_ethv_overview') return fx.overview ?? [];
      if (fn === 'of_search_calendar')
        return (fx.holidays ?? []).map((day) => ({ kind: 'HOLIDAY', day, weekdays: null }));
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

describe('DmsEthvController.begin / complete / reopen', () => {
  const TICKET = '44444444-4444-4444-8444-444444444444';
  const scanFiles = {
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
  };
  const base = (over: Fixture = {}): Fixture => {
    const fields = {
      soVibang: '37/2026/VB-THV',
      ngayLap: '31/10/2026',
      thvHoTen: 'Nguyễn Văn Test',
      thvSoThe: 'TEST-001',
      thongTinSuKien: 'Ghi nhận sự kiện A',
    };
    return {
      caseRow: goodCase,
      cards: [goodCard],
      docs: [{ id: 'd1', is_official: true, scan_count: 1, created_at: 'x' }],
      files: scanFiles,
      ticket: {
        ticket_id: TICKET,
        case_id: CASE,
        office_id: OFFICE,
        actor_id: 'u1',
        payload_sha256: ethvPayloadHash(fields),
        scan_sha256: 'c'.repeat(64),
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        state: 'BEGUN',
      },
      ...over,
    };
  };

  it('bắt đầu: kiểm lại dữ liệu hiện hành, báo quá hạn cho DB, trả biên nhận ký đúng', async () => {
    const { ctl, callArgs, calls } = controller(base());
    const r = await ctl.beginTicket(actor, TICKET, { overdueAck: true });
    expect(calls).toContain('dms_ethv_ticket_begin');
    // Ngày lập 31/10/2026 đã quá 3 ngày làm việc so với hôm nay.
    expect(r.overdue).toBe(true);
    const args = callArgs.at(-1)!;
    expect(args[2]).toBe(TICKET);
    expect(args[5]).toBe(true);
    expect(args[6]).toBe(true);
    const [head, body, sig] = [
      r.receipt.split('.').slice(0, 2).join('.'),
      r.receipt.split('.')[1]!,
      r.receipt.split('.')[2]!,
    ];
    expect(r.receipt.startsWith('r1.')).toBe(true);
    expect(
      verify(null, Buffer.from(head, 'utf8'), keys.publicKey, Buffer.from(sig, 'base64url')),
    ).toBe(true);
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    expect(payload).toMatchObject({ tid: TICKET, case: CASE, actor: 'u1', kid: signer.kid });
    expect(payload.exp - payload.at).toBe(1800);
  });

  it('bắt đầu: hồ sơ không còn sẵn sàng thì 422 và không gọi DB', async () => {
    const { ctl, calls } = controller(base({ cards: [] }));
    await expect(ctl.beginTicket(actor, TICKET, {})).rejects.toMatchObject({ status: 422 });
    expect(calls).not.toContain('dms_ethv_ticket_begin');
  });

  it('bắt đầu: phiếu của người khác hoặc không có thì 404; DB từ chối thì giữ mã lỗi', async () => {
    const miss = controller(base({ ticket: null }));
    await expect(miss.ctl.beginTicket(actor, TICKET, {})).rejects.toMatchObject({ status: 404 });
    const changed = controller(
      base({ callResult: { ok: false, code: 'ETHV_CONTENT_CHANGED', label: null } }),
    );
    await expect(changed.ctl.beginTicket(actor, TICKET, {})).rejects.toMatchObject({
      status: 409,
    });
  });

  it('bắt đầu: tính năng tắt thì 503; body lạ thì 400', async () => {
    await expect(
      controller(base({ signer: false })).ctl.beginTicket(actor, TICKET, {}),
    ).rejects.toMatchObject({ status: 503 });
    await expect(controller(base()).ctl.beginTicket(actor, TICKET, { x: 1 })).rejects.toMatchObject(
      {
        status: 400,
      },
    );
  });

  it('hoàn tất: giá trị đọc lại khớp thì ghi khớp, lệch thì ghi tên ô lệch', async () => {
    const fields = {
      soVibang: '37/2026/VB-THV',
      ngayLap: '31/10/2026',
      thvHoTen: 'Nguyễn Văn Test',
      thvSoThe: 'TEST-001',
      thongTinSuKien: 'Ghi nhận sự kiện A',
    };
    const ok = controller(base());
    const r1 = await ok.ctl.completeTicket(actor, TICKET, {
      ethvCode: 'MA-001',
      ethvStatus: 'Chờ duyệt',
      observed: fields,
    });
    expect(r1.match).toBe(true);
    expect(ok.callArgs.at(-1)!.slice(3, 6)).toEqual(['MA-001', 'Chờ duyệt', true]);

    const bad = controller(base());
    const r2 = await bad.ctl.completeTicket(actor, TICKET, {
      ethvCode: 'MA-002',
      observed: { ...fields, thvSoThe: 'SAI', ngayLap: null },
    });
    expect(r2.match).toBe(false);
    expect(r2.mismatch).toEqual(['thvSoThe']);
    expect(r2.unobserved).toEqual(['ngayLap']);
    expect(JSON.parse(bad.callArgs.at(-1)![6] as string)).toEqual({
      mismatch: ['thvSoThe'],
      unobserved: ['ngayLap'],
      contentChanged: false,
    });
  });

  it('hoàn tất: nội dung hồ sơ đã đổi sau khi phát phiếu thì không coi là khớp', async () => {
    const fx = base();
    (fx.ticket as Record<string, unknown>).payload_sha256 = 'e'.repeat(64);
    const { ctl } = controller(fx);
    const r = await ctl.completeTicket(actor, TICKET, {
      ethvCode: 'MA-003',
      observed: {
        soVibang: '37/2026/VB-THV',
        ngayLap: '31/10/2026',
        thvHoTen: 'Nguyễn Văn Test',
        thvSoThe: 'TEST-001',
        thongTinSuKien: 'Ghi nhận sự kiện A',
      },
    });
    expect(r.match).toBe(false);
    expect(r.contentChanged).toBe(true);
  });

  it('hoàn tất: thiếu mã khai báo thì 400', async () => {
    await expect(
      controller(base()).ctl.completeTicket(actor, TICKET, { ethvCode: '  ', observed: {} }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('mở lại: cần lý do; DB từ chối quyền thì 403', async () => {
    await expect(controller(base()).ctl.reopen(actor, CASE, { reason: '' })).rejects.toMatchObject({
      status: 400,
    });
    const denied = controller(base({ callResult: { ok: false, code: 'ADMIN_ONLY', label: null } }));
    await expect(denied.ctl.reopen(actor, CASE, { reason: 'eTHV trả lại' })).rejects.toMatchObject({
      status: 403,
    });
    const ok = controller(base({ callResult: { ok: true, code: 'ETHV_REOPENED', label: null } }));
    await expect(ok.ctl.reopen(actor, CASE, { reason: 'eTHV trả lại' })).resolves.toMatchObject({
      code: 'ETHV_REOPENED',
    });
  });
});

describe('DmsEthvController.reconcile', () => {
  it('đối chiếu danh sách eTHV với hồ sơ xem được; danh sách quá dài hoặc sai dạng thì 400', async () => {
    const { ctl } = controller({
      overview: [
        {
          case_id: CASE,
          office_id: OFFICE,
          case_number: '037/2026/VB-THV',
          number_key: '37/2026/VB-THV',
          date_text: '31/10/2026',
          declared: false,
          ethv_code: null,
        },
      ],
    });
    const r = await ctl.reconcile(actor, {
      items: [{ soVibang: '99/2026/VB-THV', code: 'KB-9' }],
    });
    expect(r.notInLegalOffice).toHaveLength(1);
    expect(r.missingOnEthv).toHaveLength(1);
    expect(r.missingOnEthv[0]).toMatchObject({ caseId: CASE, overdue: true });
    await expect(ctl.reconcile(actor, { items: [{ soVibang: '' }] })).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      ctl.reconcile(actor, {
        items: Array.from({ length: 501 }, () => ({ soVibang: '1/2026/VB-THV' })),
      }),
    ).rejects.toMatchObject({ status: 400 });
  });
});
