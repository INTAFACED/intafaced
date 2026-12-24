/**
 * A trade that somebody shared, and a link to one of your own. What a link means, what the exchange's record says and how far the price
 * may have run is today's desk's own code (`features/trade/take`). Nothing is ordered here: what comes out is a draft for the one review.
 */
import { foundOf as onRecord, isLink, isMine, type Found as Behind } from '../../features/trade/take/found';
import { codeOf } from '../../features/trade/take/own';
import { samePlace, termsOf, type BestRead } from '../../features/trade/take/plan';
import type { SharedTrade as Theirs } from '../../features/trade/take/record';
import type { VenueApi, VenueMarket, VenuePosition } from '../../features/trade/venue-api';
import { VENUE_POLL_MS } from '../../features/trade/venue/poll';
import { dropSharedTrade, sharedTradeCode, sharedTradePath, subscribeSharedTrade } from '../../shared/shared-trade';
import { dec, ZERO } from '../../data/decimal';
import type { Draft, Known, Refused } from '../plug';
import type { OwnTrade, Shared, SharedTrade, TakeHow, Taking } from '../plug/shared';
import { isIdea, packIdea, readIdea, tradeOf } from './idea';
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
const CUT_SHORT = 'This link was changed or cut short, so nothing in it counts. Ask for a new one.';
const WHY = {
  not_on_record: NOT_ON_RECORD,
  too_far_back: 'The exchange no longer keeps a record that goes back to its opening.',
  unread: 'The exchange’s record of it isn’t complete right now. We keep trying.',
  elsewhere: 'Its market isn’t traded here.',
  old_network: 'It was shared on the exchange the beta used before. The beta now trades practice money and no longer reads that exchange.',
} as const;
const STEP = {
  'sign-in': 'Sign in to see this trade on the exchange’s record.',
  verify: 'Confirm your email to see this trade on the exchange’s record.',
} as const;
const TO_TAKE = { 'sign-in': 'Sign in to take this trade.', verify: 'Confirm your email to take this trade.' } as const;
const no = (refused: string, words: string): Refused => ({ refused, words });
const NOT_READ = no('next.shared_unread', 'Their record couldn’t be read again, so there is nothing to review. Try again.');
const NO_PRICE = no('next.shared_unread', 'The price or your account couldn’t be read again, so there is nothing to review. Try again.');
const CHANGED = no('next.shared_changed', 'Their trade or your account just changed. Look again before you review.');

const holds = (rows: readonly VenuePosition[], market: string) => rows.some((one) => one.symbol === market && dec(one.size) !== ZERO);

type FoundTrade = Extract<Behind, { is: 'trade' }>;

/** What stands behind a link. One that names nobody says all of it itself, so nobody's record is asked for. */
const foundOf: typeof onRecord = async (venue, code, how) => {
  const idea = readIdea(code);
  return idea
    ? { ok: true, data: { is: 'trade', trade: tradeOf(idea), own: false, owner: null, gotOut: false } }
    : onRecord(venue, code, how);
};

interface Seen {
  readonly found: FoundTrade;
  readonly market: VenueMarket;
  readonly best: BestRead | null;
  /** Why this reader can't take it whatever the price does; null when they can. */
  readonly barred: Refused | null;
  /** The reader's own trade, open or over. */
  readonly own: boolean;
  /** False: the link says all of it itself, and nobody's record stands behind it. */
  readonly onRecord: boolean;
}
/** Null: the account isn't read yet, so nobody may say that it is free. */
type Mine = { readonly address: string | null; readonly held: readonly VenuePosition[] | null };

function barredBy(found: FoundTrade, { address, held }: Mine): Refused | null {
  const { market, closedAt } = found.trade;
  if (closedAt !== null) return no('next.shared_over', 'This trade is over, so it can’t be taken.');
  if (address === null) return no('next.no_wallet', 'Connect the wallet you trade with to take it.');
  if (isMine(found, address)) return no('next.shared_own', 'This is your own trade.');
  if (held === null) return no('next.account_unread', 'Your own positions can’t be read right now. We keep trying.');
  if (holds(held, market))
    return no('next.shared_held', `You already have a position in ${coinOf(market)}. Close it first to take this trade.`);
  return null;
}

/** The worst price and the stop it goes with, or why it can't be taken like this. */
function agreed({ market, found, best, barred, onRecord }: Seen, ownStop: string): { worst: string; stop: string } | Refused {
  if (barred) return barred;
  const theirs = found.trade;
  const { offer, own, limit, stop } = termsOf(theirs, ownStop, market, best);
  if (offer?.is === 'too_late')
    return no('next.shared_too_late', 'Too late: the price has moved more than a quarter of the way to their stop or their target.');
  if (offer?.is === 'stop_at_entry')
    return no(
      'next.shared_stop_at_entry',
      'Too late: their stop now stands at their entry or past it, so there’s no loss left to size yours by.',
    );
  if (best === null || offer?.is === 'no_price') return no('next.no_price', 'The price can’t be read right now. We keep trying.');
  if (stop === '')
    return no(
      'next.shared_needs_stop',
      onRecord
        ? 'They may have a stop that the exchange doesn’t show. Yours needs one here: set it.'
        : 'It was sent without a stop. Yours needs one: set it.',
    );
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
  if (now.refused !== 'next.shared_needs_stop') return { is: 'no', words: now.words, ...(seen.own ? { own: true } : {}) };
  const { offer } = termsOf(seen.found.trade, '', seen.market, seen.best);
  return { is: 'open', worst: offer?.is === 'open' ? offer.limit : null, needsStop: true };
};

