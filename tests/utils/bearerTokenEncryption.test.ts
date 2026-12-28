import { createCipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import {
  decryptBearerTokenPlaintext,
  encryptBearerTokenPlaintext,
} from '../../src/utils/bearerTokenEncryption.js';

const encryptWithHkdfInfo = (token: string, hkdfInfo: string, jwtSecret: string): string => {
  const master = createHash('sha256').update(jwtSecret, 'utf8').digest();
  const key = Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), Buffer.from(hkdfInfo), 32));
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(JSON.stringify(['bearer-key-token', 'copy']), 'utf8'));
  const ct = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return `enc:v1:${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${ct.toString('base64')}`;
};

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

  it('decrypts envelopes created with the legacy mcphub HKDF info', () => {
    process.env.JWT_SECRET = 'test-jwt-secret-for-bearer-token-encryption';
    const token = 'mcphub_0123456789abcdef0123456789abcdef';
    const legacyEnvelope = encryptWithHkdfInfo(
      token,
      'mcphub:bearer-token-copy:v1',
      process.env.JWT_SECRET,
    );
    expect(decryptBearerTokenPlaintext(legacyEnvelope)).toBe(token);
  });

  it('rejects a legacy envelope when JWT_SECRET differs', () => {
    const legacyEnvelope = encryptWithHkdfInfo(
      'mcphub_token_other_secret',
      'mcphub:bearer-token-copy:v1',
      'different-secret',
    );
    process.env.JWT_SECRET = 'current-secret';
    expect(() => decryptBearerTokenPlaintext(legacyEnvelope)).toThrow();
  });
});
