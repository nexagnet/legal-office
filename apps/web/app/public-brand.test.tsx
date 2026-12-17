import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadPublicBrand, publicLogoHref } from '../lib/public-brand';

const T = '11111111-1111-4111-8111-111111111111';
const OFFICE = '22222222-2222-4222-8222-222222222222';

afterEach(() => vi.unstubAllGlobals());

const stub = (res: Response | Error) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      if (res instanceof Error) throw res;
      return res;
    }),
  );

describe('loadPublicBrand', () => {
  it('trả tên và địa chỉ logo công khai', async () => {
    stub(Response.json({ name: ' VP Hai Bà Trưng ', logo: { officeId: OFFICE, version: 5 } }));
    expect(await loadPublicBrand(T)).toEqual({
      name: 'VP Hai Bà Trưng',
      logoHref: `/api/public/brand/logo?tenantId=${T}&officeId=${OFFICE}&v=5`,
    });
    expect(publicLogoHref(T, { officeId: OFFICE, version: 5 })).toContain(`officeId=${OFFICE}`);
  });

  it('chưa có logo thì logoHref rỗng', async () => {
    stub(Response.json({ name: 'VP A', logo: null }));
    expect(await loadPublicBrand(T)).toEqual({ name: 'VP A', logoHref: null });
  });

  it('lỗi API, 404, phản hồi lạ hoặc đứt mạng đều trả null (đăng nhập dùng mặc định)', async () => {
    stub(new Response('{}', { status: 404 }));
    expect(await loadPublicBrand(T)).toBeNull();
    stub(Response.json({ name: '   ' }));
    expect(await loadPublicBrand(T)).toBeNull();
    stub(new Error('đứt mạng'));
    expect(await loadPublicBrand(T)).toBeNull();
  });
});
