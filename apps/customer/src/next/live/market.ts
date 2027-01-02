import {
  venueBookReadSchema,
  venueMarketStatesSchema,
  venuePublicFeesSchema,
  venueTickersReadSchema,
  type VenueCandle,
  type VenueTickersRead,
} from '@intafaced/contracts/trade-venue-door';
import { MOST_PAST_MARKETS, PAST_STEPS, TRADE_PAST_PRICES, type PastPrices } from '@intafaced/contracts/trade-past-prices-procedures';
import { baseOf, groupOf } from '@intafaced/conditions/scan-market';
import { TRADE_HOURLY_RSI, type HourlyRsi } from '@intafaced/contracts/trade-hourly-rsi-procedures';
import { TRADE_OPEN_INTEREST } from '@intafaced/contracts/trade-open-interest-procedures';
import { dec, ratio, str, sub, times, ZERO } from '../../data/decimal';
import {
  venueMarketStatesSource,
  venueModeOf,
  venueTickersSource,
  type VenueMarketState,
  type VenueModeKey,
} from '../../data/venue-markets';
import { priceStepOf } from '../../features/trade/screen/perps/price-step';
import type { VenueMarket } from '../../features/trade/venue-api';
import { onLookAgain, type LiveRead } from '../../features/trade/venue/shared-read';
import { liveBest, liveBook, liveCandles, liveTape } from '../../features/trade/venue/live-updates';
import { candlesOf as linesOf } from '../../data/venue-day-lines';
import { coinFullName } from '../../shared/coin-names';
import type { ApiResult } from '../../shared/api';
import { chartValue } from '../../shared/chart-value';
import { VENUE_POLL_MS } from '../../features/trade/venue/poll';
import { usListed } from '../base/sessions';
import type { Book, Candle, Dec, InterestSince, Known, Level, Live, Market, MarketId, Print, Quote, Step, Time } from '../plug';
import { answered, api, firstStep, listing, polled, read, userId, venue, type Reading } from './services';
import { keepCandles, keptCandles } from './candles-kept';
import { keptList } from './lists-kept';
import { PRICE_LIVES_MS } from './orders/facts';
import { cell } from './cell';
import { coinPrice, dayMove, dayRange, figuresAt, joined, queue, slippageBps } from './figures';
import { everyHour } from './markets/pasts';
import { readNoAnswer } from './orders/words';
import { derive, has, LOADING, live, map, perKey, perKeyLately, reached, toldOnce, type Answer, type Get, type Store } from './store';
import { standingSince } from './standing';
import { together } from './together';

/** As many rows as the desk has room for on a large screen. */
const BOOK_DEPTH = 20;
const TAPE_ROWS = 60;
const CANDLES = 240;
const OLDER_PAGE = 720;

const states = keptList('markets', polled(venueMarketStatesSource, 'The list of markets could not be read.'), (was) => {
  const now = venueMarketStatesSchema.safeParse(was);
  return now.success ? now.data : null;
});
/** Marks into the public prices, digit for digit. One from before the list says nothing about it, and a market that the line dropped has none. */
export const publicMarks: LiveRead<VenueTickersRead> = {
  channel: { ch: 'marks' },
  refreshMs: 30_000,
  apply(read, update) {
    if (update.ch !== 'marks') return undefined;
    const readAt = Date.parse(read.asOf);
    let next: Record<string, VenueTickersRead['value'][string]> | null = null;
    const applyOne = (symbol: string, row: VenueTickersRead['value'][string], mark: string | null | undefined) => {
      if (mark !== undefined && (update.times?.get(symbol) ?? update.at) < readAt) return;
      if ((mark ?? null) === (row.mark ?? null)) return;
      next ??= { ...read.value };
      next[symbol] = { ...row, mark: mark ?? null };
    };
    if (update.whole) {
      for (const symbol in read.value) applyOne(symbol, read.value[symbol]!, update.marks.get(symbol));
    } else {
      for (const [symbol, mark] of update.marks) {
        const row = read.value[symbol];
        if (row !== undefined) applyOne(symbol, row, mark);
      }
    }
    if (update.at < readAt) return next === null ? undefined : { ...read, value: next };
    return { ...read, asOf: new Date(update.at).toISOString(), ...(next === null ? {} : { value: next }) };
  },
};
const PRICES_AWAY = 'The prices could not be read.';
const PRICES_MS = 30_000;
// The listing can expire before the tab comes back. In that case neither read changes on return.
let returnedAt = -Infinity;
const lastReturn: Store<Time> = {
  read: () => returnedAt,
  watch: (tell) =>
    onLookAgain(() => {
      returnedAt = Date.now();
      tell();
    }),
};
/** For somebody confirmed: the live marks come with their own listing. */
const listedPrices = polled(venueTickersSource, PRICES_AWAY);
/** Whoever isn't signed in has no listing of their own, so the exchange's live marks go into the prices that anybody may read. */
const movingRead = read(
  'next-public-prices',
  (signal) => api.read().rest('/venue/tickers', venueTickersReadSchema, { signal }),
  PRICES_MS,
  publicMarks,
  4_000,
  true,
);
const movingPrices = derive((get): Answer<VenueTickersRead> => {
  const { data, failure, at, unsure } = get(movingRead);
  if (data) return { value: data, at, ...(failure || unsure ? { late: true } : {}) };
  return failure ? { missing: 'unread', why: PRICES_AWAY } : LOADING;
});
/**
 * Both read the same address, so only the one that this person needs is asked. When somebody signs in or out, the last answer of the other one stands until
 * the first of their own is here, as long as it is no older than the wait between two reads.
 */
