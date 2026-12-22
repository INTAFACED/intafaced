import type { VenueCandle } from '@intafaced/contracts/trade-venue-door';
import { compare, dec, str, times, ZERO } from '../../data/decimal';
import {
  venueMarketStatesSource,
  venueModeOf,
  venueTickersSource,
  type VenueMarketState,
  type VenueModeKey,
} from '../../data/venue-markets';
import { priceStepOf } from '../../features/trade/screen/perps/price-step';
import type { VenueMarket } from '../../features/trade/venue-api';
import { liveBest, liveBook, liveCandles, liveTape } from '../../features/trade/venue/live-updates';
import { chartValue } from '../../shared/chart-value';
import { VENUE_POLL_MS } from '../../features/trade/venue/poll';
import type { Book, Candle, Dec, Known, Level, Live, Market, MarketId, Print, Quote, Step, Time } from '../plug';
import { answered, firstStep, listing, polled, read, venue } from './services';
import { has, live, map, perKey, type Answer, type Get } from './store';

/** As many rows as the old desk asks for: both fronts share the read. */
const BOOK_DEPTH = 10;
const TAPE_ROWS = 30;
const CANDLES = 240;
const OLDER_PAGE = 720;

const states = polled(venueMarketStatesSource, 'The list of markets could not be read.');
const tickers = polled(venueTickersSource, 'The prices could not be read.');

/** The person's own listing, or an answer that says it isn't theirs to read yet. */
const ownListing = (get: Get): Answer<readonly VenueMarket[]> =>
  get(firstStep) === 'sign-in' ? { missing: 'unread', why: 'Sign in to see it.' } : answered(get(listing));

// ---------------------------------------------------------------- the markets

const CLOSED: Record<Exclude<VenueModeKey, 'OPEN' | 'LIMIT_ONLY'>, string> = {
  PRELAUNCH: 'Trading has not started yet.',
  HALTED: 'Trading is paused.',
  CANCEL_ONLY: 'Only cancelling works now.',
  REDUCE_ONLY: 'Only closing a position works now.',
  DELISTING: 'This market is being removed.',
};
const GROUPS = { stocks: 'stock', indices: 'index', commodities: 'commodity', currencies: 'currency' } as const;
/** The venue counts metals among the commodities. */
const METALS = /^(?:[a-z]+:)?(?:GOLD|SILVER|COPPER|PLATINUM|PALLADIUM|ALUMINIUM|XAU|XAG)$/i;

function groupOf(state: VenueMarketState): Market['group'] {
  const covers = state.session.known ? state.session.value.schedule?.covers : undefined;
  if (covers) return covers === 'commodities' && METALS.test(state.baseAsset) ? 'metal' : GROUPS[covers];
  return state.assetClass === 'equity' ? 'stock' : 'crypto';
}

/** The same function for the same rule, so that a market stays the same object while nothing about it changed. */
const steps = new Map<string, (near: Dec) => Dec>();
function priceStep(tickSize: string, priceSignificantFigures: number | null): (near: Dec) => Dec {
  const rule = `${tickSize}:${priceSignificantFigures}`;
  let step = steps.get(rule);
  if (!step) steps.set(rule, (step = (near) => priceStepOf({ tickSize, priceSignificantFigures }, near)));
  return step;
}

function marketOf(state: VenueMarketState, own: VenueMarket | undefined): Market {
  const mode = venueModeOf(state);
  const open = mode === 'OPEN' || mode === 'LIMIT_ONLY';
  const perp = state.kind === 'perpetual';
  const leverage = own?.maxLeverageBps ? own.maxLeverageBps / 10_000 : state.maxLeverage ? Number(state.maxLeverage) : null;
  const unread = [
    ...(own?.minOrderNotional ? [] : (['minValue'] as const)),
    ...(perp && leverage === null ? (['maxLeverage'] as const) : []),
  ];
  return {
    id: state.symbol,
    base: state.baseAsset,
    quote: state.quoteAsset,
    name: null,
    kind: perp ? 'perp' : 'spot',
    group: groupOf(state),
    open,
    closed: open ? null : mode === null ? 'We do not know whether this market is open.' : CLOSED[mode],
    maxLeverage: leverage,
    sizeStep: state.lotSize,
    priceStep: priceStep(state.tickSize, own?.priceSignificantFigures ?? null),
    minValue: own?.minOrderNotional ?? '0',
    ...(own?.marginModes.length === 1 && own.marginModes[0] === 'isolated' ? { isolatedOnly: true } : {}),
    ...(unread.length > 0 ? { unread } : {}),
  };
}

