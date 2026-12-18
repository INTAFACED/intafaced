import { PayError } from './payment-service.js';
import { decrypt, encrypt, parseKybDocKey } from './kyb-documents.js';

export const WEBHOOK_SECRET_KEY_ENV = 'PAY_WEBHOOK_SECRET_KEY';
export const WEBHOOK_SECRET_KEY_UNSET = 'pay.webhook_secret_key_unset';
export const SEALED_WEBHOOK_SECRET_PREFIX = 'enc:v1:';

const NONCE_BYTES = 12;

export function loadWebhookSecretKey(env: Record<string, string | undefined>): Buffer | null {
  const raw = env[WEBHOOK_SECRET_KEY_ENV]?.trim() ?? '';
  if (raw === '') return null;
  const key = parseKybDocKey(raw);
  if (!key) throw new Error(`${WEBHOOK_SECRET_KEY_ENV} must be a 32-byte key (base64 or 64-char hex); refusing to boot`);
  return key;
}

const boundTo = (endpointId: string): Buffer => Buffer.from(`merchant-webhook-secret:${endpointId.toLowerCase()}`);

function requireKey(key: Buffer | null): Buffer {
  if (!key)
    throw new PayError(`${WEBHOOK_SECRET_KEY_ENV} is not set, so no webhook signing secret is stored or read`, WEBHOOK_SECRET_KEY_UNSET);
  return key;
}

export function sealWebhookSecret(key: Buffer | null, endpointId: string, secret: string): string {
  const { ciphertext, nonce } = encrypt(requireKey(key), Buffer.from(secret, 'utf8'), boundTo(endpointId));
  return `${SEALED_WEBHOOK_SECRET_PREFIX}${Buffer.concat([nonce, ciphertext]).toString('base64')}`;
}

export function openWebhookSecret(key: Buffer | null, endpointId: string, stored: string): string {
  const usable = requireKey(key);
  if (!stored.startsWith(SEALED_WEBHOOK_SECRET_PREFIX)) return stored;
  const packed = Buffer.from(stored.slice(SEALED_WEBHOOK_SECRET_PREFIX.length), 'base64');
  return decrypt(usable, packed.subarray(NONCE_BYTES), packed.subarray(0, NONCE_BYTES), boundTo(endpointId)).toString('utf8');
}
