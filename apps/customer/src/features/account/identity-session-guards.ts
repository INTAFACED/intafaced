import { z } from 'zod';
const uuid = z.string().guid();
const instant = z
  .string()
  .datetime({ offset: true })
  .refine((value) => Number.isFinite(Date.parse(value)));
const identitySeat = z.object({ id: uuid, createdAt: instant, lastUsedAt: instant.optional(), revoked: z.literal(false) });
export type IdentitySeat = z.infer<typeof identitySeat>;
export interface PrivateSessionSource {
  userId: string;
  sessions: IdentitySeat[];
}
const lastUse = (seat: { createdAt: string; lastUsedAt?: string | undefined }) => seat.lastUsedAt ?? seat.createdAt;
export function sessionsFor(owner: string, limit: number) {
  return z
    .object({ userId: uuid, sessions: z.array(identitySeat).max(limit) })
    .refine(
      (value) =>
        value.userId === owner &&
        new Set(value.sessions.map((seat) => seat.id)).size === value.sessions.length &&
        value.sessions.every((seat, index, rows) => index === 0 || Date.parse(lastUse(rows[index - 1]!)) >= Date.parse(lastUse(seat))),
    );
}
export const revokeResponse = z.object({ userId: uuid, sessionId: uuid, revoked: z.boolean() });
const revokeMarker = z.object({ requestId: uuid, owner: uuid, seat: identitySeat, createdAt: instant });
export type RevokeMarker = z.infer<typeof revokeMarker>;
export type StoredRevoke = { marker: RevokeMarker | null; failed: boolean };
export const sessionRevokeKey = (owner: string) => 'intafaced.customer.session-revoke.v1:' + owner;
export function readRevoke(owner: string): StoredRevoke {
  try {
    const text = localStorage.getItem(sessionRevokeKey(owner));
    if (text === null) return { marker: null, failed: false };
    const parsed = revokeMarker.safeParse(JSON.parse(text));
    return parsed.success && parsed.data.owner === owner ? { marker: parsed.data, failed: false } : { marker: null, failed: true };
  } catch {
    return { marker: null, failed: true };
  }
}
function sameMarker(a: RevokeMarker, b: RevokeMarker) {
  return (
    a.requestId === b.requestId &&
    a.owner === b.owner &&
    a.createdAt === b.createdAt &&
    a.seat.id === b.seat.id &&
    a.seat.createdAt === b.seat.createdAt &&
    a.seat.revoked === b.seat.revoked
  );
}
export function saveRevoke(marker: RevokeMarker): boolean {
  try {
    localStorage.setItem(sessionRevokeKey(marker.owner), JSON.stringify(marker));
    const saved = readRevoke(marker.owner);
    return !saved.failed && saved.marker?.requestId === marker.requestId && sameMarker(saved.marker, marker);
  } catch {
    return false;
  }
}
export function finishRevoke(marker: RevokeMarker): boolean {
  const saved = readRevoke(marker.owner);
  if (saved.failed || !saved.marker || !sameMarker(saved.marker, marker)) return false;
  try {
    localStorage.removeItem(sessionRevokeKey(marker.owner));
    return localStorage.getItem(sessionRevokeKey(marker.owner)) === null;
  } catch {
    return false;
  }
}

export function sessionIdFromToken(token: string | null | undefined): string | null {
  try {
    const part = token?.split('.')[1];
    if (!part) return null;
    const padded = part
      .replace(/-/g, '+')
      .replace(/_/g, '/')
      .padEnd(Math.ceil(part.length / 4) * 4, '=');
    const bytes = Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
    const payload: unknown = JSON.parse(new TextDecoder().decode(bytes));
    const sid = payload && typeof payload === 'object' ? (payload as { sid?: unknown }).sid : undefined;
    const parsed = uuid.safeParse(sid);
    return parsed.success ? parsed.data.toLowerCase() : null;
  } catch {
    return null;
  }
}

export const VISIBLE_SESSIONS = 5;

const IDLE_FOLD_MS = 24 * 60 * 60 * 1000;
export function idleSince(lastUsedAt: string, now: number): boolean {
  const used = Date.parse(lastUsedAt);
  return !Number.isFinite(used) || now - used > IDLE_FOLD_MS;
}

export function splitSessions<T extends { id: string; createdAt: string; lastUsedAt?: string | undefined }>(
  seats: readonly T[],
  currentId: string | null,
  visible: number = VISIBLE_SESSIONS,
  now?: number,
): { recent: T[]; older: T[] } {
  const time = (seat: T) => {
    const at = Date.parse(lastUse(seat));
    return Number.isFinite(at) ? at : Number.NEGATIVE_INFINITY;
  };
  const newest = new Set(
    seats
      .map((seat, index) => ({ seat, index }))
      .sort((left, right) => time(right.seat) - time(left.seat) || left.index - right.index)
      .slice(0, visible)
      .map(({ seat }) => seat),
  );
  const recent: T[] = [];
  const older: T[] = [];
  const idle = (seat: T) => now !== undefined && idleSince(lastUse(seat), now);
  for (const seat of seats) (seat.id.toLowerCase() === currentId || (newest.has(seat) && !idle(seat)) ? recent : older).push(seat);
  return { recent, older };
}

export function sessionMoreControl(input: {
  hidden: number;
  expanded: boolean;
  returned: number;
  limit: number;
  maxLimit: number;
}): 'unfold' | 'fetch' | 'fold' | 'none' {
  if (input.hidden > 0 && !input.expanded) return 'unfold';
  if (input.returned >= input.limit && input.limit < input.maxLimit) return 'fetch';
  return input.hidden > 0 && input.expanded ? 'fold' : 'none';
}
