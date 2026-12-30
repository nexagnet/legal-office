// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { uploadFilesTo } from '../components/DmsCaseActions';
import { MAX_FILE_BYTES, tooLargeText } from '../lib/client-fetch';
import { stageFiles } from '../lib/stage-upload';
// @ts-expect-error tệp cấu hình .mjs không có khai báo kiểu
import nextConfig from '../next.config.mjs';

afterEach(() => vi.restoreAllMocks());

const sized = (name: string, size: number) => {
  const file = new File(['x'], name, { type: 'application/pdf' });
  Object.defineProperty(file, 'size', { value: size });
  return file;
};

describe('Cỡ tệp tải lên', () => {
  it('web chuyển tiếp được trọn tệp lớn nhất mà API nhận (mặc định của Next chỉ 10MB)', () => {
    const limit = /^(\d+)mb$/.exec(String(nextConfig.experimental?.middlewareClientMaxBodySize));
    expect(Number(limit?.[1]) * 1024 * 1024).toBeGreaterThanOrEqual(MAX_FILE_BYTES);
  });

  it('đúng 25 MB thì nhận, quá một byte thì báo rõ cỡ tệp và cách làm', () => {
    expect(tooLargeText(sized('a.pdf', MAX_FILE_BYTES))).toBeNull();
    expect(tooLargeText(sized('a.pdf', MAX_FILE_BYTES + 1))).toContain('25,1 MB');
  });

  it('tệp quá cỡ không bị gửi đi, tệp còn lại vẫn tải', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(new Response('{}', { status: 200 })));
    const r = await uploadFilesTo(
      'doc-1',
      [sized('to.pdf', 30 * 1024 * 1024), sized('nho.pdf', 13 * 1024 * 1024)],
      true,
    );
    expect(r.done).toBe(1);
    expect(r.error).toContain('to.pdf');
    expect(r.error).toContain('quá mức tối đa 25 MB');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('bản trình: tệp quá cỡ báo ngay, không gửi', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const r = await stageFiles([sized('to.pdf', 30 * 1024 * 1024)]);
    expect(r).toMatchObject({ ok: false });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
