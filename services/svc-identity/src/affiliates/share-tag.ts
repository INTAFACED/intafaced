import { createHmac, timingSafeEqual } from 'node:crypto';
import { SHARE_SURFACES, SESSION_KEY_PATTERN } from '@intafaced/contracts/identity-call-schemas';

export type ShareSurface = (typeof SHARE_SURFACES)[number];

const TOKEN_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const KEY_MIN_LENGTH = 32;
const RATE_MAX = 100_000;

function isShareSurface(value: string): value is ShareSurface {
  return (SHARE_SURFACES as readonly string[]).includes(value);
}

export function parseShareTagKey(raw: string | undefined): string | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  if (value.length < KEY_MIN_LENGTH) throw new Error(`IDENTITY_SHARE_TAG_KEY must be at least ${KEY_MIN_LENGTH} characters`);
  return value;
}

export function parseShareTagHitsPerIpMinute(raw: string | undefined): number | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  if (!/^[1-9]\d*$/.test(value) || Number(value) > RATE_MAX) {
    throw new Error(`IDENTITY_SHARE_TAG_HITS_PER_IP_MINUTE must be a whole number from 1 to ${RATE_MAX}`);
  }
  return Number(value);
}

function signature(key: string, token: string, surface: ShareSurface): string {
  return createHmac('sha256', key).update(`share-tag:v1:${token}.${surface}`).digest('base64url');
}

export function signShareTag(key: string, token: string, surface: ShareSurface): string {
  return `${token}.${surface}.${signature(key, token, surface)}`;
}

export function verifyShareTag(key: string, tag: string): { token: string; surface: ShareSurface } | null {
  const parts = tag.split('.');
  if (parts.length !== 3) return null;
  const [token, surface, given] = parts as [string, string, string];
  if (!TOKEN_PATTERN.test(token) || !isShareSurface(surface) || !SIGNATURE_PATTERN.test(given)) return null;
  const expected = Buffer.from(signature(key, token, surface), 'base64url');
  const presented = Buffer.from(given, 'base64url');
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) return null;
  return { token, surface };
}

const WINDOW_MAX_ADDRESSES = 50_000;

export class IpMinuteWindow {
  private minute = Number.NaN;
  private readonly counts = new Map<string, number>();

  constructor(
    private readonly limit: number,
    private readonly now: () => number = Date.now,
  ) {}

  take(ip: string): boolean {
    const minute = Math.floor(this.now() / 60_000);
    if (minute !== this.minute) {
      this.minute = minute;
      this.counts.clear();
    }
    const seen = this.counts.get(ip);
    if (seen === undefined && this.counts.size >= WINDOW_MAX_ADDRESSES) return false;
    const count = (seen ?? 0) + 1;
    this.counts.set(ip, count);
    return count <= this.limit;
  }
}
export { SHARE_SURFACES, SESSION_KEY_PATTERN };
