import { randomBytes } from 'node:crypto';
import type { Sql } from 'postgres';
import { z } from 'zod';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import { SHARED_TRADE_READ, SHARED_TRADE_SHARE, type sharedTradeSchema } from '@intafaced/contracts/trade-shared-trades-procedures';
import { formatAmount, isZero, sub, type Amount } from '@intafaced/ledger-client/money';
import {
  closedBy,
  forcedFirst,
  standsAsExit,
  tradeFiguresOf,
  tradeRunsOf,
  VenueRefusalError,
  type TradeRun,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueFill,
  type UserVenueOrder,
  type UserVenuePosition,
} from '@intafaced/venue-contracts';
import { UserVenueDoorError } from './user-venue-door.js';
import { venueChecks } from './venue-trade-clear.js';

export interface SharedTradeRow {
  readonly code: string;
  readonly userId: string;
  readonly venueId: string;
  readonly owner: string;
  readonly market: string;
  readonly side: 'long' | 'short';
  readonly openedAt: Date;
  /** Its last fill when it was shared. */
  readonly seenAt: Date;
  readonly wasOpen: boolean;
  readonly sharedAt: Date;
}

export interface SharedTradeStore {
  /** The code of this trade as it stands: a second person asking for the same row gets the first one's. */
  keep(row: SharedTradeRow): Promise<string>;
  find(code: string): Promise<SharedTradeRow | null>;
}

const Row = z.object({
  code: z.string(),
  user_id: z.string(),
  venue_id: z.string(),
  owner: z.string(),
  market: z.string(),
  side: z.enum(['long', 'short']),
  opened_at: z.date(),
  seen_at: z.date(),
  was_open: z.boolean(),
  shared_at: z.date(),
});

export class SqlSharedTradeStore implements SharedTradeStore {
  constructor(private readonly sql: Sql) {}

  async keep(row: SharedTradeRow) {
    const { sql } = this;
    const kept = await sql`
      INSERT INTO trade.shared_trades (code, user_id, venue_id, owner, market, side, opened_at, seen_at, was_open, shared_at)
      VALUES (${row.code}, ${row.userId}, ${row.venueId}, ${row.owner}, ${row.market}, ${row.side}, ${row.openedAt}, ${row.seenAt},
        ${row.wasOpen}, ${row.sharedAt})
      ON CONFLICT (venue_id, owner, market, side, opened_at, seen_at) DO UPDATE SET code = trade.shared_trades.code
      RETURNING code`;
    return Row.pick({ code: true }).parse(kept[0]).code;
  }

  async find(code: string) {
    const { sql } = this;
    const [found] = Row.array().parse(await sql`SELECT * FROM trade.shared_trades WHERE code = ${code}`);
    if (!found) return null;
    return {
      code: found.code,
      userId: found.user_id,
      venueId: found.venue_id,
      owner: found.owner,
      market: found.market,
      side: found.side,
      openedAt: found.opened_at,
      seenAt: found.seen_at,
      wasOpen: found.was_open,
      sharedAt: found.shared_at,
    };
  }
}

export interface SharedTradesDeps {
  readonly venue: () => Promise<UserVenue>;
  readonly account: (owner: string) => Promise<UserVenueAccount>;
  readonly ownWallets: (userId: string, venueId: string) => Promise<readonly { readonly owner: string }[]>;
  readonly store: SharedTradeStore;
  readonly now: () => Date;
}

const DAY_MS = 86_400_000;

const runsIn = (fills: readonly UserVenueFill[], market: string): TradeRun[] =>
  tradeRunsOf(
    fills
      .filter((fill) => fill.symbol === market)
      .map((fill) => ({
        at: fill.filledAt.getTime(),
        deal: fill.positionBefore === undefined ? null : { ...fill, positionBefore: fill.positionBefore },
      })),
  );

type Shown = z.input<typeof sharedTradeSchema>;

/** The exits that wait on this position now. The nearest stop speaks for it, as on its owner's own row. */
function exitsOf(position: UserVenuePosition, orders: readonly UserVenueOrder[]): Pick<Shown, 'stop' | 'target'> {
  const long = position.side === 'long';
  const waiting = (role: 'stop_loss' | 'take_profit') =>
    orders
      .filter((o) => standsAsExit(position, o, role))
      .flatMap((o) => (o.trigger ? [{ price: o.trigger.price, size: o.remaining }] : []));
  const nearest = (prices: Amount[], highest: boolean) => prices.sort((a, b) => (a < b === highest ? 1 : -1))[0];
  const stops = waiting('stop_loss');
  const end = position.liquidationPrice.known ? position.liquidationPrice.value : null;
  const isLate = (price: Amount) => forcedFirst({ side: position.side, end }, price) === true;
  const price = nearest(
    stops.map((s) => s.price),
    long,
  );
  const { bare } = closedBy(
    position,
    'stop',
    stops.filter((s) => !isLate(s.price)).map((s) => ({ trigger: s.price, size: s.size, limit: false })),
  );
  const target = nearest(
    waiting('take_profit').map((s) => s.price),
    !long,
  );
  return {
    stop:
      price === undefined
        ? null
        : {
            price: formatAmount(price),
            late: isLate(price),
            part:
              !isLate(price) && !isZero(bare) ? { covers: formatAmount(sub(position.size, bare)), of: formatAmount(position.size) } : null,
          },
    target: target === undefined ? null : formatAmount(target),
  };
}

const textOf = (value: Amount | null) => (value === null ? null : formatAmount(value));

