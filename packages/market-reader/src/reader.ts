import { add, compare, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  amt,
  arr,
  fastAssetCtxsMessage,
  int,
  l2Changed,
  l2Message,
  messageOf,
  obj,
  str,
  type Json,
  type L2Book,
  type L2Message,
} from '@intafaced/venue-hyperliquid/public-wire';
import {
  coinOf,
  dexOf,
  intervalMsOf,
  openStream,
  PING,
  platformFetch,
  platformSocket,
  streamMessage,
  type ReaderFetch,
  type ReaderSocket,
  type Subscription,
} from './door.js';
import { Candles, type CandleAsk, type CandlesSoFar, type CandleWindow } from './candles.js';
import { CANDLES_PER_READ, FUNDINGS_PER_READ, InfoLine, type LineReport } from './info.js';
import { listOf, pricesOf, type MarketList } from './listing.js';
import { MinuteBudget } from './pace.js';
import { SeriesCache } from './series.js';
import { NewTrades, tradeOf } from './trades.js';
import {
  MarketReaderError,
  type BookFigures,
  type KeptCandles,
  type MarketReaderEvents,
  type ReadTurn,
  type RealBook,
  type RealCandle,
  type RealFunding,
  type RealMarket,
  type RealPrices,
  type TradeListener,
} from './types.js';

const TICK_MS = 1_000;
/** A look at what rests far from the price: everybody who looks at one market shares one read. */
const WIDE_BOOK_MS = 5_000;
const PING_MS = 4_000;
const OPEN_MS = 20_000;
const SILENT_MS = 10_000;
const STILL_MS = 15_000;
/** External: a list's prices come every 20 seconds. */
const PRICES_STALE_MS = 50_000;
/** External: the quick prices come about once a second, for all markets together, and name what changed. */
const QUICK_STILL_MS = 10_000;
/** So long a list may come without fitting its names while every market's mark comes by name. The exchange's two lists differed for two minutes (28 Dec 2026). */
const MISFIT_MOST_MS = 600_000;
const LATE_TICK_MS = 5_000;
const HEALTHY_MS = 60_000;
const RETRY_MS = 1_000;
const RETRY_MAX_MS = 30_000;
/** No book is remembered as newer than this from now, so that a single wrong time never closes a market for good. */
const CLOCKS_APART_MS = 60_000;
const LISTING_MS = 300_000;
const LISTING_AGAIN_MS = 10_000;
const MARKETS_FRESH_MS = 60_000;
const WHOLE_BOOK_MS = 10_000;
const QUIET_BOOK_MS = 60_000;
const QUIET_BOOKS_PER_TICK = 5;
const RENEW_MAX_MS = 60_000;
const WARN_AGAIN_MS = 600_000;
/** External: one address may hold 1,000 subscriptions and send 2,000 messages a minute. */
const MOST_SUBSCRIPTIONS = 900;
/** External: one market's own prices come every second, so the busiest markets ask for them beside their list's. */
const MOST_OWN_PRICES = 150;
const OWN_PRICES_MS = 5_000;
/** A price that has not changed is told again this often, so a quiet market is never taken for one whose prices stopped. */
const SAME_PRICES_AGAIN_MS = 15_000;
const SENDS_PER_MINUTE = 1_200;
/**
 * External: the exchange takes in one message of a connection after another, about 65 a second (measured 27 Dec 2026). When all of a start went out at
 * once, a book somebody asked for a moment later came behind all of them, up to 7.6 seconds late. With no more than this unanswered it comes after half
 * a second, and the last of the start is there as soon as before.
 */
const MOST_UNANSWERED = 25;
/** One that is not answered by then no longer counts among them, whatever became of the others. */
const ANSWERS_MS = 1_000;
/** One full `assetCtxs` cycle plus margin before anchoring `dayBaseVolume` after a `trades` confirmation, so pre-ack volume never false-triggers. */
const TRADE_STALL_WARMUP_MS = 25_000;
/** Grace period after unexplained `dayBaseVolume` growth so delayed trade bursts settle without unnecessary resubscribe. */
const TRADE_STALL_GRACE_MS = 30_000;
const TRADE_STALL_MAX_BACKOFF_MS = 300_000;
const TRADE_STALLS_PER_TICK = 5;
const MOST_FUNDING_PAGES = 20;
const FUNDING_SETTLE_MS = 60_000;
const HOUR_MS = 3_600_000;

export interface MarketReaderOptions {
  readonly events: MarketReaderEvents;
  /** The market lists beside the exchange's own, such as 'xyz'. */
  readonly dexs?: readonly string[];
  readonly clock?: () => number;
  readonly connect?: (url: string) => ReaderSocket;
  readonly fetch?: ReaderFetch;
  readonly warn?: (message: string) => void;
  /** Where closed candles outlive a restart. */
  readonly kept?: KeptCandles | null;
  /** Somebody who writes down every trade, also those nobody is told of because their market has no real price right then. */
  readonly tape?: TradeListener | null;
  /** Offline synthetic test markets only: bypasses the exchange's per-minute read-weight throttle. */
  readonly unpaced?: boolean;
}

export interface MarketReaderStatus {
  readonly lastHeardMs: number | null;
  readonly coins: number;
  readonly away: readonly string[];
  readonly subscriptions: number;
  /** How many order books of them are read. */
  readonly books: number;
  readonly messages: number;
  readonly restarts: number;
}

interface Coin {
  readonly name: string;
  readonly dex: string;
  /** Its place in its list's prices; null while the exchange doesn't list it. */
  place: number | null;
  book: L2Book | null;
  /** The last book the consumer heard, and what of it was said. */
  told: { readonly book: L2Book; readonly sides: readonly [ToldSide, ToldSide] } | null;
  prices: RealPrices | null;
  /** When its own prices last came, beside its list's. */
  ownPricesMs: number;
  /** When the consumer last heard its prices. */
  toldPricesMs: number;
  /** The consumer knows that this coin has no real price. */
  toldAway: boolean;
  readonly trades: NewTrades;
  /** When `trades:<coin>` was last confirmed on the current link; NEVER while unconfirmed. */
  tradesConfirmedMs: number;
  /** Exchange `dayBaseVolume` anchored after confirmation to detect silent post-ack trade stalls. */
  tradesBaseVol: Amount | null;
  /** Cumulative base volume of live trades heard on `trades:<coin>` not yet accounted for by `tradesBaseVol`. */
  tradesHeardVol: Amount;
  /** When unexplained exchange `dayBaseVolume` growth was first observed while `trades:<coin>` stayed silent. */
  tradesStallSinceMs: number;
  /** Consecutive silent-stall recoveries on `trades:<coin>` without hearing a live trade (drives backoff). */
  tradesStalls: number;
  /** When to ask for the whole book again. */
  renewAtMs: number;
  /** The whole book was asked for and has not come yet. */
  awaitsWhole: boolean;
  /** When its book was last asked for from the start. */
  askedMs: number;
  /** Its book is on the way because somebody needs it now. Its prices never stopped, so its trades are passed on meanwhile. */
  opens: boolean;
  /** The exchange's own time of the newest book, also over a cut: an older one is never passed on. */
  newestMs: number;
  /** The time of that book as it says itself, however far ahead. */
  saysMs: number | null;
  renewals: number;
  wholeAtMs: number;
}

interface Listing {
  readonly atMs: number;
  readonly lists: ReadonlyMap<string, MarketList>;
}

interface Message {
  readonly method: 'subscribe' | 'unsubscribe';
  readonly wanted: Subscription;
  /** The later one has the higher number. */
  readonly no: number;
}