const dayPrices = keptList(
  'prices',
  derive((get): Answer<VenueTickersRead> => {
    const [own, other] = get(firstStep) === null ? [listedPrices, movingPrices] : [movingPrices, listedPrices];
    const now = get(own);
    if (has(now) || now.missing !== 'loading') return now;
    // looked at and not watched: watching it would ask for the same prices a second time
    const last = other.read();
    return has(last) && !last.late && Date.now() - last.at < PRICES_MS ? last : now;
  }),
  (was) => {
    const now = venueTickersReadSchema.safeParse(was);
    return now.success ? now.data : null;
  },
);

/** The person's own listing, or an answer that says it isn't theirs to read yet. */
const ownListing = (get: Get): Answer<readonly VenueMarket[]> =>
  get(firstStep) === 'sign-in' ? { missing: 'unread', why: 'Sign in to see it.' } : answered(get(listing));

const byNames = new WeakMap<object, ReadonlyMap<MarketId, unknown>>();
/** A list by the names in it: made once for each new list, for everybody who looks a market up there. A list is never changed in place. */
function byName<T extends { readonly symbol: MarketId }>(list: readonly T[]): ReadonlyMap<MarketId, T> {
  let names = byNames.get(list) as ReadonlyMap<MarketId, T> | undefined;
  if (!names) byNames.set(list, (names = new Map(list.map((one) => [one.symbol, one]))));
  return names;
}
const NOBODY: readonly never[] = [];

// ---------------------------------------------------------------- the markets

const CLOSED: Record<Exclude<VenueModeKey, 'OPEN' | 'LIMIT_ONLY'>, string> = {
  PRELAUNCH: 'Trading has not started yet.',
  HALTED: 'Trading is paused.',
  CANCEL_ONLY: 'Only cancelling works now.',
  REDUCE_ONLY: 'Only closing a position works now.',
  DELISTING: 'This market is being removed.',
};
type StepRule = Parameters<typeof priceStepOf>[0];
const rules = new Map<MarketId, StepRule>();
const steps = new Map<MarketId, (near: Dec) => Dec>();
/**
 * One function for each market, which always asks the newest rule: a chart keeps the market it opened with, and that can be
 * from before the exchange's full rule was read.
 */
function priceStep(market: MarketId, rule: StepRule): (near: Dec) => Dec {
  if (rule.priceSignificantFigures !== null || !rules.has(market)) rules.set(market, rule);
  let step = steps.get(market);
  if (!step) steps.set(market, (step = (near) => priceStepOf(rules.get(market) ?? rule, near)));
  return step;
}

/**
 * Since when the live prices of a practice market are away; null while they come in. The market isn't closed by that: the exchange takes only
 * cancels until the next price, and the last one stays on the page and says of when it is.
 */
function awaySince(get: Get, state: VenueMarketState | undefined, own: VenueMarket | undefined): number | null {
  const last = own ? own.feed.known && own.feed.value.state === 'stale' && own.feed.value.lastOracleUpdateAt : state?.pricesOf;
  return last && get(prices) === 'real' ? Date.parse(last) : null;
}

type Listed = Pick<VenueMarket, 'maxLeverageBps' | 'minOrderNotional' | 'priceSignificantFigures' | 'marginModes'>;
const madeOnce = new WeakMap<VenueMarketState, { readonly own: Listed | undefined; readonly away: boolean; readonly is: Market }>();
const sameListed = (a: Listed | undefined, b: Listed | undefined): boolean =>
  a === b ||
  (!!a &&
    !!b &&
    a.maxLeverageBps === b.maxLeverageBps &&
    a.minOrderNotional === b.minOrderNotional &&
    a.priceSignificantFigures === b.priceSignificantFigures &&
    a.marginModes === b.marginModes);
