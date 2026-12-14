import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGO = 'aes-256-gcm';
const NONCE_LEN = 12;
const TAG_LEN = 16;

export const TOTP_SECRET_ENC_PREFIX = 'enc:v1:';

export function parseTotpSecretKey(raw: string | undefined | null): Buffer | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
      const buf = Buffer.from(trimmed, 'hex');
      return buf.length === 32 ? buf : null;
    }
    const buf = Buffer.from(trimmed, 'base64');
    return buf.length === 32 ? buf : null;
  } catch {
    return null;
  }
}

export const PROD_TOTP_KEY_REQUIRED = 'IDENTITY_TOTP_SECRET_KEY is required in prod (32-byte AES key as base64 or 64-char hex)';

export function assertProdTotpKey(env: { APP_ENV?: string; IDENTITY_TOTP_SECRET_KEY?: string | null }): void {
  if (env.APP_ENV !== 'prod') return;
  if (!parseTotpSecretKey(env.IDENTITY_TOTP_SECRET_KEY)) {
    throw new Error(PROD_TOTP_KEY_REQUIRED);
  }
}

function isEncryptedTotpSecret(stored: string): boolean {
  return stored.startsWith(TOTP_SECRET_ENC_PREFIX);
}

export function encryptTotpSecret(key: Buffer, plaintextBase32: string): string {
  if (key.length !== 32) throw new Error('TOTP secret key must be 32 bytes');
  if (!plaintextBase32) throw new Error('TOTP secret plaintext empty');
  const nonce = randomBytes(NONCE_LEN);
  const cipher = createCipheriv(ALGO, key, nonce);
  const encrypted = Buffer.concat([cipher.update(Buffer.from(plaintextBase32, 'utf8')), cipher.final()]);
  const tag = cipher.getAuthTag();
  const packed = Buffer.concat([nonce, encrypted, tag]);
  return `${TOTP_SECRET_ENC_PREFIX}${packed.toString('base64')}`;
}

function decryptTotpSecret(key: Buffer, sealed: string): string {
  if (key.length !== 32) throw new Error('TOTP secret key must be 32 bytes');
  if (!isEncryptedTotpSecret(sealed)) {
    throw new Error('TOTP secret is not enc:v1 ciphertext');
  }
  const b64 = sealed.slice(TOTP_SECRET_ENC_PREFIX.length);
  let packed: Buffer;
  try {
    packed = Buffer.from(b64, 'base64');
  } catch (cause) {
    throw new Error('TOTP secret ciphertext is not valid base64', { cause });
  }
  if (packed.length < NONCE_LEN + 1 + TAG_LEN) {
    throw new Error('TOTP secret ciphertext too short');
  }
  const nonce = packed.subarray(0, NONCE_LEN);
  const tag = packed.subarray(packed.length - TAG_LEN);
  const data = packed.subarray(NONCE_LEN, packed.length - TAG_LEN);
  const decipher = createDecipheriv(ALGO, key, nonce);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

export function materializeTotpSecret(key: Buffer | null, stored: string): string {
  if (!isEncryptedTotpSecret(stored)) return stored;
  if (!key) {
    throw new Error('IDENTITY_TOTP_SECRET_KEY is required to read encrypted TOTP secrets');
  }
  return decryptTotpSecret(key, stored);
}

export function encryptAtRest(key: Buffer, plaintext: string): string {
  if (key.length !== 32) throw new Error('at-rest key must be 32 bytes');
  if (!plaintext) throw new Error('at-rest plaintext empty');
  const nonce = randomBytes(NONCE_LEN);
  const cipher = createCipheriv(ALGO, key, nonce);
  const encrypted = Buffer.concat([cipher.update(Buffer.from(plaintext, 'utf8')), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${TOTP_SECRET_ENC_PREFIX}${Buffer.concat([nonce, encrypted, tag]).toString('base64')}`;
}

export function decryptAtRest(key: Buffer, sealed: string): string {
  if (key.length !== 32) throw new Error('at-rest key must be 32 bytes');
  if (!sealed.startsWith(TOTP_SECRET_ENC_PREFIX)) throw new Error('at-rest value is not enc:v1 ciphertext');
  const packed = Buffer.from(sealed.slice(TOTP_SECRET_ENC_PREFIX.length), 'base64');
  if (packed.length < NONCE_LEN + 1 + TAG_LEN) throw new Error('at-rest ciphertext too short');
  const nonce = packed.subarray(0, NONCE_LEN);
  const tag = packed.subarray(packed.length - TAG_LEN);
  const data = packed.subarray(NONCE_LEN, packed.length - TAG_LEN);
  const decipher = createDecipheriv(ALGO, key, nonce);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

export const SIGNING_ENC_KEY_REQUIRED =
  'API_KEY_SIGNING_ENC_KEY is required in prod and staging (32-byte AES key as base64 or 64-char hex)';

export function assertSigningEncKey(env: { APP_ENV?: string; API_KEY_SIGNING_ENC_KEY?: string | null }): void {
  if (env.APP_ENV !== 'prod' && env.APP_ENV !== 'staging') return;
  if (!parseTotpSecretKey(env.API_KEY_SIGNING_ENC_KEY)) {
    throw new Error(SIGNING_ENC_KEY_REQUIRED);
  }
}
