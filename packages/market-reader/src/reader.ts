import { ZERO, type Amount } from "@intafaced/ledger-client/money";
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
} from "@intafaced/venue-hyperliquid/public-wire";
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
} from "./door.js";
import {
  Candles,
  type CandleAsk,
  type CandlesSoFar,
  type CandleWindow,
} from "./candles.js";
import { FUNDINGS_PER_READ, InfoLine, type LineReport } from "./info.js";
import { listOf, pricesOf, type MarketList } from "./listing.js";
import { MinuteBudget } from "./pace.js";
import { SeriesCache } from "./series.js";
import { NewTrades, tradeOf } from "./trades.js";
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
} from "./types.js";

const TICK_MS = 1_000;
/** A look at what rests far from the price: everybody who looks at one market shares one read. */
const WIDE_BOOK_MS = 5_000;
const PING_MS = 4_000;
const OPEN_MS = 20_000;
const SILENT_MS = 10_000;
const STILL_MS = 15_000;
/** External: a list's prices come every 20 seconds. One that stands still is asked for anew no more often than this. */
const PRICES_STALE_MS = 50_000;
/** External: a list and its names differed for two minutes (28 Dec 2026), on every connection. One that still does after this ends the connection. */
const UNFIT_MOST_MS = 3 * PRICES_STALE_MS;
/** External: the quick prices come every second. */
const QUICK_PRICES_MS = 5_000;
/** One part in so many. External: a list's mark was never further than 0.55 % from the quick one (11,988 of them, 28 Dec 2026). */
const OTHER_MARKET = 100n;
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
  prices: RealPrices | null;
  /** Its newest mark that came with its name, over this connection. */
  quickMark: string | null;
  /** When its own prices last came, beside its list's. */
  ownPricesMs: number;
  /** When all its figures last came, from its list or its own prices. The quick ones bring only the mark. */
  figuresMs: number;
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
  readonly lists: ReadonlyMap<
    string,
    MarketList & { readonly askedMs: number }
  >;
}

interface Message {
  readonly method: "subscribe" | "unsubscribe";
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
  /**
   * The books it was told to stop, each with the number of the last such message, until it has confirmed the request after that. What comes before is
   * still the old one.
   */
  readonly ending: Map<string, number>;
  fastPricesBroken: boolean;
  /** When each list last came, also one that names other markets than the one that was read. */
  readonly pricesMs: Map<string, number>;
  /** When one that stood still was last asked for anew. */
  readonly renewedMs: Map<string, number>;
  /**
   * The lists that didn't fit their names, since when. Their prices name no market, so none counts until names asked for after `atMs` fit: after the
   * last one that didn't fit, and once more after the first that does (`fits`), because the names may have changed places in between.
   */
  readonly unfit: Map<
    string,
    {
      readonly sinceMs: number;
      readonly atMs: number;
      readonly fits: boolean;
      readonly renewed: boolean;
    }
  >;
  quickMs: number;
}

const NEVER = Number.POSITIVE_INFINITY;
const dexOfCoin = (coin: string): string =>
  coin.includes(":") ? coin.slice(0, coin.indexOf(":")) : "";
const keyOf = (wanted: Subscription): string =>
  wanted.type === "fastAssetCtxs"
    ? "fastAssetCtxs"
    : `${wanted.type}:${wanted.type === "assetCtxs" ? wanted.dex : wanted.coin}`;
const PRICE_FIGURES = [
  "mark",
  "oracle",
  "dayOpen",
  "funding",
  "openInterest",
  "dayBaseVolume",
  "dayVolume",
] as const satisfies readonly (keyof RealPrices)[];
const samePrices = (a: RealPrices, b: RealPrices): boolean =>
  PRICE_FIGURES.every((key) => a[key] === b[key]);
const sameLevels = (a: L2Book, b: L2Book): boolean =>
  ([0, 1] as const).every(
    (side) =>
      a.sides[side].length === b.sides[side].length &&
      a.sides[side].every(
        (level, at) =>
          level.px === b.sides[side][at]?.px &&
          level.sz === b.sides[side][at]?.sz,
      ),
  );

