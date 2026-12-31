import type { Sql } from 'postgres';
import { requireUserId } from './revoke-all-api-keys.js';
import { endAccess } from './end-access.js';

export class PanicRevokeError extends Error {
  constructor(
    message: string,
    readonly code: 'auth.user_id_missing',
  ) {
    super(message);
    this.name = 'PanicRevokeError';
  }
}

function requirePanicUserId(value: string | null | undefined): string {
  try {
    return requireUserId(value);
  } catch {
    throw new PanicRevokeError('userId is required', 'auth.user_id_missing');
  }
}

export async function panicRevoke(
  sql: Sql,
  principalUserId: string | null | undefined,
  namedUserId: string | null | undefined,
  cause: 'owner' | 'delegate' = 'owner',
): Promise<{ userId: string; keysRevoked: number; sessionsRevoked: number }> {
  const named = requirePanicUserId(namedUserId);
  const principal = requirePanicUserId(principalUserId);
  if (named !== principal) return { userId: named, keysRevoked: 0, sessionsRevoked: 0 };
  const ended = await endAccess(sql, named, { kind: 'panic', cause });
  return { userId: named, keysRevoked: ended.keys, sessionsRevoked: ended.sessions };
}