interface Link {
  readonly socket: ReaderSocket;
  readonly startedMs: number;
  open: boolean;
  heardMs: number;
  movedMs: number;
  pingedMs: number;
  /** Messages the exchange has not answered yet, the oldest first: it answers them in turn. */
  sent: { readonly message: Message; readonly atMs: number }[];
  /** What it was asked for and never answered, so it may have refused it: how often, and when to ask again. A book keeps its own time for that. */
  readonly unanswered: Map<string, { readonly times: number; readonly againAtMs: number }>;
  /**
   * The books it was told to stop, each with the number of the last such message, until it has confirmed the request after that. What comes before is
   * still the old one.
   */
  readonly ending: Map<string, number>;
  fastPricesBroken: boolean;
  /** When each list last came and could be used. */
  readonly pricesMs: Map<string, number>;
  /** When each list last came with another number of markets than there are names. */
  readonly misfitMs: Map<string, number>;
  /** When the quick prices last came, and the last they said of each market. */
  quickMs: number;
  readonly quick: Map<string, QuickPrices>;
  /** What a market's list or its own prices last brought, also while it is away for its book. */
  readonly figures: Map<string, RealPrices>;
}

interface QuickPrices {
  readonly mark: string | null;
  readonly oracle: string | null;
}

const NEVER = Number.POSITIVE_INFINITY;
/** A quick price that can be used. It is left out while it doesn't change. */
function quickPrice(raw: Json | undefined): string | null {
  if (typeof raw !== 'string') return null;
  try {
    return amt(raw, 'quick price') > ZERO ? raw : null;
  } catch {
    return null;
  }
}
const dexOfCoin = (coin: string): string => (coin.includes(':') ? coin.slice(0, coin.indexOf(':')) : '');
const keyOf = (wanted: Subscription): string =>
  wanted.type === 'fastAssetCtxs' ? 'fastAssetCtxs' : `${wanted.type}:${wanted.type === 'assetCtxs' ? wanted.dex : wanted.coin}`;
const PRICE_FIGURES = [
  'mark',
  'oracle',
  'dayOpen',
  'funding',
  'openInterest',
  'dayBaseVolume',
  'dayVolume',
] as const satisfies readonly (keyof RealPrices)[];
const samePrices = (a: RealPrices, b: RealPrices): boolean => PRICE_FIGURES.every((key) => a[key] === b[key]);
/** `l2Changed` hands on what a change left alone, so most of a book is the same without reading it. */
const sameLevels = (a: L2Book, b: L2Book): boolean =>
  ([0, 1] as const).every((side) => {
    const [was, is] = [a.sides[side], b.sides[side]];
    return (
      was === is ||
      (was.length === is.length && was.every((level, at) => level === is[at] || (level.px === is[at]?.px && level.sz === is[at]?.sz)))
    );
  });

type ToldSide = RealBook['bids'];

/** A side as the consumer hears it. A level that stayed in the book is not copied again. */
function toldSide(levels: L2Book['sides'][0], was: L2Book['sides'][0] | undefined, told: ToldSide | undefined): ToldSide {
  if (was === undefined || told === undefined) return levels.map(({ px, sz }) => ({ px, sz }));
  if (levels === was) return told;
  let from = 0;
  return levels.map((level) => {
    const at = was.indexOf(level, from);
    const known = at < 0 ? undefined : told[at];
    if (known === undefined) return { px: level.px, sz: level.sz };
    from = at + 1;
    return known;
  });
}

/** What the exchange said when it closed the line, and how long the line stood: without it nobody can tell its end from a fault of ours. */
function closedBecause(event: { readonly code: number; readonly reason: string } | undefined, stoodMs: number): string {
  const said = event?.reason ? ` ${JSON.stringify(event.reason.slice(0, 80))}` : '';
  return `the stream closed after ${Math.round(stoodMs / 1000)} s${event ? ` (${event.code}${said})` : ''}`;
}

function problemOf(book: L2Book): string | null {
  const [bid, ask] = [book.sides[0][0], book.sides[1][0]];
  if (bid === undefined || ask === undefined) return 'one side of its book is empty';
  return bid.price >= ask.price ? 'its best bid is not below its best ask' : null;
}

/** Reads the real exchange's public prices. It can't sign, order or name an account: `door.ts` holds all it may ask. */
export class MarketReader {
  private readonly events: MarketReaderEvents;
  private readonly dexs: readonly string[];
  private readonly clock: () => number;
  private readonly connect: (url: string) => ReaderSocket;
  private readonly log: (message: string) => void;
  private readonly info: InfoLine;
  private readonly sends: MinuteBudget;
  private readonly charts: Candles;
  private readonly tape: TradeListener | null;
  private readonly fundingRows: SeriesCache<RealFunding>;
  private readonly wideBooks = new Map<string, { readonly atMs: number; readonly read: Promise<RealBook> }>();
  private readonly coins = new Map<string, Coin>();
  private readonly asked = new Map<string, Subscription>();
  /** What waits to be sent: the lists of prices and the books go before the rest. */
  private lastNo = 0;
  private readonly queues: Readonly<Record<'first' | 'rest', Message[]>> = { first: [], rest: [] };
  private readonly warnedMs = new Map<string, number>();
  private mostTraded: readonly string[] = [];
  /** The coins whose order book is read. Null: of every coin. */
  private booked: ReadonlySet<string> | null = null;
  private listing: Listing | null = null;
  private listingStale = false;
  private listingTriedMs = Number.NEGATIVE_INFINITY;
  private listingInFlight: Promise<Listing> | null = null;
  private link: Link | null = null;
  private starting = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private tickedMs = 0;
  private tickWasLate = false;
  private attempts = 0;
  private lastHeardMs: number | null = null;
  private messages = 0;
  private restarts = 0;
  private closed = false;

  constructor(options: MarketReaderOptions) {
    this.events = options.events;
    this.dexs = [...new Set((options.dexs ?? []).map(dexOf))];
    this.clock = options.clock ?? Date.now;
    this.connect = options.connect ?? platformSocket;
    this.log = options.warn ?? ((message) => process.stderr.write(`${message}\n`));
    this.info = new InfoLine(options.fetch ?? platformFetch, this.clock, options.unpaced ?? false);
    this.info.expectPeople();
    this.sends = new MinuteBudget(this.clock);
    this.charts = new Candles(
      {
        ask: (want, turn, signal) => {
          const asked = this.info.ask({ type: 'candleSnapshot', ...want }, turn, signal);
          return { ...asked, answer: asked.answer.then((rows) => this.rowsOf('candles', rows, candleOf)) };
        },
        waitMs: () => this.info.waitMs(),
      },
      this.clock,
      options.kept ?? null,
    );
    this.tape = options.tape ?? null;
    this.fundingRows = new SeriesCache((row) => row.timeMs, this.clock);
  }

  /** Every listed market with open interest, from the exchange's own list and the lists asked for. */
  async markets(): Promise<readonly RealMarket[]> {
    this.mustBeOpen();
    const known = this.listing;
    const listing = known !== null && !this.listingStale && this.clock() - known.atMs < MARKETS_FRESH_MS ? known : await this.readListing();
    return [...listing.lists.values()].flatMap((list) => list.markets);
  }

  /** The whole list of coins to follow: a coin that is no longer in it is dropped. */
  watch(coins: readonly string[]): void {
    this.mustBeOpen();
    const wanted = new Set(coins.map(coinOf));
    for (const coin of this.coins.values()) if (!wanted.has(coin.name)) this.forget(coin);
    for (const name of wanted) {
      if (this.coins.has(name)) continue;
      this.coins.set(name, {
        name,
        dex: dexOfCoin(name),
        place: null,
        book: null,
        told: null,
        prices: null,
        ownPricesMs: Number.NEGATIVE_INFINITY,
        toldPricesMs: Number.NEGATIVE_INFINITY,
        toldAway: false,
        trades: new NewTrades(),
        tradesConfirmedMs: NEVER,
        tradesBaseVol: null,
        tradesHeardVol: ZERO,
        tradesStallSinceMs: NEVER,
        tradesStalls: 0,
        renewAtMs: NEVER,
        awaitsWhole: false,
        askedMs: Number.NEGATIVE_INFINITY,
        opens: false,
        newestMs: Number.NEGATIVE_INFINITY,
        saysMs: null,
        renewals: 0,
        wholeAtMs: this.clock(),
      });
    }
    if (this.coins.size === 0) {
      this.stop();
      return;
    }
    if (this.ticker === null) {
      this.tickedMs = this.clock();
      this.ticker = setInterval(() => this.safely('tick', () => this.tick()), TICK_MS);
      this.ticker.unref?.();
    }
    if (this.link !== null) this.place();
    else if (this.retryTimer === null) void this.start();
  }