/** Its own listing is another object at every new price, and nothing here is about the price: what it was made from is looked at, and then it stays what it is. */
function marketOf(state: VenueMarketState, own: VenueMarket | undefined, away: boolean): Market {
  const known = madeOnce.get(state);
  if (known && known.away === away && sameListed(known.own, own)) return known.is;
  const is = makeMarket(state, own, away);
  madeOnce.set(state, { own, away, is });
  return is;
}
/** Only hours that somebody publishes, and never a halt of the market itself. */
function homeOf({ session }: VenueMarketState): Pick<Market, 'home'> {
  if (!session?.known || !session.value.schedule || session.value.state === 'closed') return {};
  const { state, reopensAt } = session.value;
  return { home: { open: state === 'open', opens: reopensAt === null ? null : Date.parse(reopensAt) } };
}
function makeMarket(state: VenueMarketState, own: Listed | undefined, away: boolean): Market {
  const mode = venueModeOf(away && state.status === 'cancel_only' ? { ...state, status: 'trading' } : state);
  const base = baseOf(state);
  const open = mode === 'OPEN' || mode === 'LIMIT_ONLY';
  const perp = state.kind === 'perpetual';
  const leverage = own?.maxLeverageBps ? own.maxLeverageBps / 10_000 : state.maxLeverage ? Number(state.maxLeverage) : null;
  const unread = [
    ...(own?.minOrderNotional ? [] : (['minValue'] as const)),
    ...(perp && leverage === null ? (['maxLeverage'] as const) : []),
  ];
  return {
    id: state.symbol,
    base,
    quote: state.quoteAsset,
    name: coinFullName(base) ?? null,
    kind: perp ? 'perp' : 'spot',
    group: groupOf(state),
    open,
    closed: open ? null : mode === null ? 'We do not know whether this market is open.' : CLOSED[mode],
    ...homeOf(state),
    maxLeverage: leverage,
    sizeStep: state.lotSize,
    priceStep: priceStep(state.symbol, {
      tickSize: state.tickSize,
      priceSignificantFigures: own?.priceSignificantFigures ?? state.priceSignificantFigures ?? null,
    }),
    minValue: own?.minOrderNotional ?? '0',
    ...(own?.marginModes.length === 1 && own.marginModes[0] === 'isolated' ? { isolatedOnly: true } : {}),
    ...(unread.length > 0 ? { unread } : {}),
  };
}

/** What anybody may read of one market. Null: it isn't listed, or the list isn't here yet. */
export const publicState = perKeyLately((symbol) =>
  derive((get): VenueMarketState | null => {
    const now = get(states);
    return has(now) ? (byName(now.value.value.markets).get(symbol) ?? null) : null;
  }),
);

/** How far past the price an order at the market may fill, in basis points, as anybody may read it. Null: the owner set none, or it isn't here yet. */
export const publicSlippage = derive((get): number | null => {
  const now = get(states);
  return has(now) ? (now.value.value.limits?.marketSlippageBps ?? null) : null;
});

/** What the exchange and we take of somebody who has traded nothing yet, as anybody may read it. */
export const publicFees = read(
  'next-public-fees',
  (signal) => api.read().rest('/venue/fees', venuePublicFeesSchema, { signal }),
  600_000,
  undefined,
  10_000,
);

/** Practice trades at the real market's prices, and a test network at its own: the same two worlds as `plug.mode`. */
export const prices = derive((get): 'real' | 'test' => {
  const now = get(states);
  return has(now) && now.value.value.venue.practice === true ? 'real' : 'test';
});

/** A list from before may name a funding that was long ago, and its rate is not the coming one. The list of now is read every half minute. */
const comingFunding = (state: VenueMarketState | undefined): NonNullable<VenueMarketState['funding']> | null =>
  state?.funding && Date.parse(state.funding.nextFundingAt) > Date.now() - 60_000 ? state.funding : null;

const everywhere = () => '';
export const markets: Live<readonly Market[]> = live(everywhere, (get) => {
  const own = ownListing(get);
  const mine = byName(has(own) ? own.value : NOBODY);
  return map(get(states), (now) =>
    now.value.markets.map((state) => {
      const listed = mine.get(state.symbol);
      // Two answers of different moments: while either says that the prices are away, this market isn't closed.
      return marketOf(state, listed, state.pricesOf !== undefined || awaySince(get, state, listed) !== null);
    }),
  );
});

// ---------------------------------------------------------------- the prices

/** Our service reads each share's price at the last close once, for everybody, and sends it with the prices: a list of shares asks for nothing more. */
function sinceCloseOf(
  state: VenueMarketState | undefined,
  row: VenueTickersRead['value'][string] | undefined,
  mark: Dec,
): Pick<Quote, 'sinceClose'> {
  const [then, now] = [dec(row?.sinceClose?.price), dec(mark)];
  if (!state || !row?.sinceClose || then === null || now === null || then <= ZERO) return {};
  if (groupOf(state) !== 'stock' || !usListed.has(baseOf(state))) return {};
  const move = ratio(sub(now, then), then);
  return move === null ? {} : { sinceClose: { at: Date.parse(row.sinceClose.at), move: str(move) } };
}

/** The last answer of somebody's own listing. It is thrown out once it is half a minute old, and the public prices behind it are read only that often. */
let lastListing: { readonly user: string | null; readonly is: Extract<Answer<readonly VenueMarket[]>, { value: unknown }> } | null = null;

