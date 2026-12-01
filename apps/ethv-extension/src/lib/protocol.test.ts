import { describe, expect, it } from 'vitest';
import { PAGE_SOURCE, readPageMessage } from './protocol';

const win = {};
const LO = 'https://lo.example.test';
const ev = (data: unknown, over: Record<string, unknown> = {}) => ({
  source: win,
  origin: LO,
  data,
  ...over,
});
const page = (m: Record<string, unknown>) => ({ source: PAGE_SOURCE, v: 1, ...m });

describe('readPageMessage', () => {
  it('nhận thông điệp đúng dạng từ đúng cửa sổ và đúng origin', () => {
    expect(
      readPageMessage(ev(page({ type: 'PUSH', ticket: 'v1.a.b', actorId: 'u1' })), win, LO),
    ).toEqual({
      type: 'PUSH',
      ticket: 'v1.a.b',
      actorId: 'u1',
    });
    expect(readPageMessage(ev(page({ type: 'PING' })), win, LO)).toEqual({ type: 'PING' });
  });
  it('bỏ qua origin lạ, cửa sổ khác (iframe), thiếu nguồn, sai dạng, loại lạ', () => {
    const push = page({ type: 'PUSH', ticket: 'v1.a.b', actorId: 'u1' });
    expect(readPageMessage(ev(push, { origin: 'https://evil.test' }), win, LO)).toBeNull();
    expect(readPageMessage(ev(push, { source: {} }), win, LO)).toBeNull();
    expect(readPageMessage(ev({ type: 'PUSH', ticket: 'x', actorId: 'u' }), win, LO)).toBeNull();
    expect(
      readPageMessage(ev(page({ type: 'PUSH', ticket: 5, actorId: 'u' })), win, LO),
    ).toBeNull();
    expect(readPageMessage(ev(page({ type: 'LA' })), win, LO)).toBeNull();
    expect(readPageMessage(ev('chuoi'), win, LO)).toBeNull();
    expect(
      readPageMessage(ev(page({ type: 'PUSH', ticket: 'x'.repeat(20000), actorId: 'u' })), win, LO),
    ).toBeNull();
  });
  it('kết quả bắt đầu/hoàn tất chỉ mang các trường biết trước', () => {
    expect(
      readPageMessage(
        ev(
          page({
            type: 'BEGIN_RESULT',
            requestId: 'r',
            ok: true,
            receipt: 'r1.a.b',
            overdue: true,
            extra: 1,
          }),
        ),
        win,
        LO,
      ),
    ).toEqual({ type: 'BEGIN_RESULT', requestId: 'r', ok: true, receipt: 'r1.a.b', overdue: true });
    expect(
      readPageMessage(
        ev(page({ type: 'COMPLETE_RESULT', requestId: 'r', ok: true, match: false })),
        win,
        LO,
      ),
    ).toEqual({
      type: 'COMPLETE_RESULT',
      requestId: 'r',
      ok: true,
      match: false,
    });
  });
});
