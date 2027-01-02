import { logLine } from '@intafaced/feature-kit';
import type { z } from 'zod';
import type { Payload } from '@intafaced/events';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import {
  ACCOUNT_COPY_BEFORE,
  ACCOUNT_COPY_BOOKS,
  ACCOUNT_COPY_CLEAR,
  ACCOUNT_COPY_FORGET,
  ACCOUNT_COPY_GET,
  ACCOUNT_COPY_READ,
  ACCOUNT_COPY_TAKE,
  ACCOUNT_LOOK_BEFORE,
  ACCOUNT_LOOK_BOOKS,
  ACCOUNT_LOOK_READ,
  type accountCopyViewSchema,
} from '@intafaced/contracts/trade-account-copy-procedures';
import { ACCOUNT_LOOK_TRADES } from '@intafaced/contracts/trade-account-trades-procedures';
import { formatAmount, type Amount } from '@intafaced/ledger-client/money';
import {
  VenueRefusalError,
  type AccountBefore,
  type AccountCopyMade,
  type AccountFound,
  type AccountReading,
  type AccountTradeBefore,
  type AccountTrades,
  type AsOf,
  type BorrowedBook,
  type UserVenueAccount,
  type UserVenueAccountCopy,
} from '@intafaced/venue-contracts';
import { accountTag } from './fill-notices.js';
import { UserVenueDoorError, type ConnectedUserVenue, type UserVenueDoor } from './user-venue-door.js';
import { venueChecks } from './venue-trade-clear.js';

export type AccountCopyDoor = Pick<UserVenueDoor, 'venue' | 'account'>;

type Unavailable = 'trade.account_copy_unavailable';
type Invalid = 'trade.account_copy_request_invalid';

class AccountCopyError extends Error {
  constructor(
    message: string,
    readonly code: Unavailable | Invalid,
  ) {
    super(message);
    this.name = 'AccountCopyError';
  }
}

const refusalOf: RefusalOf = (err) => {
  const e =
    err instanceof AccountCopyError
      ? err
      : err instanceof VenueRefusalError
        ? new AccountCopyError(err.refusal.detail, 'trade.account_copy_unavailable')
        : err instanceof UserVenueDoorError && err.status < 500
          ? new AccountCopyError(err.message, 'trade.account_copy_request_invalid')
          : undefined;
  if (!e) return undefined;
  const code = e.code === 'trade.account_copy_unavailable' ? 'SERVICE_UNAVAILABLE' : 'BAD_REQUEST';
  return { code: e.code, error: new TRPCError({ code, message: e.message, cause: e }) };
};

const some = (amount: Amount | null): string | null => (amount === null ? null : formatAmount(amount));

type Source = Pick<
  AccountCopyMade,
  'address' | 'at' | 'steady' | 'ordersCut' | 'there' | 'here' | 'elsewhere' | 'left' | 'leftInAll' | 'turned'
>;
const sourceOf = ({ address, at, steady, ordersCut, there, here, elsewhere, left, leftInAll, turned }: Source) => ({
  address,
  at: at.toISOString(),
  steady,
  ...(ordersCut && { ordersCut }),
  there: formatAmount(there),
  here: formatAmount(here),
  elsewhere: some(elsewhere),
  left: left.map((l) => ({ ...l, size: formatAmount(l.size), worth: some(l.worth) })),
  leftInAll,
  turned: turned.map((t) => ({ ...t, amount: formatAmount(t.amount), dollars: formatAmount(t.dollars) })),
});

const chartOf = (points: NonNullable<AccountFound['history']>) =>
  points.map(({ at, worth }) => ({ at: at.toISOString(), worth: formatAmount(worth) }));
const foundOf = (found: AccountFound) => ({
  ...sourceOf(found),
  history: found.history && chartOf(found.history),
  dollars: formatAmount(found.dollars),
  positions: found.positions.map(({ size, entry, margin, value, result, liquidation, ...p }) => ({
    ...p,
    size: formatAmount(size),
    entry: formatAmount(entry),
    margin: formatAmount(margin),
    value: formatAmount(value),
    result: formatAmount(result),
    liquidation: some(liquidation),
  })),
  orders: found.orders.map(({ trigger, price, size, placedAt, ...o }) => ({
    ...o,
    trigger: some(trigger),
    price: formatAmount(price),
    size: formatAmount(size),
    placedAt: placedAt.toISOString(),
  })),
  coins: found.coins.map(({ coin, size, worth }) => ({ coin, size: formatAmount(size), worth: formatAmount(worth) })),
});