/**
 * Trades people shared from a practice exchange. Nobody can look up a practice account by its address, so a link holds only a
 * code, and what comes back is one trade: never whose it is, nor anything else of the account.
 */
export class SharedTrades {
  constructor(private readonly deps: SharedTradesDeps) {}

  async share(
    userId: string,
    own: { owner: string; market: string; side: 'long' | 'short'; openedAt: string | null; closedAt: string | null },
  ): Promise<{ code: string | null }> {
    const { deps } = this;
    const venue = await deps.venue();
    if (venue.venue.practice !== true)
      throw new UserVenueDoorError('trades on this exchange are shared by their public record', 'trade.venue_request_invalid', 400);
    const account = await deps.account(own.owner);
    if (!(await deps.ownWallets(userId, venue.venue.id)).some((w) => w.owner.toLowerCase() === account.owner)) throw new NotOwnTradeError();
    const now = deps.now().getTime();
    const starts = own.openedAt === null ? [now - 7 * DAY_MS, now - 90 * DAY_MS, 0] : [Date.parse(own.openedAt) - 1];
    const closedAt = own.closedAt === null ? null : Date.parse(own.closedAt);
    for (const start of starts) {
      const fills = (await venue.fills(account, new Date(start))).value;
      const run = runsIn(fills, own.market).findLast((r) => r.side === own.side && r.closedAt === closedAt && !r.torn);
      const last = run?.steps.at(-1);
      if (!run || !last) continue;
      const code = await deps.store.keep({
        code: `p${randomBytes(16).toString('base64url')}`,
        userId,
        venueId: venue.venue.id,
        owner: account.owner,
        market: own.market,
        side: own.side,
        openedAt: new Date(run.openedAt),
        seenAt: new Date(last.at),
        wasOpen: run.closedAt === null,
        sharedAt: new Date(now),
      });
      return { code };
    }
    return { code: null };
  }

  async read(userId: string, code: string): Promise<z.input<(typeof SHARED_TRADE_READ)['output']>> {
    const { deps } = this;
    const row = await deps.store.find(code);
    if (row === null) return { is: 'not_on_record' };
    const venue = await deps.venue();
    if (row.venueId !== venue.venue.id) return { is: 'elsewhere' };
    const account = await deps.account(row.owner);
    const [fills, positions, orders] = await Promise.all([
      venue.fills(account, new Date(row.openedAt.getTime() - 1)),
      venue.positions(account),
      venue.openOrders(account),
    ]);
    const run = runsIn(fills.value, row.market).find((r) => r.openedAt === row.openedAt.getTime() && r.side === row.side);
    if (!run || run.torn) return { is: 'unread' };
    const held = positions.value.find((p) => p.symbol === row.market && !isZero(p.size)) ?? null;
    const open = run.closedAt === null;
    // The fills and the position are read one after the other: a trade in between is no reason to show a wrong figure.
    if (open && (held === null || held.side !== run.side || held.size !== run.held)) return { is: 'unread' };
    const figures = tradeFiguresOf(
      run,
      run.steps.findLastIndex((step) => step.at <= row.seenAt.getTime()),
    );
    return {
      is: 'trade',
      own: row.userId === userId,
      gotOut: row.wasOpen && !open,
      trade: {
        market: row.market,
        side: run.side,
        openedAt: row.openedAt.toISOString(),
        closedAt: run.closedAt === null ? null : new Date(run.closedAt).toISOString(),
        size: formatAmount(figures.size),
        entry: formatAmount(figures.entry),
        exit: textOf(figures.exit),
        result: textOf(figures.result),
        afterFees: figures.afterFees,
        since: figures.since && {
          added: textOf(figures.since.added),
          closed: textOf(figures.since.closed),
          at: new Date(figures.since.at).toISOString(),
        },
        ...(open && held ? exitsOf(held, orders.value) : { stop: null, target: null }),
      },
    };
  }
}

class NotOwnTradeError extends Error {
  constructor() {
    super('Only a trade of a wallet you signed with here can be shared');
    this.name = 'NotOwnTradeError';
  }
}

const refusalOf: RefusalOf = (err) => {
  const said = (code: string, status: TRPCError['code'], cause: Error) => ({
    code,
    error: new TRPCError({ code: status, message: cause.message, cause }),
  });
  if (err instanceof NotOwnTradeError) return said('trade.shared_trade_not_own', 'FORBIDDEN', err);
  if (err instanceof VenueRefusalError) return said('trade.shared_trade_unread', 'SERVICE_UNAVAILABLE', err);
  if (!(err instanceof UserVenueDoorError)) return undefined;
  if (err.code === 'trade.user_venue_off') return said(err.code, 'SERVICE_UNAVAILABLE', err);
  if (err.code === 'trade.venue_request_invalid') return said(err.code, 'BAD_REQUEST', err);
  return undefined;
};

export function sharedTradesRouter(shared: Pick<SharedTrades, 'share' | 'read'> | null | undefined) {
  const here = () => {
    if (!shared) throw new UserVenueDoorError('no venue is connected on this deployment', 'trade.user_venue_off', 503);
    return shared;
  };
  const parts = { refusalOf, checks: venueChecks };
  return router({
    share: mountRecord(SHARED_TRADE_SHARE, ({ ctx, input }) => here().share(ctx.principal.userId, input), parts),
    read: mountRecord(SHARED_TRADE_READ, ({ ctx, input }) => here().read(ctx.principal.userId, input.code), parts),
  });
}
