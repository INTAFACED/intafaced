import type { Sql } from 'postgres';
import { unenrollPasskey } from './unenroll-passkey.js';
import { revokeAllSessions } from './revoke-all-sessions.js';

export async function unenrollPasskeyAndRevokeSessions(
  sql: Sql,
  userId: string,
  credentialId: string | null | undefined,
): Promise<{ credentialId: string; remaining: number; sessionsRevoked: number }> {
  const dropped = await unenrollPasskey(sql, userId, credentialId);
  const sessions = await revokeAllSessions(sql, userId, userId);
  return {
    credentialId: dropped.credentialId,
    remaining: dropped.remaining,
    sessionsRevoked: sessions.revoked,
  };
}
