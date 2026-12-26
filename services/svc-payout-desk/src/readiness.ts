import type { App } from './app.js';
import { isOld, readCursor, type Cursor } from './chain/cursor.js';
import { sure } from '@intafaced/feature-kit';

export interface Readiness {
  readonly ready: boolean;
  /** Why not, for whoever runs the desk. Null when it is. */
  readonly why: string | null;
  readonly cursor: (Cursor & { readonly stopped: string | null }) | null;
  /** The logs and the contract say different things about so many payouts. It lasts a moment when a node is behind, and longer when one is wrong. */
  readonly unclear: number | null;
}

/** Whether this server can do its work now. `freshMs`: how long ago its last good round may be. */
export async function readiness(app: App, freshMs: number): Promise<Readiness> {
  const cursor = await readCursor(app.sql).catch(() => null);
  const unclear = await app.sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM payouts p LEFT JOIN landings g ON g.payout_id = p.id WHERE NOT p.final AND (p.search_from IS NOT NULL OR g.disputed)`
    .then(([row]) => sure(row).n)
    .catch(() => null);
  let why: string | null = null;
  if (cursor === null || unclear === null) why = 'the database did not answer, or nothing was read from the chain yet';
  else if (cursor.stopped !== null) why = cursor.stopped;
  else if (Date.now() - app.syncedAt >= freshMs) why = app.why ?? 'this server has not read the chain up to its newest block yet';
  else if (!cursor.whole) why = 'the newest blocks are being read right now';
  else if (isOld(cursor.head)) why = `the newest block, ${cursor.head.number}, is more than two minutes old`;
  else if (unclear > 0) why = `the logs and the contract say different things about ${unclear} payout(s)`;
  return { ready: why === null, why, cursor, unclear };
}