const readingOf = (reading: AccountReading) => ({
  ...reading,
  others: [...reading.others],
  found: reading.found && foundOf(reading.found),
});
const tradeOf = ({ openAt, size, entryPrice, closePrice, pricePnl, feesTotal, fills, fundingTotal }: AccountTradeBefore) => ({
  openedAt: openAt.toISOString(),
  size: formatAmount(size),
  entry: formatAmount(entryPrice),
  exit: formatAmount(closePrice),
  made: formatAmount(pricePnl),
  fees: formatAmount(feesTotal),
  fills,
  funding: some(fundingTotal ?? null),
});
const beforeOf = ({ value }: AsOf<AccountBefore | null>) => ({
  before: value && {
    state: value.state,
    lent: value.lent,
    from: value.tradesFrom?.toISOString() ?? null,
    closed: value.closed.map(({ symbol, side, result, filledAt, trade }) => ({
      symbol,
      side,
      result: formatAmount(result),
      closedAt: filledAt.toISOString(),
      ...(trade && !value.lent && { trade: tradeOf(trade) }),
    })),
    fills: value.fills.map(({ size, price, fee, realisedPnl, filledAt, ...f }) => ({
      ...f,
      size: formatAmount(size),
      price: formatAmount(price),
      fee: some(fee),
      made: some(realisedPnl),
      at: filledAt.toISOString(),
    })),
  },
});
const tradesOf = ({ value }: AsOf<AccountTrades | null>) => ({
  past: value && {
    address: value.address,
    byKey: value.byKey,
    others: [...value.others],
    state: value.state,
    failure: value.failure,
    version: value.version,
    coming: value.coming,
    from: value.tradesFrom?.toISOString() ?? null,
    cut: value.cut,
    open: value.open,
    apart: formatAmount(value.apartResult),
    fundingApart: some(value.fundingApart),
    coinFills: value.coinFills,
    olderUnread: value.olderUnread,
    trades:
      value.trades &&
      value.trades.map(({ symbol, side, filledAt, liquidated, trade, held }) => {
        const { fills: _, ...told } = tradeOf(trade);
        const funding = held ? formatAmount(held.heldPaid) : null;
        return { symbol, side, closedAt: filledAt.toISOString(), liquidated, ...told, funding, fundingWhole: held?.whole ?? false };
      }),
  },
});
const booksOf = ({ value }: AsOf<readonly BorrowedBook[]>) => ({
  books: value.map((b) => ({ ...b, worth: formatAmount(b.worth), markets: [...b.markets] })),
});

function viewOf({ value }: AsOf<UserVenueAccountCopy>): z.input<typeof accountCopyViewSchema> {
  const { reading, copy, stands, traded, refused, paidElsewhere } = value;
  return {
    stands,
    traded,
    refused,
    reading: reading && readingOf(reading),
    ...(paidElsewhere ? { paidElsewhere: [...paidElsewhere] } : {}),
    ...(copy?.address === null && value.chart ? { chart: chartOf(value.chart) } : {}),
    copy: copy && {
      ...sourceOf(copy),
      reading: copy.reading,
      copiedAt: copy.copiedAt.toISOString(),
      positions: copy.positions,
      orders: copy.orders,
      coins: copy.coins,
      past: copy.past && {
        ...copy.past,
        tradesFrom: copy.past.tradesFrom?.toISOString() ?? null,
        fundingFrom: copy.past.fundingFrom?.toISOString() ?? null,
      },
    },
  };
}

const unavailable = (venue: ConnectedUserVenue | null): never => {
  const message = venue ? `${venue.venue.displayName} copies no account` : 'no exchange is connected';
  throw new AccountCopyError(message, 'trade.account_copy_unavailable');
};
const connected = async (door: AccountCopyDoor | null | undefined): Promise<ConnectedUserVenue> => (door ?? unavailable(null)).venue();
const booksAt = async (door: AccountCopyDoor | null | undefined) => {
  const venue = await connected(door);
  return booksOf((await venue.borrowedBooks?.()) ?? unavailable(venue));
};

export type CopyClosed = Payload<'venueCopyClosed'>;

/**
 * Says once that a copy is gone, whichever way it went: taken back, replaced by another, or changed on another device. It goes by what stands there at
 * every look. What it saw is kept here only: after a restart the copy is looked up before a press takes it away.
 */
export class CopiesSeen {
  private readonly copies = new Map<string, { readonly stands: string; readonly copiedAt: Date }>();

