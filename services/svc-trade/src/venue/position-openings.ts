import type { Sql } from 'postgres';
import { z } from 'zod';
import type { AsOf, UserVenueAccount, UserVenuePosition } from '@intafaced/venue-contracts';

export type PositionKey = Pick<UserVenuePosition, 'symbol' | 'side'>;
export type Openings = (position: PositionKey) => Date | null;

export interface PositionOpenings {
  openedBy(account: UserVenueAccount, read: AsOf<readonly UserVenuePosition[]>): Promise<Openings>;
}

interface Opening extends PositionKey {
  readonly openedAt: Date;
}

const same = (a: PositionKey) => (b: PositionKey) => a.symbol === b.symbol && a.side === b.side;

function against(recorded: readonly Opening[], read: AsOf<readonly UserVenuePosition[]>) {
  const open = read.value.filter((p) => p.size !== 0n);
  return {
    seen: open.filter((p) => !recorded.some(same(p))),
    gone: recorded.filter((r) => !open.some(same(r)) && r.openedAt.getTime() < read.asOf.getTime()),
  };
}

const lookup =
  (recorded: readonly Opening[]): Openings =>
  (position) =>
    recorded.find(same(position))?.openedAt ?? null;

const accountKey = (account: UserVenueAccount) => ({
  venue: account.venueId,
  owner: account.owner.toLowerCase(),
  sub: account.subAccount?.toLowerCase() ?? '',
});

export class InMemoryPositionOpenings implements PositionOpenings {
  private readonly rows = new Map<string, readonly Opening[]>();

  async openedBy(account: UserVenueAccount, read: AsOf<readonly UserVenuePosition[]>) {
    const key = Object.values(accountKey(account)).join('|');
    const recorded = this.rows.get(key) ?? [];
    const { seen, gone } = against(recorded, read);
    const now = [...recorded.filter((r) => !gone.includes(r)), ...seen.map(({ symbol, side }) => ({ symbol, side, openedAt: read.asOf }))];
    this.rows.set(key, now);
    return lookup(now);
  }
}

const openingRows = z
  .object({ symbol: z.string(), side: z.enum(['long', 'short']), opened_at: z.date() })
  .transform((r): Opening => ({ symbol: r.symbol, side: r.side, openedAt: r.opened_at }))
  .array();

export class SqlPositionOpenings implements PositionOpenings {
  constructor(private readonly sql: Sql) {}

  private async recorded(account: UserVenueAccount): Promise<readonly Opening[]> {
    const { sql } = this;
    const { venue, owner, sub } = accountKey(account);
    return openingRows.parse(
      await sql`
        SELECT symbol, side, opened_at FROM trade.user_venue_positions_opened
        WHERE venue_id = ${venue} AND owner = ${owner} AND sub_account = ${sub}`,
    );
  }

  async openedBy(account: UserVenueAccount, read: AsOf<readonly UserVenuePosition[]>) {
    const recorded = await this.recorded(account);
    const { seen, gone } = against(recorded, read);
    if (seen.length === 0 && gone.length === 0) return lookup(recorded);
    const { sql } = this;
    const { venue, owner, sub } = accountKey(account);
    for (const { symbol, side } of gone) {
      await sql`
        DELETE FROM trade.user_venue_positions_opened
        WHERE venue_id = ${venue} AND owner = ${owner} AND sub_account = ${sub} AND symbol = ${symbol} AND side = ${side}
          AND opened_at < ${read.asOf}`;
    }
    for (const { symbol, side } of seen) {
      await sql`
        INSERT INTO trade.user_venue_positions_opened (venue_id, owner, sub_account, symbol, side, opened_at)
        VALUES (${venue}, ${owner}, ${sub}, ${symbol}, ${side}, ${read.asOf}) ON CONFLICT DO NOTHING`;
    }
    return lookup(await this.recorded(account));
  }
}