// liveMarks replaces just the listings that moved. Reuse the arithmetic while all three rows are the same.
let previousQuotes:
  | {
      mine: ReadonlyMap<MarketId, VenueMarket>;
      facts: ReadonlyMap<MarketId, VenueMarketState>;
      rows: VenueTickersRead['value'];
      value: Readonly<Record<MarketId, Quote>>;
    }
  | undefined;

/**
 * The mark comes from the person's own listing (live WS marks with 60-second metadata refresh, falling back to 5-second
 * polling when the stream is away) and, until they are signed in, from the public tickers with the same live marks in them.
 * Bid and ask come from the ticker here, and from the live book in `quote`.
 */
export const quotes: Live<Readonly<Record<MarketId, Quote>>> = live(everywhere, (get) => {
  const listed = ownListing(get);
  const day = get(dayPrices);
  const now = get(states);
  const user = get(userId);
  if (has(listed)) lastListing = { user, is: listed };
  const prior = previousQuotes;
  previousQuotes = undefined;
  if (!has(day)) return day;
  // Watch even with a listing: it can also expire just after the return signal.
  const missed = get(firstStep) === null && get(lastReturn) - day.at >= PRICES_MS;
  const lost = !has(listed) && listed.missing === 'unread' && get(firstStep) === null;
  const last = lost && lastListing?.user === user ? lastListing.is : null;
  // Offline the listing ends first. A public price from before that, or of half a minute ago, isn't of now either. The later of the two stays,
  // so that no price goes back to an earlier one (#20619).
  const ended = last !== null && (day.at <= last.at + PRICES_MS || get(reached(day.at + PRICES_MS)));
  const own: Answer<readonly VenueMarket[]> = ended && last.at > day.at ? { ...last, late: true } : listed;
  const mine = byName(has(own) ? own.value : NOBODY);
  const facts = byName(has(now) ? now.value.value.markets : NOBODY);
  const dayRows = day.value.value;
  const value: Record<MarketId, Quote> = {};
  let totalWithMark = 0;
  let awayCount = 0;
  let maxAway = -Infinity;
  let sameAsPrior = prior !== undefined;
  let priorCount = 0;
  const visit = (symbol: MarketId) => {
    const row = dayRows[symbol];
    const listed = mine.get(symbol);
    const state = facts.get(symbol);
    const published = listed?.mark.known ? listed.mark.value : (row?.mark ?? null);
    const isCoin = (state?.kind ?? listed?.kind) === 'spot';
    const mark = published ?? (isCoin && row ? coinPrice(row) : null);
    // no mark, no quote: a screen then says that the price is not known
    if (mark === null) return;
    totalWithMark += 1;
    const sinceAway = awaySince(get, state, listed);
    if (sinceAway !== null) {
      awayCount += 1;
      if (sinceAway > maxAway) maxAway = sinceAway;
    }
    if (
      prior &&
      prior.mine.get(symbol) === listed &&
      prior.rows[symbol] === row &&
      prior.facts.get(symbol) === state &&
      prior.value[symbol]
    ) {
      value[symbol] = prior.value[symbol];
      priorCount += 1;
      return;
    }
    sameAsPrior = false;
    const held = listed?.openInterest?.known ? dec(listed.openInterest.value.size) : null;
    const funding = listed ? (listed.funding.known ? listed.funding.value : null) : comingFunding(state);
    value[symbol] = {
      mark,
      last: row?.last ?? null,
      index: row?.index ?? null,
      bid: row?.bid ?? null,
      ask: row?.ask ?? null,
      change24h: dayMove(row, mark),
      ...sinceCloseOf(state, row, mark),
      high24h: row?.high ?? null,
      low24h: row?.low ?? null,
      volume24h: row?.quoteVolume ?? null,
      openInterest: held === null ? (state?.openInterest ?? null) : str(times(held, dec(mark) ?? ZERO)),
      funding: funding && {
        rate: funding.rate,
        everyHours: funding.intervalSeconds / 3_600,
        next: Date.parse(funding.nextFundingAt),
      },
    };
  };
  for (const symbol in dayRows) visit(symbol);
  for (const symbol of mine.keys()) if (!(symbol in dayRows)) visit(symbol);
  const finalValue = sameAsPrior && prior && priorCount === Object.keys(prior.value).length ? prior.value : value;
  previousQuotes = { mine, facts, rows: dayRows, value: finalValue };
  // While the line to the real market is silent every price is one of before, and each room says of when.
  if (awayCount > 0 && awayCount === totalWithMark) return { value: finalValue, at: maxAway, late: true };
  const at = has(own) ? own.at : day.at;
  const late = day.late || (has(own) ? own.late : missed || ended);
  return { value: finalValue, at, ...(late ? { late: true } : {}) };
});