  /**
   * The whole list of coins whose order book somebody needs: it is what comes most often, and nobody misses the others. Every coin that is watched
   * keeps its prices and its trades. Without this the book of each of them is read.
   */
  followBooks(coins: readonly string[]): void {
    if (this.closed) return;
    this.booked = new Set(coins.map(coinOf));
    if (this.link !== null) this.place();
  }

  private hasBook(coin: Coin): boolean {
    return this.booked === null || this.booked.has(coin.name);
  }

  /** Oldest first. Everybody who opens the same chart shares it, and closed bars are read only once. */
  async candles(q: CandleWindow & { readonly turn?: ReadTurn; readonly signal?: AbortSignal }): Promise<readonly RealCandle[]> {
    return this.charts.rows(this.askOf(q));
  }

  /**
   * The same, but what is held after at most `patienceMs` is enough, and `wholeToMs` says until when nothing is missing from it.
   * What misses no more than the last `goodForMs` comes at once.
   */
  async candlesSoFar({
    patienceMs = 0,
    goodForMs = 0,
    ...q
  }: CandleWindow & {
    readonly turn?: ReadTurn;
    readonly patienceMs?: number;
    readonly goodForMs?: number;
    readonly signal?: AbortSignal;
  }): Promise<CandlesSoFar> {
    return this.charts.soFar(this.askOf(q), patienceMs, goodForMs);
  }

  private askOf({
    interval,
    startMs,
    endMs,
    turn = 'person',
    signal,
    ...q
  }: CandleWindow & { readonly turn?: ReadTurn; readonly signal?: AbortSignal }): CandleAsk {
    this.mustBeOpen();
    const coin = coinOf(q.coin);
    intervalMsOf(interval);
    checkWindow(startMs, endMs);
    return { coin, interval, startMs, endMs, turn, ...(signal ? { signal } : {}) };
  }

  /** The book joined in wide steps. `onBook` has the one that counts, and only what a large market order needs behind it is taken from here. */
  async wideBook(q: { readonly coin: string; readonly figures: BookFigures }): Promise<RealBook> {
    this.mustBeOpen();
    const coin = coinOf(q.coin);
    const now = this.clock();
    for (const [key, one] of this.wideBooks) if (now - one.atMs >= WIDE_BOOK_MS) this.wideBooks.delete(key);
    const key = `${coin} ${q.figures}`;
    const known = this.wideBooks.get(key);
    if (known) return known.read;
    const read = this.info.ask({ type: 'l2Book', coin, figures: q.figures }, 'person').answer.then((answer): RealBook => {
      const message = l2Message({ s: answer });
      if (!('whole' in message) || message.whole.coin !== coin) throw new MarketReaderError('down', `${coin}: another market's book came`);
      const { timeMs, sides } = message.whole;
      const side = (at: 0 | 1) => sides[at].map(({ px, sz }) => ({ px, sz }));
      return { coin, timeMs, bids: side(0), asks: side(1) };
    });
    this.wideBooks.set(key, { atMs: now, read });
    // One that failed is asked again at once.
    read.catch(() => this.wideBooks.get(key)?.read === read && this.wideBooks.delete(key));
    return read;
  }

  /** Oldest first. */
  async fundingHistory(q: {
    readonly coin: string;
    readonly startMs: number;
    readonly endMs?: number;
    readonly turn?: ReadTurn;
    readonly signal?: AbortSignal;
  }): Promise<readonly RealFunding[]> {
    this.mustBeOpen();
    const coin = coinOf(q.coin);
    const { startMs, turn = 'person', signal } = q;
    const endMs = q.endMs ?? this.clock();
    checkWindow(startMs, endMs);
    return this.fundingRows.rows({
      key: coin,
      startMs,
      endMs,
      settleMs: FUNDING_SETTLE_MS,
      everyMs: HOUR_MS,
      read: async (fromMs, toMs) => {
        const rows: RealFunding[] = [];
        let next = fromMs;
        for (let page = 0; page < MOST_FUNDING_PAGES && next <= toMs; page += 1) {
          if (signal?.aborted) throw new MarketReaderError('aborted', 'the read was cancelled');
          const answer = await this.info.ask({ type: 'fundingHistory', coin, startMs: next, endMs: toMs }, turn, signal).answer;
          const more = this.rowsOf('funding rates', answer, fundingOf);
          rows.push(...more);
          const last = more.at(-1);
          if (last === undefined || more.length < FUNDINGS_PER_READ) return rows;
          next = last.timeMs + 1;
        }
        if (next <= toMs) throw new MarketReaderError('refused', 'the funding history asked for is too long for one read');
        return rows;
      },
    });
  }

  /**
   * One stretch of the past, for a reader of ours that keeps it on its own disk. Somebody waits for it, a minute or more, so it has the turn of
   * a trader's months (`follow`): behind everything a person looks at, and not behind what nobody waits for, which after a start is hundreds
   * of charts. None of it stays in memory here: 5,000 bars are more than a whole market holds. `first` is for a strategy that has to decide now
   * with money at stake: one small question for each market when a candle closes.
   */
  async pastCandles(
    q: CandleWindow & { readonly signal?: AbortSignal; readonly turn?: 'first' | 'later' | 'follow' },
  ): Promise<readonly RealCandle[]> {
    this.mustBeOpen();
    const { interval, startMs, endMs, signal, turn = 'follow' } = q;
    const coin = coinOf(q.coin);
    checkWindow(startMs, endMs);
    if (endMs - startMs >= CANDLES_PER_READ * intervalMsOf(interval))
      throw new MarketReaderError('refused', `one read brings at most ${CANDLES_PER_READ} candles`);
    const { answer } = this.info.ask({ type: 'candleSnapshot', coin, interval, startMs, endMs }, turn, signal);
    return this.rowsOf('candles', await answer, candleOf);
  }

  /** The same for hourly funding rates: one page. A full one may have more behind it. */
  async pastFunding(q: {
    readonly coin: string;
    readonly startMs: number;
    readonly endMs: number;
    readonly signal?: AbortSignal;
  }): Promise<{ readonly rows: readonly RealFunding[]; readonly isFull: boolean }> {
    this.mustBeOpen();
    const { startMs, endMs, signal } = q;
    const coin = coinOf(q.coin);
    checkWindow(startMs, endMs);
    const { answer } = this.info.ask({ type: 'fundingHistory', coin, startMs, endMs }, 'follow', signal);
    const rows = this.rowsOf('funding rates', await answer, fundingOf);
    return { rows, isFull: rows.length >= FUNDINGS_PER_READ };
  }

  /** What borrowed dollars cost there a year right now, as a part of one. */
  async loanRate(signal?: AbortSignal): Promise<string> {
    this.mustBeOpen();
    const { answer } = this.info.ask({ type: 'borrowLendReserveState' }, 'owed', signal);
    const rate = str(obj(await answer, 'loan rate').borrowYearlyRate, 'loan rate');
    const yearly = amt(rate, 'loan rate');
    if (yearly < ZERO || compare(yearly, MOST_LOAN_RATE) > 0)
      throw new MarketReaderError('down', `no rate a loan has there: ${rate.slice(0, 40)}`);
    return rate;
  }