const everywhere = () => '';
export const markets: Live<readonly Market[]> = live(everywhere, (get) => {
  const own = ownListing(get);
  const rules = new Map(has(own) ? own.value.map((one) => [one.symbol, one]) : []);
  return map(get(states), (now) => now.value.markets.map((state) => marketOf(state, rules.get(state.symbol))));
});

// ---------------------------------------------------------------- the prices

/**
 * The mark comes from the person's own listing (every 5 seconds) and, until they are signed in, from the public tickers
 * (every 30). Bid and ask come from the ticker here, and from the live book in `quote`.
 */
export const quotes: Live<Readonly<Record<MarketId, Quote>>> = live(everywhere, (get) => {
  const own = ownListing(get);
  const day = get(tickers);
  const now = get(states);
  if (!has(day)) return day;
  const mine = new Map(has(own) ? own.value.map((one) => [one.symbol, one]) : []);
  const facts = new Map(has(now) ? now.value.value.markets.map((one) => [one.symbol, one]) : []);
  const value: Record<MarketId, Quote> = {};
  for (const symbol of new Set([...Object.keys(day.value.value), ...mine.keys()])) {
    const row = day.value.value[symbol];
    const listed = mine.get(symbol);
    const mark = listed?.mark.known ? listed.mark.value : (row?.mark ?? null);
    // no mark, no quote: a screen then says that the price is not known
    if (mark === null) continue;
    const held = listed?.openInterest?.known ? dec(listed.openInterest.value.size) : null;
    const funding = listed?.funding.known ? listed.funding.value : null;
    value[symbol] = {
      mark,
      last: row?.last ?? null,
      index: row?.index ?? null,
      bid: row?.bid ?? null,
      ask: row?.ask ?? null,
      change24h: row?.changePct ?? null,
      high24h: row?.high ?? null,
      low24h: row?.low ?? null,
      volume24h: row?.quoteVolume ?? null,
      openInterest: held === null ? (facts.get(symbol)?.openInterest ?? null) : str(times(held, dec(mark) ?? ZERO)),
      funding: funding && {
        rate: funding.rate,
        everyHours: funding.intervalSeconds / 3_600,
        next: Date.parse(funding.nextFundingAt),
      },
    };
  }
  const at = has(own) ? own.at : day.at;
  return { value, at, ...(day.late || (has(own) && own.late) ? { late: true } : {}) };
});

const best = perKey((symbol) =>
  read(`best:${symbol}`, (signal) => venue.read().bestPrices(symbol, signal), VENUE_POLL_MS, liveBest(symbol)),
);
const tape = perKey((symbol) =>
  read(`venue-tape:${symbol}`, (signal) => venue.read().trades(symbol, TAPE_ROWS, signal), VENUE_POLL_MS, liveTape(symbol, TAPE_ROWS)),
);

const asKnown = <T>(one: Known<T>): Answer<T> => {
  if (one.is === 'known') return { value: one.value, at: one.at };
  if (one.is === 'old') return { value: one.value, at: one.at, late: true };
  return one.is === 'loading' ? { missing: 'loading' } : { missing: 'unread', why: one.why };
};

/** One market's prices, with the best bid and ask of the live book and the newest print. */
export const quote = perKey((market): Live<Quote> =>
  live(
    () => market,
    (get) => {
      const every = asKnown(get(quotes));
      if (!has(every)) return every;
      const one = every.value[market];
      if (!one) return { missing: 'unread', why: 'There is no price for this market.' };
      const top = answered(get(best(market)));
      const print = answered(get(tape(market)));
      const value = {
        ...one,
        ...(has(top) ? { bid: top.value.bid, ask: top.value.ask } : {}),
        ...(has(print) && print.value[0] ? { last: print.value[0].price } : {}),
      };
      return { ...every, value };
    },
  ),
);

