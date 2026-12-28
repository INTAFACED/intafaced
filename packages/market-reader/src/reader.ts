import { ZERO, type Amount } from '@intafaced/ledger-client/money';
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
  platformFetch,
  platformSocket,
  type ReaderFetch,
  type ReaderSocket,
  type Subscription,
} from './door.js';
import { Candles, type CandleAsk, type CandlesSoFar, type CandleWindow } from './candles.js';
import { FUNDINGS_PER_READ, InfoLine, type LineReport } from './info.js';
import { isFirst, keyOf, Line, saidSince, SEEN_BY_BOTH_MS, stillToTell, type Message, type QuickPrices } from './line.js';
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
} from './types.js';

const TICK_MS = 1_000;
/** A look at what rests far from the price: everybody who looks at one market shares one read. */
const WIDE_BOOK_MS = 5_000;
const OPEN_MS = 20_000;
const SILENT_MS = 10_000;
const STILL_MS = 15_000;
/** External: a list's prices come every 20 seconds. */
const PRICES_STALE_MS = 50_000;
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
/** External: one address may hold 1,000 subscriptions, over all its connections, and send 2,000 messages a minute. */
const MOST_SUBSCRIPTIONS = 900;
/**
 * External: the quick prices say each new mark of every market about once a second, and never later than a market's own prices do (6,812 steps of 150
 * markets, 28 Dec 2026). So the mark comes from there alone. A market's own prices bring its other figures every second (never more than 1.4 s apart,
 * also when nothing changed) instead of every 20: every one somebody needs asks for them, because money is worked out from them. Without quick prices
 * the busiest ones do too, because the lists alone are slow.
 */
const MOST_OWN_PRICES = 150;
const OWN_PRICES_MS = 5_000;
const QUICK_STILL_MS = 10_000;
/** A price that has not changed is told again this often, so a quiet market is never taken for one whose prices stopped. */
const SAME_PRICES_AGAIN_MS = 15_000;
/**
 * External: the exchange ends every connection after 167 to 181 minutes, whatever came over it: one with 2,552 messages as one with 4.7 million (seven on
 * 27 Dec 2026). What is told until the next one stands is lost, so a second one takes over before that.
 */
const CHANGE_AFTER_MS = 7_500_000;
/** The two are compared a few seconds after the second one has opened. After this long it is given up. */
const SAME_MS = 30_000;
const CHANGE_AGAIN_MS = 30_000;
const CHANGE_AGAIN_MAX_MS = 300_000;
/**
 * The books, the trades and the own prices come over a few each second, and only so many are ever held twice: nobody here can see what other copies hold
 * at the same address, and none of them may be refused a book because of a change.
 */
const MOST_ON_BOTH = 4;
/** One that didn't come over by then stays where it was and is tried again after the others. */
const MOVE_MS = 10_000;
const MOVING_MS = 1_200_000;
/**
 * They begin only this early in a minute. In the rest of it every copy at the address asks again for what was refused (`REFUSED_AGAIN_MS`), so that a
 * change elsewhere never keeps the last place from what somebody needs.
 */
const MOVES_OF_A_MINUTE_MS = 40_000;
/** And the second connection opens this late in one: the two are compared by the time the next begins, and the books have all of its first part. */
const OPENS_IN_A_MINUTE_MS = 54_000;
const MINUTE_MS = 60_000;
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
  /** Offline synthetic test markets only: bypasses the exchange's per-minute read-weight throttle. */
  readonly unpaced?: boolean;
  /** After how long another connection takes over. Less only to measure it. */
  readonly changeAfterMs?: number;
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
  /** How old the connection is that carries the markets, and how often a new one took over from an old one. */
  readonly lineMs: number | null;
  readonly changes: number;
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
  renewals: number;
  wholeAtMs: number;
}

/** On its way from one line to the other: until it has come over, the old one carries it. */
interface Move {
  readonly wanted: Subscription;
  readonly sinceMs: number;
  /** Every state of its book that the new line has brought meanwhile, and which message of that line it was. */
  readonly books: { readonly book: L2Book; readonly place: number }[];
  /** When the first of them came. */
  bookMs: number;
}

interface Listing {
  readonly atMs: number;
  readonly lists: ReadonlyMap<string, MarketList>;
}