  status(): MarketReaderStatus {
    return {
      lastHeardMs: this.lastHeardMs,
      coins: this.coins.size,
      away: [...this.coins.values()]
        .filter((coin) => (coin.book === null && this.hasBook(coin)) || coin.prices === null)
        .map((coin) => coin.name),
      subscriptions: this.asked.size,
      books: [...this.asked.values()].filter(({ type }) => type === 'l2').length,
      messages: this.messages,
      restarts: this.restarts,
    };
  }

  /** What was asked at the exchange since this was last called. */
  line(): LineReport {
    return this.info.report();
  }

  /** The reader of public accounts asks at the same internet address, so what it asks waits in this line and is counted here. */
  room(weight: number, turn: ReadTurn, signal?: AbortSignal): Promise<((unused: number) => void) | undefined> {
    return this.info.room(weight, turn, signal);
  }

  held(ms: number): void {
    this.info.held(ms);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.stop();
    this.lose([...this.coins.values()], 'the reader is closed');
    this.charts.save();
    this.info.close();
    this.coins.clear();
  }

  private mustBeOpen(): void {
    if (this.closed) throw new MarketReaderError('closed', 'the reader is closed');
  }

  private rowsOf<Row extends object>(what: string, answer: Json, read: (raw: Json) => Row): Row[] {
    try {
      const timeOf = (row: Row) => ('openMs' in row ? Number(row.openMs) : 'timeMs' in row ? Number(row.timeMs) : 0);
      return arr(answer, what)
        .map(read)
        .sort((a, b) => timeOf(a) - timeOf(b));
    } catch (error) {
      throw new MarketReaderError('down', `the ${what} can't be read: ${messageOf(error)}`);
    }
  }

  private readListing(): Promise<Listing> {
    this.listingInFlight ??= this.askListing()
      .then((listing) => {
        this.listing = listing;
        this.listingStale = false;
        return listing;
      })
      .finally(() => {
        this.listingInFlight = null;
      });
    return this.listingInFlight;
  }

  private async askListing(): Promise<Listing> {
    this.listingTriedMs = this.clock();
    const warn = (message: string) => this.warnOnce(message, message);
    const lists = new Map<string, MarketList>();
    const read = async (dex: RealMarket['dex']) => {
      const name = dex?.name ?? '';
      const answer = await this.info.ask({ type: 'metaAndAssetCtxs', dex: name }, 'first').answer;
      try {
        return listOf(answer, dex, warn);
      } catch (error) {
        throw new MarketReaderError('down', `the list of markets can't be read: ${messageOf(error)}`);
      }
    };
    lists.set('', await read(null));
    if (this.dexs.length === 0) return { atMs: this.clock(), lists };
    let named: Json[] = [];
    try {
      named = arr(await this.info.ask({ type: 'perpDexs' }, 'first').answer, 'perpDexs');
    } catch (error) {
      warn(`market reader: the names of the market lists can't be read: ${messageOf(error)}`);
    }
    for (const name of this.dexs) {
      try {
        const entry = named.map((raw) => (raw === null ? null : obj(raw, 'perpDexs[]'))).find((dex) => dex?.name === name);
        const fullName = typeof entry?.fullName === 'string' && entry.fullName !== '' ? entry.fullName : name;
        lists.set(name, await read({ name, fullName }));
      } catch (error) {
        const kept = this.listing?.lists.get(name);
        if (kept) lists.set(name, kept);
        warn(`market reader: the market list ${name} is ${kept ? 'kept as last read' : 'left out'}: ${messageOf(error)}`);
      }
    }
    return { atMs: this.clock(), lists };
  }

  /** Reads the list again beside the open stream. */
  private refreshListing(): void {
    if (this.listingInFlight !== null || this.clock() - this.listingTriedMs < LISTING_AGAIN_MS) return;
    this.readListing().then(
      () => this.safely('list', () => this.place()),
      (error: unknown) => this.warnOnce('list', `market reader: the list of markets is kept as last read: ${messageOf(error)}`),
    );
  }

  private async start(): Promise<void> {
    if (this.starting || this.link !== null || this.closed) return;
    this.starting = true;
    try {
      const { listing } = this;
      if (listing === null || this.listingStale || this.clock() - listing.atMs >= LISTING_MS) await this.readListing();
    } catch (error) {
      this.starting = false;
      this.fail(`the list of markets can't be read: ${messageOf(error)}`);
      return;
    }
    this.starting = false;
    if (this.closed || this.coins.size === 0 || this.link !== null) return;
    let socket: ReaderSocket;
    try {
      socket = openStream(this.connect);
    } catch (error) {
      this.fail(`the stream can't open: ${messageOf(error)}`);
      return;
    }
    const now = this.clock();
    const link: Link = {
      socket,
      startedMs: now,
      open: false,
      heardMs: now,
      movedMs: now,
      pingedMs: now,
      sent: [],
      unanswered: new Map(),
      ending: new Map(),
      fastPricesBroken: false,
      pricesMs: new Map(),
      misfitMs: new Map(),
      quickMs: Number.NEGATIVE_INFINITY,
      quick: new Map(),
      figures: new Map(),
    };
    this.link = link;
    const ours = (what: string, run: () => void) => () => {
      if (this.link === link) this.safely(what, run);
    };
    socket.onopen = ours('open', () => {
      link.open = true;
      link.heardMs = link.movedMs = this.clock();
      this.place();
    });
    socket.onmessage = (event) => ours('message', () => this.onMessage(link, event.data))();
    socket.onclose = (event) => ours('close', () => this.fail(closedBecause(event, this.clock() - link.startedMs)))();
    socket.onerror = ours('error', () => this.fail('the stream had an error'));
  }

  /** Runs what a socket or a timer started: whatever goes wrong there takes the prices away and never the process. */
  private safely(what: string, run: () => void): void {
    try {
      run();
    } catch (error) {
      this.warnOnce(what, `market reader: ${what} failed: ${messageOf(error)}`);
      this.fail(`the reader failed: ${messageOf(error)}`);
    }
  }

  private warnOnce(key: string, message: string): void {
    const now = this.clock();
    if (now - (this.warnedMs.get(key) ?? Number.NEGATIVE_INFINITY) < WARN_AGAIN_MS) return;
    if (this.warnedMs.size > 5_000) this.warnedMs.clear();
    this.warnedMs.set(key, now);
    try {
      this.log(message);
    } catch {}
  }

  /** From when on every trade of a market is heard, or null. `silently`: they stopped some time ago, and nobody noticed when. */
  private hears(coin: string, sinceMs: number | null, silently = false): void {
    this.charts.hears(coin, sinceMs);
    const { tape } = this;
    if (!tape) return;
    // A line can also end while trades are already known to be missing.
    const stalled = silently || (this.coins.get(coin)?.tradesStallSinceMs ?? NEVER) !== NEVER;
    this.tell('tape', () => (sinceMs === null ? tape.onLost(coin, stalled) : tape.onHears(coin, sinceMs)));
  }

  private tell(what: string, run: () => void): void {
    try {
      run();
    } catch (error) {
      this.warnOnce(`consumer ${what}`, `market reader: the consumer's ${what} failed: ${messageOf(error)}`);
    }
  }

  private dropLink(): void {
    const link = this.link;
    this.link = null;
    this.queues.first.length = this.queues.rest.length = 0;
    for (const wanted of this.asked.values()) if (wanted.type === 'trades') this.hears(wanted.coin, null);
    this.asked.clear();
    for (const coin of this.coins.values()) this.resetTradeWatch(coin, true);
    if (link === null) return;
    link.socket.onopen = link.socket.onmessage = link.socket.onclose = null;
    link.socket.onerror = () => {};
    try {
      link.socket.close();
    } catch {}
  }

  private stop(): void {
    this.dropLink();
    if (this.ticker !== null) clearInterval(this.ticker);
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.ticker = null;
    this.retryTimer = null;
    this.attempts = 0;
  }

