/**
 * A trade that somebody shared, and a link to one of your own. What a link means, what the exchange's record says and how far the price
 * may have run is today's desk's own code (`features/trade/take`). Nothing is ordered here: what comes out is a draft for the one review.
 */
import { unpack, type Claim } from '../../features/trade/take/code';
import { codeOf } from '../../features/trade/take/own';
import { samePlace, termsOf, type BestRead } from '../../features/trade/take/plan';
import { lookUp, type SharedTrade as Theirs } from '../../features/trade/take/record';
import type { AccountRecord, VenueApi, VenueMarket, VenuePosition } from '../../features/trade/venue-api';
import { VENUE_POLL_MS } from '../../features/trade/venue/poll';
import { dropSharedTrade, sharedTradeCode, sharedTradePath, subscribeSharedTrade } from '../../shared/shared-trade';
import { dec, ZERO } from '../../data/decimal';
import type { Draft, Known, Refused } from '../plug';
import type { OwnTrade, Shared, SharedTrade, TakeHow, Taking } from '../plug/shared';
import { coinOf, shown } from './orders/words';
import type { read as readOnce, Reading } from './services';
import { derive, has, live, LOADING, map, perKey, type Answer, type Get, type Store } from './store';

export interface SharedDeps {
  /** What the reader has to do before our services show them anybody's record. */
  readonly step: Store<'sign-in' | 'verify' | null>;
  readonly venue: () => VenueApi;
  /** The exchange and network this page trades on; null while nobody knows. */
  readonly venueId: Store<string | null>;
  readonly owner: Store<{ address: string | null; unknown: boolean }>;
  readonly markets: (get: Get) => Answer<VenueMarket[]>;
  readonly positions: (get: Get) => Answer<VenuePosition[]>;
  readonly best: (market: string) => Store<Reading<BestRead>>;
  readonly read: typeof readOnce;
}

const OWN_MS = 30_000;
const MARK = sharedTradePath('').slice(sharedTradePath('').indexOf('#'));
/** What a link says, whether somebody pasted all of it or only its last part. */
const codeIn = (link: string): string => (link.includes(MARK) ? link.slice(link.indexOf(MARK) + MARK.length) : link).trim();

const unread = (why: string): Answer<never> => ({ missing: 'unread', why });
const NOT_ON_RECORD = 'This isn’t the trade on record. The link was changed or cut short. Ask for a new one.';
const WHY = {
  not_on_record: NOT_ON_RECORD,
  too_far_back: 'The exchange no longer keeps a record that goes back to its opening.',
  unread: 'The exchange’s record of it isn’t complete right now. We keep trying.',
} as const;
const STEP = {
  'sign-in': 'Sign in to see this trade on the exchange’s record.',
  verify: 'Confirm your email to see this trade on the exchange’s record.',
} as const;
const no = (refused: string, words: string): Refused => ({ refused, words });
const NOT_READ = no('next.shared_unread', 'Their record couldn’t be read again, so there is nothing to review. Try again.');
const CHANGED = no('next.shared_changed', 'Their trade or your account just changed. Look again before you review.');

/** From just before its opening on: the exchange says what was held before each fill, and that proves it. */
const openingOf = (claim: Claim) => new Date(claim.openedAt - 1).toISOString();
const holds = (rows: readonly VenuePosition[], market: string) => rows.some((one) => one.symbol === market && dec(one.size) !== ZERO);

interface Seen {
  readonly claim: Claim;
  readonly market: VenueMarket;
  readonly theirs: Theirs;
  readonly best: BestRead | null;
  /** Why this reader can't take it whatever the price does; null when they can. */
  readonly barred: Refused | null;
}
/** Null: the account isn't read yet, so nobody may say that it is free. */
type Mine = { readonly address: string | null; readonly held: readonly VenuePosition[] | null };

