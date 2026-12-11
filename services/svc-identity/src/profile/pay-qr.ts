import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Sql } from 'postgres';
import { hasLocalTestMarker, isExplicitDevOrTest } from '@intafaced/config';
import { PAY_QR_PAYLOAD_MAX, type PayQrCode } from '@intafaced/contracts/identity-handles';

export { type PayQrCode };

export class PayQrError extends Error {
  constructor(
    readonly code: PayQrCode,
    message: string,
  ) {
    super(`${message} [${code}]`);
    this.name = 'PayQrError';
  }
}

const PAY_QR_KEY_MIN = 32;
const VERSION = 'v1';
const DOMAIN = 'intafaced.pay-qr.v1\n';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HANDLE_DOMAIN = 'intafaced.pay-qr.v1.handle\n';
const SIGNATURE = /^[A-Za-z0-9_-]{43}$/;
const TAG_LENGTH = 16;
const TAG = /^[A-Za-z0-9_-]{16}$/;

export function payQrKeyFromEnv(raw: string | undefined, appEnv: string | undefined): string | null {
  const key = (raw ?? '').trim();
  if (key === '') return null;
  if (key.length < PAY_QR_KEY_MIN) throw new Error(`IDENTITY_PAY_QR_KEY must be at least ${PAY_QR_KEY_MIN} characters.`);
  if (hasLocalTestMarker(key) && !isExplicitDevOrTest(appEnv)) {
    throw new Error('IDENTITY_PAY_QR_KEY is the local stack TEST key (local-test:). It is refused unless APP_ENV is exactly dev or test.');
  }
  return key;
}

function sign(key: string, userId: string, tag: string): string {
  return createHmac('sha256', key).update(`${DOMAIN}${userId}.${tag}`).digest('base64url');
}

function handleTag(key: string, handle: string): string {
  return createHmac('sha256', key)
    .update(HANDLE_DOMAIN + handle.toLowerCase())
    .digest('base64url')
    .slice(0, TAG_LENGTH);
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function verifyPayQr(key: string, payload: string): { userId: string; tag: string } | null {
  if (payload.length > PAY_QR_PAYLOAD_MAX) return null;
  const parts = payload.split('.');
  if (parts.length !== 4) return null;
  const [version, userId, tag, signature] = parts as [string, string, string, string];
  if (version !== VERSION || !UUID.test(userId) || !TAG.test(tag) || !SIGNATURE.test(signature)) return null;
  return same(sign(key, userId, tag), signature) ? { userId, tag } : null;
}

export interface PayQrActor {
  userId: string;
  apiKey: boolean;
  subAccount: boolean;
}

export interface PayQrPreview {
  userId: string;
  handle: string;
  self: boolean;
}

export class PayQrService {
  constructor(
    private readonly sql: Sql,
    private readonly key: string | null,
  ) {}

  private requireKey(): string {
    if (this.key === null) throw new PayQrError('identity.qr_key_unset', 'Pay codes are not set up');
    return this.key;
  }

  private static refuseDelegated(actor: PayQrActor): void {
    if (actor.apiKey || actor.subAccount)
      throw new PayQrError('identity.delegated_refused', 'Only the account holder can share or scan a pay code');
  }

  private async activeUser(userId: string): Promise<{ id: string; handle: string } | undefined> {
    const rows = await this.sql<Array<{ id: string; handle: string }>>`
      SELECT id, handle FROM users WHERE id = ${userId}::uuid AND status = 'active' LIMIT 1
    `;
    return rows[0];
  }

  async mine(actor: PayQrActor): Promise<{ payload: string }> {
    PayQrService.refuseDelegated(actor);
    const key = this.requireKey();
    const userId = actor.userId.toLowerCase();
    const row = await this.activeUser(userId);
    if (!row) throw new PayQrError('identity.qr_payee_unavailable', 'This account cannot be paid');
    const tag = handleTag(key, row.handle);
    return { payload: `${VERSION}.${userId}.${tag}.${sign(key, userId, tag)}` };
  }

  async resolve(actor: PayQrActor, payload: string): Promise<PayQrPreview> {
    PayQrService.refuseDelegated(actor);
    const key = this.requireKey();
    const verified = verifyPayQr(key, payload.trim());
    if (verified === null) throw new PayQrError('identity.qr_invalid', 'This code is not valid');
    const row = await this.activeUser(verified.userId);
    if (!row) throw new PayQrError('identity.qr_payee_unavailable', 'This account cannot be paid');
    if (!same(handleTag(key, row.handle), verified.tag)) throw new PayQrError('identity.qr_invalid', 'This code is not valid');
    return { userId: row.id, handle: row.handle, self: row.id.toLowerCase() === actor.userId.toLowerCase() };
  }
}
