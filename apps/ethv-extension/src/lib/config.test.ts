import { describe, expect, it } from 'vitest';
import { normalizeOrigin, parseConfig } from './config';
import { TENANT } from '../test-helpers';

const good = {
  legalOfficeOrigin: 'https://lo.example.test/',
  ethvOrigin: 'https://ethv.example.test',
  tenantId: TENANT,
  keys: [{ kid: 'k1', spki: 'MCowBQYDK2VwAyEAabc+/=' }],
};

describe('normalizeOrigin', () => {
  it('chỉ nhận gốc https hoặc localhost, không đường dẫn', () => {
    expect(normalizeOrigin('https://a.test')).toBe('https://a.test');
    expect(normalizeOrigin('https://a.test/')).toBe('https://a.test');
    expect(normalizeOrigin('http://localhost:3000')).toBe('http://localhost:3000');
    expect(normalizeOrigin('http://a.test')).toBeNull();
    expect(normalizeOrigin('https://a.test/duong-dan')).toBeNull();
    expect(normalizeOrigin('https://u:p@a.test')).toBeNull();
    expect(normalizeOrigin('javascript:alert(1)')).toBeNull();
    expect(normalizeOrigin('không phải url')).toBeNull();
  });
});

describe('parseConfig', () => {
  it('cấu hình đúng', () => {
    const r = parseConfig(good);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.config.legalOfficeOrigin).toBe('https://lo.example.test');
  });
  it('báo lỗi rõ khi sai', () => {
    expect(parseConfig(null).ok).toBe(false);
    expect(parseConfig({ ...good, tenantId: 'x' }).ok).toBe(false);
    expect(parseConfig({ ...good, keys: [] }).ok).toBe(false);
    expect(parseConfig({ ...good, keys: [{ kid: '', spki: 'abc' }] }).ok).toBe(false);
    expect(parseConfig({ ...good, ethvOrigin: good.legalOfficeOrigin }).ok).toBe(false);
    expect(parseConfig({ ...good, ethvOrigin: 'http://ethv.example.test' }).ok).toBe(false);
  });
});