// ---------------------------------------------------------------- the book, the prints and the candles

/** Joins the levels that fall in one step: bids go down to it and asks up, so no level looks better than it is. */
export function grouped(levels: readonly Level[], step: Dec, side: 'bids' | 'asks'): Level[] {
  const size = dec(step);
  if (size === null || size <= ZERO) return [...levels];
  const joined = new Map<bigint, bigint>();
  for (const one of levels) {
    const price = dec(one.price);
    const amount = dec(one.size);
    if (price === null || amount === null) continue;
    const down = (price / size) * size;
    const at = side === 'asks' && down !== price ? down + size : down;
    joined.set(at, (joined.get(at) ?? ZERO) + amount);
  }
  return [...joined]
    .sort(([a], [b]) => (side === 'asks' ? compare(a, b) : compare(b, a)))
    .map(([price, amount]) => ({ price: str(price), size: str(amount) }));
}

const wholeBook = perKey((symbol) =>
  read(`venue-book:${symbol}`, (signal) => venue.read().book(symbol, BOOK_DEPTH, signal), VENUE_POLL_MS, liveBook(symbol, BOOK_DEPTH)),
);
const bookOf = perKey((key): Live<Book> => {
  const [market = '', group = ''] = key.split(' ');
  return live(
    () => key,
    (get) =>
      map(answered(get(wholeBook(market))), (now) => {
        const plain = (rows: typeof now.bids) => rows.map((one) => ({ price: one.price, size: one.amount }));
        const [bids, asks] = [plain(now.bids), plain(now.asks)];
        return group ? { bids: grouped(bids, group, 'bids'), asks: grouped(asks, group, 'asks') } : { bids, asks };
      }),
  );
});
export const book = (market: MarketId, group?: Dec): Live<Book> => bookOf(group ? `${market} ${group}` : market);

export const prints = perKey((market): Live<readonly Print[]> =>
  live(
    () => market,
    (get) =>
      map(answered(get(tape(market)), 'Trades show once you have signed in and confirmed your email.'), (rows) =>
        rows.map((one) => ({
          id: one.tradeId,
          at: Date.parse(one.tradedAt),
          price: one.price,
          size: one.amount,
          side: one.takerSide ?? 'buy',
          ...(one.takerSide === null ? { unsided: true as const } : {}),
        })),
      ),
  ),
);

const drawn = (one: VenueCandle): Candle => ({
  t: Date.parse(one.openAt),
  o: chartValue(one.openPrice),
  h: chartValue(one.highPrice),
  l: chartValue(one.lowPrice),
  c: chartValue(one.closePrice),
  v: chartValue(one.baseVolume),
});

const candlesOf = perKey((key): Live<readonly Candle[]> & { older(): Promise<boolean> } => {
  const [symbol = '', step = ''] = key.split(' ');
  let before: readonly Candle[] = [];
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
  const newest = read(
    `venue-candles:${symbol}:${step}`,
    (signal) => venue.read().candles(symbol, step, CANDLES, signal),
    VENUE_POLL_MS,
    liveCandles(symbol, step, CANDLES),
  );
  const both = live<readonly Candle[]>(
    () => '',
    (get) =>
      map(answered(get(newest)), (rows) => {
        const now = rows.map(drawn);
        const first = now[0]?.t ?? Infinity;
        get(older);
        // older pages stay joined to the newest one while it moves on; after a longer sleep they no longer meet it
        if (before.length > 0) {
          const last = before[before.length - 1]!.t;
          const between = shown.filter((one) => one.t > last && one.t < first);
          before = (shown[shown.length - 1]?.t ?? last) < first ? [] : [...before, ...between].filter((one) => one.t < first);
        }
        shown = now;
        return [...before, ...now];
      }),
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
export const candles = (market: MarketId, step: Step) => candlesOf(`${market} ${step}`);
