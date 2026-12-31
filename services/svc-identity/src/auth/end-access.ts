import { isPool, transaction, type Queryable } from '@intafaced/db';
import type { ApiKeyRevokedBy } from '@intafaced/contracts/api-keys';

type Request =
  | { kind: 'assistant'; id?: string }
  | { kind: 'keys' | 'panic'; cause: Extract<ApiKeyRevokedBy, 'owner' | 'delegate' | 'support'> }
  /** `opens`: the account opens again after a break-in, and everybody signs in anew. That is no freeze, and no device is told so. */
  | { kind: 'freeze'; opens?: true };
type End = (tx: Queryable, user: string, request: Request) => Promise<number>;

/** Each permission has an end. A single disconnect is narrower than an account-wide stop.
 * A key change keeps the person's own session. A freeze or panic ends that too. */
export const accessEnds = {
  assistant_invites: async (tx, user, r) => {
    if (r.kind === 'assistant' && r.id !== undefined) return 0;
    return (await tx`DELETE FROM assistant_invites WHERE user_id=${user} RETURNING id`).length;
  },
  assistant_jobs: async (tx, user, r) => {
    const id = r.kind === 'assistant' ? (r.id ?? null) : null;
    return (
      await tx`UPDATE assistant_jobs SET ended_at=clock_timestamp(),test_progress=NULL,owner_saw_start=false,
      proposals='[]'::jsonb,reviewed_test=NULL,owner_checks=NULL,lab_results=NULL,shared_receipt=NULL,start_refused=NULL
      WHERE user_id=${user} AND (${id}::uuid IS NULL OR id=${id}) AND ended_at IS NULL RETURNING id`
    ).length;
  },
  sessions: async (tx, user, r) => {
    if (r.kind !== 'freeze' && r.kind !== 'panic') return 0;
    return (
      await tx`UPDATE sessions SET revoked=true,ended_by_freeze=${r.kind === 'freeze' && !r.opens} WHERE user_id=${user} AND revoked=false RETURNING id`
    ).length;
  },
  api_keys: async (tx, user, r) => {
    if (r.kind === 'assistant') return 0;
    const cause = r.kind === 'freeze' ? 'account_freeze' : r.cause;
    return (
      await tx`UPDATE api_keys SET revoked=true,revoked_at=now(),revoked_cause=${cause}
      WHERE user_id=${user} AND revoked=false RETURNING id`
    ).length;
  },
  oauth_codes: async (tx, user, r) => {
    if (r.kind !== 'freeze' && r.kind !== 'panic') return 0;
    return (await tx`UPDATE oauth_codes SET used_at=now(),code_challenge=NULL WHERE user_id=${user} AND used_at IS NULL RETURNING 1`)
      .length;
  },
  oauth_tokens: async (tx, user, r) => {
    if (r.kind !== 'freeze' && r.kind !== 'panic') return 0;
    return (await tx`UPDATE oauth_tokens SET revoked_at=now() WHERE user_id=${user} AND revoked_at IS NULL RETURNING 1`).length;
  },
} satisfies Record<string, End>;

export async function endAccess(db: Queryable, user: string, request: Request): Promise<{ keys: number; sessions: number }> {
  const apply = async (tx: Queryable) => {
    await tx`SELECT id FROM users WHERE id=${user} FOR UPDATE`;
    const counts = { sessions: 0, keys: 0 };
    for (const [name, end] of Object.entries(accessEnds)) {
      const ended = await end(tx, user, request);
      if (name === 'sessions') counts.sessions = ended;
      if (name === 'api_keys') counts.keys = ended;
    }
    return counts;
  };
  return isPool(db) ? transaction(db, apply, { isolation: 'read committed' }) : apply(db);
}
