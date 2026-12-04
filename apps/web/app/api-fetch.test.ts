import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_TIMEOUT_MS, apiFetch } from '../lib/api-fetch';

afterEach(() => vi.unstubAllGlobals());

describe('apiFetch', () => {
  it('gắn hạn chờ vào mỗi yêu cầu', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{}'));
    vi.stubGlobal('fetch', f);
    await apiFetch('http://api/x', { headers: { cookie: 'a=b' } });
    const init = f.mock.calls[0]![1] as RequestInit;
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.headers).toEqual({ cookie: 'a=b' });
    expect(API_TIMEOUT_MS).toBeGreaterThan(0);
  });

  it('GET lỗi hoặc hết hạn thì thử lại đúng một lần bằng yêu cầu mới', async () => {
    const f = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'))
      .mockResolvedValueOnce(new Response('ok'));
    vi.stubGlobal('fetch', f);
    const res = await apiFetch('http://api/x');
    expect(await res.text()).toBe('ok');
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('thử lại lần hai vẫn lỗi thì ném lỗi, không thử lần ba', async () => {
    const f = vi.fn().mockRejectedValue(new Error('down'));
    vi.stubGlobal('fetch', f);
    await expect(apiFetch('http://api/x')).rejects.toThrow('down');
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('yêu cầu ghi không bao giờ tự thử lại', async () => {
    const f = vi.fn().mockRejectedValue(new Error('down'));
    vi.stubGlobal('fetch', f);
    await expect(apiFetch('http://api/x', { method: 'POST' })).rejects.toThrow('down');
    expect(f).toHaveBeenCalledTimes(1);
  });
});
