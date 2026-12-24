import type { z } from 'zod';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import {
  ACCOUNT_COPY_BOOKS,
  ACCOUNT_COPY_CLEAR,
  ACCOUNT_COPY_FORGET,
  ACCOUNT_COPY_GET,
  ACCOUNT_COPY_READ,
  ACCOUNT_COPY_TAKE,
  type accountCopyViewSchema,
} from '@intafaced/contracts/trade-account-copy-procedures';
import { formatAmount, type Amount } from '@intafaced/ledger-client/money';
import {
  VenueRefusalError,
  type AccountCopyMade,
  type AccountFound,
  type AsOf,
  type UserVenueAccount,
  type UserVenueAccountCopy,
} from '@intafaced/venue-contracts';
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

type Source = Pick<AccountCopyMade, 'address' | 'at' | 'steady' | 'there' | 'here' | 'elsewhere' | 'left' | 'leftInAll' | 'turned'>;
const sourceOf = ({ address, at, steady, there, here, elsewhere, left, leftInAll, turned }: Source) => ({
  address,
  at: at.toISOString(),
  steady,
  there: formatAmount(there),
  here: formatAmount(here),
  elsewhere: some(elsewhere),
  left: left.map((l) => ({ ...l, size: formatAmount(l.size), worth: some(l.worth) })),
  leftInAll,
  turned: turned.map((t) => ({ ...t, amount: formatAmount(t.amount), dollars: formatAmount(t.dollars) })),
});

const foundOf = (found: AccountFound) => ({
  ...sourceOf(found),
  history: found.history?.map(({ at, worth }) => ({ at: at.toISOString(), worth: formatAmount(worth) })) ?? null,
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

function viewOf({ value }: AsOf<UserVenueAccountCopy>): z.input<typeof accountCopyViewSchema> {
  const { reading, copy, stands, traded, refused } = value;
  return {
    stands,
    traded,
    refused,
    reading: reading && { ...reading, others: [...reading.others], found: reading.found && foundOf(reading.found) },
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

/**
 * A public account of the real exchange as play money. The practice exchange does all of it and keeps the address: this service only hands
 * the wish on and never writes the address down. Whose account it is, the guard on every `owner` has already asked.
 */
export function accountCopyRouter(door: AccountCopyDoor | null | undefined) {
  const guards = { refusalOf, checks: venueChecks };
  type Ask = (venue: ConnectedUserVenue, account: UserVenueAccount) => Promise<AsOf<UserVenueAccountCopy>> | undefined;
  const unavailable = (venue: ConnectedUserVenue | null): never => {
    const message = venue ? `${venue.venue.displayName} copies no account` : 'no exchange is connected';
    throw new AccountCopyError(message, 'trade.account_copy_unavailable');
  };
  const connected = async (): Promise<ConnectedUserVenue> => (door ?? unavailable(null)).venue();
  const told = async (owner: string, ask: Ask) => {
    const venue = await connected();
    return viewOf((await ask(venue, await (door ?? unavailable(venue)).account(owner))) ?? unavailable(venue));
  };
  return router({
    get: mountRecord(ACCOUNT_COPY_GET, ({ input }) => told(input.owner, (venue, account) => venue.accountCopy?.(account)), guards),
    books: mountRecord(
      ACCOUNT_COPY_BOOKS,
      async () => {
        const venue = await connected();
        const books = (await venue.borrowedBooks?.()) ?? unavailable(venue);
        return { books: books.value.map((b) => ({ ...b, worth: formatAmount(b.worth), markets: [...b.markets] })) };
      },
      guards,
    ),
    read: mountRecord(
      ACCOUNT_COPY_READ,
      ({ input }) =>
        told(input.owner, (venue, account) =>
          venue.readForCopy?.(account, 'book' in input ? { book: input.book } : { address: input.address }),
        ),
      guards,
    ),
    take: mountRecord(
      ACCOUNT_COPY_TAKE,
      ({ input: { owner, reading, over } }) => told(owner, (venue, account) => venue.copyAccount?.(account, { reading, over })),
      guards,
    ),
    clear: mountRecord(
      ACCOUNT_COPY_CLEAR,
      ({ input: { owner, stands, evenTraded } }) => told(owner, (venue, account) => venue.undoCopy?.(account, { stands, evenTraded })),
      guards,
    ),
    forget: mountRecord(
      ACCOUNT_COPY_FORGET,
      ({ input: { owner, stands } }) => told(owner, (venue, account) => venue.forgetCopied?.(account, { stands })),
      guards,
    ),
  });
}
