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
import { isFirst, keyOf, Line, type Message } from './line.js';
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
const MOST_AT_ONE_ADDRESS = 1_000;
const MOST_SUBSCRIPTIONS = 900;
/** External: one market's own prices come every second, so the busiest markets ask for them beside their list's. */
const MOST_OWN_PRICES = 150;
const OWN_PRICES_MS = 5_000;
/** A price that has not changed is told again this often, so a quiet market is never taken for one whose prices stopped. */
const SAME_PRICES_AGAIN_MS = 15_000;
/**
 * External: the exchange ends every connection after about three hours, and what is told in between is lost. So a second one takes over before that.
 * It also goes by what came over it, in case the exchange counts that.
 */
const CHANGE_AFTER_MS = 7_500_000;
const CHANGE_AFTER_MESSAGES = 2_500_000;
/** The second one says the same as the first within a second of its opening. After this long it is given up. */
const SAME_MS = 30_000;
const CHANGE_AGAIN_MS = 30_000;
const CHANGE_AGAIN_MAX_MS = 300_000;
/** What comes over after the change, a few each second: several copies at one address may change at the same time. */
const MOVED_PER_TICK = 4;
const MOST_ON_BOTH = 8;
const MOVING_MS = 600_000;
const OWN_PRICE_AGREES_MS = 5_000;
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
  /** After how long, or how many messages, another connection takes over. Less only to measure it. */
  readonly changeAfter?: { readonly ms?: number; readonly messages?: number };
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
  prices: RealPrices | null;
  /** When its own prices last came, beside its list's. */
  ownPricesMs: number;
  /** The quick prices that came after its own, and count as soon as it has no own ones any more. */
  afterOwn: RealPrices | null;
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
] as const satisfies readonly (keyof RealPrices)[];
const samePrices = (a: RealPrices, b: RealPrices): boolean => PRICE_FIGURES.every((key) => a[key] === b[key]);
const sameLevels = (a: L2Book, b: L2Book): boolean =>
  ([0, 1] as const).every(
    (side) =>
      a.sides[side].length === b.sides[side].length &&
      a.sides[side].every((level, at) => level.px === b.sides[side][at]?.px && level.sz === b.sides[side][at]?.sz),
  );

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
  /** From before the next line opens until the leaving one has ended, some of the busiest markets' own prices make room for what stands on both. */
  private changing = false;
  private changeAtMs = NEVER;
  private changeTries = 0;
  private changedMs = 0;
  private changes = 0;
  /** Since when the two lines say different prices of a coin that is about to come over. */
  private readonly apartMs = new Map<string, number>();
  private readonly changeAfter: { readonly ms: number; readonly messages: number };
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
    this.changeAfter = { ms: CHANGE_AFTER_MS, messages: CHANGE_AFTER_MESSAGES, ...options.changeAfter };
    this.info = new InfoLine(options.fetch ?? platformFetch, this.clock, options.unpaced ?? false);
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
        prices: null,
        ownPricesMs: Number.NEGATIVE_INFINITY,
        afterOwn: null,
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
      books: [...(this.current?.asked.values() ?? [])].filter(({ type }) => type === 'l2').length,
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
    this.changing = false;
    this.changeAtMs = NEVER;
    this.apartMs.clear();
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
      coin.prices = null;
      coin.ownPricesMs = Number.NEGATIVE_INFINITY;
      coin.afterOwn = null;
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
    if (this.current?.asked.has(keyOf(wanted)) !== true) return;
    coin.renewAtMs = NEVER;
    coin.askedMs = this.clock();
    this.current.askAgain(wanted);
    this.flush();
  }

  private openBook(line: Line, coin: Coin): void {
    if (line.asked.has(`l2:${coin.name}`)) return;
    if (line === this.current) {
      coin.opens = coin.prices !== null;
      coin.askedMs = this.clock();
    }
    line.ask({ type: 'l2', coin: coin.name });
  }

  private closeBook(line: Line, coin: Coin): void {
    if (!line.unask({ type: 'l2', coin: coin.name })) return;
    line.ahead.books.delete(coin.name);
    if (line !== this.current) return;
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

  /** What is not first comes over one line only, except for the moment in which it changes to the other. */
  private ask(line: Line, wanted: Subscription): void {
    if (this.leaving?.asked.has(keyOf(wanted)) !== true) line.ask(wanted);
  }

  /** False when no line had it. */
  private unask(wanted: Subscription): boolean {
    const held = this.lines().filter((line) => line.unask(wanted));
    if (held.length > 0 && wanted.type === 'trades') this.charts.hears(wanted.coin, null);
    return held.length > 0;
  }

  /** From here on its quick prices and its list's count at once, also the one that came since its last own price. */
  private endOwnPrices(coin: Coin): void {
    if (!this.unask({ type: 'activeAssetCtx', coin: coin.name })) return;
    const { afterOwn } = coin;
    coin.ownPricesMs = Number.NEGATIVE_INFINITY;
    coin.afterOwn = null;
    if (afterOwn !== null && coin.prices !== null) this.emitPrices(coin, afterOwn, this.clock());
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
    const most = Math.floor((MOST_SUBSCRIPTIONS - fixed) / 2);
    for (const coin of this.coins.values()) {
      coin.place = places.get(coin.name)?.at ?? null;
      (coin.place === null || followed.length >= most ? missing : followed).push(coin);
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
    if (![...line.asked.values()].some(({ type }) => type === 'l2')) line.movedMs = this.clock();
    this.placeFirst(line, followed);
    if (this.next?.open === true) this.placeFirst(this.next, followed);
    const volumeOf = (coin: Coin) => places.get(coin.name)?.dayVolume ?? ZERO;
    const byVolume = [...followed].sort((a, b) => (volumeOf(a) === volumeOf(b) ? 0 : volumeOf(a) > volumeOf(b) ? -1 : 1));
    this.mostTraded = byVolume.map((coin) => coin.name);
    const first = fixed + followed.filter((coin) => this.hasBook(coin)).length;
    const own = Math.min(MOST_SUBSCRIPTIONS - first - followed.length, MOST_OWN_PRICES, followed.length);
    const ownNow = this.changing ? own - first - MOST_ON_BOTH : own;
    byVolume.forEach((coin, at) => {
      if (at < ownNow) this.ask(line, { type: 'activeAssetCtx', coin: coin.name });
      else this.endOwnPrices(coin);
    });
    for (const coin of followed) this.ask(line, { type: 'trades', coin: coin.name });
    this.flush();
  }

  private placeFirst(line: Line, followed: readonly Coin[]): void {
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
    for (const coin of followed)
      if (this.hasBook(coin)) this.openBook(line, coin);
      else this.closeBook(line, coin);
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
    if (method !== 'subscribe' || line !== this.current || wanted.type === 'assetCtxs' || wanted.type === 'fastAssetCtxs') return;
    const coin = this.coins.get(wanted.coin);
    if (wanted.type === 'l2') {
      if (!coin) return;
      coin.awaitsWhole = true;
      coin.renewAtMs = now + Math.min(RENEW_MAX_MS, WHOLE_BOOK_MS * 2 ** coin.renewals);
    } else if (wanted.type === 'trades' && this.leaving?.asked.has(keyOf(wanted)) !== true) {
      coin?.trades.startsAt(now);
      this.charts.hears(wanted.coin, now);
    }
  }

  private answered(line: Line, payload: Json): void {
    const message = line.answered(payload);
    // Each subscription begins with the last trades from before it, so from here on none is missed.
    if (line === this.current && message?.method === 'subscribe' && message.wanted.type === 'trades') this.leaving?.unask(message.wanted);
    this.flush();
  }

  // One line takes over from another

  private changeTimeOf({ startedMs }: Line): number {
    return startedMs + this.changeAfter.ms * (1 + Math.random() / 8);
  }

  private changeOver(line: Line, now: number): void {
    const { next, leaving } = this;
    if (leaving !== null) return this.moveSome(line, leaving, now);
    if (next !== null) {
      if (next.open ? now - next.openedMs >= SAME_MS : now - next.startedMs >= OPEN_MS)
        this.putOff(next.open ? `it did not say the same within ${SAME_MS / 1000} s` : 'it did not open');
      return;
    }
    if (line.messages >= this.changeAfter.messages && this.changeTries === 0) this.changeAtMs = Math.min(this.changeAtMs, now);
    if (now < this.changeAtMs) return;
    if (!this.changing) {
      this.changing = true;
      this.place();
    } else if (line.settled) {
      const first = [...line.asked.values()].filter(isFirst).length;
      if (line.asked.size + first + MOST_ON_BOTH > MOST_AT_ONE_ADDRESS) return this.putOff('there is no room for both');
      try {
        this.next = this.openLine();
      } catch (error) {
        this.putOff(`it can't open: ${messageOf(error)}`);
      }
    }
  }

  /** The one that carries the markets stays, and another one is tried a little later. */
  private putOff(why: string): void {
    this.next?.close();
    this.next = null;
    this.changing = false;
    this.changeAtMs = this.clock() + Math.min(CHANGE_AGAIN_MAX_MS, CHANGE_AGAIN_MS * 2 ** this.changeTries);
    this.changeTries += 1;
    this.warnOnce('change', `market reader: a second stream did not take over: ${why}; the first one stays`);
    this.place();
  }

  /**
   * True when nothing is lost and nothing comes twice if the markets change to it now: it has every list and every book, each from where the first line
   * has got to and none of them behind, and the same quick prices, which carry no time. External: two lines say the same nearly always, and otherwise
   * again within half a second (28 Dec 2026).
   */
  private saysTheSame(line: Line, next: Line): boolean {
    for (const dex of line.pricesMs.keys()) if (!next.ahead.lists.has(dex)) return false;
    const quick = !line.quickPricesBroken && !next.quickPricesBroken;
    for (const { name, place, book: held } of this.coins.values()) {
      if (place === null) continue;
      if (line.asked.has(`l2:${name}`)) {
        const books = next.ahead.books.get(name);
        const [first, last] = [books?.[0], books?.at(-1)];
        if (books === undefined || first === undefined || last === undefined) return false;
        if (held === null) continue;
        if (books.some((book) => problemOf(book) !== null)) return false;
        if (first.timeMs > held.timeMs && !sameLevels(first, held)) return false;
        if (last.timeMs < held.timeMs && !sameLevels(last, held)) return false;
      }
      const [here, there] = [line.quickPrices.get(name), next.quickPrices.get(name)];
      if (quick && (here?.mark !== there?.mark || here?.oracle !== there?.oracle)) return false;
    }
    return true;
  }

  private change(line: Line, next: Line, now: number): void {
    [this.current, this.next, this.leaving] = [next, null, line];
    this.changes += 1;
    this.changedMs = now;
    this.changeTries = 0;
    this.changeAtMs = this.changeTimeOf(next);
    next.movedMs = now;
    const { books, lists } = next.ahead;
    for (const wanted of [...line.asked.values()]) if (isFirst(wanted)) line.unask(wanted);
    for (const coin of this.coins.values()) {
      const ahead = books.get(coin.name);
      if (ahead === undefined || !this.hasBook(coin)) continue;
      coin.awaitsWhole = false;
      for (const book of ahead) this.takeBook(next, coin, book, now);
      if (this.current !== next) return;
    }
    for (const [dex, { ctxs, atMs }] of lists)
      if (atMs > (line.pricesMs.get(dex) ?? 0)) this.takeList({ line: next, dex, ctxs, now, before: true });
    books.clear();
    lists.clear();
    this.place();
  }

  /** The trades and the own prices come over a few at a time. The old line carries each of them until the new one does. */
  private moveSome(line: Line, leaving: Line, now: number): void {
    if (leaving.asked.size === 0 || now - this.changedMs >= MOVING_MS) return this.letGo();
    const waiting = [...leaving.asked.values()].filter((wanted) => !line.asked.has(keyOf(wanted)));
    const onBoth = leaving.asked.size - waiting.length;
    for (const wanted of waiting.slice(0, Math.min(MOVED_PER_TICK, MOST_ON_BOTH - onBoth))) line.ask(wanted);
    this.flush();
  }

  /** The old line ends. What only it still carried is asked for anew, and a chart reads again what was traded meanwhile. */
  private letGo(): void {
    const { current: line, leaving } = this;
    if (leaving === null) return;
    this.leaving = null;
    this.changing = false;
    this.apartMs.clear();
    leaving.close();
    for (const wanted of leaving.asked.values()) {
      if (wanted.type === 'trades') this.charts.hears(wanted.coin, null);
      line?.unask(wanted);
    }
    this.place();
  }

  /** What a line brings before it carries the markets is only held. */
  private holdAhead(next: Line, channel: Json | undefined, payload: Json, now: number): void {
    const { books, lists } = next.ahead;
    if (channel === 'l2') {
      const message = l2Message(payload);
      const name = 'whole' in message ? message.whole.coin : message.coin;
      const before = books.get(name) ?? [];
      const last = before.at(-1);
      const book = 'whole' in message ? message.whole : last && l2Changed(last, message.change);
      if (book === undefined) return;
      const heldMs = this.coins.get(name)?.book?.timeMs ?? NEVER;
      const all = [...before, book];
      const reached = all.findLastIndex(({ timeMs }) => timeMs <= heldMs);
      books.set(name, all.slice(Math.max(0, reached)));
    } else if (channel === 'assetCtxs') {
      const { dex, ctxs } = this.listIn(payload);
      if (!this.fits(dex, ctxs)) return;
      next.pricesMs.set(dex, now);
      lists.set(dex, { ctxs, atMs: now });
    } else if (channel === 'fastAssetCtxs') this.quickPricesOf(next, payload);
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
    if (now - line.movedMs >= STILL_MS && [...line.asked.values()].some(({ type }) => type === 'l2'))
      return this.fail(`no book changed for ${STILL_MS / 1000} s`);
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
    }
    this.charts.tick(this.mostTraded);
  }

  private onMessage(line: Line, data: unknown): void {
    const now = this.clock();
    line.heardMs = this.lastHeardMs = now;
    line.messages += 1;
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
    } else if (line === this.next) this.holdAhead(line, channel, payload, now);
    else if (channel === 'trades') this.onTrades(line, payload);
    else if (channel === 'activeAssetCtx') this.onOwnPrices(line, payload, now);
    else if (line !== this.current) return;
    else if (channel === 'l2') this.onL2(line, payload, now);
    else if (channel === 'assetCtxs') this.onPrices(line, payload, now);
    else if (channel === 'fastAssetCtxs') this.onFastPrices(line, payload, now);
    if (this.current !== null && this.next?.open === true && this.saysTheSame(this.current, this.next))
      this.change(this.current, this.next, now);
  }

  private onL2(line: Line, payload: Json, now: number): void {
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
    this.takeBook(line, coin, book, now);
  }

  private takeBook(line: Line, coin: Coin, book: L2Book, now: number): void {
    const before = coin.book;
    if (before !== null && book.timeMs < before.timeMs) return;
    const problem = problemOf(book);
    if (problem !== null) {
      this.loseOne(coin, problem);
      return;
    }
    const moved = before === null || before.timeMs < coin.newestMs || !sameLevels(before, book);
    if (moved) line.movedMs = now;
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
    const side = (at: 0 | 1) => book.sides[at].map(({ px, sz }) => ({ px, sz }));
    this.tell('onBook', () => this.events.onBook({ coin: coin.name, timeMs: book.timeMs, bids: side(0), asks: side(1) }));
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
    this.takeList({ line, dex, ctxs, now, before: false });
  }

  /** `before`: the list came before the last mark did, so of a coin that has one only the rest of it is new. */
  private takeList(of: { line: Line; dex: string; ctxs: readonly Json[]; now: number; before: boolean }): void {
    const { line, dex, ctxs, now, before } = of;
    for (const coin of this.coins.values()) {
      if (coin.dex !== dex || coin.place === null || now - coin.ownPricesMs < OWN_PRICES_MS) continue;
      this.takePrices(coin, ctxs[coin.place], now, before ? coin.prices : null);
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
    const ctx = obj(payload, 'prices').ctx;
    // It changes to the new line when both say the same. Until then the new one may be a moment behind, and an older price would come after a newer one.
    if (line === this.current && this.leaving?.asked.has(keyOf(wanted)) === true) {
      const sinceMs = this.apartMs.get(name) ?? now;
      this.apartMs.set(name, sinceMs);
      const same =
        coin.prices === null || (ctx !== null && typeof ctx === 'object' && !Array.isArray(ctx) && ctx.markPx === coin.prices.mark);
      if (!same && now - sinceMs < OWN_PRICE_AGREES_MS) return;
      this.leaving.unask(wanted);
      this.flush();
    }
    coin.ownPricesMs = now;
    coin.afterOwn = null;
    this.takePrices(coin, ctx, now);
  }

  /** Null: they can't be read, and the lists' prices go on without them. */
  private quickPricesOf(line: Line, payload: Json): { readonly [coin: string]: Json } | null {
    try {
      const pushed = fastAssetCtxsMessage(payload);
      line.takeQuickPrices(pushed);
      return pushed;
    } catch (error) {
      this.warnOnce('fastPrices', `market reader: fast prices can't be read; keeping list prices: ${messageOf(error)}`);
      line.quickPricesBroken = true;
      line.unask({ type: 'fastAssetCtxs' });
      this.flush();
      return null;
    }
  }

  private onFastPrices(line: Line, payload: Json, now: number): void {
    if (!line.asked.has('fastAssetCtxs')) return;
    const pushed = this.quickPricesOf(line, payload);
    if (pushed === null) return;
    for (const [name, raw] of Object.entries(pushed)) {
      const coin = this.coins.get(name);
      if (!coin || coin.place === null || coin.prices === null) continue;
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const markPx = raw.markPx;
      if (typeof markPx !== 'string') continue;
      let mark: string;
      try {
        if (amt(markPx, 'mark price') <= ZERO) continue;
        mark = markPx;
      } catch {
        continue;
      }
      let oracle = coin.prices.oracle;
      if (typeof raw.oraclePx === 'string') {
        try {
          if (amt(raw.oraclePx, 'oracle price') > ZERO) oracle = raw.oraclePx;
        } catch {}
      }
      const prices = { ...coin.prices, mark, oracle };
      if (now - coin.ownPricesMs < OWN_PRICES_MS) coin.afterOwn = prices;
      else this.emitPrices(coin, prices, now);
      if (this.current !== line) return;
    }
  }

  private takePrices(coin: Coin, raw: Json | undefined, now: number, last: RealPrices | null = null): void {
    let prices: RealPrices;
    try {
      prices = pricesOf(coin.name, raw);
    } catch (error) {
      const known = coin.prices === null && coin.toldAway;
      if (!known) this.loseOne(coin, messageOf(error));
      return;
    }
    this.emitPrices(coin, last === null ? prices : { ...prices, mark: last.mark, oracle: last.oracle }, now);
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
