/**
 * The exchange of one browser: the same engine that our service runs, over the same live book and prices, with one account in it. It is loaded only for
 * somebody who isn't signed in, after the page stands.
 */
import { BrowserDesk, BrowserStore, PracticeVenue, type ListedCoin, type RealHistory } from '@intafaced/venue-practice/browser';
import { venueBound } from '@intafaced/contracts/venue-price';
import type { VenueBookRead, VenueMarketState } from '@intafaced/contracts/trade-venue-door';
import { parseAmount } from '../../../shared/money';
import type { Kept } from './keeps';
import { TRADE, VENUE, type Question } from './stays';
import { BUILDER, BUILDER_FEE_BPS, CHAIN_ID, START } from './terms';

/** The owner's two limits, as our service publishes them, in basis points from the price: a market order, and a close or a stop. */
export interface Limits {
  readonly marketSlippageBps: number;
  readonly closeSlippageBps: number;
}
/** What everybody may read of the real market, as this page has it. */
export interface RealMarket {
  /** Every market as the public list has it. Null: it hasn't come. */
  markets(): readonly VenueMarketState[] | null;
  /** Null: they aren't set, or haven't come. Then there is no account to trade with. */
  limits(): Limits | null;
  /** The newest price of a market, and whether it is one of now. */
  price(symbol: string): { readonly mark: string; readonly index: string | null; readonly live: boolean } | null;
  /** The levels nearest to the price, for as long as somebody watches. Null: they can't be read now. */
  watchBook(symbol: string, tell: (book: (VenueBookRead['value'] & { readonly at: number }) | null) => void): () => void;
  watch(onChange: () => void): () => void;
  readonly history: RealHistory;
}
export interface Answered {
  readonly status: number;
  readonly text: string;
}
export interface Exchange {
  answer(question: Question): Promise<Answered>;
  /** What is kept was written by another tab. */
  again(): void;
  stop(): void;
}

const PERP = '-PERP';
const TICK_MS = 1_000;
/** The engine takes a price as silent after a minute. One that stands still is a price too, so it hears it again. */
const PRICES_EVERY_MS = 5_000;
/** A book this old isn't one to fill against. */
const BOOK_LIVES_MS = 15_000;
/** So long an order waits for the first book of a market that nobody had open. */
const READY_MS = 4_000;
/** So long a question waits for the list of markets. Refused at once, a figure that is read once a minute would stay unknown that long. */
const LIST_MS = 14_000;
/** Markets that were asked about last, beside those with a trade or an order in them. */
const ASKED_KEPT = 6;

const coinOf = (symbol: string): string => symbol.slice(0, -PERP.length);
const decimalsOf = (step: string): number => (step.includes('.') ? step.split('.')[1]!.replace(/0+$/, '').length : 0);
/** A market with a name in front belongs to somebody else's list on the real exchange. */
const listOf = (coin: string): string | null => (coin.includes(':') ? coin.split(':')[0]!.toUpperCase() : null);
function listedCoin({ symbol, lotSize, maxLeverage, marginModes }: VenueMarketState): ListedCoin | null {
  if (!symbol.endsWith(PERP) || !maxLeverage) return null;
  const coin = coinOf(symbol);
  return {
    coin,
    dex: listOf(coin),
    szDecimals: decimalsOf(lotSize),
    maxLeverage: Number(maxLeverage),
    onlyIsolated: !marginModes?.includes('cross'),
    marginTiers: [],
  };
}
/** A coin trades at the price and the book of its own future. */
const futureOf = (symbol: string): string => (symbol.endsWith(PERP) ? symbol : `${symbol.split('-')[0]}${PERP}`);

