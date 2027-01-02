import type { Sql } from 'postgres';
import { z } from 'zod';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueAccount } from '@intafaced/venue-contracts';

export interface BalanceWatchCursor {
  readonly totals: ReadonlyMap<string, Amount>;
  readonly unreported: ReadonlyMap<string, number>;
  readonly seen: ReadonlySet<string>;
  readonly fillsSince: Date;
}

export interface BalanceWatchStore {
  read(account: UserVenueAccount): Promise<BalanceWatchCursor | null>;
  write(
    account: UserVenueAccount,
    next: { totals: ReadonlyMap<string, Amount>; unreported: ReadonlyMap<string, number>; fillsSince: Date },
    newlySeen: readonly string[],
  ): Promise<void>;
  /** The account's trades changed at the exchange. An account that was never read has nothing to tell yet, so it isn't kept. */
  moved(account: UserVenueAccount, at: Date): Promise<void>;
  /** Who moved and wasn't looked at since, the longest waiting first. */
  waiting(venueId: string): Promise<readonly MovedAccount[]>;
  /** What was new among its fills is told. What moved later than `at` still waits. */
  told(account: UserVenueAccount, newlySeen: readonly string[], at: Date): Promise<void>;
}

export interface MovedAccount {
  readonly owner: string;
  readonly subAccount: string | null;
  readonly movedAt: Date;
}

const keyOf = (a: UserVenueAccount) => `${a.venueId}\u0000${a.owner.toLowerCase()}\u0000${a.subAccount ?? ''}`;

export class InMemoryBalanceWatchStore implements BalanceWatchStore {
  private readonly rows = new Map<string, BalanceWatchCursor>();
  private readonly movedAt = new Map<string, MovedAccount & { readonly venueId: string }>();

  async moved({ venueId, owner, subAccount }: UserVenueAccount, at: Date) {
    const key = keyOf({ venueId, owner, subAccount });
    if (this.rows.has(key)) this.movedAt.set(key, { venueId, owner: owner.toLowerCase(), subAccount, movedAt: at });
  }

  async waiting(venueId: string) {
    return [...this.movedAt.values()].filter((one) => one.venueId === venueId).sort((a, b) => a.movedAt.getTime() - b.movedAt.getTime());
  }

  async told(account: UserVenueAccount, newlySeen: readonly string[], at: Date) {
    const key = keyOf(account);
    const before = this.rows.get(key);
    if (before) this.rows.set(key, { ...before, seen: new Set([...before.seen, ...newlySeen]) });
    const moved = this.movedAt.get(key);
    if (moved && moved.movedAt <= at) this.movedAt.delete(key);
  }

  async read(account: UserVenueAccount) {
    return this.rows.get(keyOf(account)) ?? null;
  }

  async write(
    account: UserVenueAccount,
    next: { totals: ReadonlyMap<string, Amount>; unreported: ReadonlyMap<string, number>; fillsSince: Date },
    newlySeen: readonly string[],
  ) {
    const before = this.rows.get(keyOf(account));
    const totals = new Map(before?.totals ?? []);
    for (const [asset, total] of next.totals) totals.set(asset, total);
    const unreported = new Map(before?.unreported ?? []);
    for (const [asset, n] of next.unreported) unreported.set(asset, n);
    this.rows.set(keyOf(account), {
      totals,
      unreported,
      seen: new Set([...(before?.seen ?? []), ...newlySeen]),
      fillsSince: next.fillsSince,
    });
  }
}

const HeadRow = z.object({ fills_since: z.coerce.date() });
const TotalRow = z.object({ asset: z.string(), total: z.string(), unreported: z.number().int() });
const MovedRow = z.object({ owner: z.string(), sub_account: z.string(), moved_at: z.coerce.date() });
const SeenRow = z.object({ record_id: z.string() });

export class SqlBalanceWatchStore implements BalanceWatchStore {
  constructor(private readonly sql: Sql) {}