const NEVER = Number.POSITIVE_INFINITY;
const dexOfCoin = (coin: string): string => (coin.includes(':') ? coin.slice(0, coin.indexOf(':')) : '');
const PRICE_FIGURES = [
  'mark',
  'oracle',
  'dayOpen',
  'funding',
  'openInterest',
  'dayBaseVolume',
  'dayVolume',
  'listed',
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
  private readonly fundingRows: SeriesCache<RealFunding>;
  private readonly wideBooks = new Map<string, { readonly atMs: number; readonly read: Promise<RealBook> }>();
  private readonly coins = new Map<string, Coin>();
  private readonly warnedMs = new Map<string, number>();
  private mostTraded: readonly string[] = [];
  /** The coins whose order book is read. Null: of every coin. */
  private booked: ReadonlySet<string> | null = null;
  private listing: Listing | null = null;
  private listingStale = false;
  private listingTriedMs = Number.NEGATIVE_INFINITY;
  private listingInFlight: Promise<Listing> | null = null;
  /** It carries the markets. */
  private current: Line | null = null;
  /** It takes over as soon as it says the same as `current`. */
  private next: Line | null = null;
  /** It carried them before. What stands in its `asked` still comes over it and goes to `current` little by little. */
  private leaving: Line | null = null;
  /** How many more quick prices `current` has counted than `leaving` when both have said the same. */
  private apart = 0;
  private readonly moves = new Map<string, Move>();
  private movesAtMs = 0;
  /** Only one, once the exchange has said that the address is full. */
  private movesAtOnce = MOST_ON_BOTH;
  private changeAtMs = NEVER;
  private changeTries = 0;
  private changedMs = 0;
  private changes = 0;
  private readonly changeAfterMs: number;
  private starting = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private tickedMs = 0;
  private tickWasLate = false;
  private attempts = 0;
  private lastHeardMs: number | null = null;
  /** When a book last changed. */
  private movedMs = 0;
  private messages = 0;
  private restarts = 0;
  private closed = false;

  constructor(options: MarketReaderOptions) {
    this.events = options.events;
    this.dexs = [...new Set((options.dexs ?? []).map(dexOf))];
    this.clock = options.clock ?? Date.now;
    this.connect = options.connect ?? platformSocket;
    this.log = options.warn ?? ((message) => process.stderr.write(`${message}\n`));
    this.changeAfterMs = options.changeAfterMs ?? CHANGE_AFTER_MS;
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
        renewAtMs: NEVER,
        awaitsWhole: false,
        askedMs: Number.NEGATIVE_INFINITY,
        opens: false,
        newestMs: Number.NEGATIVE_INFINITY,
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
    if (this.current !== null) this.place();
    else if (this.retryTimer === null) void this.start();
  }

  /**
   * The whole list of coins whose order book somebody needs: it is what comes most often, and nobody misses the others. Every coin that is watched
   * keeps its prices and its trades. Without this the book of each of them is read.
   */
  followBooks(coins: readonly string[]): void {
    if (this.closed) return;
    this.booked = new Set(coins.map(coinOf));
    if (this.current !== null) this.place();
  }

  private hasBook(coin: Coin): boolean {
    return this.booked === null || this.booked.has(coin.name);
  }

  private readsBooks(): boolean {
    return this.lines().some(({ asked }) => [...asked.values()].some(({ type }) => type === 'l2'));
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

  status(): MarketReaderStatus {
    return {
      lastHeardMs: this.lastHeardMs,
      coins: this.coins.size,
      away: [...this.coins.values()]
        .filter((coin) => (coin.book === null && this.hasBook(coin)) || coin.prices === null)
        .map((coin) => coin.name),
      subscriptions: this.lines().reduce((sum, { asked }) => sum + asked.size, 0),
      books: [...this.coins.values()].filter((coin) => this.carrierOf({ type: 'l2', coin: coin.name }) !== null).length,
      messages: this.messages,
      restarts: this.restarts,
      lineMs: this.current === null ? null : this.clock() - this.current.startedMs,
      changes: this.changes,
    };
  }

  /** What was asked at the exchange since this was last called. */
  line(): LineReport {
    return this.info.report();
  }

  /** The reader of public accounts asks at the same internet address, so what it asks waits in this line and is counted here. */
  room(weight: number, turn: ReadTurn, signal?: AbortSignal): Promise<void> {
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
    if (this.starting || this.current !== null || this.closed) return;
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
    if (this.closed || this.coins.size === 0 || this.current !== null) return;
    try {
      this.current = this.openLine();
    } catch (error) {
      this.fail(`the stream can't open: ${messageOf(error)}`);
      return;
    }
    this.changeTries = 0;
    this.changeAtMs = this.changeTimeOf(this.current);
  }

  private openLine(): Line {
    const socket = openStream(this.connect);
    const line = new Line({ socket, nowMs: this.clock(), sends: this.sends, onSent: (message, now) => this.onSent(line, message, now) });
    const ours = (what: string, run: () => void) => () => {
      if (this.lines().includes(line)) this.safely(what, run, line);
    };
    socket.onopen = ours('open', () => {
      line.opened(this.clock());
      this.place();
    });
    socket.onmessage = (event) => ours('message', () => this.onMessage(line, event.data))();
    socket.onclose = ours('close', () => this.lineFails(line, 'the stream closed'));
    socket.onerror = ours('error', () => this.lineFails(line, 'the stream had an error'));
    return line;
  }

  private lines(): readonly Line[] {
    return [this.current, this.next, this.leaving].filter((line) => line !== null);
  }

  /** The line over which it comes: the old one until the new one has it. */
  private carrierOf(wanted: Subscription): Line | null {
    return [this.leaving, this.current].find((line) => line?.asked.has(keyOf(wanted))) ?? null;
  }

  /**
   * The line whose marks count for a market: the one that brings its book. What a connection says has the same order on every other one, so a stop is
   * judged at the same mark and at the same book as if nothing had changed.
   */
  private marksFrom(coin: string): Line | null {
    const { leaving } = this;
    return leaving?.asked.has(`l2:${coin}`) && leaving.asked.has('fastAssetCtxs') ? leaving : this.current;
  }

  /** Only the one that carries the markets takes the prices away when it ends. */
  private lineFails(line: Line, why: string): void {
    if (line === this.current) this.fail(why);
    else if (line === this.next) this.putOff(why);
    else if (line === this.leaving) this.letGo();
  }

  /** Runs what a socket or a timer started: whatever goes wrong there takes the prices away and never the process. */
  private safely(what: string, run: () => void, line: Line | null = null): void {
    try {
      run();
    } catch (error) {
      this.warnOnce(what, `market reader: ${what} failed: ${messageOf(error)}`);
      const why = `the reader failed: ${messageOf(error)}`;
      if (line === null) this.fail(why);
      else this.lineFails(line, why);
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

  private tell(what: string, run: () => void): void {
    try {
      run();
    } catch (error) {
      this.warnOnce(`consumer ${what}`, `market reader: the consumer's ${what} failed: ${messageOf(error)}`);
    }
  }

  private dropLines(): void {
    const lines = this.lines();
    this.current = this.next = this.leaving = null;
    this.moves.clear();
    this.changeAtMs = NEVER;
    for (const line of lines) {
      for (const wanted of line.asked.values()) if (wanted.type === 'trades') this.charts.hears(wanted.coin, null);
      line.close();
    }
  }

  private stop(): void {
    this.dropLines();
    if (this.ticker !== null) clearInterval(this.ticker);
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.ticker = null;
    this.retryTimer = null;
    this.attempts = 0;
  }

  /** Everything is away, and the stream starts again after a growing wait. */
  private fail(why: string): void {
    if (this.closed) return;
    this.dropLines();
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
    const line = this.carrierOf(wanted);
    if (line === null) return;
    coin.renewAtMs = NEVER;
    coin.askedMs = this.clock();
    line.askAgain(wanted);
    this.flush();
  }

  private openBook(line: Line, coin: Coin): void {
    const wanted = { type: 'l2', coin: coin.name } as const;
    if (this.carrierOf(wanted) !== null) return;
    coin.opens = coin.prices !== null;
    coin.askedMs = this.clock();
    line.ask(wanted);
  }

  private closeBook(coin: Coin): void {
    if (!this.unask({ type: 'l2', coin: coin.name })) return;
    coin.book = null;
    coin.renewAtMs = NEVER;
    coin.renewals = 0;
    coin.awaitsWhole = coin.opens = false;
  }

  private forget(coin: Coin): void {
    this.coins.delete(coin.name);
    this.unaskAll(coin);
  }

  private unaskAll({ name: coin }: Coin): void {
    for (const type of ['l2', 'activeAssetCtx', 'trades'] as const) this.unask({ type, coin });
  }

  /** It comes over one line only, except for the moment in which it goes to the other. */
  private ask(line: Line, wanted: Subscription): void {
    if (this.carrierOf(wanted) === null) line.ask(wanted);
  }

  /** False when it was not asked for. */
  private unask(wanted: Subscription): boolean {
    this.moves.delete(keyOf(wanted));
    const held = this.lines().filter((line) => line.unask(wanted)).length > 0;
    if (held && wanted.type === 'trades') this.charts.hears(wanted.coin, null);
    return held;
  }

  /** Gives each coin its place in the list, and subscribes to what the coins need. */
  private place(): void {
    const { listing, current: line } = this;
    if (listing === null) return;
    const places = new Map<string, { readonly at: number; readonly dayVolume: Amount }>();
    for (const { places: list } of listing.lists.values())
      list.forEach(({ coin, listed, dayVolume }, at) => listed && places.set(coin, { at, dayVolume }));
    const missing: Coin[] = [];
    const followed: Coin[] = [];
    const fixed = this.dexs.length + 2;
    const mostCoins = Math.floor((MOST_SUBSCRIPTIONS - fixed) / 2);
    for (const coin of this.coins.values()) {
      coin.place = places.get(coin.name)?.at ?? null;
      (coin.place === null || followed.length >= mostCoins ? missing : followed).push(coin);
    }
    for (const coin of missing) {
      coin.place = null;
      this.unaskAll(coin);
    }
    if (missing.length > 0) {
      const why = 'the exchange does not list it, or the reader follows too many markets';
      this.warnOnce('missing', `market reader: ${missing.map((coin) => coin.name).join(', ')}: ${why}`);
      this.lose(missing, why);
    }
    if (line?.open !== true) return;
    if (!this.readsBooks()) this.movedMs = this.clock();
    this.askFirst(line, followed);
    if (this.next?.open === true) this.askFirst(this.next, followed);
    for (const coin of followed)
      if (this.hasBook(coin)) this.openBook(line, coin);
      else this.closeBook(coin);
    const volumeOf = (coin: Coin) => places.get(coin.name)?.dayVolume ?? ZERO;
    const byVolume = [...followed].sort((a, b) => (volumeOf(a) === volumeOf(b) ? 0 : volumeOf(a) > volumeOf(b) ? -1 : 1));
    this.mostTraded = byVolume.map((coin) => coin.name);
    const needed = byVolume.filter((coin) => this.hasBook(coin));
    const wantOwn = [...new Set([...needed, ...(line.quickPricesBroken ? byVolume.slice(0, MOST_OWN_PRICES) : [])])];
    const own = new Set(wantOwn.slice(0, Math.max(0, MOST_SUBSCRIPTIONS - fixed - followed.length - needed.length)));
    for (const coin of followed) {
      const wanted = { type: 'activeAssetCtx', coin: coin.name } as const;
      if (own.has(coin)) this.ask(line, wanted);
      else {
        this.unask(wanted);
        // Nothing brings them every second any more.
        coin.ownPricesMs = Number.NEGATIVE_INFINITY;
        if (coin.prices?.listed === false) this.emitPrices(coin, { ...coin.prices, listed: true }, this.clock());
      }
    }
    for (const coin of followed) this.ask(line, { type: 'trades', coin: coin.name });
    this.flush();
  }

  /** The lists and the quick prices, which name every market. */
  private askFirst(line: Line, followed: readonly Coin[]): void {
    for (const dex of ['', ...this.dexs]) {
      if (followed.some((coin) => coin.dex === dex)) {
        if (!line.pricesMs.has(dex)) line.pricesMs.set(dex, this.clock());
        line.ask({ type: 'assetCtxs', dex });
      } else {
        line.pricesMs.delete(dex);
        line.unask({ type: 'assetCtxs', dex });
      }
    }
    if (followed.length > 0 && !line.quickPricesBroken) line.ask({ type: 'fastAssetCtxs' });
    else line.unask({ type: 'fastAssetCtxs' });
  }

  private flush(): void {
    const now = this.clock();
    for (const line of this.lines()) this.trying(line, () => line.flush(now));
  }

  private trying(line: Line, run: () => void): void {
    if (!this.lines().includes(line)) return;
    try {
      run();
    } catch (error) {
      this.lineFails(line, `the stream takes no message: ${messageOf(error)}`);
    }
  }

  private onSent(line: Line, { method, wanted }: Message, now: number): void {
    if (method !== 'subscribe' || wanted.type === 'assetCtxs' || wanted.type === 'fastAssetCtxs') return;
    if (line !== this.carrierOf(wanted)) return;
    const coin = this.coins.get(wanted.coin);
    if (wanted.type === 'l2') {
      if (!coin) return;
      coin.awaitsWhole = true;
      coin.renewAtMs = now + Math.min(RENEW_MAX_MS, WHOLE_BOOK_MS * 2 ** coin.renewals);
    } else if (wanted.type === 'trades') {
      coin?.trades.startsAt(now);
      this.charts.hears(wanted.coin, now);
    }
  }

  private answered(line: Line, payload: Json): void {
    const message = line.answered(payload);
    // Each subscription to trades begins with the last ones from before it, so from here on none is missed. A book has to say the same first.
    if (line === this.current && message?.method === 'subscribe' && message.wanted.type !== 'l2') this.cameOver(message.wanted);
    this.flush();
  }

  // One line takes over from another

  private changeTimeOf({ startedMs }: Line): number {
    return startedMs + this.changeAfterMs * (1 + Math.random() / 8);
  }

  private changeOver(line: Line, now: number): void {
    const { next, leaving } = this;
    if (leaving !== null) return this.moveSome(line, leaving, now);
    if (next !== null) {
      if (next.open ? now - next.openedMs >= SAME_MS : now - next.startedMs >= OPEN_MS)
        this.putOff(next.open ? `it did not say the same within ${SAME_MS / 1000} s` : 'it did not open');
      return;
    }
    if (now < this.changeAtMs || now % MINUTE_MS < OPENS_IN_A_MINUTE_MS) return;
    if (line.quickPricesBroken) return this.putOff('there are no quick prices to compare');
    try {
      this.next = this.openLine();
    } catch (error) {
      this.putOff(`it can't open: ${messageOf(error)}`);
    }
  }

  /** The one that carries the markets stays, and another one is tried a little later. */
  private putOff(why: string): void {
    this.next?.close();
    this.next = null;
    this.changeAtMs = this.clock() + Math.min(CHANGE_AGAIN_MAX_MS, CHANGE_AGAIN_MS * 2 ** this.changeTries);
    this.changeTries += 1;
    this.warnOnce('change', `market reader: a second stream did not take over: ${why}; the first one stays`);
  }

  /** The second line has every list and has said every mark the first one has: then it takes over, and first come those it said earlier than the first. */
  private changeWhenSame(line: Line, next: Line, now: number): void {
    for (const dex of line.pricesMs.keys()) if (!next.lists.has(dex)) return;
    const more = stillToTell(line, next, now);
    if (more !== null) this.change({ line, next, more }, now);
  }

  private change(
    { line, next, more }: { readonly line: Line; readonly next: Line; readonly more: readonly QuickPrices[] },
    now: number,
  ): void {
    [this.current, this.next, this.leaving] = [next, null, line];
    this.changes += 1;
    this.changedMs = this.movesAtMs = now;
    this.movesAtOnce = MOST_ON_BOTH;
    this.changeTries = 0;
    this.changeAtMs = this.changeTimeOf(next);
    this.apart = next.quickCount - line.quickCount - more.length;
    for (const wanted of line.asked.values()) if (wanted.type === 'assetCtxs') line.unask(wanted);
    for (const { marks } of more) this.tellMarks(next, marks, now);
    if (this.current !== next) return;
    for (const [dex, { ctxs, atMs }] of next.lists) if (atMs > (line.pricesMs.get(dex) ?? 0)) this.takeList(next, dex, ctxs);
    next.lists.clear();
    this.place();
  }

  /** The books, the trades and the own prices come over a few at a time. The old line carries each of them until the new one does. */
  private moveSome(line: Line, leaving: Line, now: number): void {
    if (leaving.asked.size === 0 || now - this.changedMs >= MOVING_MS) return this.letGo();
    for (const [key, { wanted, sinceMs }] of this.moves) {
      if (wanted.type === 'l2') this.moveBook(this.coins.get(wanted.coin), now);
      if (this.current !== line) return;
      if (!this.moves.has(key) || now - sinceMs < MOVE_MS) continue;
      this.giveBack(line, key);
      // The others go before it.
      leaving.asked.delete(key);
      leaving.asked.set(key, wanted);
    }
    const early = now % MINUTE_MS < MOVES_OF_A_MINUTE_MS;
    if (!early || this.movesAtOnce === 1 || ![...leaving.asked.values()].some(({ type }) => type === 'l2')) this.marksGoOver(now);
    if (!early || now < this.movesAtMs) return;
    const waiting = [...leaving.asked].filter(([key, wanted]) => !this.moves.has(key) && !isFirst(wanted));
    // What was just stopped still counts at the exchange until it says so.
    const both = this.moves.size + (leaving.asked.has('fastAssetCtxs') ? 1 : 0) + line.stopping + leaving.stopping;
    const room = Math.max(0, this.movesAtOnce - both);
    for (const [key, wanted] of waiting.slice(0, room)) {
      this.moves.set(key, { wanted, sinceMs: now, books: [], bookMs: now });
      line.ask(wanted);
    }
    this.flush();
  }

  /** It comes over the new line from here on. */
  private cameOver(wanted: Subscription): void {
    if (!this.moves.delete(keyOf(wanted))) return;
    this.leaving?.unask(wanted);
    this.flush();
  }

  /** From here on the marks of every market come over the new line, also of those whose book doesn't yet. */
  private marksGoOver(now: number): void {
    const { current: line, leaving } = this;
    if (line === null || !leaving?.asked.has('fastAssetCtxs')) return;
    const more = saidSince(leaving, line, this.apart);
    if (more === null) return;
    const names = new Set([...this.coins.keys()].filter((name) => this.marksFrom(name) === leaving));
    leaving.unask({ type: 'fastAssetCtxs' });
    for (const { marks } of more)
      this.tellMarks(
        line,
        marks.filter(([name]) => names.has(name)),
        now,
      );
  }

  /** It stays with the old line for now. */
  private giveBack(line: Line, key: string): void {
    const move = this.moves.get(key);
    if (move === undefined) return;
    this.moves.delete(key);
    line.unask(move.wanted);
  }

  /** The exchange has no room for more at this address. What is held twice gives way, and then what somebody needs is asked for again. */
  private refused(line: Line): void {
    const { current, next, leaving } = this;
    if (line === next) return this.putOff('the exchange has no room for it');
    if (current === null || (next === null && this.moves.size === 0 && leaving?.asked.has('fastAssetCtxs') !== true)) return;
    if (next !== null) this.putOff('the exchange has no room for both');
    for (const key of this.moves.keys()) this.giveBack(current, key);
    this.movesAtMs = this.clock() + CHANGE_AGAIN_MS;
    this.movesAtOnce = 1;
    this.marksGoOver(this.clock());
    line.askUnansweredAgain();
    this.flush();
  }

  /** What the new line says of a book the old one still carries is held, every state of it. */
  private holdBook(line: Line, coin: Coin, message: L2Message): void {
    const move = this.moves.get(`l2:${coin.name}`);
    if (move === undefined || line.ending.has(coin.name)) return;
    const last = move.books.at(-1)?.book;
    let book: L2Book | undefined;
    try {
      book = 'whole' in message ? message.whole : last && l2Changed(last, message.change);
    } catch {}
    if (book === undefined || problemOf(book) !== null) {
      // It counts only from a whole right one on. Without one it soon goes back.
      move.books.length = 0;
      return;
    }
    const now = this.clock();
    if (move.books.length === 0) move.bookMs = now;
    move.books.push({ book, place: line.heard });
    this.moveBook(coin, now);
  }

  /**
   * A book and its marks go to the new line once that one has said the states that count here or later ones, and nothing from before its first book can
   * still come over the old one. What it said after that is told in its order. Two states of one time only show which is the later one when both have
   * been said.
   */
  private moveBook(coin: Coin | undefined, now: number): void {
    const { current: line, leaving } = this;
    const move = this.moves.get(`l2:${coin?.name}`);
    const [first, last] = [move?.books[0]?.book, move?.books.at(-1)?.book];
    if (!coin || !line || !leaving || !move || !first || !last) return;
    const { book: held } = coin;
    const told = held === null ? -1 : move.books.findLastIndex(({ book }) => book.timeMs === held.timeMs && sameLevels(book, held));
    if (held !== null && told < 0 && last.timeMs <= held.timeMs) return;
    if (held !== null && held.timeMs < first.timeMs && now - move.bookMs < SEEN_BY_BOTH_MS) return;
    const more = this.marksFrom(coin.name) === leaving ? saidSince(leaving, line, this.apart) : [];
    if (more === null) return;
    this.cameOver(move.wanted);
    coin.awaitsWhole = false;
    coin.renewAtMs = now + QUIET_BOOK_MS;
    const books = move.books.slice(told + 1).filter(({ book }) => told >= 0 || held === null || book.timeMs > held.timeMs);
    for (const one of [...books, ...more].sort((a, b) => a.place - b.place))
      if ('book' in one) this.takeBook(coin, one.book);
      else
        this.tellMarks(
          line,
          one.marks.filter(([name]) => name === coin.name),
          now,
        );
    // External: a whole book can come with the change that made it, which only that one knows to leave out. So what comes next is put on its own.
    if (told === move.books.length - 1) coin.book = last;
  }

  /** The old line ends. A book it still carried is away until the new one has it, the rest is asked for anew, and a chart reads again what was traded. */
  private letGo(): void {
    const { current: line, leaving } = this;
    if (leaving === null) return;
    this.leaving = null;
    this.moves.clear();
    leaving.close();
    const books: Coin[] = [];
    for (const wanted of leaving.asked.values()) {
      if (isFirst(wanted)) continue;
      line?.unask(wanted);
      if (wanted.type === 'trades') this.charts.hears(wanted.coin, null);
      const coin = wanted.type === 'l2' ? this.coins.get(wanted.coin) : undefined;
      if (coin) books.push(coin);
    }
    this.lose(books, 'the stream closed');
    this.place();
  }

  /** What a line brings before it carries the markets is only held. */
  private holdAhead(next: Line, channel: Json | undefined, payload: Json): void {
    const now = this.clock();
    if (channel === 'assetCtxs') {
      const { dex, ctxs } = this.listIn(payload);
      if (!this.fits(dex, ctxs)) return;
      next.pricesMs.set(dex, now);
      next.lists.set(dex, { ctxs, atMs: now });
    } else if (channel === 'fastAssetCtxs') this.marksOf(next, payload, now);
  }

  private tick(): void {
    const now = this.clock();
    const late = !this.tickWasLate && now - this.tickedMs >= LATE_TICK_MS;
    this.tickedMs = now;
    this.tickWasLate = late;
    const { current: line } = this;
    if (line === null) return;
    // A process that stood still has messages waiting: it reads them first and judges on the next tick.
    if (late) return;
    if (!line.open) {
      if (now - line.startedMs >= OPEN_MS) this.fail('the stream did not open');
      return;
    }
    if (now - line.heardMs >= SILENT_MS) return this.fail(`nothing was heard for ${SILENT_MS / 1000} s`);
    if (now - this.movedMs >= STILL_MS && this.readsBooks()) return this.fail(`no book changed for ${STILL_MS / 1000} s`);
    for (const [dex, atMs] of line.pricesMs)
      if (now - atMs >= PRICES_STALE_MS)
        return this.fail(`the ${dex === '' ? 'main' : dex} prices stood still for ${PRICES_STALE_MS / 1000} s`);
    if (now - line.startedMs >= HEALTHY_MS) this.attempts = 0;
    if (this.listingStale || (this.listing !== null && now - this.listing.atMs >= LISTING_MS)) this.refreshListing();
    this.changeOver(line, now);
    if (this.current !== line) return;
    let quiet = 0;
    for (const coin of this.coins.values()) {
      if (now < coin.renewAtMs) continue;
      if (coin.book !== null && coin.awaitsWhole) this.loseOne(coin, 'its whole book did not come');
      else if (coin.book === null) {
        coin.renewals += 1;
        this.renew(coin);
      } else if ((quiet += 1) <= QUIET_BOOKS_PER_TICK) this.renew(coin);
      if (this.current !== line) return;
    }
    for (const one of this.lines()) {
      if (one !== line && one.open && now - one.heardMs >= SILENT_MS) this.lineFails(one, `nothing was heard for ${SILENT_MS / 1000} s`);
      else this.trying(one, () => one.tick(now));
      if (this.current !== line) return;
      if (one.asked.has('fastAssetCtxs') && now - one.marksMs >= QUICK_STILL_MS) this.withoutQuickPrices(one, 'they stood still');
    }
    this.charts.tick(this.mostTraded);
  }

  private onMessage(line: Line, data: unknown): void {
    const now = this.clock();
    line.heardMs = this.lastHeardMs = now;
    line.heard += 1;
    this.messages += 1;
    let channel: Json | undefined;
    let payload: Json;
    try {
      const parsed: Json = JSON.parse(String(data));
      const message = obj(parsed, 'message');
      channel = message.channel;
      payload = message.data ?? null;
    } catch (error) {
      this.warnOnce('unreadable', `market reader: a message can't be read: ${messageOf(error)}`);
      this.lineFails(line, "a message can't be read");
      return;
    }
    if (channel === 'subscriptionResponse') this.answered(line, payload);
    else if (channel === 'error') {
      this.warnOnce('error', `market reader: the exchange refused a message: ${JSON.stringify(payload).slice(0, 200)}`);
      this.refused(line);
    } else if (line === this.next) this.holdAhead(line, channel, payload);
    else if (channel === 'trades') this.onTrades(line, payload);
    else if (channel === 'activeAssetCtx') this.onOwnPrices(line, payload, now);
    else if (channel === 'l2') this.onL2(line, payload);
    else if (channel === 'fastAssetCtxs') this.onFastPrices(line, payload, now);
    else if (line !== this.current) return;
    else if (channel === 'assetCtxs') this.onPrices(line, payload, now);
    if (this.current !== null && this.next?.open === true) this.changeWhenSame(this.current, this.next, now);
  }

  private onL2(line: Line, payload: Json): void {
    let message: L2Message;
    try {
      message = l2Message(payload);
    } catch (error) {
      const coin = this.coins.get(coinNamedIn(payload) ?? '');
      if (coin) this.loseOne(coin, messageOf(error));
      else {
        this.warnOnce('l2', `market reader: a book message can't be read: ${messageOf(error)}`);
        this.lineFails(line, "a book message can't be read");
      }
      return;
    }
    const coin = this.coins.get('whole' in message ? message.whole.coin : message.coin);
    if (!coin || !line.asked.has(`l2:${coin.name}`)) return;
    if (line !== this.carrierOf({ type: 'l2', coin: coin.name })) return this.holdBook(line, coin, message);
    const before = coin.book;
    // It was left and asked for again: until the exchange says that the old one has ended, only a book made after that is the new one.
    const old = line.ending.has(coin.name) && !('whole' in message && message.whole.timeMs >= coin.askedMs);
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
    if ('whole' in message && !old) coin.awaitsWhole = false;
    this.takeBook(coin, book);
    if (line === this.leaving) this.moveBook(coin, this.clock());
  }

  private takeBook(coin: Coin, book: L2Book): void {
    const now = this.clock();
    const before = coin.book;
    if (before !== null && book.timeMs < before.timeMs) return;
    const problem = problemOf(book);
    if (problem !== null) {
      this.loseOne(coin, problem);
      return;
    }
    const moved = before === null || before.timeMs < coin.newestMs || !sameLevels(before, book);
    if (moved) this.movedMs = now;
    if (before === null) coin.wholeAtMs = now;
    coin.book = book;
    coin.opens = false;
    // After a cut the line can lead to a server that is a moment behind. Its book waits for the change that makes it the newest.
    const behind = book.timeMs < coin.newestMs;
    if (!coin.awaitsWhole) coin.renewAtMs = now + (behind ? RETRY_MS : QUIET_BOOK_MS);
    if (behind) return;
    coin.newestMs = Math.min(book.timeMs, now + CLOCKS_APART_MS);
    if (!moved) return;
    coin.toldAway = false;
    const { told } = coin;
    const side = (at: 0 | 1) => toldSide(book.sides[at], told?.book.sides[at], told?.sides[at]);
    const [bids, asks] = [side(0), side(1)];
    coin.told = { book, sides: [bids, asks] };
    this.tell('onBook', () => this.events.onBook({ coin: coin.name, timeMs: book.timeMs, bids, asks }));
  }

  private onTrades(line: Line, payload: Json): void {
    const byCoin = new Map<Coin, Json[]>();
    const rows = Array.isArray(payload) ? payload : [payload];
    for (const row of rows) {
      const name = row !== null && typeof row === 'object' && !Array.isArray(row) && typeof row.coin === 'string' ? row.coin : null;
      if (name === null) {
        this.warnOnce('trades', "market reader: a trade that names no market can't be read");
        this.lineFails(line, "a trade can't be read");
        return;
      }
      const coin = this.coins.get(name);
      if (coin) byCoin.set(coin, [...(byCoin.get(coin) ?? []), row]);
    }
    for (const [coin, raw] of byCoin) {
      let trades;
      try {
        trades = coin.trades.of(raw.map(tradeOf));
      } catch (error) {
        this.charts.hears(coin.name, this.clock());
        this.loseOne(coin, messageOf(error));
        continue;
      }
      if (trades.length === 0) continue;
      this.charts.grow(coin.name, trades);
      // A trade made while the coin has no real price is not passed on.
      if (coin.prices === null || (coin.book === null && this.hasBook(coin) && !coin.opens)) continue;
      this.tell('onTrades', () => this.events.onTrades(coin.name, trades));
    }
  }

  private listIn(payload: Json): { readonly dex: string; readonly ctxs: readonly Json[] } {
    const data = obj(payload, 'prices');
    return { dex: str(data.dex, 'market list'), ctxs: arr(data.ctxs, 'asset contexts') };
  }

  /** A list of another length names other markets than the one that was read last. */
  private fits(dex: string, ctxs: readonly Json[]): boolean {
    if (ctxs.length === this.listing?.lists.get(dex)?.places.length) return true;
    this.listingStale = true;
    this.refreshListing();
    return false;
  }

  private onPrices(line: Line, payload: Json, now: number): void {
    let list;
    try {
      list = this.listIn(payload);
    } catch (error) {
      this.warnOnce('prices', `market reader: the prices can't be read: ${messageOf(error)}`);
      this.fail("the prices can't be read");
      return;
    }
    const { dex, ctxs } = list;
    if (!line.pricesMs.has(dex) || !this.fits(dex, ctxs)) return;
    line.pricesMs.set(dex, now);
    this.takeList(line, dex, ctxs);
  }

  private takeList(line: Line, dex: string, ctxs: readonly Json[]): void {
    const now = this.clock();
    for (const coin of this.coins.values()) {
      if (coin.dex !== dex || coin.place === null || now - coin.ownPricesMs < OWN_PRICES_MS) continue;
      this.takePrices(coin, { raw: ctxs[coin.place], listed: true }, now);
      if (this.current !== line) return;
    }
  }

  private onOwnPrices(line: Line, payload: Json, now: number): void {
    const name = payload !== null && typeof payload === 'object' && !Array.isArray(payload) ? payload.coin : null;
    if (typeof name !== 'string') {
      this.warnOnce('prices', "market reader: prices that name no market can't be read");
      this.lineFails(line, "the prices can't be read");
      return;
    }
    const wanted = { type: 'activeAssetCtx', coin: name } as const;
    const coin = this.coins.get(name);
    if (!coin || !line.asked.has(keyOf(wanted))) return;
    coin.ownPricesMs = now;
    this.takePrices(coin, { raw: obj(payload, 'prices').ctx, listed: false }, now);
  }

  private marksOf(line: Line, payload: Json, now: number): QuickPrices['marks'] {
    try {
      return line.takeMarks(fastAssetCtxsMessage(payload), now);
    } catch (error) {
      this.withoutQuickPrices(line, `they can't be read: ${messageOf(error)}`);
      return [];
    }
  }

  /** The other prices go on without them, each with its own mark. */
  private withoutQuickPrices(line: Line, why: string): void {
    this.warnOnce('fastPrices', `market reader: no quick prices: ${why}`);
    if (line === this.next) return this.putOff('it has no quick prices');
    if (line === this.leaving) line.unask({ type: 'fastAssetCtxs' });
    line.quickPricesBroken = true;
    line.marks.clear();
    this.place();
  }

  private onFastPrices(line: Line, payload: Json, now: number): void {
    if (line.asked.has('fastAssetCtxs')) this.tellMarks(line, this.marksOf(line, payload, now), now);
  }

  private tellMarks(line: Line, marks: QuickPrices['marks'], now: number): void {
    for (const [name, mark] of marks) {
      if (this.marksFrom(name) !== line) continue;
      const coin = this.coins.get(name);
      if (coin && coin.place !== null && coin.prices !== null) this.emitPrices(coin, { ...coin.prices, mark }, now);
    }
  }

  private takePrices(coin: Coin, { raw, listed }: { readonly raw: Json | undefined; readonly listed: boolean }, now: number): void {
    let prices: RealPrices;
    try {
      prices = pricesOf(coin.name, raw);
    } catch (error) {
      const known = coin.prices === null && coin.toldAway;
      if (!known) this.loseOne(coin, messageOf(error));
      return;
    }
    this.emitPrices(coin, { ...prices, listed, mark: this.marksFrom(coin.name)?.marks.get(coin.name) ?? prices.mark }, now);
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
