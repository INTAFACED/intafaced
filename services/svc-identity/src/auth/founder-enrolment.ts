import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const INVITE_BYTES = 20;
export const INVITE_CANONICAL_LENGTH = 32;
export const INVITE_GROUP_SIZE = 4;
export const INVITE_TTL_HOURS = 72;
export const FOUNDER_INVITE_COUNT = 2;

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const CANONICAL = new RegExp(`^[A-Z2-7]{${INVITE_CANONICAL_LENGTH}}$`);
const SHA256_HEX = /^[0-9a-f]{64}$/;
const ISO_8601 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

export interface FounderEnrolmentConfig {
  readonly hashes: readonly string[];
  readonly expiresAt: Date;
}

export function base32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function canonicalInvite(code: string): string {
  return code.replace(/[\s-]/g, '').toUpperCase();
}

export function isCanonicalInvite(canonical: string): boolean {
  return CANONICAL.test(canonical);
}

export function groupInvite(canonical: string): string {
  const groups: string[] = [];
  for (let i = 0; i < canonical.length; i += INVITE_GROUP_SIZE) groups.push(canonical.slice(i, i + INVITE_GROUP_SIZE));
  return groups.join('-');
}

export function hashInvite(canonical: string): string {
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function matchInvite(code: string, hashes: readonly string[]): string | null {
  const canonical = canonicalInvite(code);
  if (!isCanonicalInvite(canonical)) return null;
  const candidate = Buffer.from(hashInvite(canonical), 'hex');
  let matched: string | null = null;
  for (const hash of hashes) {
    const equal = timingSafeEqual(candidate, Buffer.from(hash, 'hex'));
    matched = equal ? hash : matched;
  }
  return matched;
}

export function parseInviteHashes(raw: string | undefined | null): readonly string[] | undefined {
  if (raw === undefined || raw === null || raw.trim() === '') return undefined;
  const parts = raw.split(',').map((p) => p.trim());
  if (parts.length !== FOUNDER_INVITE_COUNT || !parts.every((p) => SHA256_HEX.test(p)) || new Set(parts).size !== parts.length) {
    throw new Error(
      `IDENTITY_FOUNDER_INVITE_HASHES must be exactly ${FOUNDER_INVITE_COUNT} different lowercase sha256 hex values, comma-separated`,
    );
  }
  return parts;
}

export function parseInviteExpiry(raw: string | undefined | null): Date | undefined {
  if (raw === undefined || raw === null || raw.trim() === '') return undefined;
  const text = raw.trim();
  const at = new Date(text);
  if (!ISO_8601.test(text) || Number.isNaN(at.getTime())) {
    throw new Error('IDENTITY_FOUNDER_INVITE_EXPIRES_AT must be an ISO 8601 timestamp with a zone, e.g. 2026-10-17T08:00:00Z');
  }
  return at;
}

export function founderEnrolmentConfig(
  hashes: string | undefined | null,
  expiresAt: string | undefined | null,
): FounderEnrolmentConfig | undefined {
  const h = parseInviteHashes(hashes);
  const e = parseInviteExpiry(expiresAt);
  return h && e ? { hashes: h, expiresAt: e } : undefined;
}

export interface GeneratedFounderInvites {
  readonly codes: readonly string[];
  readonly hashes: readonly string[];
  readonly expiresAt: string;
  readonly envLines: readonly string[];
}

export function generateFounderInvites(now: Date = new Date()): GeneratedFounderInvites {
  const canonicals = Array.from({ length: FOUNDER_INVITE_COUNT }, () => base32(randomBytes(INVITE_BYTES)));
  const hashes = canonicals.map(hashInvite);
  const expiresAt = new Date(now.getTime() + INVITE_TTL_HOURS * 3_600_000).toISOString();
  return {
    codes: canonicals.map(groupInvite),
    hashes,
    expiresAt,
    envLines: [`IDENTITY_FOUNDER_INVITE_HASHES=${hashes.join(',')}`, `IDENTITY_FOUNDER_INVITE_EXPIRES_AT=${expiresAt}`],
  };
}