  constructor(private readonly left: ((copy: CopyClosed) => Promise<void>) | null) {}

  has(account: UserVenueAccount): boolean {
    return this.left === null || this.copies.has(accountTag(account));
  }

  async look(userId: string, account: UserVenueAccount, venue: ConnectedUserVenue): Promise<void> {
    const there = await venue.accountCopy?.(account);
    if (there) await this.saw(userId, account, there.value);
  }

  async saw(userId: string, account: UserVenueAccount, { stands, copy }: UserVenueAccountCopy): Promise<void> {
    if (!this.left) return;
    const tag = accountTag(account);
    const was = this.copies.get(tag);
    if (was && was.stands !== stands) {
      try {
        await this.left({
          copyKey: `venue-copy:${tag}:${was.stands}`,
          userId,
          venueId: account.venueId,
          owner: account.owner.toLowerCase(),
          subAccount: account.subAccount,
          copiedAt: was.copiedAt.toISOString(),
          leftAt: new Date().toISOString(),
        });
      } catch (err) {
        // The account did change, so the person's press worked. The next look says it again.
        process.stderr.write(logLine({ level: 'warn', msg: 'trade.venue_copy.closed_unsent', message: String(err) }));
        return;
      }
    }
    if (copy) this.copies.set(tag, { stands, copiedAt: copy.copiedAt });
    else this.copies.delete(tag);
  }
}

/**
 * A public account of the real exchange as play money. The practice exchange does all of it and keeps the address: this service only hands
 * the wish on and never writes the address down. Whose account it is, the guard on every `owner` has already asked.
 */
export function accountCopyRouter(
  door: AccountCopyDoor | null | undefined,
  seen: CopiesSeen = new CopiesSeen(null),
  cameBack?: (who: UserVenueAccount & { readonly userId: string }) => Promise<void>,
) {
  const guards = { refusalOf, checks: venueChecks };
  type Ask = (venue: ConnectedUserVenue, account: UserVenueAccount) => Promise<AsOf<UserVenueAccountCopy>> | undefined;
  /** `gone`: the copy that stands there may go with this press. `replaced`: other trades may stand there after it. */
  type Does = { readonly gone?: true; readonly replaced?: true };
  const told = async ({ userId, owner }: { userId: string; owner: string }, ask: Ask, { gone, replaced }: Does = {}) => {
    const venue = await connected(door);
    const account = await (door ?? unavailable(venue)).account(owner);
    if (gone && !seen.has(account)) await seen.look(userId, account, venue);
    // Other trades take the place of those they walked away from, by their own press. That is no stop that is gone.
    if (replaced) await cameBack?.({ ...account, userId });
    const now = (await ask(venue, account)) ?? unavailable(venue);
    await seen.saw(userId, account, now.value);
    return viewOf(now);
  };
  return router({
    get: mountRecord(
      ACCOUNT_COPY_GET,
      ({ input, ctx }) => told({ userId: ctx.principal.userId, owner: input.owner }, (venue, account) => venue.accountCopy?.(account)),
      guards,
    ),
    books: mountRecord(ACCOUNT_COPY_BOOKS, () => booksAt(door), guards),
    before: mountRecord(
      ACCOUNT_COPY_BEFORE,
      async ({ input }) => {
        const venue = await connected(door);
        const account = await (door ?? unavailable(venue)).account(input.owner);
        return beforeOf((await venue.accountBefore?.(account, input.reading)) ?? unavailable(venue));
      },
      guards,
    ),
    read: mountRecord(
      ACCOUNT_COPY_READ,
      ({ input, ctx }) =>
        told(
          { userId: ctx.principal.userId, owner: input.owner },
          (venue, account) => venue.readForCopy?.(account, 'book' in input ? { book: input.book } : { address: input.address }),
          // Where nobody has traded, what was read takes the place by itself, without another press.
          { replaced: true },
        ),
      guards,
    ),
    take: mountRecord(
      ACCOUNT_COPY_TAKE,
      ({ input: { owner, reading, over }, ctx }) =>
        told({ userId: ctx.principal.userId, owner }, (venue, account) => venue.copyAccount?.(account, { reading, over }), {
          gone: true,
          replaced: true,
        }),
      guards,
    ),
    clear: mountRecord(
      ACCOUNT_COPY_CLEAR,
      ({ input: { owner, stands, evenTraded }, ctx }) =>
        told({ userId: ctx.principal.userId, owner }, (venue, account) => venue.undoCopy?.(account, { stands, evenTraded }), {
          gone: true,
          replaced: true,
        }),
      guards,
    ),
    forget: mountRecord(
      ACCOUNT_COPY_FORGET,
      ({ input: { owner, stands }, ctx }) =>
        told({ userId: ctx.principal.userId, owner }, (venue, account) => venue.forgetCopied?.(account, { stands })),
      guards,
    ),
  });
}