const shownOf = (seen: Seen): SharedTrade => {
  const { onRecord } = seen;
  const { trade, gotOut } = seen.found;
  const { openedAt, closedAt, since, size, ...rest } = trade;
  return {
    ...rest,
    onRecord,
    size: onRecord ? size : null,
    openedAt: onRecord ? Date.parse(openedAt) : null,
    closedAt: closedAt === null ? null : Date.parse(closedAt),
    since: since === null ? null : { ...since, at: Date.parse(since.at) },
    gotOut,
    taking: takingOf(seen),
  };
};

function draftOf(seen: Seen, how: TakeHow): Draft | Refused {
  // Their own stop always counts: a reader's is only for a trade that shows none.
  const now = agreed(seen, how.stop ?? '');
  if ('refused' in now) return now;
  const { market } = seen;
  const theirs: Theirs = seen.found.trade;
  return {
    do: 'open',
    market: market.symbol,
    side: theirs.side,
    size: { in: 'risk', amount: how.risk },
    kind: 'market',
    price: now.worst,
    ...(how.leverage ? { leverage: how.leverage } : {}),
    stop: now.stop,
    target: theirs.target ?? 'none',
  };
}

export function createShared(deps: SharedDeps): Shared {
  const { step, venue, venueId, owner, markets, positions, best, read } = deps;
  const behind = (code: string, here: string) =>
    read<{ value: Behind; asOf: string }>(
      `next-shared:${here}:${code}`,
      async (signal) => {
        const now = await foundOf(venue(), code, { here, fresh: false, signal });
        return now.ok ? { ok: true, data: { value: now.data, asOf: new Date().toISOString() } } : now;
      },
      VENUE_POLL_MS,
    );

  const seen = perKey((code): Store<Answer<Seen>> =>
    derive((get): Answer<Seen> => {
      const plain = readIdea(code) !== null;
      if (!plain && !isLink(code)) return unread(isIdea(code) ? CUT_SHORT : NOT_ON_RECORD);
      // Somebody's record is for who signed in. A link that names nobody has nothing to hide, so a visitor sees the trade and is told what to do.
      const first = get(step);
      if (first && !plain) return unread(STEP[first]);
      const here = get(venueId);
      const listed = markets(get);
      if (!has(listed)) return listed;
      if (here === null) return LOADING;
      const record = get(behind(code, here));
      if (!record.data) return record.failure ? unread('The exchange didn’t answer. We keep trying.') : LOADING;
      const found = record.data.value;
      if (found.is !== 'trade') return unread(WHY[found.is]);
      const market = listed.value.find((one) => one.symbol === found.trade.market);
      if (!market) return unread(WHY.elsewhere);
      const { address, unknown } = get(owner);
      const held = address === null ? null : positions(get);
      const price = get(best(market.symbol));
      const mine: Mine = { address, held: held && has(held) && !held.late ? held.value : null };
      return {
        at: record.at,
        ...(record.failure ? { late: true } : {}),
        value: {
          found,
          market,
          best: price.failure ? null : price.data,
          barred:
            first !== null
              ? no('next.no_wallet', TO_TAKE[first])
              : unknown && found.trade.closedAt === null
                ? no('next.account_unread', 'Still reading your own positions.')
                : barredBy(found, mine),
          own: address !== null && isMine(found, address),
          onRecord: !plain,
        },
      };
    }),
  );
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
    plain(of) {
      const code = packIdea(of);
      return code === null ? null : `${location.origin}${sharedTradePath(code).replace(/^[^#]*/, '/home')}`;
    },
    link: ({ market, side, openedAt, closedAt }) => linkOf(JSON.stringify({ market, side, openedAt, closedAt })),
    trade: (link) => trades(codeIn(link)),
    draft(link, how) {
      const now = seen(codeIn(link)).read();
      if (!has(now)) return no('next.shared_unread', now.missing === 'unread' ? now.why : 'Reading this trade from the exchange’s record.');
      return now.late ? (now.value.onRecord ? NOT_READ : NO_PRICE) : draftOf(now.value, how);
    },
    async take(link, how) {
      const asked = codeIn(link);
      const before = seen(asked).read();
      if (!has(before)) return NOT_READ;
      const { found, market, onRecord } = before.value;
      const failed = onRecord ? NOT_READ : NO_PRICE;
      const { address } = owner.read();
      const here = venueId.read();
      if (address === null || here === null || step.read() !== null) return draftOf(before.value, how);
      const from = venue();
      const answers = await Promise.all([
        foundOf(from, asked, { here, fresh: true }),
        from.bestPrices(market.symbol),
        from.positions(address),
      ]).catch(() => null);
      if (answers === null) return failed;
      const [record, price, held] = answers;
      if (!record.ok || !price.ok || !held.ok) return failed;
      const now = record.data;
      if (now.is === 'unread') return NOT_READ;
      if (now.is !== 'trade' || !samePlace(now.trade, found.trade) || owner.read().address !== address) return CHANGED;
      const mine = { address, held: held.data.value };
      return draftOf({ found: now, market, best: price.data, barred: barredBy(now, mine), own: isMine(now, address), onRecord }, how);
    },
  };
}
