import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export function newShareToken(): string {
  return randomBytes(32).toString('base64url');
}

export function shareTokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

const ABSENT = Buffer.from(shareTokenHash('quant.share.absent'), 'hex');

export function shareHashEquals(storedHex: string | null, presentedHex: string): boolean {
  const presented = Buffer.from(presentedHex, 'hex');
  const stored = storedHex === null ? ABSENT : Buffer.from(storedHex, 'hex');
  const sameLength = stored.length === presented.length;
  const left = sameLength ? stored : Buffer.alloc(presented.length);
  const equal = timingSafeEqual(left, presented);
  return storedHex !== null && sameLength && equal;
}
