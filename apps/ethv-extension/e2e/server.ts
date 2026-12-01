import { createServer, type IncomingMessage, type Server } from 'node:http';
import { generateKeyPairSync } from 'node:crypto';
import { loadEthvSigner } from '../../api/src/dms/ethv-ticket';
import { canonHash, fields, TENANT } from '../src/test-helpers';
import { FORM_A, FORM_B, FORM_CHANGED, LEGAL_OFFICE_PAGE, RESULT_TABLE } from './forms';

export const LO_PORT = 4101;
export const ETHV_PORT = 4102;
export const LO_ORIGIN = `http://127.0.0.1:${LO_PORT}`;
export const ETHV_ORIGIN = `http://localhost:${ETHV_PORT}`;

const body = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve) => {
    let s = '';
    req.on('data', (c) => (s += c));
    req.on('end', () => resolve(s));
  });

export interface FakeSites {
  readonly stats: {
    begin: number;
    beginAck: number;
    complete: number;
    lastComplete: unknown;
    reconcileItems: number;
  };
  /** `overdue`: server đòi xác nhận quá hạn (ETHV_OVERDUE_ACK_REQUIRED) cho tới khi có overdueAck. */
  readonly mode: { overdue: boolean };
  readonly config: {
    legalOfficeOrigin: string;
    ethvOrigin: string;
    tenantId: string;
    keys: { kid: string; spki: string }[];
  };
  close(): Promise<void>;
}

/** Hai "site" giả: Legal Office (API ký phiếu bằng chính bộ ký của API thật) và eTHV (các biến thể form). */
export async function startFakeSites(): Promise<FakeSites> {
  const keys = generateKeyPairSync('ed25519');
  const signer = loadEthvSigner({
    ETHV_SIGNING_KEY: keys.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
  })!;
  const stats = {
    begin: 0,
    beginAck: 0,
    complete: 0,
    lastComplete: null as unknown,
    reconcileItems: 0,
  };
  const mode = { overdue: false };
  const nowS = () => Math.floor(Date.now() / 1000);
  const tickets = new Map<string, ReturnType<typeof ticketBase>>();

  function ticketBase(variant: string) {
    const iat = nowS();
    const tid = crypto.randomUUID();
    return {
      v: 1 as const,
      kid: signer.kid,
      tid,
      tenant: variant === 'wrongtenant' ? '99999999-9999-4999-8999-999999999999' : TENANT,
      office: '33333333-3333-4333-8333-333333333333',
      case: '44444444-4444-4444-8444-444444444444',
      actor: 'u1',
      iat: variant === 'expired' ? iat - 4000 : iat,
      exp: variant === 'expired' ? iat - 3000 : iat + 600,
      fields,
      fh: canonHash(fields),
      scan: null,
      minExt: '0.1.0',
    };
  }

  const lo: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', LO_ORIGIN);
    const json = (o: unknown) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(o));
    };
    if (url.pathname === '/api/ticket') {
      const variant = url.searchParams.get('variant') ?? 'ok';
      const t = ticketBase(variant);
      tickets.set(t.tid, t);
      return json({ ticket: signer.sign(t), actorId: variant === 'wrongactor' ? 'u2' : 'u1' });
    }
    if (url.pathname === '/api/begin') {
      const b = JSON.parse(await body(req)) as { ticketId: string; overdueAck: boolean };
      stats.begin += 1;
      if (b.overdueAck) stats.beginAck += 1;
      const t = tickets.get(b.ticketId);
      if (!t) return json({ ok: false, code: 'ETHV_TICKET_NOT_FOUND' });
      if (mode.overdue && !b.overdueAck)
        return json({ ok: false, code: 'ETHV_OVERDUE_ACK_REQUIRED' });
      const at = nowS();
      const receipt = signer.signReceipt({
        v: 1,
        kid: signer.kid,
        tid: t.tid,
        case: t.case,
        actor: t.actor,
        fh: t.fh,
        at,
        exp: at + 1800,
      });
      return json({ ok: true, receipt, overdue: mode.overdue });
    }
    if (url.pathname === '/api/reconcile') {
      const b = JSON.parse(await body(req)) as { items: unknown[] };
      stats.reconcileItems = b.items.length;
      return json({
        checked: b.items.length,
        matched: 1,
        notInLegalOffice: [{ soVibang: '38/2026/VB-THV', code: 'KB-2026-0002' }],
        notRecordedHere: [],
        differs: [],
        missingOnEthv: [{ caseNumber: '040/2026/VB-THV', dueDate: '2026-11-05', overdue: true }],
      });
    }
    if (url.pathname === '/api/complete') {
      stats.complete += 1;
      stats.lastComplete = JSON.parse(await body(req));
      return json({ ok: true, match: true });
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(LEGAL_OFFICE_PAGE);
  });

  const ethv: Server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', ETHV_ORIGIN).pathname;
    const html =
      path === '/form-b'
        ? FORM_B
        : path === '/form-changed'
          ? FORM_CHANGED
          : path === '/result'
            ? RESULT_TABLE
            : FORM_A;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(html);
  });

  await new Promise<void>((r) => lo.listen(LO_PORT, '127.0.0.1', r));
  await new Promise<void>((r) => ethv.listen(ETHV_PORT, '127.0.0.1', r));
  return {
    stats,
    mode,
    config: {
      legalOfficeOrigin: LO_ORIGIN,
      ethvOrigin: ETHV_ORIGIN,
      tenantId: TENANT,
      keys: [{ kid: signer.kid, spki: signer.publicKeyBase64 }],
    },
    close: () => new Promise<void>((r) => lo.close(() => ethv.close(() => r()))),
  };
}
