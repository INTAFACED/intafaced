import type { Sql } from 'postgres';
import { z } from 'zod';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import type { UrgentAccount } from './urgent-notice-store.js';

/** One trade as it stood when they left, with a stop for all of it. */
export interface LeftTrade {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly size: Amount;
  /** What its stops lose, counted from its entry, so that the price alone never changes it. Below zero: they lock in a profit. */
  readonly atStops: Amount;
  /** The stop the price would meet last. */
  readonly last: Amount;
}

export interface Away extends UrgentAccount {
  readonly leftAt: Date;
  readonly trades: readonly LeftTrade[];
  /** What the stops of all of them lost from the price of that moment. */
  readonly worst: Amount;
}

export interface WalkAwayStore {
  /** The newest walk away takes the place of the one before. */
  leave(away: Away): Promise<void>;
  away(venueId: string): Promise<readonly Away[]>;
  /** Over, if it began before `until`: one that began later is another one. */
  over(who: UrgentAccount, until: Date): Promise<void>;
}

const SUB_MAIN = '-';
const sameOwner = (a: UrgentAccount, b: UrgentAccount) =>
  a.userId === b.userId && a.venueId === b.venueId && a.owner.toLowerCase() === b.owner.toLowerCase() && a.subAccount === b.subAccount;

export class InMemoryWalkAwayStore implements WalkAwayStore {
  private rows: Away[] = [];

  async leave(away: Away) {
    this.rows = [...this.rows.filter((one) => !sameOwner(one, away)), { ...away, owner: away.owner.toLowerCase() }];
  }

  async away(venueId: string) {
    return this.rows.filter((one) => one.venueId === venueId);
  }

  async over(who: UrgentAccount, until: Date) {
    this.rows = this.rows.filter((one) => !sameOwner(one, who) || one.leftAt > until);
  }
}

const decimal = z.string().transform((text) => parseAmount(text));
const Trades = z.array(z.object({ symbol: z.string(), side: z.enum(['long', 'short']), size: decimal, atStops: decimal, last: decimal }));
const Row = z.object({
  user_id: z.string(),
  venue_id: z.string(),
  owner: z.string(),
  sub_account: z.string(),
  left_at: z.date(),
  trades: Trades,
  worst: decimal,
});

export class SqlWalkAwayStore implements WalkAwayStore {
  constructor(private readonly sql: Sql) {}

  async leave({ userId, venueId, owner, subAccount, leftAt, trades, worst }: Away) {
    const kept = trades.map((one) => ({
      ...one,
      size: formatAmount(one.size),
      atStops: formatAmount(one.atStops),
      last: formatAmount(one.last),
    }));
    await this.sql`
      INSERT INTO trade.user_venue_away (user_id, venue_id, owner, sub_account, left_at, trades, worst)
      VALUES (${userId}, ${venueId}, ${owner.toLowerCase()}, ${subAccount ?? SUB_MAIN}, ${leftAt}, ${this.sql.json(kept)}::jsonb,
        ${formatAmount(worst)})
      ON CONFLICT (user_id, venue_id, owner, sub_account) DO UPDATE SET
        left_at = EXCLUDED.left_at,
        trades = EXCLUDED.trades,
        worst = EXCLUDED.worst`;
  }

  async away(venueId: string) {
    const rows = Row.array().parse(
      await this.sql`
        SELECT user_id, venue_id, owner, sub_account, left_at, trades, worst::text AS worst
        FROM trade.user_venue_away WHERE venue_id = ${venueId}`,
    );
    return rows.map((r) => ({
      userId: r.user_id,
      venueId: r.venue_id,
      owner: r.owner,
      subAccount: r.sub_account === SUB_MAIN ? null : r.sub_account,
      leftAt: r.left_at,
      trades: r.trades,
      worst: r.worst,
    }));
  }

  async over({ userId, venueId, owner, subAccount }: UrgentAccount, until: Date) {
    await this.sql`
      DELETE FROM trade.user_venue_away
      WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner.toLowerCase()} AND sub_account = ${subAccount ?? SUB_MAIN}
        AND left_at <= ${until}`;
  }
}
