import { messageOf } from '@intafaced/feature-kit';
import type { App } from './app.js';
import type { PersonRow } from './db.js';
import { NOTHING } from './holding.js';
import type { Block, Head, Position } from './network.js';

export const DAY = 24n * 60n * 60n;
/** A midnight that couldn't be read is asked for again, and not in every round: the network may have forgotten it for good. */
const AGAIN_MS = 5 * 60_000;
/** So many people at once. */
const AT_ONCE = 8;

/** What lay in somebody's wallet and in their pool as of one block. */
export interface Had {
  readonly has: bigint;
  readonly position: Pick<Position, 'shares' | 'worth'>;
}
type Whose = Pick<PersonRow, 'wallet' | 'pool'>;

async function asked({ network, borrower }: App, { wallet, pool }: Whose, at: Block): Promise<Had> {
  // Our practice network begins empty: its dollars and its pools are made in later blocks. So its first one is known also once it has forgotten what stood there.
  if (borrower !== null && at.number === 0n) return { has: 0n, position: NOTHING };
  const [has, isMade] = await Promise.all([network.hadThen(wallet, at), network.isThere(pool, at)]);
  return { has, position: isMade ? await network.position({ pool, savings: network.savings }, wallet, at) : NOTHING };
}
/** By what we wrote down at the time, and else by the network, as long as it remembers. */
export async function hadAt(app: App, person: Whose, at: Block): Promise<Had> {
  const [row] = await app.sql<{ has: string; shares: string; worth: string }[]>`
    SELECT has, shares, worth FROM midnights WHERE wallet = ${person.wallet} AND pool = ${person.pool} AND hash = ${at.hash}`;
  return row ? { has: BigInt(row.has), position: { shares: BigInt(row.shares), worth: BigInt(row.worth) } } : asked(app, person, at);
}

/**
 * Writes down what everybody had at the last midnight, as soon as no block before it can be taken back. Also of those without savings: their statement of a
 * day, and of the one on which they begin to save, starts there too.
 */
export class Midnights {
  private done = 0n;
  private next = 0;
  constructor(
    private readonly app: App,
    private readonly lastBefore: (app: App, second: bigint, head: Head) => Promise<Block | null>,
  ) {}

  async keep(head: Head): Promise<void> {
    const { sql, log } = this.app;
    const midnight = (head.final.time / DAY) * DAY;
    if (midnight <= this.done || Date.now() < this.next) return;
    // It counts as tried from here on, so that one that fails doesn't come back with every round.
    this.next = Date.now() + AGAIN_MS;
    const at = await this.lastBefore(this.app, midnight, head);
    if (at === null) return;
    const people = await sql<Whose[]>`
      SELECT wallet, pool FROM people p WHERE NOT EXISTS (SELECT 1 FROM midnights m WHERE m.wallet = p.wallet AND m.pool = p.pool AND m.hash = ${at.hash})
        ORDER BY EXISTS (SELECT 1 FROM plans WHERE user_id = p.user_id AND signature IS NOT NULL) DESC, seen_at DESC`;
    let unread = 0;
    for (let i = 0; i < people.length; i += AT_ONCE)
      await Promise.all(
        people.slice(i, i + AT_ONCE).map(async (one) => {
          try {
            const { has, position } = await asked(this.app, one, at);
            await sql`INSERT INTO midnights (wallet, pool, hash, has, shares, worth)
              VALUES (${one.wallet}, ${one.pool}, ${at.hash}, ${has.toString()}, ${position.shares.toString()}, ${position.worth.toString()})
              ON CONFLICT DO NOTHING`;
          } catch (err) {
            if (unread++ === 0) log.warn({ err: messageOf(err) }, 'what somebody had at midnight could not be written down');
          }
        }),
      );
    if (unread > 0) return;
    this.done = midnight;
    this.next = 0;
  }
}