export const best = perKeyLately((symbol) =>
  read(`best:${symbol}`, (signal) => venue.read().bestPrices(symbol, signal), VENUE_POLL_MS, liveBest(symbol), undefined, true),
);
const tape = perKeyLately((symbol) =>
  read(
    `venue-tape:${symbol}`,
    (signal) => venue.read().trades(symbol, TAPE_ROWS, signal),
    VENUE_POLL_MS,
    liveTape(symbol, TAPE_ROWS),
    undefined,
    true,
  ),
);
/** Since when its trades stand still although the rest of the market may move; null while they come in. */
const standing = perKeyLately((symbol) => standingSince(tape(symbol)));

const QUARTER_MS = 15 * 60_000;
/** The candles of the last day: where the venue doesn't say the day's high and low, they do. */
const quarters = perKeyLately((symbol) => candleRead(symbol, '15m'));

export const asKnown = <T>(one: Known<T>): Answer<T> => {
  if (one.is === 'known') return { value: one.value, at: one.at };
  if (one.is === 'old') return { value: one.value, at: one.at, late: true };
  return one.is === 'loading' ? { missing: 'loading' } : { missing: 'unread', why: one.why };
};

/** The market whose book or trades a screen shows. Only that one is asked every moment; the others move with the list. */
const near = cell<MarketId | null>({ is: 'known', value: null, at: 0 });
const FRONT_CLEAR_MS = 400;
const activeFronts: MarketId[] = [];
let clearFrontTimer: ReturnType<typeof setTimeout> | undefined;
let unclaimedFrontTimer: ReturnType<typeof setTimeout> | undefined;
const look = (market: MarketId | null, fromWatcher = false) => {
  if (market !== null) {
    if (fromWatcher && clearFrontTimer !== undefined) {
      clearTimeout(clearFrontTimer);
      clearFrontTimer = undefined;
    } else if (!fromWatcher && clearFrontTimer !== undefined) {
      // A cleanup timer is armed after the last watcher left; do not let a stale pre-watch microtask cancel cleanup.
      return;
    }
  }
  const now = near.read();
  if (now.is === 'known' && now.value !== market) near.set({ is: 'known', value: market, at: Date.now() });
};
/**
 * A screen names its market while it is being drawn, so the first time that market is in front at once. Once it listens, that listening alone decides:
 * two screens that named theirs again at every draw took the front from each other, which changed both prices and drew both again, without end.
 */
const named = (market: MarketId): void =>
  queueMicrotask(() => {
    if (activeFronts.includes(market)) return;
    look(market);
    // If a hidden <Activity> pre-render or aborted render named a market without ever mounting a front watcher,
    // release it after FRONT_CLEAR_MS so Home doesn't keep Desk-only book/trades/candles streams pinned forever.
    if (activeFronts.length === 0 && clearFrontTimer === undefined) {
      clearTimeout(unclaimedFrontTimer);
      unclaimedFrontTimer = setTimeout(() => {
        unclaimedFrontTimer = undefined;
        if (activeFronts.length === 0) look(null, true);
      }, FRONT_CLEAR_MS);
    }
  });
const watchFront = <T>(market: MarketId, source: Live<T>): Live<T> => ({
  read: source.read,
  watch(onChange) {
    activeFronts.push(market);
    if (clearFrontTimer !== undefined) {
      clearTimeout(clearFrontTimer);
      clearFrontTimer = undefined;
    }
    if (unclaimedFrontTimer !== undefined) {
      clearTimeout(unclaimedFrontTimer);
      unclaimedFrontTimer = undefined;
    }
    let gone = false;
    queueMicrotask(() => {
      if (!gone) look(market, true);
    });
    const stop = source.watch(onChange);
    return () => {
      if (gone) return;
      gone = true;
      stop();
      const idx = activeFronts.lastIndexOf(market);
      if (idx >= 0) activeFronts.splice(idx, 1);
      if (activeFronts.length > 0) {
        look(activeFronts.at(-1)!, true);
      } else {
        if (clearFrontTimer !== undefined) clearTimeout(clearFrontTimer);
        clearFrontTimer = setTimeout(() => {
          clearFrontTimer = undefined;
          if (activeFronts.length === 0) look(null, true);
        }, FRONT_CLEAR_MS);
      }
    };
  },
});

export const inFront = (): MarketId | null => {
  const now = near.read();
  return now.is === 'known' ? now.value : null;
};