  /** Everything is away, and the stream starts again after a growing wait. */
  private fail(why: string): void {
    if (this.closed) return;
    this.dropLink();
    this.lose([...this.coins.values()], why);
    if (this.coins.size === 0 || this.retryTimer !== null) return;
    this.restarts += 1;
    this.attempts += 1;
    const most = Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** (this.attempts - 1));
    this.warnOnce('stream', `market reader: ${why}; it starts again`);
    this.retryTimer = setTimeout(
      () => {
        this.retryTimer = null;
        void this.start();
      },
      Math.max(RETRY_MS, most / 2 + (Math.random() * most) / 2),
    );
    this.retryTimer.unref?.();
  }

  private lose(coins: readonly Coin[], why: string): void {
    const lost = coins.filter((coin) => {
      coin.book = null;
      coin.told = null;
      coin.prices = null;
      coin.ownPricesMs = Number.NEGATIVE_INFINITY;
      coin.renewAtMs = NEVER;
      coin.opens = false;
      const news = !coin.toldAway;
      coin.toldAway = true;
      return news;
    });
    if (lost.length > 0)
      this.tell('onAway', () =>
        this.events.onAway(
          lost.map((coin) => coin.name),
          why,
        ),
      );
  }

  /** One coin's book or price can't be trusted: it is away until a whole new book has come. */
  private loseOne(coin: Coin, why: string): void {
    const now = this.clock();
    this.warnOnce(`coin ${coin.name}`, `market reader: ${coin.name} has no real price: ${why}`);
    this.lose([coin], why);
    if (!this.hasBook(coin)) return;
    if (now - coin.wholeAtMs >= HEALTHY_MS) coin.renewals = 0;
    coin.renewAtMs = now + (coin.renewals === 0 ? 0 : Math.min(RENEW_MAX_MS, RETRY_MS * 2 ** coin.renewals));
    coin.renewals += 1;
    if (coin.renewAtMs <= now) this.renew(coin);
  }

  private renew(coin: Coin): void {
    const wanted = { type: 'l2', coin: coin.name } as const;
    if (!this.asked.has(keyOf(wanted))) return;
    coin.renewAtMs = NEVER;
    coin.askedMs = this.clock();
    this.enqueue('unsubscribe', wanted);
    this.enqueue('subscribe', wanted);
    this.flush();
  }

  private openBook(coin: Coin): void {
    if (this.asked.has(`l2:${coin.name}`)) return;
    coin.opens = coin.prices !== null;
    coin.askedMs = this.clock();
    this.ask({ type: 'l2', coin: coin.name });
  }

  private closeBook(coin: Coin): void {
    if (!this.asked.has(`l2:${coin.name}`)) return;
    this.unask({ type: 'l2', coin: coin.name });
    coin.book = null;
    coin.renewAtMs = NEVER;
    coin.renewals = 0;
    coin.awaitsWhole = coin.opens = false;
  }

  private forget(coin: Coin): void {
    this.coins.delete(coin.name);
    this.link?.figures.delete(coin.name);
    this.unask({ type: 'l2', coin: coin.name });
    this.unask({ type: 'activeAssetCtx', coin: coin.name });
    this.unask({ type: 'trades', coin: coin.name });
    this.resetTradeWatch(coin, true);
  }

  private resetTradeWatch(coin: Coin, resetBackoff: boolean): void {
    coin.tradesConfirmedMs = NEVER;
    coin.tradesBaseVol = null;
    coin.tradesHeardVol = ZERO;
    coin.tradesStallSinceMs = NEVER;
    if (resetBackoff) coin.tradesStalls = 0;
  }

  /** All messages about the same thing stand in the same queue, so they go out in the order they came. */
  private queueOf({ type }: Subscription): Message[] {
    return type === 'activeAssetCtx' || type === 'trades' ? this.queues.rest : this.queues.first;
  }

  private ask(wanted: Subscription): void {
    if (this.asked.has(keyOf(wanted))) return;
    this.asked.set(keyOf(wanted), wanted);
    this.enqueue('subscribe', wanted);
  }

  private unask(wanted: Subscription): void {
    if (!this.asked.delete(keyOf(wanted))) return;
    this.link?.unanswered.delete(keyOf(wanted));
    if (wanted.type === 'trades') {
      this.hears(wanted.coin, null);
      const coin = this.coins.get(wanted.coin);
      if (coin) this.resetTradeWatch(coin, true);
    }
    this.enqueue('unsubscribe', wanted);
  }

  private enqueue(method: Message['method'], wanted: Subscription): void {
    const no = (this.lastNo += 1);
    if (method === 'unsubscribe' && wanted.type === 'l2') this.link?.ending.set(wanted.coin, no);
    this.queueOf(wanted).push({ method, wanted, no });
  }

  /** Gives each coin its place in the list, and subscribes to what the coins need. */
  private place(): void {
    const { listing, link } = this;
    if (listing === null) return;
    const places = new Map<string, { readonly at: number; readonly dayVolume: Amount }>();
    for (const { places: list } of listing.lists.values())
      list.forEach(({ coin, listed, dayVolume }, at) => listed && places.set(coin, { at, dayVolume }));
    const missing: Coin[] = [];
    const followed: Coin[] = [];
    const fixed = this.dexs.length + 2;
    const most = Math.floor((MOST_SUBSCRIPTIONS - fixed) / 2);
    for (const coin of this.coins.values()) {
      coin.place = places.get(coin.name)?.at ?? null;
      (coin.place === null || followed.length >= most ? missing : followed).push(coin);
    }
    for (const coin of missing) {
      coin.place = null;
      link?.figures.delete(coin.name);
      this.unask({ type: 'l2', coin: coin.name });
      this.unask({ type: 'activeAssetCtx', coin: coin.name });
      this.unask({ type: 'trades', coin: coin.name });
    }
    if (missing.length > 0) {
      const why = 'the exchange does not list it, or the reader follows too many markets';
      this.warnOnce('missing', `market reader: ${missing.map((coin) => coin.name).join(', ')}: ${why}`);
      this.lose(missing, why);
    }
    if (link?.open !== true) return;
    if (![...this.asked.values()].some(({ type }) => type === 'l2')) link.movedMs = this.clock();
    for (const dex of ['', ...this.dexs]) {
      if (followed.some((coin) => coin.dex === dex)) {
        if (!link.pricesMs.has(dex)) link.pricesMs.set(dex, this.clock());
        this.ask({ type: 'assetCtxs', dex });
      } else {
        link.pricesMs.delete(dex);
        this.unask({ type: 'assetCtxs', dex });
      }
    }
    if (followed.length > 0 && !link.fastPricesBroken) this.ask({ type: 'fastAssetCtxs' });
    else this.unask({ type: 'fastAssetCtxs' });
    for (const coin of followed)
      if (this.hasBook(coin)) this.openBook(coin);
      else this.closeBook(coin);
    const volumeOf = (coin: Coin) => places.get(coin.name)?.dayVolume ?? ZERO;
    const byVolume = [...followed].sort((a, b) => (volumeOf(a) === volumeOf(b) ? 0 : volumeOf(a) > volumeOf(b) ? -1 : 1));
    this.mostTraded = byVolume.map((coin) => coin.name);
    const spare = MOST_SUBSCRIPTIONS - fixed - followed.length - followed.filter((coin) => this.hasBook(coin)).length;
    byVolume.forEach((coin, at) => {
      const own = { type: 'activeAssetCtx', coin: coin.name } as const;
      if (at < Math.min(spare, MOST_OWN_PRICES)) this.ask(own);
      else this.unask(own);
    });
    for (const coin of followed) this.ask({ type: 'trades', coin: coin.name });
    this.flush();
  }

  private flush(): void {
    const { link } = this;
    if (link?.open !== true) return;
    const now = this.clock();
    let unanswered = link.sent.filter(({ atMs }) => now - atMs < ANSWERS_MS).length;
    while (unanswered < MOST_UNANSWERED && this.sends.waitMs(1, SENDS_PER_MINUTE) === 0) {
      const next = this.queues.first.shift() ?? this.queues.rest.shift();
      if (next === undefined) return;
      const { method, wanted } = next;
      if (!this.send(streamMessage(method, wanted))) return;
      link.sent.push({ message: next, atMs: now });
      unanswered += 1;
      if (method !== 'subscribe' || wanted.type === 'assetCtxs' || wanted.type === 'activeAssetCtx' || wanted.type === 'fastAssetCtxs')
        continue;
      const coin = this.coins.get(wanted.coin);
      if (wanted.type === 'trades') coin?.trades.startsAt(now);
      else if (coin) {
        coin.awaitsWhole = true;
        coin.renewAtMs = now + Math.min(RENEW_MAX_MS, WHOLE_BOOK_MS * 2 ** coin.renewals);
      }
    }
  }

  /**
   * The exchange has taken in one of our messages. It answers them in turn, so an answer that isn't for the oldest one about the same thing came
   * twice. What it refuses it doesn't name: that one stays unanswered, and is asked for again.
   */
  private answered(link: Link, payload: Json): void {
    const said = messageIn(payload);
    const about = link.sent.filter(({ message }) => keyOf(message.wanted) === said?.key);
    // An end it refuses, because there was nothing to end, stays unanswered before the request that follows it. Only a book has to know which was ended.
    const answer = about[0]?.message.wanted.type === 'l2' ? about[0] : about.find(({ message }) => message.method === said?.method);
    if (answer === undefined || answer.message.method !== said?.method) return;
    const { message, atMs: sentMs } = answer;
    link.sent = link.sent.filter((sent) => sent !== answer && !(about.includes(sent) && sent.message.no < message.no));
    this.taken(link, message, sentMs);
    this.flush();
  }

  /** What a subscription brings shows as well as an answer that the exchange has taken it, unless an older one about the same thing may still bring it. */
  private brings(link: Link, key: string): void {
    const at = link.sent.findIndex(({ message }) => keyOf(message.wanted) === key);
    const sent = link.sent[at];
    if (sent?.message.method !== 'subscribe') return;
    link.sent.splice(at, 1);
    this.taken(link, sent.message, sent.atMs);
  }

  private taken(link: Link, { method, wanted, no }: Message, sentMs: number): void {
    if (method !== 'subscribe') return;
    if (wanted.type === 'l2' && no > (link.ending.get(wanted.coin) ?? no)) link.ending.delete(wanted.coin);
    if (!this.asked.has(keyOf(wanted))) return;
    link.unanswered.delete(keyOf(wanted));
    // Only now is it sure that this market's trades come. From when it was asked for: the first ones it brings go back further than that.
    if (wanted.type === 'trades') {
      this.hears(wanted.coin, sentMs);
      const coin = this.coins.get(wanted.coin);
      if (coin) {
        coin.tradesConfirmedMs = this.clock();
        coin.tradesBaseVol =
          coin.prices?.dayBaseVolume !== null && coin.prices?.dayBaseVolume !== undefined ? parseAmount(coin.prices.dayBaseVolume) : null;
        coin.tradesHeardVol = ZERO;
        coin.tradesStallSinceMs = NEVER;
      }
    }
  }

  /**
   * Detects silent post-confirmation stalls on `trades:<coin>`: the exchange acknowledged the subscription, `dayBaseVolume`
   * increased strictly beyond any heard live trade volume, and no live trade arrived within the grace window.
   * Never invents chart prices or fills — drops live-heard status (triggering HTTP candle fallback) and resubscribes on the rest queue.
   */
  private checkStalledTrades(link: Link, now: number): void {
    let recovered = 0;
    const stalled: string[] = [];
    for (const coin of this.coins.values()) {
      if (coin.tradesConfirmedMs === NEVER || coin.tradesStallSinceMs === NEVER) continue;
      const key = `trades:${coin.name}`;
      if (!this.asked.has(key) || link.unanswered.has(key)) continue;
      if (link.sent.some(({ message }) => keyOf(message.wanted) === key)) continue;
      const waitMs = Math.min(TRADE_STALL_MAX_BACKOFF_MS, TRADE_STALL_GRACE_MS * 2 ** coin.tradesStalls);
      if (now - coin.tradesStallSinceMs < waitMs) continue;
      if (recovered >= TRADE_STALLS_PER_TICK) break;
      this.hears(coin.name, null, true);
      this.resetTradeWatch(coin, false);
      coin.tradesStalls += 1;
      const wanted = { type: 'trades', coin: coin.name } as const;
      this.enqueue('unsubscribe', wanted);
      this.enqueue('subscribe', wanted);
      recovered += 1;
      stalled.push(coin.name);
    }
    if (stalled.length > 0)
      this.warnOnce(
        'stalledTrades',
        `market reader: ${stalled.length} silent after confirmation with rising volume, resubscribed: ${stalled.slice(0, 40).join(', ')}`,
      );
  }

  /**
   * The exchange refuses what is too much for it, such as a start while it still counts the line before (28 of 514, 29 Dec 2026). Without this, those
   * markets' trades stayed silent until the next cut, hours later.
   */
  private askAgain(link: Link, now: number): void {
    const [open, over] = [
      link.sent.filter(({ atMs }) => now - atMs < WHOLE_BOOK_MS),
      link.sent.filter(({ atMs }) => now - atMs >= WHOLE_BOOK_MS),
    ];
    link.sent = open;
    for (const { message } of over) {
      const key = keyOf(message.wanted);
      // The books and a list's prices are asked for again by rules of their own.
      if (message.method !== 'subscribe' || message.wanted.type === 'l2' || message.wanted.type === 'assetCtxs' || !this.asked.has(key))
        continue;
      const times = (link.unanswered.get(key)?.times ?? 0) + 1;
      link.unanswered.set(key, { times, againAtMs: now + (times === 1 ? 0 : Math.min(RENEW_MAX_MS, RETRY_MS * 2 ** times)) });
    }
    const again: string[] = [];
    for (const [key, { times, againAtMs }] of link.unanswered) {
      const wanted = this.asked.get(key);
      if (wanted === undefined || now < againAtMs) continue;
      link.unanswered.set(key, { times, againAtMs: NEVER });
      // If only the answer was lost, asking twice would be refused for ever.
      this.enqueue('unsubscribe', wanted);
      this.enqueue('subscribe', wanted);
      again.push(key);
    }
    if (again.length > 0)
      this.warnOnce('unanswered', `market reader: ${again.length} without an answer, asked for again: ${again.slice(0, 40).join(', ')}`);
  }

  private send(message: string): boolean {
    try {
      this.sends.spend(1);
      this.link?.socket.send(message);
      return true;
    } catch (error) {
      this.fail(`the stream takes no message: ${messageOf(error)}`);
      return false;
    }
  }

  private tick(): void {
    const now = this.clock();
    const late = !this.tickWasLate && now - this.tickedMs >= LATE_TICK_MS;
    this.tickedMs = now;
    this.tickWasLate = late;
    const { link } = this;
    if (link === null) return;
    // A process that stood still has messages waiting: it reads them first and judges on the next tick.
    if (late) return;
    if (!link.open) {
      if (now - link.startedMs >= OPEN_MS) this.fail('the stream did not open');
      return;
    }
    if (now - link.heardMs >= SILENT_MS) return this.fail(`nothing was heard for ${SILENT_MS / 1000} s`);
    if (now - link.movedMs >= STILL_MS && [...this.asked.values()].some(({ type }) => type === 'l2'))
      return this.fail(`no book changed for ${STILL_MS / 1000} s`);
    for (const [dex, atMs] of link.pricesMs)
      if (now - atMs >= PRICES_STALE_MS && !this.goesOnByName(link, dex, atMs, now))
        return this.fail(`the ${dex === '' ? 'main' : dex} prices stood still for ${PRICES_STALE_MS / 1000} s`);
    if (now - link.startedMs >= HEALTHY_MS) this.attempts = 0;
    if (this.listingStale || (this.listing !== null && now - this.listing.atMs >= LISTING_MS)) this.refreshListing();
    let quiet = 0;
    for (const coin of this.coins.values()) {
      if (now < coin.renewAtMs) continue;
      if (coin.book !== null && coin.awaitsWhole) this.loseOne(coin, 'its whole book did not come');
      else if (coin.book === null) {
        coin.renewals += 1;
        this.renew(coin);
      } else if ((quiet += 1) <= QUIET_BOOKS_PER_TICK) this.renew(coin);
      if (this.link !== link) return;
    }
    if (now - link.pingedMs >= PING_MS) {
      link.pingedMs = now;
      if (!this.send(PING)) return;
    }
    this.askAgain(link, now);
    this.checkStalledTrades(link, now);
    this.flush();
    this.charts.tick(this.mostTraded);
  }

  private onMessage(link: Link, data: unknown): void {
    const now = this.clock();
    link.heardMs = this.lastHeardMs = now;
    this.messages += 1;
    let channel: Json | undefined;
    let payload: Json | undefined;
    try {
      const parsed: Json = JSON.parse(String(data));
      const message = obj(parsed, 'message');
      channel = message.channel;
      payload = message.data;
    } catch (error) {
      this.warnOnce('unreadable', `market reader: a message can't be read: ${messageOf(error)}`);
      this.fail("a message can't be read");
      return;
    }
    if (channel === 'l2') this.onL2(link, payload ?? null, now);
    else if (channel === 'trades') this.onTrades(link, payload ?? null);
    else if (channel === 'assetCtxs') this.onPrices(link, payload ?? null, now);
    else if (channel === 'activeAssetCtx') this.onOwnPrices(link, payload ?? null, now);
    else if (channel === 'fastAssetCtxs') this.onFastPrices(link, payload ?? null, now);
    else if (channel === 'subscriptionResponse') this.answered(link, payload ?? null);
    else if (channel === 'error') {
      const said = JSON.stringify(payload).slice(0, 200);
      this.warnOnce(`error ${said.slice(0, 30)}`, `market reader: the exchange refused a message: ${said}`);
    }
  }

  private onL2(link: Link, payload: Json, now: number): void {
    let message: L2Message;
    try {
      message = l2Message(payload);
    } catch (error) {
      const coin = this.coins.get(coinNamedIn(payload) ?? '');
      if (coin) this.loseOne(coin, messageOf(error));
      else {
        this.warnOnce('l2', `market reader: a book message can't be read: ${messageOf(error)}`);
        this.fail("a book message can't be read");
      }
      return;
    }
    const coin = this.coins.get('whole' in message ? message.whole.coin : message.coin);
    if (!coin || !this.asked.has(`l2:${coin.name}`)) return;
    const before = coin.book;
    // It was left and asked for again: until the exchange says that the old one has ended, only a book made after that is the new one.
    const old = link.ending.has(coin.name) && !('whole' in message && message.whole.timeMs >= coin.askedMs);
    if (old && before === null) return;
    let book: L2Book;
    if ('whole' in message) book = message.whole;
    else {
      if (before === null) return;
      try {
        book = l2Changed(before, message.change);
      } catch (error) {
        this.loseOne(coin, `its book is out of step: ${messageOf(error)}`);
        return;
      }
    }
    // One that is dated far ahead keeps out no right one after it.
    if (before !== null && book.timeMs < Math.min(before.timeMs, coin.newestMs)) return;
    const problem = problemOf(book);
    if (problem !== null) {
      this.loseOne(coin, problem);
      return;
    }
    const moved = before === null || before.timeMs < coin.newestMs || !sameLevels(before, book);
    if (moved) link.movedMs = now;
    if (before === null) coin.wholeAtMs = now;
    coin.book = book;
    coin.opens = false;
    // After a cut the line can lead to a server that is a moment behind. Its book waits for the change that makes it the newest.
    const behind = book.timeMs < coin.newestMs;
    if ('whole' in message && !old) coin.awaitsWhole = false;
    if (!coin.awaitsWhole) coin.renewAtMs = now + (behind ? RETRY_MS : QUIET_BOOK_MS);
    if (behind) return;
    const again = book.timeMs === coin.saysMs;
    coin.saysMs = book.timeMs;
    coin.newestMs = Math.min(book.timeMs, now + CLOCKS_APART_MS);
    if (!moved) return;
    coin.toldAway = false;
    const { told } = coin;
    const side = (at: 0 | 1) => toldSide(book.sides[at], told?.book.sides[at], told?.sides[at]);
    const [bids, asks] = [side(0), side(1)];
    coin.told = { book, sides: [bids, asks] };
    this.tell('onBook', () => this.events.onBook({ coin: coin.name, timeMs: book.timeMs, bids, asks, ...(again && { again }) }));
  }

  private onTrades(link: Link, payload: Json): void {
    const byCoin = new Map<Coin, Json[]>();
    const rows = Array.isArray(payload) ? payload : [payload];
    for (const row of rows) {
      const name = row !== null && typeof row === 'object' && !Array.isArray(row) && typeof row.coin === 'string' ? row.coin : null;
      if (name === null) {
        this.warnOnce('trades', "market reader: a trade that names no market can't be read");
        this.fail("a trade can't be read");
        return;
      }
      const coin = this.coins.get(name);
      if (coin) byCoin.set(coin, [...(byCoin.get(coin) ?? []), row]);
    }
    for (const [coin, raw] of byCoin) {
      this.brings(link, `trades:${coin.name}`);
      let trades;
      try {
        const all = raw.map(tradeOf);
        trades = coin.trades.of(all);
        if (this.tape) this.tell('tape', () => this.tape?.onEach(coin.name, all));
      } catch (error) {
        this.hears(coin.name, null, true);
        this.hears(coin.name, this.clock());
        this.loseOne(coin, messageOf(error));
        continue;
      }
      if (trades.length === 0) continue;
      for (const trade of trades) coin.tradesHeardVol = add(coin.tradesHeardVol, parseAmount(trade.sz));
      coin.tradesStallSinceMs = NEVER;
      coin.tradesStalls = 0;
      this.charts.grow(coin.name, trades);
      // A trade made while the coin has no real price is not passed on.
      if (coin.prices === null || (coin.book === null && this.hasBook(coin) && !coin.opens)) continue;
      this.tell('onTrades', () => this.events.onTrades(coin.name, trades));
    }
  }

  private onPrices(link: Link, payload: Json, now: number): void {
    let dex: string;
    let ctxs: Json[];
    try {
      const data = obj(payload, 'prices');
      dex = str(data.dex, 'market list');
      ctxs = arr(data.ctxs, 'asset contexts');
    } catch (error) {
      this.warnOnce('prices', `market reader: the prices can't be read: ${messageOf(error)}`);
      this.fail("the prices can't be read");
      return;
    }
    if (!link.pricesMs.has(dex)) return;
    if (ctxs.length !== this.listing?.lists.get(dex)?.places.length) {
      this.listingStale = true;
      this.refreshListing();
      link.misfitMs.set(dex, now);
      this.tellByName(link, dex, now);
      return;
    }
    link.pricesMs.set(dex, now);
    for (const coin of this.coins.values()) {
      if (coin.dex !== dex || coin.place === null || now - coin.ownPricesMs < OWN_PRICES_MS) continue;
      this.takePrices(coin, ctxs[coin.place], now);
      if (this.link !== link) return;
    }
  }

  /**
   * A list that comes and doesn't fit its names says nothing about any market, so its markets go by the last quick price that came with their name.
   * Only the slow figures wait for the two to agree. One that hasn't changed is told again too, or a quiet market would be taken for a dead one.
   */
  private tellByName(link: Link, dex: string, now: number): void {
    if (now - link.quickMs >= QUICK_STILL_MS) return;
    for (const coin of this.coins.values()) {
      if (coin.dex !== dex || coin.place === null || now - coin.ownPricesMs < OWN_PRICES_MS) continue;
      const [figures, quick] = [link.figures.get(coin.name), link.quick.get(coin.name)];
      if (figures === undefined || !quick?.mark) continue;
      this.emitPrices(coin, { ...figures, mark: quick.mark, oracle: quick.oracle ?? figures.oracle }, now);
      if (this.link !== link) return;
    }
  }

  /**
   * A list that could not be used for too long ends the connection, unless it still comes and the mark of each of its markets is known to come by
   * name. Without that a stop could miss a dip, so then it starts again no later than for a list that stopped.
   */
  private goesOnByName(link: Link, dex: string, fitMs: number, now: number): boolean {
    if (now - fitMs >= MISFIT_MOST_MS || now - link.quickMs >= QUICK_STILL_MS) return false;
    if (now - (link.misfitMs.get(dex) ?? Number.NEGATIVE_INFINITY) >= PRICES_STALE_MS) return false;
    for (const coin of this.coins.values())
      if (coin.dex === dex && link.figures.has(coin.name) && now - coin.ownPricesMs >= OWN_PRICES_MS && !link.quick.get(coin.name)?.mark)
        return false;
    this.warnOnce(`misfit ${dex}`, `market reader: the ${dex === '' ? 'main' : dex} list doesn't fit its names; its prices go on by name`);
    return true;
  }

  private onOwnPrices(link: Link, payload: Json, now: number): void {
    const name = payload !== null && typeof payload === 'object' && !Array.isArray(payload) ? payload.coin : null;
    if (typeof name !== 'string') {
      this.warnOnce('prices', "market reader: prices that name no market can't be read");
      this.fail("the prices can't be read");
      return;
    }
    const coin = this.coins.get(name);
    if (!coin || !this.asked.has(`activeAssetCtx:${name}`)) return;
    this.brings(link, `activeAssetCtx:${name}`);
    coin.ownPricesMs = now;
    this.takePrices(coin, obj(payload, 'prices').ctx, now);
  }

  private onFastPrices(link: Link, payload: Json, now: number): void {
    if (!this.asked.has('fastAssetCtxs')) return;
    let pushed: { [key: string]: Json };
    try {
      pushed = fastAssetCtxsMessage(payload);
    } catch (error) {
      this.warnOnce('fastPrices', `market reader: fast prices can't be read; keeping list prices: ${messageOf(error)}`);
      link.fastPricesBroken = true;
      link.quickMs = Number.NEGATIVE_INFINITY;
      this.unask({ type: 'fastAssetCtxs' });
      this.flush();
      return;
    }
    this.brings(link, 'fastAssetCtxs');
    link.quickMs = now;
    for (const [name, raw] of Object.entries(pushed)) {
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const [mark, oracle] = [quickPrice(raw.markPx), quickPrice(raw.oraclePx)];
      const known = link.quick.get(name);
      link.quick.set(name, { mark: mark ?? known?.mark ?? null, oracle: oracle ?? known?.oracle ?? null });
      const coin = this.coins.get(name);
      if (!coin || coin.place === null || coin.prices === null || now - coin.ownPricesMs < OWN_PRICES_MS || mark === null) continue;
      this.emitPrices(coin, { ...coin.prices, mark, oracle: oracle ?? coin.prices.oracle }, now);
      if (this.link !== link) return;
    }
  }

  private takePrices(coin: Coin, raw: Json | undefined, now: number): void {
    let prices: RealPrices;
    try {
      prices = pricesOf(coin.name, raw);
    } catch (error) {
      this.link?.figures.delete(coin.name);
      const known = coin.prices === null && coin.toldAway;
      if (!known) this.loseOne(coin, messageOf(error));
      return;
    }
    this.link?.figures.set(coin.name, prices);
    this.noteTradeVolume(coin, prices, now);
    this.emitPrices(coin, prices, now);
  }

  /** Compares exchange `dayBaseVolume` against heard live trade volume to catch silent post-ack `trades:<coin>` stalls. */
  private noteTradeVolume(coin: Coin, prices: RealPrices, now: number): void {
    if (coin.tradesConfirmedMs === NEVER || prices.dayBaseVolume === null) return;
    if (!this.asked.has(`trades:${coin.name}`)) return;
    const curVol = parseAmount(prices.dayBaseVolume);
    const warmupMs = now - coin.ownPricesMs < OWN_PRICES_MS ? 2_000 : TRADE_STALL_WARMUP_MS;
    if (coin.tradesBaseVol === null) {
      coin.tradesBaseVol = curVol;
      return;
    }
    if (curVol < coin.tradesBaseVol) {
      // Rolling 24h window dropped older volume: re-anchor downward so the next real trade increment is detected.
      coin.tradesBaseVol = curVol;
      coin.tradesHeardVol = ZERO;
      coin.tradesStallSinceMs = NEVER;
      return;
    }
    if (curVol === coin.tradesBaseVol) {
      // Flat volume (quiet market even if mark moves): keep any recently-heard trade credit until `assetCtxs` catches up.
      coin.tradesStallSinceMs = NEVER;
      return;
    }
    const delta = curVol - coin.tradesBaseVol;
    if (delta <= coin.tradesHeardVol) {
      coin.tradesBaseVol = curVol;
      coin.tradesHeardVol -= delta;
      coin.tradesStallSinceMs = NEVER;
      return;
    }
    if (now - coin.tradesConfirmedMs < warmupMs) {
      // During post-confirmation warmup, volume already in flight before ack is absorbed into baseline.
      coin.tradesBaseVol = curVol;
      return;
    }
    if (coin.tradesStallSinceMs === NEVER) coin.tradesStallSinceMs = now;
  }

  private emitPrices(coin: Coin, prices: RealPrices, now: number): void {
    if (coin.prices !== null && samePrices(coin.prices, prices) && now - coin.toldPricesMs < SAME_PRICES_AGAIN_MS) return;
    coin.prices = prices;
    coin.toldPricesMs = now;
    coin.toldAway = false;
    this.tell('onPrices', () => this.events.onPrices(prices));
  }
}