function barredBy(claim: Claim, theirs: Theirs, { address, held }: Mine): Refused | null {
  if (theirs.closedAt !== null) return no('next.shared_over', 'This trade is over, so it can’t be taken.');
  if (address === null) return no('next.no_wallet', 'Connect the wallet you trade with to take it.');
  if (address.toLowerCase() === claim.owner) return no('next.shared_own', 'This is your own trade.');
  if (held === null) return no('next.account_unread', 'Your own positions can’t be read right now. We keep trying.');
  if (holds(held, claim.market))
    return no('next.shared_held', `You already have a position in ${coinOf(claim.market)}. Close it first to take this trade.`);
  return null;
}

/** The worst price and the stop it goes with, or why it can't be taken like this. */
function agreed({ market, theirs, best, barred }: Seen, ownStop: string): { worst: string; stop: string } | Refused {
  if (barred) return barred;
  const { offer, own, limit, stop } = termsOf(theirs, ownStop, market, best);
  if (offer?.is === 'too_late')
    return no('next.shared_too_late', 'Too late: the price has moved more than a quarter of the way to their stop or their target.');
  if (best === null || offer?.is === 'no_price') return no('next.no_price', 'The price can’t be read right now. We keep trying.');
  if (stop === '')
    return no('next.shared_needs_stop', 'They may have a stop that the exchange doesn’t show. Yours needs one here: set it.');
  if (own?.is === 'too_late')
    return no(
      'next.shared_stop_near',
      `Your stop has to sit further ${theirs.side === 'long' ? 'below' : 'above'} their entry, ${shown(theirs.entry)}.`,
    );
  if (limit === null) return no('trade.exit.not_number', 'Set the stop as a price above zero.');
  return { worst: limit, stop };
}

const takingOf = (seen: Seen): Taking => {
  const now = agreed(seen, '');
  if (!('refused' in now)) return { is: 'open', worst: now.worst, needsStop: false };
  if (now.refused !== 'next.shared_needs_stop') return { is: 'no', words: now.words };
  const { offer } = termsOf(seen.theirs, '', seen.market, seen.best);
  return { is: 'open', worst: offer?.is === 'open' ? offer.limit : null, needsStop: true };
};

const shownOf = (seen: Seen): SharedTrade => {
  const { theirs, claim } = seen;
  const { openedAt, closedAt, since, ...rest } = theirs;
  return {
    ...rest,
    openedAt: Date.parse(openedAt),
    closedAt: closedAt === null ? null : Date.parse(closedAt),
    since: since === null ? null : { ...since, at: Date.parse(since.at) },
    gotOut: closedAt !== null && claim.exit === null,
    taking: takingOf(seen),
  };
};

function draftOf(seen: Seen, how: TakeHow): Draft | Refused {
  // Their own stop always counts: a reader's is only for a trade that shows none.
  const now = agreed(seen, how.stop ?? '');
  if ('refused' in now) return now;
  const { market, theirs } = seen;
  return {
    do: 'open',
    market: market.symbol,
    side: theirs.side,
    size: { in: 'risk', amount: how.risk },
    kind: 'market',
    price: now.worst,
    stop: now.stop,
    target: theirs.target ?? 'none',
  };
}