function problemOf(book: L2Book): string | null {
  const [bid, ask] = [book.sides[0][0], book.sides[1][0]];
  if (bid === undefined || ask === undefined)
    return "one side of its book is empty";
  return bid.price >= ask.price
    ? "its best bid is not below its best ask"
    : null;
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
  private readonly wideBooks = new Map<
    string,
    { readonly atMs: number; readonly read: Promise<RealBook> }
  >();
  private readonly coins = new Map<string, Coin>();
  private readonly asked = new Map<string, Subscription>();
  /** What waits to be sent: the lists of prices and the books go before the rest. */
  private lastNo = 0;
  private readonly queues: Readonly<Record<"first" | "rest", Message[]>> = {
    first: [],
    rest: [],
  };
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
    this.log =
      options.warn ?? ((message) => process.stderr.write(`${message}\n`));
    this.info = new InfoLine(
      options.fetch ?? platformFetch,
      this.clock,
      options.unpaced ?? false,
    );
    this.sends = new MinuteBudget(this.clock);
    this.charts = new Candles(
      {
        ask: (want, turn, signal) => {
          const asked = this.info.ask(
            { type: "candleSnapshot", ...want },
            turn,
            signal,
          );
          return {
            ...asked,
            answer: asked.answer.then((rows) =>
              this.rowsOf("candles", rows, candleOf),
            ),
          };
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
    const listing =
      known !== null &&
      !this.listingStale &&
      this.clock() - known.atMs < MARKETS_FRESH_MS
        ? known
        : await this.readListing();
    return [...listing.lists.values()].flatMap((list) => list.markets);
  }

  /** The whole list of coins to follow: a coin that is no longer in it is dropped. */
  watch(coins: readonly string[]): void {
    this.mustBeOpen();
    const wanted = new Set(coins.map(coinOf));
    for (const coin of this.coins.values())
      if (!wanted.has(coin.name)) this.forget(coin);
    for (const name of wanted) {
      if (this.coins.has(name)) continue;
      this.coins.set(name, {
        name,
        dex: dexOfCoin(name),
        place: null,
        book: null,
        prices: null,
        quickMark: null,
        ownPricesMs: Number.NEGATIVE_INFINITY,
        figuresMs: Number.NEGATIVE_INFINITY,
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
      this.ticker = setInterval(
        () => this.safely("tick", () => this.tick()),
        TICK_MS,
      );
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
  async candles(
    q: CandleWindow & {
      readonly turn?: ReadTurn;
      readonly signal?: AbortSignal;
    },
  ): Promise<readonly RealCandle[]> {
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
    turn = "person",
    signal,
    ...q
  }: CandleWindow & {
    readonly turn?: ReadTurn;
    readonly signal?: AbortSignal;
  }): CandleAsk {
    this.mustBeOpen();
    const coin = coinOf(q.coin);
    intervalMsOf(interval);
    checkWindow(startMs, endMs);
    return {
      coin,
      interval,
      startMs,
      endMs,
      turn,
      ...(signal ? { signal } : {}),
    };
  }

  /** The book joined in wide steps. `onBook` has the one that counts, and only what a large market order needs behind it is taken from here. */
  async wideBook(q: {
    readonly coin: string;
    readonly figures: BookFigures;
  }): Promise<RealBook> {
    this.mustBeOpen();
    const coin = coinOf(q.coin);
    const now = this.clock();
    for (const [key, one] of this.wideBooks)
      if (now - one.atMs >= WIDE_BOOK_MS) this.wideBooks.delete(key);
    const key = `${coin} ${q.figures}`;
    const known = this.wideBooks.get(key);
    if (known) return known.read;
    const read = this.info
      .ask({ type: "l2Book", coin, figures: q.figures }, "person")
      .answer.then((answer): RealBook => {
        const message = l2Message({ s: answer });
        if (!("whole" in message) || message.whole.coin !== coin)
          throw new MarketReaderError(
            "down",
            `${coin}: another market's book came`,
          );
        const { timeMs, sides } = message.whole;
        const side = (at: 0 | 1) => sides[at].map(({ px, sz }) => ({ px, sz }));
        return { coin, timeMs, bids: side(0), asks: side(1) };
      });
    this.wideBooks.set(key, { atMs: now, read });
    // One that failed is asked again at once.
    read.catch(
      () =>
        this.wideBooks.get(key)?.read === read && this.wideBooks.delete(key),
    );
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
    const { startMs, turn = "person", signal } = q;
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
        for (
          let page = 0;
          page < MOST_FUNDING_PAGES && next <= toMs;
          page += 1
        ) {
          if (signal?.aborted)
            throw new MarketReaderError("aborted", "the read was cancelled");
          const answer = await this.info.ask(
            { type: "fundingHistory", coin, startMs: next, endMs: toMs },
            turn,
            signal,
          ).answer;
          const more = this.rowsOf("funding rates", answer, fundingOf);
          rows.push(...more);
          const last = more.at(-1);
          if (last === undefined || more.length < FUNDINGS_PER_READ)
            return rows;
          next = last.timeMs + 1;
        }
        if (next <= toMs)
          throw new MarketReaderError(
            "refused",
            "the funding history asked for is too long for one read",
          );
        return rows;
      },
    });
  }

  status(): MarketReaderStatus {
    return {
      lastHeardMs: this.lastHeardMs,
      coins: this.coins.size,
      away: [...this.coins.values()]
        .filter(
          (coin) =>
            (coin.book === null && this.hasBook(coin)) || coin.prices === null,
        )
        .map((coin) => coin.name),
      subscriptions: this.asked.size,
      books: [...this.asked.values()].filter(({ type }) => type === "l2")
        .length,
      messages: this.messages,
      restarts: this.restarts,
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
    this.lose([...this.coins.values()], "the reader is closed");
    this.charts.save();
    this.info.close();
    this.coins.clear();
  }

  private mustBeOpen(): void {
    if (this.closed)
      throw new MarketReaderError("closed", "the reader is closed");
  }

  private rowsOf<Row extends object>(
    what: string,
    answer: Json,
    read: (raw: Json) => Row,
  ): Row[] {
    try {
      const timeOf = (row: Row) =>
        "openMs" in row
          ? Number(row.openMs)
          : "timeMs" in row
            ? Number(row.timeMs)
            : 0;
      return arr(answer, what)
        .map(read)
        .sort((a, b) => timeOf(a) - timeOf(b));
    } catch (error) {
      throw new MarketReaderError(
        "down",
        `the ${what} can't be read: ${messageOf(error)}`,
      );
    }
  }

  private readListing(): Promise<Listing> {
    this.listingInFlight ??= this.askListing()
      .then((listing) => {
        this.listing = listing;
        this.listingStale = false;
        if (this.link?.open === true) this.safely("list", () => this.place());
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
    const lists = new Map<string, MarketList & { readonly askedMs: number }>();
    const read = async (dex: RealMarket["dex"]) => {
      const [name, askedMs] = [dex?.name ?? "", this.clock()];
      const answer = await this.info.ask(
        { type: "metaAndAssetCtxs", dex: name },
        "first",
      ).answer;
      try {
        return { ...listOf(answer, dex, warn), askedMs };
      } catch (error) {
        throw new MarketReaderError(
          "down",
          `the list of markets can't be read: ${messageOf(error)}`,
        );
      }
    };
    lists.set("", await read(null));
    if (this.dexs.length === 0) return { atMs: this.clock(), lists };
    let named: Json[] = [];
    try {
      named = arr(
        await this.info.ask({ type: "perpDexs" }, "first").answer,
        "perpDexs",
      );
    } catch (error) {
      warn(
        `market reader: the names of the market lists can't be read: ${messageOf(error)}`,
      );
    }
    for (const name of this.dexs) {
      try {
        const entry = named
          .map((raw) => (raw === null ? null : obj(raw, "perpDexs[]")))
          .find((dex) => dex?.name === name);
        const fullName =
          typeof entry?.fullName === "string" && entry.fullName !== ""
            ? entry.fullName
            : name;
        lists.set(name, await read({ name, fullName }));
      } catch (error) {
        const kept = this.listing?.lists.get(name);
        if (kept) lists.set(name, kept);
        warn(
          `market reader: the market list ${name} is ${kept ? "kept as last read" : "left out"}: ${messageOf(error)}`,
        );
      }
    }
    return { atMs: this.clock(), lists };
  }

  /** Reads the list again beside the open stream. */
  private refreshListing(): void {
    if (
      this.listingInFlight !== null ||
      this.clock() - this.listingTriedMs < LISTING_AGAIN_MS
    )
      return;
    this.readListing().catch((error: unknown) =>
      this.warnOnce(
        "list",
        `market reader: the list of markets is kept as last read: ${messageOf(error)}`,
      ),
    );
  }

  private async start(): Promise<void> {
    if (this.starting || this.link !== null || this.closed) return;
    this.starting = true;
    try {
      const { listing } = this;
      if (
        listing === null ||
        this.listingStale ||
        this.clock() - listing.atMs >= LISTING_MS
      )
        await this.readListing();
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
      ending: new Map(),
      fastPricesBroken: false,
      pricesMs: new Map(),
      renewedMs: new Map(),
      unfit: new Map(),
      quickMs: Number.NEGATIVE_INFINITY,
    };
    this.link = link;
    const ours = (what: string, run: () => void) => () => {
      if (this.link === link) this.safely(what, run);
    };
    socket.onopen = ours("open", () => {
      link.open = true;
      link.heardMs = link.movedMs = this.clock();
      this.place();
    });
    socket.onmessage = (event) =>
      ours("message", () => this.onMessage(link, event.data))();
    socket.onclose = ours("close", () => this.fail("the stream closed"));
    socket.onerror = ours("error", () => this.fail("the stream had an error"));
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
    if (
      now - (this.warnedMs.get(key) ?? Number.NEGATIVE_INFINITY) <
      WARN_AGAIN_MS
    )
      return;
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
      this.warnOnce(
        `consumer ${what}`,
        `market reader: the consumer's ${what} failed: ${messageOf(error)}`,
      );
    }
  }

  private dropLink(): void {
    const link = this.link;
    this.link = null;
    this.queues.first.length = this.queues.rest.length = 0;
    for (const wanted of this.asked.values())
      if (wanted.type === "trades") this.charts.hears(wanted.coin, null);
    this.asked.clear();
    for (const coin of this.coins.values()) coin.quickMark = null;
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
    this.warnOnce("stream", `market reader: ${why}; it starts again`);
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
      coin.renewAtMs = NEVER;
      coin.opens = false;
      const news = !coin.toldAway;
      coin.toldAway = true;
      return news;
    });
    if (lost.length > 0)
      this.tell("onAway", () =>
        this.events.onAway(
          lost.map((coin) => coin.name),
          why,
        ),
      );
  }

  /** One coin's book or price can't be trusted: it is away until a whole new book has come. */
  private loseOne(coin: Coin, why: string): void {
    const now = this.clock();
    this.warnOnce(
      `coin ${coin.name}`,
      `market reader: ${coin.name} has no real price: ${why}`,
    );
    this.lose([coin], why);
    if (!this.hasBook(coin)) return;
    if (now - coin.wholeAtMs >= HEALTHY_MS) coin.renewals = 0;
    coin.renewAtMs =
      now +
      (coin.renewals === 0
        ? 0
        : Math.min(RENEW_MAX_MS, RETRY_MS * 2 ** coin.renewals));
    coin.renewals += 1;
    if (coin.renewAtMs <= now) this.renew(coin);
  }

  private renew(coin: Coin): void {
    const wanted = { type: "l2", coin: coin.name } as const;
    if (!this.asked.has(keyOf(wanted))) return;
    coin.renewAtMs = NEVER;
    coin.askedMs = this.clock();
    this.enqueue("unsubscribe", wanted);
    this.enqueue("subscribe", wanted);
    this.flush();
  }

  private openBook(coin: Coin): void {
    if (this.asked.has(`l2:${coin.name}`)) return;
    coin.opens = coin.prices !== null;
    coin.askedMs = this.clock();
    this.ask({ type: "l2", coin: coin.name });
  }

  private closeBook(coin: Coin): void {
    if (!this.asked.has(`l2:${coin.name}`)) return;
    this.unask({ type: "l2", coin: coin.name });
    coin.book = null;
    coin.renewAtMs = NEVER;
    coin.renewals = 0;
    coin.awaitsWhole = coin.opens = false;
  }

  private forget(coin: Coin): void {
    this.coins.delete(coin.name);
    this.unask({ type: "l2", coin: coin.name });
    this.unask({ type: "activeAssetCtx", coin: coin.name });
    this.unask({ type: "trades", coin: coin.name });
  }

  /** All messages about the same thing stand in the same queue, so they go out in the order they came. */
  private queueOf({ type }: Subscription): Message[] {
    return type === "activeAssetCtx" || type === "trades"
      ? this.queues.rest
      : this.queues.first;
  }

  private ask(wanted: Subscription): void {
    if (this.asked.has(keyOf(wanted))) return;
    this.asked.set(keyOf(wanted), wanted);
    this.enqueue("subscribe", wanted);
  }

  private unask(wanted: Subscription): void {
    if (!this.asked.delete(keyOf(wanted))) return;
    if (wanted.type === "trades") this.charts.hears(wanted.coin, null);
    this.enqueue("unsubscribe", wanted);
  }

  private enqueue(method: Message["method"], wanted: Subscription): void {
    const no = (this.lastNo += 1);
    if (method === "unsubscribe" && wanted.type === "l2")
      this.link?.ending.set(wanted.coin, no);
    this.queueOf(wanted).push({ method, wanted, no });
  }

  /** Gives each coin its place in the list, and subscribes to what the coins need. */
  private place(): void {
    const { listing, link } = this;
    if (listing === null) return;
    const places = new Map<
      string,
      { readonly at: number; readonly dayVolume: Amount }
    >();
    for (const { places: list } of listing.lists.values())
      list.forEach(
        ({ coin, listed, dayVolume }, at) =>
          listed && places.set(coin, { at, dayVolume }),
      );
    const missing: Coin[] = [];
    const followed: Coin[] = [];
    const fixed = this.dexs.length + 2;
    const most = Math.floor((MOST_SUBSCRIPTIONS - fixed) / 2);
    for (const coin of this.coins.values()) {
      coin.place = places.get(coin.name)?.at ?? null;
      (coin.place === null || followed.length >= most
        ? missing
        : followed
      ).push(coin);
    }
    for (const coin of missing) {
      coin.place = null;
      this.unask({ type: "l2", coin: coin.name });
      this.unask({ type: "activeAssetCtx", coin: coin.name });
      this.unask({ type: "trades", coin: coin.name });
    }
    if (missing.length > 0) {
      const why =
        "the exchange does not list it, or the reader follows too many markets";
      this.warnOnce(
        "missing",
        `market reader: ${missing.map((coin) => coin.name).join(", ")}: ${why}`,
      );
      this.lose(missing, why);
    }
    if (link?.open !== true) return;
    if (![...this.asked.values()].some(({ type }) => type === "l2"))
      link.movedMs = this.clock();
    // The first quick prices name every market. They come before the lists, which name none.
    if (followed.length > 0 && !link.fastPricesBroken)
      this.ask({ type: "fastAssetCtxs" });
    else this.unask({ type: "fastAssetCtxs" });
    for (const dex of ["", ...this.dexs]) {
      if (followed.some((coin) => coin.dex === dex)) {
        if (!link.pricesMs.has(dex)) link.pricesMs.set(dex, this.clock());
        this.ask({ type: "assetCtxs", dex });
      } else {
        link.pricesMs.delete(dex);
        link.unfit.delete(dex);
        this.unask({ type: "assetCtxs", dex });
      }
    }
    for (const coin of followed)
      if (this.hasBook(coin)) this.openBook(coin);
      else this.closeBook(coin);
    const volumeOf = (coin: Coin) => places.get(coin.name)?.dayVolume ?? ZERO;
    const byVolume = [...followed].sort((a, b) =>
      volumeOf(a) === volumeOf(b) ? 0 : volumeOf(a) > volumeOf(b) ? -1 : 1,
    );
    this.mostTraded = byVolume.map((coin) => coin.name);
    const spare =
      MOST_SUBSCRIPTIONS -
      fixed -
      followed.length -
      followed.filter((coin) => this.hasBook(coin)).length;
    byVolume.forEach((coin, at) => {
      const own = { type: "activeAssetCtx", coin: coin.name } as const;
      if (at < Math.min(spare, MOST_OWN_PRICES)) this.ask(own);
      else this.unask(own);
    });
    for (const coin of followed) this.ask({ type: "trades", coin: coin.name });
    this.flush();
  }

  private flush(): void {
    const { link } = this;
    if (link?.open !== true) return;
    const now = this.clock();
    let unanswered = link.sent.filter(
      ({ atMs }) => now - atMs < ANSWERS_MS,
    ).length;
    while (
      unanswered < MOST_UNANSWERED &&
      this.sends.waitMs(1, SENDS_PER_MINUTE) === 0
    ) {
      const next = this.queues.first.shift() ?? this.queues.rest.shift();
      if (next === undefined) return;
      const { method, wanted } = next;
      if (!this.send(streamMessage(method, wanted))) return;
      link.sent.push({ message: next, atMs: now });
      unanswered += 1;
      if (
        method !== "subscribe" ||
        wanted.type === "assetCtxs" ||
        wanted.type === "activeAssetCtx" ||
        wanted.type === "fastAssetCtxs"
      )
        continue;
      const coin = this.coins.get(wanted.coin);
      if (wanted.type === "trades") {
        coin?.trades.startsAt(now);
        this.charts.hears(wanted.coin, now);
      } else if (coin) {
        coin.awaitsWhole = true;
        coin.renewAtMs =
          now + Math.min(RENEW_MAX_MS, WHOLE_BOOK_MS * 2 ** coin.renewals);
      }
    }
  }

  /**
   * The exchange has taken in one of our messages. It answers them in turn, so an answer that isn't for the oldest one about the same thing came
   * twice. What it refuses it doesn't name: that one just ends by itself.
   */
  private answered(link: Link, payload: Json): void {
    const said = messageIn(payload);
    const at = link.sent.findIndex(
      ({ message }) => keyOf(message.wanted) === said?.key,
    );
    const message = link.sent[at]?.message;
    if (message === undefined || message.method !== said?.method) return;
    link.sent.splice(at, 1);
    const { method, wanted, no } = message;
    if (
      method === "subscribe" &&
      wanted.type === "l2" &&
      no > (link.ending.get(wanted.coin) ?? no)
    )
      link.ending.delete(wanted.coin);
    this.flush();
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
      if (now - link.startedMs >= OPEN_MS) this.fail("the stream did not open");
      return;
    }
    if (now - link.heardMs >= SILENT_MS)
      return this.fail(`nothing was heard for ${SILENT_MS / 1000} s`);
    if (
      now - link.movedMs >= STILL_MS &&
      [...this.asked.values()].some(({ type }) => type === "l2")
    )
      return this.fail(`no book changed for ${STILL_MS / 1000} s`);
    const still = [...link.pricesMs]
      .filter(([, atMs]) => now - atMs >= PRICES_STALE_MS)
      .map(([dex]) => dex);
    if (still.length > 0 && still.length === link.pricesMs.size)
      return this.fail(
        `all prices stood still for ${PRICES_STALE_MS / 1000} s`,
      );
    for (const dex of still) this.renewList(link, dex, now);
    for (const [dex, unfit] of link.unfit) {
      if (this.namesAskedMs(dex) < unfit.atMs) this.listingStale = true;
      if (now - unfit.sinceMs >= UNFIT_MOST_MS) {
        this.listingStale = true;
        return this.fail(
          `the ${dex === "" ? "main" : dex} prices did not fit their names for ${UNFIT_MOST_MS / 1000} s`,
        );
      }
      if (unfit.renewed || now - unfit.sinceMs < PRICES_STALE_MS) continue;
      link.unfit.set(dex, { ...unfit, renewed: true });
      this.renewList(link, dex, now);
    }
    this.loseOld(now);
    if (now - link.startedMs >= HEALTHY_MS) this.attempts = 0;
    if (
      this.listingStale ||
      (this.listing !== null && now - this.listing.atMs >= LISTING_MS)
    )
      this.refreshListing();
    let quiet = 0;
    for (const coin of this.coins.values()) {
      if (now < coin.renewAtMs) continue;
      if (coin.book !== null && coin.awaitsWhole)
        this.loseOne(coin, "its whole book did not come");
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
    link.sent = link.sent.filter(({ atMs }) => now - atMs < WHOLE_BOOK_MS);
    this.flush();
    this.charts.tick(this.mostTraded);
  }

  /** One list stands still while another one comes: only that one is asked for anew. The reason may lie at the exchange, so not again at once. */
  private renewList(link: Link, dex: string, now: number): void {
    if (
      now - (link.renewedMs.get(dex) ?? Number.NEGATIVE_INFINITY) <
      PRICES_STALE_MS
    )
      return;
    link.renewedMs.set(dex, now);
    this.warnOnce(
      `list ${dex}`,
      `market reader: the ${dex === "" ? "main" : dex} prices stood still or did not fit; only they are asked for anew`,
    );
    this.enqueue("unsubscribe", { type: "assetCtxs", dex });
    this.enqueue("subscribe", { type: "assetCtxs", dex });
  }

  /** Nothing is judged on figures as old as that: whose list stands still is away, unless its own prices come. Everybody else goes on. */
  private loseOld(now: number): void {
    const old = [...this.coins.values()].filter(
      (coin) => coin.prices !== null && now - coin.figuresMs >= PRICES_STALE_MS,
    );
    if (old.length === 0) return;
    this.lose(old, `no new prices for ${PRICES_STALE_MS / 1000} s`);
    // It counts again with a whole book and prices from after that.
    for (const coin of old) this.renew(coin);
  }

  private onMessage(link: Link, data: unknown): void {
    const now = this.clock();
    link.heardMs = this.lastHeardMs = now;
    this.messages += 1;
    let channel: Json | undefined;
    let payload: Json | undefined;
    try {
      const parsed: Json = JSON.parse(String(data));
      const message = obj(parsed, "message");
      channel = message.channel;
      payload = message.data;
    } catch (error) {
      this.warnOnce(
        "unreadable",
        `market reader: a message can't be read: ${messageOf(error)}`,
      );
      this.fail("a message can't be read");
      return;
    }
    if (channel === "l2") this.onL2(link, payload ?? null, now);
    else if (channel === "trades") this.onTrades(payload ?? null);
    else if (channel === "assetCtxs") this.onPrices(link, payload ?? null, now);
    else if (channel === "activeAssetCtx")
      this.onOwnPrices(payload ?? null, now);
    else if (channel === "fastAssetCtxs")
      this.onFastPrices(link, payload ?? null, now);
    else if (channel === "subscriptionResponse")
      this.answered(link, payload ?? null);
    else if (channel === "error") {
      this.warnOnce(
        "error",
        `market reader: the exchange refused a message: ${JSON.stringify(payload).slice(0, 200)}`,
      );
    }
  }

  private onL2(link: Link, payload: Json, now: number): void {
    let message: L2Message;
    try {
      message = l2Message(payload);
    } catch (error) {
      const coin = this.coins.get(coinNamedIn(payload) ?? "");
      if (coin) this.loseOne(coin, messageOf(error));
      else {
        this.warnOnce(
          "l2",
          `market reader: a book message can't be read: ${messageOf(error)}`,
        );
        this.fail("a book message can't be read");
      }
      return;
    }
    const coin = this.coins.get(
      "whole" in message ? message.whole.coin : message.coin,
    );
    if (!coin || !this.asked.has(`l2:${coin.name}`)) return;
    const before = coin.book;
    // It was left and asked for again: until the exchange says that the old one has ended, only a book made after that is the new one.
    const old =
      link.ending.has(coin.name) &&
      !("whole" in message && message.whole.timeMs >= coin.askedMs);
    if (old && before === null) return;
    let book: L2Book;
    if ("whole" in message) book = message.whole;
    else {
      if (before === null) return;
      try {
        book = l2Changed(before, message.change);
      } catch (error) {
        this.loseOne(coin, `its book is out of step: ${messageOf(error)}`);
        return;
      }
    }
    if (before !== null && book.timeMs < before.timeMs) return;
    const problem = problemOf(book);
    if (problem !== null) {
      this.loseOne(coin, problem);
      return;
    }
    const moved =
      before === null ||
      before.timeMs < coin.newestMs ||
      !sameLevels(before, book);
    if (moved) link.movedMs = now;
    if (before === null) coin.wholeAtMs = now;
    coin.book = book;
    coin.opens = false;
    // After a cut the line can lead to a server that is a moment behind. Its book waits for the change that makes it the newest.
    const behind = book.timeMs < coin.newestMs;
    if ("whole" in message && !old) coin.awaitsWhole = false;
    if (!coin.awaitsWhole)
      coin.renewAtMs = now + (behind ? RETRY_MS : QUIET_BOOK_MS);
    if (behind) return;
    coin.newestMs = Math.min(book.timeMs, now + CLOCKS_APART_MS);
    if (!moved) return;
    coin.toldAway = false;
    const side = (at: 0 | 1) =>
      book.sides[at].map(({ px, sz }) => ({ px, sz }));
    this.tell("onBook", () =>
      this.events.onBook({
        coin: coin.name,
        timeMs: book.timeMs,
        bids: side(0),
        asks: side(1),
      }),
    );
  }

  private onTrades(payload: Json): void {
    const byCoin = new Map<Coin, Json[]>();
    const rows = Array.isArray(payload) ? payload : [payload];
    for (const row of rows) {
      const name =
        row !== null &&
        typeof row === "object" &&
        !Array.isArray(row) &&
        typeof row.coin === "string"
          ? row.coin
          : null;
      if (name === null) {
        this.warnOnce(
          "trades",
          "market reader: a trade that names no market can't be read",
        );
        this.fail("a trade can't be read");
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
      if (
        coin.prices === null ||
        (coin.book === null && this.hasBook(coin) && !coin.opens)
      )
        continue;
      this.tell("onTrades", () => this.events.onTrades(coin.name, trades));
    }
  }

  private onPrices(link: Link, payload: Json, now: number): void {
    let dex: string;
    let ctxs: Json[];
    try {
      const data = obj(payload, "prices");
      dex = str(data.dex, "market list");
      ctxs = arr(data.ctxs, "asset contexts");
    } catch (error) {
      this.warnOnce(
        "prices",
        `market reader: the prices can't be read: ${messageOf(error)}`,
      );
      this.fail("the prices can't be read");
      return;
    }
    if (!link.pricesMs.has(dex)) return;
    link.pricesMs.set(dex, now);
    const fits = ctxs.length === this.listing?.lists.get(dex)?.places.length;
    const unfit = link.unfit.get(dex);
    if (
      !fits ||
      (unfit && (!unfit.fits || this.namesAskedMs(dex) < unfit.atMs))
    ) {
      link.unfit.set(dex, {
        sinceMs: now,
        renewed: false,
        ...unfit,
        atMs: unfit?.fits && fits ? unfit.atMs : now,
        fits,
      });
      this.listingStale = true;
      this.refreshListing();
      return;
    }
    link.unfit.delete(dex);
    const quick = now - link.quickMs < QUICK_PRICES_MS;
    for (const coin of this.coins.values()) {
      if (
        coin.dex !== dex ||
        coin.place === null ||
        now - coin.ownPricesMs < OWN_PRICES_MS
      )
        continue;
      this.takePrices(
        coin,
        ctxs[coin.place],
        now,
        quick ? coin.quickMark : null,
      );
      if (this.link !== link) return;
    }
  }

  private namesAskedMs(dex: string): number {
    return this.listing?.lists.get(dex)?.askedMs ?? Number.NEGATIVE_INFINITY;
  }

  private onOwnPrices(payload: Json, now: number): void {
    const name =
      payload !== null && typeof payload === "object" && !Array.isArray(payload)
        ? payload.coin
        : null;
    if (typeof name !== "string") {
      this.warnOnce(
        "prices",
        "market reader: prices that name no market can't be read",
      );
      this.fail("the prices can't be read");
      return;
    }
    const coin = this.coins.get(name);
    if (!coin || !this.asked.has(`activeAssetCtx:${name}`)) return;
    coin.ownPricesMs = now;
    this.takePrices(coin, obj(payload, "prices").ctx, now);
  }

  private onFastPrices(link: Link, payload: Json, now: number): void {
    if (!this.asked.has("fastAssetCtxs")) return;
    let pushed: { [key: string]: Json };
    try {
      pushed = fastAssetCtxsMessage(payload);
    } catch (error) {
      this.warnOnce(
        "fastPrices",
        `market reader: fast prices can't be read; keeping list prices: ${messageOf(error)}`,
      );
      link.fastPricesBroken = true;
      link.quickMs = Number.NEGATIVE_INFINITY;
      this.unask({ type: "fastAssetCtxs" });
      this.flush();
      return;
    }
    link.quickMs = now;
    for (const [name, raw] of Object.entries(pushed)) {
      const coin = this.coins.get(name);
      if (!coin) continue;
      if (raw === null || typeof raw !== "object" || Array.isArray(raw))
        continue;
      const markPx = raw.markPx;
      if (typeof markPx !== "string") continue;
      let mark: string;
      try {
        if (amt(markPx, "mark price") <= ZERO) continue;
        mark = coin.quickMark = markPx;
      } catch {
        continue;
      }
      if (
        coin.place === null ||
        coin.prices === null ||
        now - coin.ownPricesMs < OWN_PRICES_MS
      )
        continue;
      let oracle = coin.prices.oracle;
      if (typeof raw.oraclePx === "string") {
        try {
          if (amt(raw.oraclePx, "oracle price") > ZERO) oracle = raw.oraclePx;
        } catch {}
      }
      this.emitPrices(coin, { ...coin.prices, mark, oracle }, now);
      if (this.link !== link) return;
    }
  }

  /** `quickMark` came with the market's name, and these prices by their place in a list. */
  private takePrices(
    coin: Coin,
    raw: Json | undefined,
    now: number,
    quickMark: string | null = null,
  ): void {
    let prices: RealPrices;
    try {
      prices = pricesOf(coin.name, raw);
    } catch (error) {
      const known = coin.prices === null && coin.toldAway;
      if (!known) this.loseOne(coin, messageOf(error));
      return;
    }
    if (quickMark !== null) {
      // The names can change places while their number stays: then these are the prices of another market.
      const [listed, quick] = [
        amt(prices.mark, "mark price"),
        amt(quickMark, "mark price"),
      ];
      if (
        (listed > quick ? listed - quick : quick - listed) * OTHER_MARKET >
        quick
      ) {
        this.listingStale = true;
        this.refreshListing();
        return;
      }
      prices = { ...prices, mark: quickMark };
    }
    coin.figuresMs = now;
    this.emitPrices(coin, prices, now);
  }

  private emitPrices(coin: Coin, prices: RealPrices, now: number): void {
    if (
      coin.prices !== null &&
      samePrices(coin.prices, prices) &&
      now - coin.toldPricesMs < SAME_PRICES_AGAIN_MS
    )
      return;
    coin.prices = prices;
    coin.toldPricesMs = now;
    coin.toldAway = false;
    this.tell("onPrices", () => this.events.onPrices(prices));
  }
}

function coinNamedIn(payload: Json): string | null {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload))
    return null;
  for (const [part, name] of [
    [payload.s, "coin"],
    [payload.u, "c"],
  ] as const) {
    if (
      part !== null &&
      typeof part === "object" &&
      !Array.isArray(part) &&
      typeof part[name] === "string"
    )
      return part[name];
  }
  return null;
}

/** Which of our messages the exchange answers. */
function messageIn(
  payload: Json,
): { readonly method: Json | undefined; readonly key: string } | null {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload))
    return null;
  const { method, subscription: of } = payload;
  if (
    of === null ||
    typeof of !== "object" ||
    Array.isArray(of) ||
    typeof of.type !== "string"
  )
    return null;
  const about = [of.c, of.coin, of.dex].find(
    (name) => typeof name === "string",
  );
  return {
    method,
    key: about === undefined ? of.type : `${of.type}:${String(about)}`,
  };
}

function checkWindow(startMs: number, endMs: number): void {
  if (
    !Number.isSafeInteger(startMs) ||
    !Number.isSafeInteger(endMs) ||
    startMs < 0 ||
    endMs < startMs
  )
    throw new MarketReaderError(
      "refused",
      "a time window must be whole milliseconds, its start before its end",
    );
}

function candleOf(raw: Json): RealCandle {
  const row = obj(raw, "candle");
  const figure = (key: "o" | "h" | "l" | "c" | "v") => {
    amt(row[key], `candle ${key}`);
    return str(row[key], `candle ${key}`);
  };
  return {
    openMs: int(row.t, "candle time"),
    open: figure("o"),
    high: figure("h"),
    low: figure("l"),
    close: figure("c"),
    volume: figure("v"),
  };
}

function fundingOf(raw: Json): RealFunding {
  const row = obj(raw, "funding rate");
  amt(row.fundingRate, "funding rate");
  if (row.premium !== null && row.premium !== undefined)
    amt(row.premium, "premium");
  return {
    timeMs: int(row.time, "funding time"),
    rate: str(row.fundingRate, "funding rate"),
    premium: typeof row.premium === "string" ? row.premium : null,
  };
}
