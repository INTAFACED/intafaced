import { createHmac, timingSafeEqual } from 'node:crypto';
import { isExplicitDevOrTest } from '@intafaced/config';

export const WALLET_SESSION_UNSET = 'protocol.wallet_session_unset' as const;
export const WALLET_SESSION_ORIGIN_UNLISTED = 'protocol.wallet_session_origin_unlisted' as const;
export const WALLET_CHALLENGE_INVALID = 'protocol.wallet_challenge_invalid' as const;
export const WALLET_SIGNATURE_NOT_OWNER = 'protocol.wallet_signature_not_owner' as const;
const WALLET_SESSION_SECRET_MIN = 32;

export interface WalletSessionSetting {
  readonly secret: string;
  readonly ttlSeconds: number;
  readonly origins: readonly string[];
}

export function walletSessionFromSetting(
  secret: string | undefined,
  ttlSeconds: number | undefined,
  origins: string | undefined,
  rawAppEnv: string | undefined,
): WalletSessionSetting | null {
  const s = secret?.trim() ?? '';
  const listed = (origins ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (!s || ttlSeconds === undefined || listed.length === 0) return null;
  if (s.length < WALLET_SESSION_SECRET_MIN)
    throw new Error(`PROTOCOL_WALLET_SESSION_SECRET must be at least ${WALLET_SESSION_SECRET_MIN} characters. Refusing to boot.`);
  if (/^test/i.test(s) && !isExplicitDevOrTest(rawAppEnv))
    throw new Error(
      `PROTOCOL_WALLET_SESSION_SECRET is a TEST secret but APP_ENV=${rawAppEnv ?? '(unset)'} is not the local test stack (APP_ENV must be exactly "dev" or "test"). Refusing to boot.`,
    );
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 60 || ttlSeconds > 86_400)
    throw new Error('PROTOCOL_WALLET_SESSION_TTL_SECONDS must be a whole number of seconds from 60 to 86400. Refusing to boot.');
  const parsed = listed.map((entry) => {
    let url: URL;
    try {
      url = new URL(entry);
    } catch (cause) {
      throw new Error(`PROTOCOL_WALLET_SESSION_ORIGINS has "${entry}", which is not an origin. Refusing to boot.`, { cause });
    }
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.origin !== entry.replace(/\/$/, ''))
      throw new Error(`PROTOCOL_WALLET_SESSION_ORIGINS has "${entry}", which is not a bare http(s) origin. Refusing to boot.`);
    return url.origin;
  });
  return { secret: s, ttlSeconds, origins: parsed };
}

export type SealPurpose = 'challenge' | 'session' | 'venue-challenge';
type Purpose = SealPurpose;
function key(secret: string, purpose: Purpose): Buffer {
  return createHmac('sha256', secret).update(`intafaced.protocol.wallet-${purpose}.v1`).digest();
}
export function seal(secret: string, purpose: Purpose, payload: object): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = createHmac('sha256', key(secret, purpose)).update(body).digest('base64url');
  return `v1.${body}.${mac}`;
}
export function unseal(secret: string, purpose: Purpose, token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  const [, body, mac] = parts as [string, string, string];
  const expected = createHmac('sha256', key(secret, purpose)).update(body).digest();
  const given = Buffer.from(mac, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const value: unknown = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export interface WalletChallenge {
  readonly message: string;
  readonly challenge: string;
  readonly expiresAt: Date;
}