/** So often one address on the internet may have an account read without having one here. A family or an office shares it. */
const LOOKS = [
  { most: 10, inMs: 60_000 },
  { most: 60, inMs: 3_600_000 },
] as const;
/** An account that we lend is looked up once for everybody and then kept, so asking for it costs the exchange nothing. Only a flood is stopped. */
export const LENT_LOOKS = [
  { most: 60, inMs: 60_000 },
  { most: 600, inMs: 3_600_000 },
] as const;
const LOOKERS_KEPT = 20_000;
const TRADES_TOO_OFTEN = {
  address: '',
  byKey: false,
  others: [],
  state: 'failed',
  failure: 'too_often',
  version: 0,
  coming: null,
  from: null,
  trades: [],
  cut: 0,
  open: 0,
  apart: '0',
  fundingApart: null,
  coinFills: 0,
  olderUnread: false,
} as const;
const TOO_OFTEN = { id: '', book: null, state: 'failed', ahead: 0, failure: 'too_often', byKey: false, others: [], found: null } as const;

/** Who asked when. It is kept here for an hour and nowhere else. */
export class Lookers {
  private readonly asked = new Map<string, number[]>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly looks: typeof LOOKS | typeof LENT_LOOKS = LOOKS,
  ) {}

  /** Whether this address may have one more account read. Asking counts. */
  may(from: string | undefined): boolean {
    const key = networkOf(from);
    const now = this.now();
    const times = (this.asked.get(key) ?? []).filter((at) => now - at < this.looks[1].inMs);
    const may = this.looks.every(({ most, inMs }) => times.filter((at) => now - at < inMs).length < most);
    if (may) times.push(now);
    // Whoever asked last stands last, so the first ones here are those who asked longest ago.
    this.asked.delete(key);
    this.asked.set(key, times);
    for (const oldest of this.asked.keys()) {
      if (this.asked.size <= LOOKERS_KEPT) break;
      this.asked.delete(oldest);
    }
    return may;
  }
}

/** One home has a whole block of the long addresses, so the block counts and not the single one. */
function networkOf(from: string | undefined): string {
  const address = (from ?? '')
    .trim()
    .toLowerCase()
    .replace(/^::ffff:/, '');
  if (!address.includes(':')) return address || 'unknown';
  const [front = ''] = address.split('::');
  return [...front.split(':'), '0', '0', '0', '0'].slice(0, 4).join(':');
}

/**
 * The same reading for whoever has no account here. They get no copy, and stand behind everybody who has an account. `callerIp`: where the
 * call came from, as our own gateway says it.
 */
export function accountLookRouter(door: AccountCopyDoor | null | undefined, lookers: Lookers = new Lookers()) {
  const guards = { refusalOf };
  return router({
    books: mountRecord(ACCOUNT_LOOK_BOOKS, () => booksAt(door), guards),
    before: mountRecord(
      ACCOUNT_LOOK_BEFORE,
      async ({ input }) => {
        const venue = await connected(door);
        return beforeOf((await venue.visitorBefore?.(input.visitor, input.reading)) ?? unavailable(venue));
      },
      guards,
    ),
    trades: mountRecord(
      ACCOUNT_LOOK_TRADES,
      async ({ input: { visitor, address, seen }, ctx }) => {
        const venue = await connected(door);
        if (address !== null && !lookers.may(ctx.callerIp)) return { past: { ...TRADES_TOO_OFTEN, others: [], trades: [] } };
        return tradesOf((await venue.visitorTrades?.(visitor, { address, seen })) ?? unavailable(venue));
      },
      guards,
    ),
    read: mountRecord(
      ACCOUNT_LOOK_READ,
      async ({ input, ctx }) => {
        const venue = await connected(door);
        const from = 'book' in input ? { book: input.book } : 'address' in input ? { address: input.address } : null;
        if (from && !lookers.may(ctx.callerIp)) return { reading: { ...TOO_OFTEN, others: [] } };
        const reading = (await venue.visitorReading?.(input.visitor, from)) ?? unavailable(venue);
        return { reading: reading.value && readingOf(reading.value) };
      },
      guards,
    ),
  });
}
