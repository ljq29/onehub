import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getSettingsPath } from '../config/index.js';
import { logger } from './logger.js';

const ENVELOPE_PREFIX = 'enc:v1:';
const HKDF_INFO = Buffer.from('onehub:bearer-token-copy:v1', 'utf8');
const LEGACY_HKDF_INFO = Buffer.from('mcphub:bearer-token-copy:v1', 'utf8');
const AAD = Buffer.from(JSON.stringify(['bearer-key-token', 'copy']), 'utf8');
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;

let cachedKey: Buffer | null = null;
let cachedLegacyKey: Buffer | null = null;
let cachedKeySource = '';

const getLocalFallbackMasterKey = (): Buffer => {
  const keyFile = `${getSettingsPath()}.bearer-token-enc-key`;
  try {
    const existing = fs.readFileSync(keyFile, 'utf8').trim();
    const parsed = Buffer.from(existing, 'base64');
    if (parsed.length === 32) return parsed;
  } catch {
    // create below
  }
  const generated = randomBytes(32);
  try {
    fs.mkdirSync(path.dirname(keyFile), { recursive: true });
    fs.writeFileSync(keyFile, generated.toString('base64'), { mode: 0o600 });
    return generated;
  } catch (error) {
    logger.error('Failed to persist bearer token encryption fallback key:', error);
    throw new Error('Unable to persist bearer token encryption key', { cause: error });
  }
};

const getEncryptionKeys = (): { current: Buffer; legacy: Buffer } => {
  const explicit = process.env.ONEHUB_CREDENTIAL_ENCRYPTION_KEY?.trim();
  const jwtSecret = process.env.JWT_SECRET?.trim();
  const sourceTag = explicit ? `env:${explicit}` : jwtSecret ? `jwt:${jwtSecret}` : 'local-file';
  if (cachedKey && cachedLegacyKey && cachedKeySource === sourceTag) {
    return { current: cachedKey, legacy: cachedLegacyKey };
  }
  let master: Buffer;
  if (explicit) {
    master = Buffer.from(explicit, 'base64');
    if (master.length !== 32) {
      throw new Error('ONEHUB_CREDENTIAL_ENCRYPTION_KEY must be 32 random bytes, base64 encoded');
    }
  } else if (jwtSecret) {
    master = createHash('sha256').update(jwtSecret, 'utf8').digest();
  } else {
    master = getLocalFallbackMasterKey();
  }

  cachedKey = Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), HKDF_INFO, 32));
  cachedLegacyKey = Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), LEGACY_HKDF_INFO, 32));
  cachedKeySource = sourceTag;
  return { current: cachedKey, legacy: cachedLegacyKey };
};

export const encryptBearerTokenPlaintext = (token: string): string => {
  const key = getEncryptionKeys().current;
  const iv = randomBytes(IV_LENGTH_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(AAD);
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENVELOPE_PREFIX}${iv.toString('base64')}:${authTag.toString('base64')}:${ciphertext.toString('base64')}`;
};

const decryptEnvelope = (key: Buffer, iv: Buffer, authTag: Buffer, ciphertext: Buffer): string => {
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(AAD);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
};

export const decryptBearerTokenPlaintext = (envelope: string): string => {
  if (!envelope.startsWith(ENVELOPE_PREFIX)) {
    throw new Error('Malformed encrypted bearer token envelope');
  }
  const parts = envelope.slice(ENVELOPE_PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted bearer token envelope');
  }
  const [ivB64, tagB64, ctB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const authTag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(ctB64, 'base64');
  if (iv.length !== IV_LENGTH_BYTES || authTag.length !== AUTH_TAG_LENGTH_BYTES) {
    throw new Error('Invalid bearer token encryption IV or tag');
  }
  const keys = getEncryptionKeys();
  try {
    return decryptEnvelope(keys.current, iv, authTag, ciphertext);
  } catch {
    return decryptEnvelope(keys.legacy, iv, authTag, ciphertext);
  }
};