export function openExchange({
  address,
  seal,
  kept,
  real,
  clock = () => new Date(),
}: {
  readonly address: string;
  readonly seal: string;
  readonly kept: Kept;
  readonly real: RealMarket;
  readonly clock?: () => Date;
}): Exchange {
  let states = new Map<string, VenueMarketState>();
  let listFrom: readonly VenueMarketState[] | null = null;
  const known = <T>(value: T | null | undefined) => (value == null ? { known: false as const } : { known: true as const, value });
  const listed = (symbol: string) => {
    const state = states.get(symbol);
    if (!state) return null;
    const price = real.price(symbol);
    const { funding } = state;
    return {
      status: state.status,
      mark: known(price && parseAmount(price.mark)),
      ...(symbol.endsWith(PERP) ? { index: known(price?.index ? parseAmount(price.index) : null) } : {}),
      funding: known(
        funding && {
          rate: parseAmount(funding.rate),
          intervalSeconds: funding.intervalSeconds,
          nextFundingAt: new Date(funding.nextFundingAt),
        },
      ),
    };
  };

  /** What this tab read is what it writes on, until another tab wrote. An answer that comes after that belongs to a book that no longer counts. */
  const openBooks = () => {
    let over = false,
      anew = false;
    const mine = {
      read: () => (anew ? null : kept.read()),
      write(text: string) {
        if (over) throw new Error('another tab wrote this account meanwhile');
        kept.write(text);
      },
    };
    const open = () => new BrowserStore(mine);
    let store: BrowserStore;
    try {
      store = open();
    } catch {
      // What was kept can't be read, or doesn't add up. It is laid aside as it is, and the account begins again: nothing is guessed from it.
      kept.aside();
      anew = true;
      store = open();
    }
    return { store, end: () => void (over = true) };
  };
  const make = (first: Limits) => {
    const { store, end } = openBooks();
    const venue = new PracticeVenue({
      id: 'intafaced-here',
      displayName: 'INTAFACED',
      // Our service names its own exchange so in its public list, and refuses to run it anywhere else. This one opens only where it does.
      appEnv: 'test',
      chainId: CHAIN_ID,
      clock,
      store,
      markets: [...states.values()].flatMap((state) => listedCoin(state) ?? []),
      history: real.history,
      start: parseAmount(START),
      signedBy: (_digest, signature) => Promise.resolve(signature === seal ? address : null),
    });
    const desk = new BrowserDesk({
      venue,
      owner: address,
      seal,
      terms: {
        builder: { address: BUILDER, feeBps: BUILDER_FEE_BPS },
        // As they are now: a page can stay open while the owner changes one.
        get marketSlippageBps() {
          return (real.limits() ?? first).marketSlippageBps;
        },
        get closeSlippageBps() {
          return (real.limits() ?? first).closeSlippageBps;
        },
      },
      clock,
      onGrid: venueBound,
      listed,
      done: store,
    });
    return { venue, desk, end };
  };
  let now: ReturnType<typeof make> | null = null;

  const watched = new Map<string, () => void>();
  const books = new Map<string, number>();
  let asked: string[] = [];
  let held: readonly string[] = [];
  const told = new Map<string, { readonly mark: string; readonly at: number }>();
  const waiting = new Set<() => void>();

  const tellPrice = (symbol: string, at: number) => {
    const price = real.price(symbol);
    if (!now || !price?.live || price.index === null) return;
    const before = told.get(symbol);
    if (before && before.mark === price.mark && at - before.at < PRICES_EVERY_MS) return;
    told.set(symbol, { mark: price.mark, at });
    now.venue.onPrices({
      coin: coinOf(symbol),
      mark: price.mark,
      oracle: price.index,
      funding: states.get(symbol)?.funding?.rate ?? null,
      dayOpen: null,
      openInterest: null,
      dayBaseVolume: null,
      dayVolume: null,
    });
  };
  const watchBook = (symbol: string) =>
    real.watchBook(symbol, (book) => {
      if (!now) return;
      if (book === null) {
        books.delete(symbol);
        now.venue.onAway([coinOf(symbol)], 'its book can’t be read now');
      } else {
        books.set(symbol, book.at);
        const levels = (side: typeof book.bids) => side.map(({ price, amount }) => ({ px: price, sz: amount }));
        now.venue.onBook({ coin: coinOf(symbol), timeMs: book.at, bids: levels(book.bids), asks: levels(book.asks) });
        tellPrice(symbol, clock().getTime());
      }
      for (const go of Array.from(waiting)) go();
    });
  const follow = () => {
    const wanted = new Set([...held, ...asked]);
    for (const [symbol, stop] of watched) {
      if (wanted.has(symbol)) continue;
      stop();
      watched.delete(symbol);
      books.delete(symbol);
      told.delete(symbol);
    }
    // Set first: the book may be here at once, and what it tells asks again.
    for (const symbol of wanted)
      if (!watched.has(symbol) && states.has(symbol)) {
        watched.set(symbol, () => undefined);
        watched.set(symbol, watchBook(symbol));
      }
  };
  /** Where this account has a trade or an order: those markets are followed for as long as it does, whatever is on the screen. */
  const holds = () => {
    if (!now) return;
    const next = now.venue.held();
    if (next.length === held.length && next.every((symbol) => held.includes(symbol))) return;
    held = next;
    follow();
  };
  const list = () => {
    const markets = real.markets();
    if (!markets || markets === listFrom) return;
    listFrom = markets;
    states = new Map(markets.map((state) => [state.symbol, state]));
    now?.venue.list(markets.flatMap((state) => listedCoin(state) ?? []));
  };
  const start = () => {
    list();
    const limits = real.limits();
    if (now || listFrom === null || !limits) return;
    now = make(limits);
    holds();
    for (const go of Array.from(listWaits)) go();
  };
  const listWaits = new Set<() => void>();
  const listComes = (): Promise<void> =>
    new Promise((done) => {
      const go = () => {
        listWaits.delete(go);
        clearTimeout(late);
        done();
      };
      const late = setTimeout(go, LIST_MS);
      listWaits.add(go);
    });
  /** Another tab wrote it: the account is read again, and its trades are followed again. */
  const again = () => {
    if (!now) return;
    for (const stop of watched.values()) stop();
    watched.clear();
    books.clear();
    told.clear();
    held = [];
    now.end();
    now = null;
    start();
  };
  const ready = async (symbols: readonly string[]) => {
    const wanted = [...new Set(symbols.map(futureOf))].filter((symbol) => states.has(symbol));
    if (wanted.length === 0) return;
    asked = [...wanted, ...asked.filter((one) => !wanted.includes(one))].slice(0, Math.max(ASKED_KEPT, wanted.length));
    follow();
    const at = clock().getTime();
    for (const symbol of wanted) tellPrice(symbol, at);
    const fresh = () => wanted.every((symbol) => clock().getTime() - (books.get(symbol) ?? 0) < BOOK_LIVES_MS);
    if (fresh()) return;
    await new Promise<void>((done) => {
      const go = () => {
        if (!fresh()) return;
        waiting.delete(go);
        clearTimeout(late);
        done();
      };
      // Later than that the engine says itself that this market has no price now.
      const late = setTimeout(() => {
        waiting.delete(go);
        done();
      }, READY_MS);
      waiting.add(go);
    });
  };

  const stops = [
    real.watch(() => {
      start();
      const at = clock().getTime();
      for (const symbol of watched.keys()) tellPrice(symbol, at);
    }),
  ];
  const timer = setInterval(() => {
    if (!now) return;
    const at = clock().getTime();
    for (const symbol of watched.keys()) tellPrice(symbol, at);
    now.venue.tick();
    holds();
  }, TICK_MS);
  const stop = () => {
    clearInterval(timer);
    for (const end of [...stops, ...watched.values()]) end();
    watched.clear();
    now?.end();
    now = null;
    for (const go of Array.from(listWaits)) go();
  };
  try {
    start();
  } catch (error) {
    // Nothing of an engine that didn't start goes on listening: whoever asks next begins a new one.
    stop();
    throw error;
  }

  const refused = (status: number, code: string, message: string, trpc: boolean): Answered => ({
    status,
    text: JSON.stringify(
      trpc
        ? { error: { message, data: { code: 'BAD_REQUEST', httpStatus: status, intafacedCode: code } } }
        : { code: 'BadRequest', message, intafacedCode: code, sent: false },
    ),
  });

  return {
    again,
    async answer({ method, url, body }: Question): Promise<Answered> {
      const at = new URL(url, 'http://here');
      const query = Object.fromEntries(at.searchParams);
      const trpc = at.pathname.startsWith(TRADE);
      if (!now) await listComes();
      if (!now) return refused(503, 'trade.venue.venue_down', 'The list of markets hasn’t come yet.', trpc);
      const writes = method !== 'GET';
      if (writes && !kept.acts()) await kept.take();
      if (trpc) {
        const input = writes ? body : (query.input ?? null);
        const said = (input === null ? {} : (JSON.parse(input) as Record<string, unknown> | null)) ?? {};
        try {
          const data = await now.desk.record(decodeURIComponent(at.pathname.slice(TRADE.length)), said);
          return { status: 200, text: JSON.stringify({ result: { data } }) };
        } catch (error) {
          return refused(400, 'trade.venue.not_offered', error instanceof Error ? error.message : String(error), true);
        }
      }
      const path = at.pathname.slice(VENUE.length);
      if (NEEDS_A_BOOK.has(path)) await ready(symbolsIn(query.symbol, body));
      if (!now) return refused(503, 'trade.venue.venue_down', 'This account is being read again.', false);
      const answer = await now.desk.ask({ method, path, query, body });
      if (writes) holds();
      return answer;
    },
    stop,
  };
}

const NEEDS_A_BOOK: ReadonlySet<string> = new Set([
  '/best-prices',
  '/preview',
  '/prepare',
  '/protections',
  '/protections/move',
  '/leverage',
  '/leverage-change',
  '/isolated-margin',
  '/liquidation',
]);
/** The markets a question is about, wherever in it they are named. */
function symbolsIn(symbol: string | undefined, body: string | null): readonly string[] {
  const named = body === null ? [] : [...body.matchAll(/"symbol":"([^"]{1,64})"/g)].map(([, one]) => one!);
  return symbol ? [symbol, ...named] : named;
}
