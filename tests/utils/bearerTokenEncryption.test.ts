import {
  decryptBearerTokenPlaintext,
  encryptBearerTokenPlaintext,
} from '../../src/utils/bearerTokenEncryption.js';

describe('bearerTokenEncryption', () => {
  const originalJwtSecret = process.env.JWT_SECRET;

  afterEach(() => {
    if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalJwtSecret;
  });

  it('encrypts to an envelope and decrypts back to the exact token', () => {
    process.env.JWT_SECRET = 'test-jwt-secret-for-bearer-token-encryption';
    const token = 'onehub_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const encrypted = encryptBearerTokenPlaintext(token);
    expect(encrypted).toMatch(/^enc:v1:/);
    expect(encrypted).not.toContain(token);
    expect(decryptBearerTokenPlaintext(encrypted)).toBe(token);
  });

  it('produces distinct envelopes per call and detects tampering', () => {
    process.env.JWT_SECRET = 'test-jwt-secret-for-bearer-token-encryption';
    const a = encryptBearerTokenPlaintext('onehub_secret_a');
    const b = encryptBearerTokenPlaintext('onehub_secret_a');
    expect(a).not.toBe(b);

    const parts = a.split(':');
    const body = parts[4];
    const flipped = body.slice(0, -1) + (body.endsWith('A') ? 'B' : 'A');
    expect(() =>
      decryptBearerTokenPlaintext(`${parts[0]}:${parts[1]}:${parts[2]}:${parts[3]}:${flipped}`),
    ).toThrow();
  });

  it('derives a different key when JWT_SECRET changes', () => {
    process.env.JWT_SECRET = 'secret-one';
    const encrypted = encryptBearerTokenPlaintext('onehub_token_x');
    process.env.JWT_SECRET = 'secret-two';
    expect(() => decryptBearerTokenPlaintext(encrypted)).toThrow();
  });
});