/** One market's prices, for the one in front of the person with the best bid and ask of the live book and the newest print. */
export const quote = perKeyLately((market): Live<Quote> => {
  let lastStable: { readonly value: Quote; readonly at: Time } | null = null;
  return live(
    () => market,
    (get) => {
      const every = asKnown(get(quotes));
      if (!has(every)) {
        lastStable = null;
        return every;
      }
      const one = every.value[market];
      if (!one) {
        lastStable = null;
        return { missing: 'unread', why: 'There is no price for this market.' };
      }
      const front = get(near);
      const [own, now] = [ownListing(get), get(states)];
      const since = awaySince(
        get,
        has(now) ? byName(now.value.value.markets).get(market) : undefined,
        has(own) ? byName(own.value).get(market) : undefined,
      );
      const late = since === null ? {} : { at: since, late: true as const };
      if (front.is !== 'known' || front.value !== market) {
        // When another market ticked and this coin's Quote object is unchanged while live, keep its last stable timestamp
        // so unchanged coins do not wake downstream React subscribers at 10 Hz.
        if (since === null && !every.late && lastStable && lastStable.value === one) return { value: one, at: lastStable.at };
        const out = { ...every, value: one, ...late };
        lastStable = out.late ? null : { value: one, at: out.at };
        return out;
      }
      lastStable = null;
      const top = answered(get(best(market)));
      const print = answered(get(tape(market)));
      const stands = has(print) && print.late ? print.at : get(standing(market));
      const day = one.high24h === null || one.low24h === null ? answered(get(quarters(market))) : null;
      const range = day && has(day) && !day.late ? dayRange(day.value, QUARTER_MS, day.at) : null;
      const value = {
        ...one,
        ...(has(top) ? { bid: top.value.bid, ask: top.value.ask } : {}),
        ...(has(print) && print.value[0] ? { last: print.value[0].price } : {}),
        ...(stands === null ? {} : { tradesOf: stands }),
        ...(range ? { high24h: range.high, low24h: range.low } : {}),
      };
      return { ...every, value, ...late };
    },
  );
});

// ---------------------------------------------------------------- the book, the prints and the candles

const wholeBook = perKeyLately((symbol) =>
  read(
    `venue-book:${symbol}`,
    (signal) => venue.read().book(symbol, BOOK_DEPTH, signal),
    VENUE_POLL_MS,
    liveBook(symbol, BOOK_DEPTH),
    undefined,
    true,
  ),
);
const plain = (rows: readonly { price: string; amount: string }[]): Level[] => rows.map((one) => ({ price: one.price, size: one.amount }));
/** The whole book of a market that somebody has on the screen, for what a size would cost. Asking reads nothing. */
export const depth = (market: MarketId, fresh = false): Pick<Book, 'bids' | 'asks'> | null => {
  const { data, failure, unsure, at } = wholeBook(market).read();
  if (fresh && (failure || unsure || Date.now() - at >= PRICE_LIVES_MS)) return null;
  return data && { bids: plain(data.value.bids), asks: plain(data.value.asks) };
};
/** What rests far from the price is there to look at: often enough to see a wall come or go. Where nobody offers it, seldom asked. */
const WIDE_MS = 5_000;
const wideBook = perKeyLately((key) => {
  const [symbol = '', figures = ''] = key.split(' ');
  const load = (signal: AbortSignal) => api.read().rest('/venue/book', venueBookReadSchema, { query: { symbol, figures }, signal });
  return read(`next-wide-book:${key}`, load, WIDE_MS, undefined, 60_000, true);
});
const bookOf = perKeyLately((key): Live<Book> => {
  const [market = '', group = ''] = key.split(' ');
  return live(
    () => key,
    (get) =>
      map(answered(get(wholeBook(market))), (now) => {
        const [bids, asks] = [plain(now.bids), plain(now.asks)];
        if (!group) return { bids, asks, slippageBps: slippageBps({ bids, asks }) };
        const figures = figuresAt(bids[0]?.price ?? asks[0]?.price, group);
        // Before a person's first step the exchange's own reads aren't theirs yet: then it is the live levels alone.
        const wide = figures === null || get(firstStep) ? null : answered(get(wideBook(`${market} ${figures}`)));
        const far = wide && has(wide) ? wide : null;
        return {
          bids: joined(bids, far ? plain(far.value.bids) : [], group, 'bids'),
          asks: joined(asks, far ? plain(far.value.asks) : [], group, 'asks'),
          ...(far ? { seen: far.at } : {}),
        };
      }),
  );
});
const frontBookOf = perKeyLately((key): Live<Book> => {
  const [market = ''] = key.split(' ');
  return watchFront(market, bookOf(key));
});
export const book = (market: MarketId, group?: Dec, beside?: boolean): Live<Book> => {
  const key = group ? `${market} ${group}` : market;
  if (beside) return bookOf(key);
  named(market);
  return frontBookOf(key);
};

const printsOf = perKeyLately((market): Live<readonly Print[]> =>
  live(
    () => market,
    (get) => {
      const now = answered(get(tape(market)), 'Trades show once you have signed in and confirmed your email.');
      const stands = get(standing(market));
      return map(has(now) && !now.late && stands !== null ? { ...now, at: stands, late: true } : now, (rows) =>
        rows.map((one) => ({
          id: one.tradeId,
          at: Date.parse(one.tradedAt),
          price: one.price,
          size: one.amount,
          side: one.takerSide ?? 'buy',
          ...(one.takerSide === null ? { unsided: true as const } : {}),
        })),
      );
    },
  ),
);
const frontPrintsOf = perKeyLately((market): Live<readonly Print[]> => watchFront(market, printsOf(market)));