export function createShared(deps: SharedDeps): Shared {
  const { step, venue, venueId, owner, markets, positions, best, read } = deps;
  const recordRead = (claim: Claim) =>
    read<{ value: AccountRecord; asOf: string }>(
      `next-shared:${claim.owner}:${claim.market}:${claim.openedAt}`,
      async (signal) => {
        const now = await venue().recordOf(claim.owner, openingOf(claim), false, signal);
        return now.ok ? { ok: true, data: { value: now.data, asOf: new Date().toISOString() } } : now;
      },
      VENUE_POLL_MS,
    );

  const seen = perKey((code): Store<Answer<Seen>> => {
    const claim = unpack(code);
    return derive((get): Answer<Seen> => {
      if (claim === null) return unread(NOT_ON_RECORD);
      const first = get(step);
      if (first) return unread(STEP[first]);
      const here = get(venueId);
      const listed = markets(get);
      if (!has(listed)) return listed;
      if (here === null) return LOADING;
      const market = listed.value.find((one) => one.symbol === claim.market);
      if (!market || claim.venue !== here) return unread('Its market isn’t traded here.');
      const record = get(recordRead(claim));
      if (!record.data) return record.failure ? unread('The exchange didn’t answer. We keep trying.') : LOADING;
      const looked = lookUp(claim, record.data.value);
      if (looked.is !== 'trade') return unread(WHY[looked.is]);
      const { address, unknown } = get(owner);
      const held = address === null ? null : positions(get);
      const price = get(best(claim.market));
      const mine: Mine = { address, held: held && has(held) && !held.late ? held.value : null };
      return {
        at: record.at,
        ...(record.failure ? { late: true } : {}),
        value: {
          claim,
          market,
          theirs: looked.trade,
          best: price.failure ? null : price.data,
          barred:
            unknown && looked.trade.closedAt === null
              ? no('next.account_unread', 'Still reading your own positions.')
              : barredBy(claim, looked.trade, mine),
        },
      };
    });
  });
  const trades = perKey((code) =>
    live<SharedTrade>(
      (get) => `${get(step) ?? ''}:${code}`,
      (get) => map(get(seen(code)), shownOf),
    ),
  );

  const links = perKey((key) => {
    const [address, market, side, openedAt, closedAt] = JSON.parse(key) as [string, string, 'long' | 'short', number | null, number | null];
    const iso = (at: number | null) => (at === null ? null : new Date(at).toISOString());
    return read<{ value: string | null; asOf: string }>(
      `next-share:${key}`,
      async (signal) => {
        const now = await codeOf(venue(), address, { symbol: market, side, openedAt: iso(openedAt), closedAt: iso(closedAt) }, signal);
        return now.ok ? { ok: true, data: { value: now.data.code, asOf: new Date().toISOString() } } : now;
      },
      OWN_MS,
    );
  });
  const linkOf = perKey((key) => {
    const of = JSON.parse(key) as OwnTrade;
    return live<string | null>(
      (get) => get(owner).address ?? '',
      (get) => {
        const { address, unknown } = get(owner);
        if (address === null) return unknown ? LOADING : unread('Connect the wallet you trade with first.');
        const { data, failure, at } = get(links(JSON.stringify([address, of.market, of.side, of.openedAt, of.closedAt])));
        if (!data) return failure ? unread('Your record can’t be read right now. We keep trying.') : LOADING;
        return { value: data.value === null ? null : `${location.origin}${sharedTradePath(data.value)}`, at };
      },
    );
  });

  const code: Store<string | null> = { read: sharedTradeCode, watch: subscribeSharedTrade };
  return {
    came: derive((get): Known<string | null> => ({ is: 'known', value: get(code), at: 0 })),
    forget: dropSharedTrade,
    link: ({ market, side, openedAt, closedAt }) => linkOf(JSON.stringify({ market, side, openedAt, closedAt })),
    trade: (link) => trades(codeIn(link)),
    draft(link, how) {
      const now = seen(codeIn(link)).read();
      if (!has(now)) return no('next.shared_unread', now.missing === 'unread' ? now.why : 'Reading this trade from the exchange’s record.');
      return now.late ? NOT_READ : draftOf(now.value, how);
    },
    async take(link, how) {
      const asked = codeIn(link);
      const { risk, stop } = how;
      const before = seen(asked).read();
      if (!has(before)) return NOT_READ;
      const { claim, theirs, market } = before.value;
      const { address } = owner.read();
      if (address === null) return draftOf(before.value, { risk, stop });
      const from = venue();
      const answers = await Promise.all([
        from.recordOf(claim.owner, openingOf(claim), true),
        from.bestPrices(claim.market),
        from.positions(address),
      ]).catch(() => null);
      if (answers === null) return NOT_READ;
      const [record, price, held] = answers;
      if (!record.ok || !price.ok || !held.ok) return NOT_READ;
      const looked = lookUp(claim, record.data);
      if (looked.is === 'unread') return NOT_READ;
      if (looked.is !== 'trade' || !samePlace(looked.trade, theirs) || owner.read().address !== address) return CHANGED;
      const mine = { address, held: held.data.value };
      return draftOf(
        { claim, market, theirs: looked.trade, best: price.data, barred: barredBy(claim, looked.trade, mine) },
        { risk, stop },
      );
    },
  };
}