function coinNamedIn(payload: Json): string | null {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null;
  for (const [part, name] of [
    [payload.s, 'coin'],
    [payload.u, 'c'],
  ] as const) {
    if (part !== null && typeof part === 'object' && !Array.isArray(part) && typeof part[name] === 'string') return part[name];
  }
  return null;
}

/** Which of our messages the exchange answers. */
function messageIn(payload: Json): { readonly method: Json | undefined; readonly key: string } | null {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const { method, subscription: of } = payload;
  if (of === null || typeof of !== 'object' || Array.isArray(of) || typeof of.type !== 'string') return null;
  const about = [of.c, of.coin, of.dex].find((name) => typeof name === 'string');
  return { method, key: about === undefined ? of.type : `${of.type}:${String(about)}` };
}

function checkWindow(startMs: number, endMs: number): void {
  if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || startMs < 0 || endMs < startMs)
    throw new MarketReaderError('refused', 'a time window must be whole milliseconds, its start before its end');
}

function candleOf(raw: Json): RealCandle {
  const row = obj(raw, 'candle');
  const figure = (key: 'o' | 'h' | 'l' | 'c' | 'v') => {
    amt(row[key], `candle ${key}`);
    return str(row[key], `candle ${key}`);
  };
  return {
    openMs: int(row.t, 'candle time'),
    open: figure('o'),
    high: figure('h'),
    low: figure('l'),
    close: figure('c'),
    volume: figure('v'),
  };
}

/** External: with all of its dollars lent, 5% and 95% more. */
const MOST_LOAN_RATE = parseAmount('1');

function fundingOf(raw: Json): RealFunding {
  const row = obj(raw, 'funding rate');
  amt(row.fundingRate, 'funding rate');
  if (row.premium !== null && row.premium !== undefined) amt(row.premium, 'premium');
  return {
    timeMs: int(row.time, 'funding time'),
    rate: str(row.fundingRate, 'funding rate'),
    premium: typeof row.premium === 'string' ? row.premium : null,
  };
}