export const prints = (market: MarketId): Live<readonly Print[]> => {
  named(market);
  return frontPrintsOf(market);
};

/**
 * How often the candles of each step are read again. A list of markets draws a month of each: days that are over don't change,
 * and thirty lines that ask every moment are turned away. The price of now comes from the quote.
 */
const SLOW_MS: Partial<Record<string, number>> = { '4h': 60_000, '1d': 300_000, '1w': 300_000 };
const inTurn = queue(4);
function candleRead(symbol: string, step: string, chart = false) {
  // The first watcher sets the read's channel and cadence. A slow history read must never park an open chart for a minute.
  const slow = chart ? undefined : SLOW_MS[step];
  return read(
    `venue-candles:${symbol}:${step}${chart ? ':chart' : ''}`,
    (signal) => {
      const ask = () => venue.read().candles(symbol, step, CANDLES, signal);
      // The market in front waits for nobody: with four slow answers before it, its large chart stood empty beside four small ones. Another chart that
      // somebody opened goes before the small lines of a list.
      return inFront() === symbol ? ask() : inTurn(ask, slow === undefined);
    },
    slow ?? VENUE_POLL_MS,
    slow ? undefined : liveCandles(symbol, step, CANDLES),
    slow ? 6_000 : undefined,
    true,
  );
}
/** External: Hyperliquid weighs a read of these at 26, and our service answers it from then on for everybody without asking again. */
const PAST_CANDLES = 372;
const PAST_MS = 300_000;
type PastRead = ApiResult<{ readonly asOf: string; readonly value: PastPrices | readonly VenueCandle[] }>;
const pastOf = perKey((step) =>
  together<PastRead>(
    async (symbols, signal) => {
      const every = PAST_STEPS.find((one) => one === step);
      if (!every) return null;
      const all = await api.read().call(TRADE_PAST_PRICES, { symbols: [...symbols], every, count: PAST_CANDLES }, { signal });
      if (!all.ok) return null;
      const { asOf, markets } = all.data;
      return new Map(Object.entries(markets).map(([symbol, value]) => [symbol, { ok: true, data: { asOf, value } }]));
    },
    (symbol, signal) => inTurn(() => venue.read().candles(symbol, step, PAST_CANDLES, signal), false),
    MOST_PAST_MARKETS,
  ),
);
/** One sum asks for every market somebody traded, at several steps. One that nobody watches holds no prices. */
const MOST_PASTS = 100;
/**
 * What a market cost for a sum or a line about the past: further back than a chart asks. A page asks for twenty markets at once, and they come in
 * one answer; one that isn't in it comes as its own candles, after all that a person looks at.
 */
export const pastPrices = perKeyLately((key) => {
  const [symbol = '', step = ''] = key.split(' ');
  return toldOnce(read(`next-past:${key}`, (signal) => pastOf(step)(symbol, signal), PAST_MS));
}, MOST_PASTS);
/** The newest candle with the price of now in it. */
function upToNow(rows: readonly Candle[], price: Dec | null | undefined): readonly Candle[] {
  const last = rows[rows.length - 1];
  if (!last || !price) return rows;
  const c = chartValue(price);
  return [...rows.slice(0, -1), { ...last, c, h: Math.max(last.h, c), l: Math.min(last.l, c) }];
}

const drawn = (one: VenueCandle): Candle => ({
  t: Date.parse(one.openAt),
  o: chartValue(one.openPrice),
  h: chartValue(one.highPrice),
  l: chartValue(one.lowPrice),
  c: chartValue(one.closePrice),
  v: chartValue(one.baseVolume),
});

/** A tick replaces one row. The previous last bar may carry a price overlay, so always redraw it from the venue. */
function chartRows(rows: readonly VenueCandle[], previous: readonly VenueCandle[], shown: readonly Candle[]): Candle[] {
  const bars: Candle[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    bars.push(i < shown.length - 1 && row === previous[i] ? shown[i]! : drawn(row));
  }
  return bars;
}

