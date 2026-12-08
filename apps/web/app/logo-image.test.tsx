// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { shrinkLogo } from '../lib/logo-image';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const bigFile = () => new File([new Uint8Array(440 * 1024)], 'logo.png', { type: 'image/png' });

function stubCanvas(out: Blob | null) {
  const ctx = { drawImage: vi.fn() };
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ctx,
    toBlob: (cb: (b: Blob | null) => void) => cb(out),
  };
  vi.spyOn(document, 'createElement').mockReturnValue(canvas as unknown as HTMLElement);
  return canvas;
}

describe('shrinkLogo', () => {
  it('ảnh lớn: thu về tối đa 256 px, giữ tỉ lệ, nhẹ hơn nhiều', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 1024, height: 512, close: vi.fn() }));
    const small = new Blob([new Uint8Array(20 * 1024)], { type: 'image/png' });
    const canvas = stubCanvas(small);
    const out = await shrinkLogo(bigFile());
    expect(out).toBe(small);
    expect([canvas.width, canvas.height]).toEqual([256, 128]);
  });

  it('ảnh đã nhỏ: giữ nguyên', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 128, height: 128, close: vi.fn() }));
    const f = new File(['x'], 'l.png', { type: 'image/png' });
    expect(await shrinkLogo(f)).toBe(f);
  });

  it('trình duyệt không đọc được ảnh: gửi ảnh gốc, không lỗi', async () => {
    vi.stubGlobal('createImageBitmap', async () => {
      throw new Error('x');
    });
    const f = bigFile();
    expect(await shrinkLogo(f)).toBe(f);
  });

  it('nén ra lớn hơn ảnh gốc thì giữ ảnh gốc', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 300, height: 300, close: vi.fn() }));
    stubCanvas(new Blob([new Uint8Array(900 * 1024)], { type: 'image/png' }));
    const f = bigFile();
    expect(await shrinkLogo(f)).toBe(f);
  });
});
