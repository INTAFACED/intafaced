import type { Sql, TransactionSql } from 'postgres';
import type { RunOwner } from './practice-runs.js';

/**
 * A daily limit that was reached belongs to the account it was reached on. One wallet has several of them on the practice exchange, one at a time: so
 * the note is kept with the account that is left, a fresh one starts without, and one that comes back brings its own again.
 */
export class ReachedByAccount {
  constructor(
    private readonly sql: Sql,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Before the accounts change. Until `stands` follows, a limit reached on either of the two counts, so whatever ends in between opens nothing.
   * `to`: the one that comes back. Null: a fresh one.
   */
  async leaves({ userId, venueId, owner }: RunOwner, { from, to }: { readonly from: string; readonly to: string | null }): Promise<void> {
    await this.sql.begin(async (tx) => {
      await tx`
        INSERT INTO trade.practice_limit_reached AS kept (user_id, venue_id, owner, account, by_desk, by_runs)
        VALUES (${userId}, ${venueId}, ${owner}, ${from},
          (SELECT reached_at FROM trade.user_venue_daily_loss_limits WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner}),
          (SELECT reached_at FROM trade.quant_run_people WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner}))
        ON CONFLICT (user_id, venue_id, owner, account) DO UPDATE SET
          by_desk = GREATEST(kept.by_desk, excluded.by_desk), by_runs = GREATEST(kept.by_runs, excluded.by_runs)`;
      if (to === null) return;
      const { desk, runs } = await this.noted(tx, { userId, venueId, owner }, to);
      // In this order, as whoever lets an order of a strategy through: the person first, then their limit.
      await tx`
        UPDATE trade.quant_run_people SET reached_at = GREATEST(reached_at, ${runs}::timestamptz)
        WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner}`;
      await tx`
        UPDATE trade.user_venue_daily_loss_limits SET reached_at = GREATEST(reached_at, ${desk}::timestamptz)
        WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner}`;
    });
  }

  /**
   * This account stands there now. Whoever notes the same one again, because another tab was quicker, lifts nothing: what was reached since it stands
   * there was reached on it. And one that was ever left is no fresh one.
   */
  async stands(
    { userId, venueId, owner }: RunOwner,
    { account, isFresh }: { readonly account: string; readonly isFresh: boolean },
  ): Promise<void> {
    const now = this.now();
    await this.sql.begin(async (tx) => {
      const [was] = await tx<{ account: string; since: Date }[]>`
        INSERT INTO trade.practice_account_standing AS standing (user_id, venue_id, owner, account, since)
        VALUES (${userId}, ${venueId}, ${owner}, '', ${now})
        ON CONFLICT (user_id, venue_id, owner) DO UPDATE SET since = standing.since
        RETURNING account, since`;
      const stood = was?.account === account ? was.since : null;
      const [left] = await tx`
        SELECT 1 FROM trade.practice_limit_reached
        WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner} AND account = ${account}`;
      const isUnmarked = !left && (isFresh || stood !== null);
      const { desk, runs } = isUnmarked ? { desk: null, runs: null } : await this.noted(tx, { userId, venueId, owner }, account);
      await tx`
        UPDATE trade.quant_run_people SET reached_at = GREATEST(${runs}::timestamptz, CASE WHEN reached_at > ${stood}::timestamptz THEN reached_at END)
        WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner}`;
      await tx`
        UPDATE trade.user_venue_daily_loss_limits
        SET reached_at = GREATEST(${desk}::timestamptz, CASE WHEN reached_at > ${stood}::timestamptz THEN reached_at END)
        WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner}`;
      await tx`
        UPDATE trade.practice_account_standing SET account = ${account}, since = ${stood ?? now}
        WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner}`;
    });
  }

  /**
   * Where nobody noted how that account was left (a copy was put in its place), the latest note of all its person's accounts counts: no limit is
   * lifted because something is not known.
   */
  private async noted(tx: TransactionSql, { userId, venueId, owner }: RunOwner, account: string) {
    const [row] = await tx<{ desk: Date | null; runs: Date | null }[]>`
      SELECT CASE WHEN bool_or(account = ${account}) THEN max(by_desk) FILTER (WHERE account = ${account}) ELSE max(by_desk) END AS desk,
        CASE WHEN bool_or(account = ${account}) THEN max(by_runs) FILTER (WHERE account = ${account}) ELSE max(by_runs) END AS runs
      FROM trade.practice_limit_reached WHERE user_id = ${userId} AND venue_id = ${venueId} AND owner = ${owner}`;
    return row ?? { desk: null, runs: null };
  }
}