/** Every read of candles comes back by itself after a few seconds. So while nobody answers, a chart says what is late and sends nobody to try again. */
export const CANDLES_LATE = 'The candles are late. We keep asking.';
function candlesIn(one: Reading<{ value: VenueCandle[]; catchingUp?: boolean | undefined }>): Answer<VenueCandle[]> {
  const now = answered(one);
  if (has(now) && one.data?.catchingUp) return { ...now, late: true };
  return !has(now) && now.missing === 'unread' && one.failure !== null && readNoAnswer(one.failure) ? { ...now, why: CANDLES_LATE } : now;
}
const candlesOf = perKeyLately((key): Live<readonly Candle[]> & { older(): Promise<boolean> } => {
  const [symbol = '', step = '', use] = key.split(' ');
  const keptKey = use ? `chart:${symbol} ${step}` : key;
  let before: readonly Candle[] = [];
  let source: readonly VenueCandle[] = [];
  let shown: readonly Candle[] = [];
  let reading: Promise<boolean> | null = null;
  const listeners = new Set<() => void>();
  const older = {
    read: () => before,
    watch(onChange: () => void) {
      listeners.add(onChange);
      return () => void listeners.delete(onChange);
    },
  };
  const newest = candleRead(symbol, step, use === 'chart');
  const both = live<readonly Candle[]>(
    () => '',
    (get) => {
      const answer = candlesIn(get(newest));
      if (!has(answer)) {
        source = [];
        const kept = keptCandles(keptKey);
        return kept ? { value: kept.rows, at: kept.at, late: true } : answer;
      }
      return map(answer, (rows) => {
        // A quote cannot establish a chart's close or update a saved bar from an older bucket.
        const front = !use && !answer.late && SLOW_MS[step] ? get(near) : null;
        const price = front?.is === 'known' && front.value === symbol ? asKnown(get(quote(symbol))) : null;
        const bars = chartRows(rows, source, shown);
        const now = upToNow(bars, price && has(price) && !price.late ? (price.value.last ?? price.value.mark) : null);
        const first = now[0]?.t ?? Infinity;
        get(older);
        // older pages stay joined to the newest one while it moves on; after a longer sleep they no longer meet it
        if (before.length > 0) {
          const last = before[before.length - 1]!.t;
          const between = shown.filter((one) => one.t > last && one.t < first);
          before = (shown[shown.length - 1]?.t ?? last) < first ? [] : [...before, ...between].filter((one) => one.t < first);
        }
        source = rows;
        shown = now;
        keepCandles(keptKey, answer.at, now);
        return before.length ? [...before, ...now] : now;
      });
    },
  );
  const oldest = (): Time | undefined => {
    const now = both.read();
    return now.is === 'known' || now.is === 'old' ? now.value[0]?.t : undefined;
  };
  const page = async (): Promise<boolean> => {
    const from = oldest();
    if (from === undefined) return false;
    const answer = await venue.read().candles(symbol, step, OLDER_PAGE, undefined, new Date(from).toISOString());
    if (!answer.ok) return false;
    const rows = answer.data.value.map(drawn).filter((one) => one.t < from);
    if (rows.length === 0) return false;
    before = [...rows, ...before.filter((one) => one.t >= from)];
    for (const listener of listeners) listener();
    return true;
  };
  return { ...both, older: () => (reading ??= page().finally(() => (reading = null))) };
});
// Fast intervals already stream. Keep one subscription per market and interval across warm-up, comparisons and duplicate charts.
export const candles = (market: MarketId, step: Step, use?: 'chart') =>
  candlesOf(`${market} ${step}${use && SLOW_MS[step] ? ' chart' : ''}`);

/** One read for a whole list: thirty small lines that each asked for their own candles used up what the exchange answers in a minute. */
export const lately: Live<Readonly<Record<MarketId, readonly Candle[]>>> = live(everywhere, (get) =>
  map(get(everyHour), (lines) => Object.fromEntries(Object.entries(lines).map(([id, line]) => [id, linesOf(line).map(drawn)]))),
);

/** Our service notes it every five minutes, and tells it against the contracts open now. All three at once: a press on another span has its answer already. */
const interestRead = read(
  'next-open-interest',
  async (
    signal,
  ): Promise<ApiResult<{ readonly asOf: string; readonly value: Readonly<Record<number, Readonly<Record<MarketId, InterestSince>>>> }>> => {
    const answer = await api.read().call(TRADE_OPEN_INTEREST, { hours: [1, 4, 24] }, { signal });
    if (!answer.ok) return answer;
    const value = Object.fromEntries(
      answer.data.spans.map(({ hours, markets: all }) => [
        hours,
        Object.fromEntries(Object.entries(all).map(([id, one]) => [id, { ...one, from: Date.parse(one.from) }])),
      ]),
    );
    return { ok: true, data: { asOf: answer.data.asOf ?? new Date().toISOString(), value } };
  },
  60_000,
);
type HourlyRsis = Readonly<Record<MarketId, HourlyRsi>>;
const rsiRead = read(
  'next-hourly-rsi',
  async (signal): Promise<ApiResult<{ readonly asOf: string; readonly value: HourlyRsis }>> => {
    const answer = await api.read().call(TRADE_HOURLY_RSI, {}, { signal });
    return answer.ok ? { ok: true, data: { asOf: new Date().toISOString(), value: answer.data.markets } } : answer;
  },
  60_000,
);
/** The number the hourly chart shows for the hour that closed last. */
export const hourlyRsi: Live<HourlyRsis> = live(everywhere, (get) => answered(get(rsiRead)));
export const interestSince: Live<Readonly<Record<number, Readonly<Record<MarketId, InterestSince>>>>> = live(everywhere, (get) =>
  answered(get(interestRead)),
);