  async read(account: UserVenueAccount): Promise<BalanceWatchCursor | null> {
    const venue = account.venueId;
    const owner = account.owner.toLowerCase();
    const sub = account.subAccount ?? '';
    const [head] = HeadRow.array().parse(
      await this.sql`
        SELECT fills_since FROM trade.user_venue_balance_watch_accounts
        WHERE venue_id = ${venue} AND owner = ${owner} AND sub_account = ${sub}`,
    );
    if (head === undefined) return null;
    const totals = TotalRow.array().parse(
      await this.sql`
        SELECT asset, total::text AS total, unreported FROM trade.user_venue_balance_watch_totals
        WHERE venue_id = ${venue} AND owner = ${owner} AND sub_account = ${sub}`,
    );
    const seen = SeenRow.array().parse(
      await this.sql`
        SELECT record_id FROM trade.user_venue_balance_watch_seen
        WHERE venue_id = ${venue} AND owner = ${owner} AND sub_account = ${sub}`,
    );
    return {
      totals: new Map(totals.map((r) => [r.asset, parseAmount(r.total)])),
      unreported: new Map(totals.map((r) => [r.asset, r.unreported])),
      seen: new Set(seen.map((r) => r.record_id)),
      fillsSince: head.fills_since,
    };
  }

  async write(
    account: UserVenueAccount,
    next: { totals: ReadonlyMap<string, Amount>; unreported: ReadonlyMap<string, number>; fillsSince: Date },
    newlySeen: readonly string[],
  ): Promise<void> {
    const venue = account.venueId;
    const owner = account.owner.toLowerCase();
    const sub = account.subAccount ?? '';
    await this.sql.begin(async (tx) => {
      await tx`
        INSERT INTO trade.user_venue_balance_watch_accounts (venue_id, owner, sub_account, fills_since)
        VALUES (${venue}, ${owner}, ${sub}, ${next.fillsSince})
        ON CONFLICT (venue_id, owner, sub_account) DO UPDATE SET fills_since = EXCLUDED.fills_since`;
      for (const [asset, total] of next.totals) {
        const unreported = next.unreported.get(asset) ?? 0;
        await tx`
          INSERT INTO trade.user_venue_balance_watch_totals (venue_id, owner, sub_account, asset, total, unreported)
          VALUES (${venue}, ${owner}, ${sub}, ${asset}, ${formatAmount(total)}, ${unreported})
          ON CONFLICT (venue_id, owner, sub_account, asset)
          DO UPDATE SET total = EXCLUDED.total, unreported = EXCLUDED.unreported`;
      }
      for (const id of newlySeen) {
        await tx`
          INSERT INTO trade.user_venue_balance_watch_seen (venue_id, owner, sub_account, record_id)
          VALUES (${venue}, ${owner}, ${sub}, ${id})
          ON CONFLICT DO NOTHING`;
      }
    });
  }

  async moved(account: UserVenueAccount, at: Date): Promise<void> {
    await this.sql`
      UPDATE trade.user_venue_balance_watch_accounts SET moved_at = ${at}
      WHERE venue_id = ${account.venueId} AND owner = ${account.owner.toLowerCase()} AND sub_account = ${account.subAccount ?? ''}`;
  }

  async waiting(venueId: string): Promise<readonly MovedAccount[]> {
    const rows = MovedRow.array().parse(
      await this.sql`
        SELECT owner, sub_account, moved_at FROM trade.user_venue_balance_watch_accounts
        WHERE venue_id = ${venueId} AND moved_at IS NOT NULL
        ORDER BY moved_at, owner, sub_account`,
    );
    return rows.map((r) => ({ owner: r.owner, subAccount: r.sub_account === '' ? null : r.sub_account, movedAt: r.moved_at }));
  }

  async told(account: UserVenueAccount, newlySeen: readonly string[], at: Date): Promise<void> {
    const venue = account.venueId;
    const owner = account.owner.toLowerCase();
    const sub = account.subAccount ?? '';
    await this.sql.begin(async (tx) => {
      await tx`
        UPDATE trade.user_venue_balance_watch_accounts SET moved_at = NULL
        WHERE venue_id = ${venue} AND owner = ${owner} AND sub_account = ${sub} AND moved_at <= ${at}`;
      for (const id of newlySeen) {
        await tx`
          INSERT INTO trade.user_venue_balance_watch_seen (venue_id, owner, sub_account, record_id)
          VALUES (${venue}, ${owner}, ${sub}, ${id})
          ON CONFLICT DO NOTHING`;
      }
    });
  }
}
