import {
  bearerKeyMatches,
  hashBearerToken,
  maskBearerKey,
  toStoredToken,
} from './bearerKeyToken.js';

const key = (extra: object) => ({
  id: '1',
  name: 'k',
  enabled: true,
  accessType: 'all' as const,
  ...extra,
});

describe('bearerKeyToken', () => {
  it('hashes to a stable 64-char hex digest and keeps a short display prefix', () => {
    const stored = toStoredToken('onehub_abcdef');
    expect(stored.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.tokenHash).toBe(hashBearerToken('onehub_abcdef'));
    expect(stored.tokenPrefix).toBe('oneh');
  });

  it('never stores a whole short token as its display prefix', () => {
    expect(toStoredToken('abc123').tokenPrefix).toBe('ab');
    expect(toStoredToken('x'.repeat(71)).tokenPrefix).toHaveLength(12);
  });

  it('matches hashed keys only on the exact token', () => {
    const k = key(toStoredToken('onehub_abcdef'));
    expect(bearerKeyMatches(k, 'onehub_abcdef')).toBe(true);
    expect(bearerKeyMatches(k, 'onehub_abcdeg')).toBe(false);
    expect(bearerKeyMatches(k, '')).toBe(false);
  });

  it('still matches a legacy key that has only a raw token', () => {
    const k = key({ token: 'legacy' });
    expect(bearerKeyMatches(k, 'legacy')).toBe(true);
    expect(bearerKeyMatches(k, 'other')).toBe(false);
  });

  it('never matches a key with neither hash nor token', () => {
    expect(bearerKeyMatches(key({}), '')).toBe(false);
  });

  it('masks with the prefix only', () => {
    expect(maskBearerKey({ tokenPrefix: 'onehub_a' })).toBe('onehub_a...');
    expect(maskBearerKey({ token: 'legacy-token-value' })).toBe('legacy-token...');
    expect(maskBearerKey({ token: 'short-secret' })).toBe('********'); // never reveal short legacy keys
  });
});
