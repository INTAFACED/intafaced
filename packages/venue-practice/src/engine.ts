import { abs, add, compare, div, formatAmount, max, min, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  builderFeeOnOrder,
  builderFeeSharesProblem,
  isTriggerEntry,
  marketFeeRate,
  splitBuilderFee,
  trailFrom,
  trailOn,
  trailProblem,
  triggerEntryProblem,
  VenueRefusalError,
  venueClientOrderId,
  type OrderBuilderFee,
  type PlaceUserOrderIntent,
  type Trailed,
  type UserVenueFill,
  type UserVenueOrder,
  type VenueBookFigures,
  type VenueEndReason,
  type VenueOrderOrigin,
  type VenuePriceSample,
  type VenuePrint,
  type VenueRefusal,
  type VenueRefusalCode,
  type VenueTrigger,
  widestStopAlone,
} from '@intafaced/venue-contracts';
import type { ReadTurn } from '@intafaced/market-reader';

/** Thrown when a fresh action reuses an already-known client order id: rolled back and reported as `already_submitted` on top-level submits. */
export class DuplicateClientOrderIdError extends VenueRefusalError {
  constructor(venueId: string) {
    super({ venueId, code: 'venue_rejected', detail: 'duplicate client order id: an order with this key already exists on this account' });
    this.name = 'DuplicateClientOrderIdError';
  }
}
import {
  atLeastZero,
  behind,
  bookFill,
  freeCoin,
  holdsOf,
  hourOf,
  HOUR_MS,
  isForCoin,
  isWaiting,
  madeOf,
  ownOf,
  midnightOf,
  newAccount,
  riskOf,
  settingOf,
  takenKey,
  walkBook,
  type AccountState,
  type FarBook,
  type FarBooks,
  type Level,
  type OpenLiquidation,
  type OwedFunding,
  type PlacedOrder,
  type PositionRisk,
  type Risk,
} from './account.js';
import { AccountChange, orderKey } from './change.js';
import { countInterest, isDue, sellBehind, type LoanRate } from './loans.js';
import { bookCoin, coinOf, COIN_UNIT, heldOf, isOwnable, tradedAs } from './coins.js';
import { dayOf, feeOn, tierOf, VOLUME_DAYS } from './fees.js';
import { BPS_PER_X, practiceMarket, PRICE_SIGNIFICANT_FIGURES, symbolOf, type ListedCoin, type PracticeMarket } from './market.js';
import { settleOwed, withOwed, type HourTerms } from './owed.js';
import type { RatesByMarket } from './rates.js';
import type { PointRow, PracticeStore } from './store.js';

/** How large a trade is reckoned where nobody has named its size. */
const USUAL_TRADE = parseAmount('1000');
/** A step of ten dollars and one of a hundred, for a coin at 50,000: ten and forty times as deep as the live book. */
const FAR_FIGURES = [4, 3] as const;
/** A large order waits no longer than this for what rests behind the nearest steps. */
const FAR_BOOK_MS = 1_500;
/** Whoever is the first to need a market waits no longer than this for its live book. */
const BOOK_COMES_MS = 3_000;
/** The live book of a market nobody needs any more is read on for so long, so that switching to and fro starts nothing anew. */
const BOOK_KEPT_MS = 10 * 60_000;

export interface RealLevel {
  readonly px: string;
  readonly sz: string;
}

export interface RealBook {
  readonly coin: string;
  readonly timeMs: number;
  readonly bids: readonly RealLevel[];
  readonly asks: readonly RealLevel[];
  /** It has exactly the time of the newest one before it, as the first book after a cut can: the same offers once more, and no new ones. */
  readonly again?: true;
}

export interface RealTrade {
  readonly id: string;
  readonly px: string;
  readonly sz: string;
  readonly takerSide: 'buy' | 'sell';
  readonly timeMs: number;
}

export interface RealPrices {
  readonly coin: string;
  readonly mark: string;
  readonly oracle: string;
  readonly dayOpen: string | null;
  readonly funding: string | null;
  readonly openInterest: string | null;
  readonly dayBaseVolume: string | null;
  readonly dayVolume: string | null;
}

interface CandleWant {
  readonly coin: string;
  readonly interval: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly turn?: ReadTurn;
  readonly signal?: AbortSignal;
}
interface RealBar {
  readonly openMs: number;
  readonly open: string;
  readonly high: string;
  readonly low: string;
  readonly close: string;
  readonly volume: string;
}

/** The real market's own history, asked for only when something here needs it. */
export interface RealHistory {
  /** What rests far from the price, in wide steps. Only the part of a market order that the nearest steps can't hold is filled from it. */
  wideBook(want: { readonly coin: string; readonly figures: VenueBookFigures }): Promise<RealBook>;
  candles(want: CandleWant): Promise<readonly RealBar[]>;
  /** What is known of them after at most `patienceMs`, and until when nothing is missing from it. At once if that is no more than the last `goodForMs`. */
  candlesSoFar(
    want: CandleWant & { readonly patienceMs?: number; readonly goodForMs?: number },
  ): Promise<{ readonly rows: readonly RealBar[]; readonly wholeToMs: number }>;
  fundingHistory(want: {
    readonly coin: string;
    readonly startMs: number;
    readonly endMs?: number;
    readonly turn?: ReadTurn;
    readonly signal?: AbortSignal;
  }): Promise<readonly { readonly timeMs: number; readonly rate: string; readonly premium: string | null }[]>;
  /** The published rates of nearly every market in one read. Null: not for this time. */
  ratesOfMany?(want: { readonly startMs: number; readonly nowMs: number }): Promise<RatesByMarket | null>;
}

export interface PracticeOptions {
  readonly id: string;
  readonly displayName: string;
  readonly clock: () => Date;
  readonly store: PracticeStore;
  readonly markets: readonly ListedCoin[];
  readonly history: RealHistory;
  /** The practice money every person starts with, once. */
  readonly start: Amount;
  /** Addresses of our own that never get it. */
  readonly noStart?: readonly string[];
  /** Whether dollars are lent on coins here. What was lent before still costs its interest and can be paid back. */
  readonly lends?: boolean;
  readonly warn?: (message: string) => void;
  /** Told each time which markets need their live book from now on, by their real names. Without it the books of all of them are expected. */
  readonly followBooks?: (coins: readonly string[]) => void;
}

export interface Market extends PracticeMarket {
  /** Its live book is read since then. Null: nobody needs it, so it has none, and that alone doesn't take the market away. */
  followedSince: number | null;
  /** When somebody last asked for its book or stopped looking at it, or its last position or order here ended. */
  neededAt: number;
  /** Those who wait for its first live book. */
  readonly awaited: Set<() => void>;
  book: {
    readonly bids: readonly Level[];
    readonly asks: readonly Level[];
    readonly bestBid: Amount | null;
    readonly bestAsk: Amount | null;
    readonly at: Date;
    readonly sequence: number;
  } | null;
  prices: {
    readonly mark: Amount;
    readonly oracle: Amount;
    readonly dayOpen: Amount | null;
    readonly funding: Amount | null;
    readonly openInterest: Amount | null;
    readonly dayBaseVolume: Amount | null;
    readonly dayVolume: Amount | null;
    readonly at: Date;
  } | null;
  away: { readonly since: Date; readonly why: string } | null;
  fresh: { book: boolean; prices: boolean };
  sequence: number;
  /**
   * The exchange's own time of the newest book, also over a cut. After one the line can lead to a server that is a moment behind: a book from before
   * is thrown away, and the same one again gives back nothing that was used up of it.
   */
  newestBook: number;
  readonly prints: VenuePrint[];
  readonly seen: Set<string>;
  readonly samples: { readonly mark: VenuePriceSample[]; readonly index: VenuePriceSample[] };
  readonly bookListeners: Set<(refusal: VenueRefusal | null) => void>;
  readonly tradeListeners: Set<(prints: readonly VenuePrint[], refusal: VenueRefusal | null) => void>;
}

const PRINTS_KEPT = 500;
const SEEN_KEPT = 4_000;
const SAMPLES_KEPT = 240;
const SAMPLE_GAP_MS = 60_000;
const PRICES_SILENT_MS = 60_000;
/** No book is remembered as newer than this from now, so that a single wrong time never closes a market for good. */
const CLOCKS_APART_MS = 60_000;
const ORACLE_AT_HOUR_MS = 60_000;
const POINT_EVERY_MS = 300_000;
const FUNDING_EVERY_MS = 20_000;
/** So long after an hour the one read of nearly all rates is waited for. Then each market is read by itself. */
const AT_ONCE_PATIENCE_MS = 120_000;
/** After a longer time without us each market is read by itself anyway, for its price at those hours. */
const AT_ONCE_REACH_MS = 6 * HOUR_MS;
/** What is still owed so long after its hour waits for something that rarely comes, and is asked for less often. */
const OWED_LONG_MS = 600_000;
const OWED_LONG_EVERY_MS = 300_000;
/** One write holds up everybody who asks something meanwhile, so an hour of hundreds of accounts is paid in several. */
const PAID_AT_ONCE = 50;
/** So many markets that can't be read say that the exchange isn't there. One alone holds nobody else's hour back. */
const FAILED_AT_MOST = 3;
export const MONEY_UNIT = parseAmount('0.000001');
export const MAX_OPEN_ORDERS = 1_000;
export const MIN_ORDER_NOTIONAL = parseAmount('10');
export const BUILDER_FEE_CAP_BPS = parseAmount('10');
export const ASSET = 'USDC';
/** External: margin may leave an isolated position while a tenth of its value stays (Hyperliquid's margining page, read 22 Dec 2026). */
const REMOVAL_FLOOR = parseAmount('0.1');
/**
 * External: Hyperliquid takes a price from a fifth of the reference price to five times it, for every kind of order. Its test network took
 * 0.201 and 4.9 times and refused 0.199 and 5.1 (25 Dec 2026); its error page says 95% either way.
 */
const FARTHEST_TIMES = 5n;
/** External: a position above 100,000 USDC is first closed by a fifth, and whole 30 seconds later (Hyperliquid's liquidations page, read 22 Dec 2026). */
const LARGE_POSITION = parseAmount('100000');
const LARGE_FIRST_SHARE = parseAmount('0.2');
const LARGE_REST_AFTER_MS = 30_000;
const MINUTE_MS = 60_000;

export const crossesTrigger = (side: 'buy' | 'sell', trigger: VenueTrigger, price: Amount): boolean =>
  (trigger.role === 'take_profit') === (side === 'sell') ? compare(price, trigger.price) >= 0 : compare(price, trigger.price) <= 0;

/** The entry an exit belongs to: signed with it, or placed for a part of it. */
const entryOf = (o: PlacedOrder): string | null => o.parent?.cloid ?? o.closes ?? null;

export const waitingName = ({ reduceOnly }: { readonly reduceOnly: boolean }, { role }: Pick<VenueTrigger, 'role'>): string =>
  reduceOnly ? (role === 'take_profit' ? 'target' : 'stop') : 'order';

/** External: the exchange stamps an hour's funding some milliseconds after it. */
const hourNear = (ms: number): number => Math.round(ms / HOUR_MS) * HOUR_MS;
const significantFigures = (price: Amount): number => formatAmount(price).replace('.', '').replace(/^0+/, '').length;
export const toMoney = (a: Amount): Amount => (a / MONEY_UNIT) * MONEY_UNIT;

/** Open profit can meet the minimum, but only posted money can move to cash. A copy can start with negative posted margin. */
export function isolatedMarginLimits(p: PositionRisk): { minimumMargin: Amount; removable: Amount } {
  const minimumMargin = max(p.initial, mul(abs(p.value), REMOVAL_FLOOR, 'ceil'));
  const { margin } = p.position;
  const excess = sub(add(margin, p.unrealised), minimumMargin);
  return { minimumMargin, removable: toMoney(atLeastZero(min(margin, excess))) };
}

/** The markets an account holds a position or has an order in, one that waits for its price included, and those of the coins behind its loan. */
export const marketsIn = ({ positions, orders, loan }: AccountState): ReadonlySet<string> =>
  new Set([
    ...positions.keys(),
    ...[...orders.values()].map((o) => tradedAs(o.order.symbol)),
    ...[...(loan?.pledged.keys() ?? [])].map(symbolOf),
  ]);

const levelsOf = (side: readonly RealLevel[]): Level[] => side.map((l) => ({ price: parseAmount(l.px), size: parseAmount(l.sz) }));
const topPrice = (parsed: readonly Level[] | undefined, raw: readonly RealLevel[]): Amount | null => {
  if (parsed) return parsed[0]?.price ?? null;
  const first = raw[0];
  return first ? parseAmount(first.px) : null;
};
/** Read when somebody first asks for it: hundreds of books come every second, and most of them nobody looks at. */
function bookOf({ bids, asks, timeMs }: RealBook, sequence: number): NonNullable<Market['book']> {
  let bid: readonly Level[] | undefined;
  let ask: readonly Level[] | undefined;
  let topBid: Amount | null | undefined;
  let topAsk: Amount | null | undefined;
  return {
    get bids() {
      return (bid ??= levelsOf(bids));
    },
    get asks() {
      return (ask ??= levelsOf(asks));
    },
    get bestBid() {
      if (topBid === undefined) topBid = topPrice(bid, bids);
      return topBid;
    },
    get bestAsk() {
      if (topAsk === undefined) topAsk = topPrice(ask, asks);
      return topAsk;
    },
    at: new Date(timeMs),
    sequence,
  };
}
const maybe = (value: string | null): Amount | null => (value === null ? null : parseAmount(value));

/**
 * Play money against the real market's public order book. A person here only ever meets that book and its real trades: never
 * another person, and nothing they do shows in it. It keeps accounts, never an order book.
 */
export class PracticeEngine {
  protected readonly traded = new Map<string, Market>();
  private readonly accounts = new Map<number, AccountState>();
  private readonly byOwner = new Map<string, number>();
  private readonly bySymbol = new Map<string, Set<number>>();
  private readonly taken = new Map<string, Map<number, Map<string, Amount>>>();
  private readonly ahead = new Map<string, Amount | null>();
  private readonly noStart: ReadonlySet<string>;
  private readonly startedAt: number;
  private settling: Promise<void> | null = null;
  private fundingAskedAt = 0;
  private readonly atOnce = { rates: new Map<string, Map<number, Amount>>(), hours: new Set<number>() };
  private pointsAt = 0;
  private followingChanged = false;
  private closing = false;
  /** The midnight (UTC) with which this day began. */
  private day: number;
  protected loanRate: LoanRate | null;
  protected readonly store: PracticeStore;
  protected readonly clock: () => Date;

  constructor(protected readonly options: PracticeOptions) {
    this.store = options.store;
    this.clock = options.clock;
    this.startedAt = this.clock().getTime();
    this.day = midnightOf(this.startedAt);
    this.loanRate = this.store.loanRate();
    this.noStart = new Set((options.noStart ?? []).map((a) => a.toLowerCase()));
    this.list(options.markets);
    for (const state of this.store.load()) this.keep(state);
    this.tellFollowing();
  }

  list(coins: readonly ListedCoin[]): void {
    const since = this.clock();
    for (const listed of coins) {
      const known = this.traded.get(symbolOf(listed.coin));
      if (known) {
        Object.assign(known, practiceMarket(listed));
        if (!known.feeTerms.known) this.goAway(known, 'what it charges is not known');
        else if (this.back(known) && known.book) {
          // Its book and its prices came while it was away, and nobody has judged them yet.
          this.meetAll(known);
          this.markAll(known);
        }
        continue;
      }
      const market: Market = {
        ...practiceMarket(listed),
        book: null,
        prices: null,
        followedSince: null,
        neededAt: Number.NEGATIVE_INFINITY,
        awaited: new Set(),
        away: { since, why: 'the real market has not answered yet' },
        fresh: { book: false, prices: false },
        sequence: 0,
        newestBook: Number.NEGATIVE_INFINITY,
        prints: [],
        seen: new Set(),
        samples: { mark: [], index: [] },
        bookListeners: new Set(),
        tradeListeners: new Set(),
      };
      this.traded.set(market.symbol, market);
      if (this.isNeeded(market)) this.follow(market);
    }
    this.listingChanged();
  }

  // Which live books are read

  /**
   * Whether the live book of this market has to be read: somebody holds a position or has an order, a stop or a target in it, looked at it lately
   * or looks at it now, or it is a coin's, whose best prices stand in the lists.
   */
  private isNeeded(m: Market): boolean {
    return (
      this.options.followBooks === undefined ||
      isOwnable(m.coin) ||
      (this.bySymbol.get(m.symbol)?.size ?? 0) > 0 ||
      m.bookListeners.size > 0 ||
      m.tradeListeners.size > 0 ||
      this.clock().getTime() - m.neededAt < BOOK_KEPT_MS
    );
  }

  private follow(m: Market): void {
    if (m.followedSince !== null) return;
    m.followedSince = this.clock().getTime();
    this.tellFollowing();
  }

  private letGo(m: Market): void {
    m.followedSince = null;
    m.book = null;
    m.fresh.book = false;
    this.back(m);
    this.tellFollowing();
  }

  /** Several markets that change in one go are told once. */
  private tellFollowing(): void {
    const tell = this.options.followBooks;
    if (!tell || this.followingChanged) return;
    this.followingChanged = true;
    queueMicrotask(() => {
      this.followingChanged = false;
      tell([...this.traded.values()].filter((m) => m.followedSince !== null).map((m) => m.coin));
    });
  }

  /** Somebody needs its live book from now on. */
  protected need(m: Market): void {
    m.neededAt = this.clock().getTime();
    this.follow(m);
  }

  /**
   * Waits until the live book of each of these markets is here. One that is away says so at once, and one whose book doesn't come in time is read by
   * the caller as it is then: without a book, which is refused like any price that is away.
   */
  protected async withBooks(symbols: Iterable<string>): Promise<void> {
    const coming: Promise<void>[] = [];
    for (const symbol of new Set([...symbols].map(tradedAs))) {
      const m = this.traded.get(symbol);
      if (!m) continue;
      this.need(m);
      if (!m.book && !m.away && !this.closing) coming.push(this.bookOnTheWay(m));
    }
    if (coming.length > 0) await Promise.all(coming);
  }

  /** The exchange closes: whoever waits for a book gets an answer now, and nobody waits from here on. */
  stopWaiting(): void {
    this.closing = true;
    for (const m of this.traded.values()) for (const come of m.awaited) come();
  }

  private bookOnTheWay(m: Market): Promise<void> {
    return new Promise((done) => {
      const come = () => {
        clearTimeout(late);
        m.awaited.delete(come);
        done();
      };
      const late = setTimeout(come, BOOK_COMES_MS);
      m.awaited.add(come);
    });
  }

  coins(): string[] {
    return [...this.traded.values()].map((m) => m.coin);
  }

  /** Only of the markets where a trade has nothing but its own money behind it. */
  widestStops(): Record<string, string> {
    const alone = [...this.traded.values()].filter((m) => m.onlyIsolated);
    return Object.fromEntries(
      alone.map((m) => {
        const terms = { marginModes: ['isolated' as const], maxLeverageBps: m.maxLeverage * BPS_PER_X, tickSize: m.tick };
        const widest = widestStopAlone({ ...terms, marginTiers: { known: true, value: m.tiers } }, USUAL_TRADE);
        return [m.coin, formatAmount(widest ?? ZERO)];
      }),
    );
  }

  sizeDecimalsOf(coin: string): number {
    return this.market(symbolOf(coin)).szDecimals;
  }

  protected refuse(code: VenueRefusalCode, detail: string): never {
    throw new VenueRefusalError({ venueId: this.options.id, code, detail });
  }

  protected market(symbol: string): Market {
    return this.traded.get(symbol) ?? this.refuse('unknown_market', `${symbol} isn’t traded here`);
  }

  /** Where the book and the price of a symbol are read: a coin has those of its own future. */
  protected shownBy(symbol: string): Market {
    const m = this.traded.get(tradedAs(symbol));
    return m ?? this.refuse('unknown_market', `${symbol} isn’t traded here`);
  }

  protected readonly marketOf = (symbol: string): Market => this.market(symbol);
  protected readonly markOf = (symbol: string): Amount | null => this.traded.get(symbol)?.prices?.mark ?? null;

  /**
   * What an owed hour counts with until its published rate is read: the rate the exchange expected as it struck, or expects now for one nobody
   * saw strike.
   */
  private readonly expected = ({ symbol, expected, price }: OwedFunding): HourTerms | null => {
    const now = this.traded.get(symbol)?.prices;
    const terms = { rate: expected ?? now?.funding ?? null, price: price ?? now?.oracle ?? null };
    return terms.rate === null || terms.price === null ? null : { rate: terms.rate, price: terms.price };
  };

  /** The account as every decision and every figure sees it: with the hours it owes counted in. */
  protected counted(state: AccountState): AccountState {
    return withOwed(state, this.expected);
  }

  protected risk(state: AccountState): Risk {
    return this.riskIn(state) ?? this.refuse('feed_stale', 'The live price of a position on this account has not arrived yet.');
  }

  /** The same figures, or null while a price they stand on has not arrived. */
  protected riskIn(state: AccountState): Risk | null {
    return this.riskPaid(this.counted(state));
  }

  /**
   * What may leave the account. An hour that costs something counts from the hour on, and one that brings something only once it is paid: what
   * the exchange expects isn't money yet.
   */
  protected leavesOf(state: AccountState, { leaves }: Pick<Risk, 'leaves'>): Amount {
    return state.owed.length === 0 ? leaves : min(leaves, this.riskSure(state)?.leaves ?? leaves);
  }

  /** The figures without anything that an owed hour may still bring. */
  protected riskSure(state: AccountState): Risk | null {
    return this.riskPaid(
      withOwed(state, (owed) => {
        const terms = this.expected(owed);
        return terms && owed.size > ZERO === terms.rate < ZERO ? { ...terms, rate: ZERO } : terms;
      }),
    );
  }

  /** Without the hours it still owes. The points of an account are kept from this: each owed hour is added to them once it is paid. */
  protected riskPaid(state: AccountState): Risk | null {
    return riskOf(state, this.markOf, this.marketOf);
  }

  private warn(message: string): void {
    this.options.warn?.(message);
  }

  // Accounts

  private keep(state: AccountState): void {
    const before = this.accounts.get(state.no);
    const now = marketsIn(state);
    for (const symbol of before ? marketsIn(before) : []) {
      if (now.has(symbol)) continue;
      this.bySymbol.get(symbol)?.delete(state.no);
      const m = this.traded.get(symbol);
      if (m) this.need(m);
    }
    for (const symbol of now) {
      this.bySymbol.set(symbol, (this.bySymbol.get(symbol) ?? new Set()).add(state.no));
      const m = this.traded.get(symbol);
      if (m) this.follow(m);
    }
    this.accounts.set(state.no, state);
    this.byOwner.set(state.owner, state.no);
  }

  protected accountOf(owner: string): AccountState {
    const who = owner.toLowerCase();
    const no = this.byOwner.get(who);
    let state = no === undefined ? undefined : this.accounts.get(no);
    if (state === undefined) {
      state = this.store.open(who, this.clock());
      this.keep(state);
    }
    const start = this.startOf(who);
    if (state.granted === ZERO && start !== null) this.change(state.no, (tx) => this.grant(tx, start));
    return this.loaded(state.no);
  }

  /** What this person begins with here. Null: nothing. */
  protected startOf(owner: string): Amount | null {
    return this.options.start > ZERO && !this.noStart.has(owner.toLowerCase()) ? this.options.start : null;
  }

  protected isLoaded(no: number): boolean {
    return this.accounts.has(no);
  }

  protected ownerOf(no: number): string {
    return this.loaded(no).owner;
  }

  protected loaded(no: number): AccountState {
    const state = this.accounts.get(no);
    if (!state) throw new Error(`practice account ${no} is not loaded`);
    return state;
  }

  /** The only way an account changes: worked out on a copy, written whole, and only then true. */
  protected change<T>(no: number, work: (tx: AccountChange) => T): T {
    this.turnDay();
    const tx = new AccountChange(this.loaded(no), this.clock());
    this.countHours(tx);
    const out = work(tx);
    if (!tx.changed) return out;
    this.store.commit(this.writtenNow(tx));
    this.took(tx);
    return out;
  }

  /** Two accounts of one person in one write: what leaves the one is in the other, or nothing of it happened. */
  protected changeBoth<T>(nos: readonly [number, number], work: (first: AccountChange, second: AccountChange) => T): T {
    this.turnDay();
    const now = this.clock();
    const [first, second] = [new AccountChange(this.loaded(nos[0]), now), new AccountChange(this.loaded(nos[1]), now)];
    this.countHours(first);
    this.countHours(second);
    const out = work(first, second);
    const ready = [first, second].filter((tx) => tx.changed);
    this.store.commitAll(ready.map((tx) => this.writtenNow(tx)));
    for (const tx of ready) this.took(tx);
    return out;
  }

  /** Money that comes to an account that is set aside. Its trades stay as they were: they meet the prices again when it is brought back. */
  protected changeAside(no: number, standing: number, work: (tx: AccountChange) => void): void {
    const tx = new AccountChange(this.store.aside(no), this.clock());
    work(tx);
    this.store.commitAside(tx.written(null), standing);
  }

  /**
   * The same for many accounts in one write. Each write waits for the disk, and nobody gets an answer meanwhile: at the full hour of 26 Dec 2026
   * one write per account kept the whole venue silent for longer than its callers wait. An account that can't be done holds only itself back.
   */
  protected changeEach(nos: readonly number[], work: (tx: AccountChange) => void): void {
    this.turnDay();
    const ready: AccountChange[] = [];
    const alone = (no: number, error: unknown) =>
      this.warn(`practice account ${no}: its hourly work waits: ${error instanceof Error ? error.message : String(error)}`);
    for (const no of nos) {
      try {
        const tx = new AccountChange(this.loaded(no), this.clock());
        this.countHours(tx);
        work(tx);
        if (tx.changed) ready.push(tx);
      } catch (error) {
        alone(no, error);
      }
    }
    try {
      this.store.commitAll(ready.map((tx) => this.writtenNow(tx)));
    } catch {
      // One of them was refused and nothing is written: now each for itself.
      for (const { state } of ready) {
        try {
          this.change(state.no, work);
        } catch (error) {
          alone(state.no, error);
        }
      }
      return;
    }
    for (const tx of ready) this.took(tx);
  }

  private writtenNow(tx: AccountChange): ReturnType<AccountChange['written']> {
    const moved = tx.entries.length + tx.loanEntries.length > 0 ? this.riskPaid(tx.state) : null;
    return tx.written(moved ? { value: ownOf(tx.state, moved.equity), pnl: madeOf(tx.state, moved.equity) } : null);
  }

  /** It is on disk: from here on it is what the account is. */
  private took(tx: AccountChange): void {
    const { no } = tx.state;
    this.keep(tx.state);
    if (tx.opens) this.keep(tx.opens.state);
    for (const { symbol, key, size } of tx.taken) {
      const had = this.takenBy(symbol, no);
      had.set(key, add(had.get(key) ?? ZERO, size));
    }
    for (const key of tx.ended.keys()) this.ahead.delete(`${no}/${key}`);
    for (const [key, size] of tx.joined) if (tx.state.orders.has(key)) this.ahead.set(`${no}/${key}`, size);
  }

  /** An account that could take the place of this one, for the same person and their trading keys. Nothing is written yet. */
  protected successor(no: number): AccountChange {
    const { owner, builderApprovals, referredBy, agents, retiredAgents } = structuredClone(this.loaded(no));
    const now = this.clock();
    const { start } = this.options;
    const state = {
      ...newAccount(this.store.nextNo(), owner, now),
      granted: start,
      putIn: -start,
      builderApprovals,
      referredBy,
      agents,
      retiredAgents,
    };
    return new AccountChange(state, now);
  }

  /** It takes that place, whole and at once. The one before is set aside as it is: nothing of it is lost, and nothing happens on it any more. */
  protected succeed(no: number, tx: AccountChange, copy: { readonly before: number; readonly body: unknown }): void {
    this.store.replace(no, this.writtenWhole(tx), copy);
    this.takesPlace(no, tx.state);
  }

  /** The one that was set aside stands there again as it was, with the trading keys the person has now. Then it meets the prices of now. */
  protected goBack(no: number, before: number, run: Parameters<PracticeStore['turnRun']>[2] | null = null): void {
    const { builderApprovals, referredBy, agents, retiredAgents } = structuredClone(this.loaded(no));
    const tx = new AccountChange(
      { ...this.store.aside(before), owner: this.ownerOf(no), builderApprovals, referredBy, agents, retiredAgents },
      this.clock(),
    );
    if (run) this.store.turnRun(no, this.writtenWhole(tx), run);
    else this.store.bringBack(no, this.writtenWhole(tx));
    this.takesPlace(no, tx.state);
  }

  /** A fresh account of the same person with dollars of its own. The one before is kept as it is, with everything that happened on it. */
  protected startFresh(no: number, start: Amount, kept: Parameters<PracticeStore['turnRun']>[2]): void {
    const { owner, builderApprovals, referredBy, agents, retiredAgents } = structuredClone(this.loaded(no));
    const now = this.clock();
    const tx = new AccountChange(
      { ...newAccount(this.store.nextNo(), owner, now), builderApprovals, referredBy, agents, retiredAgents },
      now,
    );
    this.grant(tx, start);
    this.store.turnRun(no, this.writtenWhole(tx), kept);
    this.takesPlace(no, tx.state);
  }

  /** The dollars an account of play money begins with. It gets them once, whatever happens. */
  private grant(tx: AccountChange, start: Amount): void {
    tx.book('start', 'start:practice', start);
    tx.state.cash = add(tx.state.cash, start);
    tx.state.granted = start;
  }

  private writtenWhole(tx: AccountChange): ReturnType<AccountChange['written']> {
    const moved = this.riskPaid(tx.state);
    return tx.written(moved ? { value: ownOf(tx.state, moved.equity), pnl: madeOf(tx.state, moved.equity) } : null);
  }

  private takesPlace(no: number, state: AccountState): void {
    for (const [symbol, accounts] of this.bySymbol) {
      const m = accounts.delete(no) ? this.traded.get(symbol) : undefined;
      if (m) this.need(m);
    }
    this.accounts.delete(no);
    this.keep(state);
  }

  /** What would happen, with nothing written. */
  protected rehearse<T>(state: AccountState, work: (tx: AccountChange) => T): T {
    return work(new AccountChange(state, this.clock()));
  }

  private takenBy(symbol: string, no: number): Map<string, Amount> {
    const perAccount = this.taken.get(symbol) ?? new Map<number, Map<string, Amount>>();
    this.taken.set(symbol, perAccount);
    const mine = perAccount.get(no) ?? new Map<string, Amount>();
    perAccount.set(no, mine);
    return mine;
  }

  /** The same moment told again: what was used up of a step that is still there stays used up. */
  private keepTaken(symbol: string, { bids, asks }: NonNullable<Market['book']>): void {
    const there = new Set([...bids.map((l) => takenKey('sell', l.price)), ...asks.map((l) => takenKey('buy', l.price))]);
    for (const mine of this.taken.get(symbol)?.values() ?? []) for (const step of mine.keys()) if (!there.has(step)) mine.delete(step);
  }

  private takenIn(tx: AccountChange, symbol: string): Map<string, Amount> {
    const all = new Map(this.takenBy(symbol, tx.state.no));
    for (const t of tx.taken) if (t.symbol === symbol) all.set(t.key, add(all.get(t.key) ?? ZERO, t.size));
    return all;
  }

  private eachOn(symbol: string, what: string, work: (state: AccountState) => void): void {
    // The accounts here now: one that closes and opens again during its own turn must not get a second one.
    const here = [...(this.bySymbol.get(symbol) ?? [])];
    for (const no of here) {
      const state = this.accounts.get(no);
      if (!state) continue;
      try {
        work(state);
      } catch (error) {
        this.warn(`practice account ${no}: ${what} on ${symbol} was not done: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  // The real market

  onBook(book: RealBook): void {
    const m = this.traded.get(symbolOf(book.coin));
    if (!m || m.followedSince === null || book.timeMs < m.newestBook) return;
    m.sequence = Math.max(m.sequence + 1, book.timeMs * 1_000);
    // Without a book no price was judged, so the last one still is.
    const none = m.book === null;
    m.book = bookOf(book, m.sequence);
    if (book.timeMs > m.newestBook && !book.again) this.taken.delete(m.symbol);
    else this.keepTaken(m.symbol, m.book);
    m.newestBook = Math.min(book.timeMs, this.clock().getTime() + CLOCKS_APART_MS);
    m.fresh.book = true;
    this.back(m);
    if (m.away) return;
    for (const come of m.awaited) come();
    this.meetAll(m);
    if (none) this.markAll(m);
  }

  private meetAll(m: Market): void {
    for (const tell of m.bookListeners) tell(null);
    this.queue(m);
    this.eachOn(m.symbol, 'filling', (state) => this.meetBook(m, state));
  }

  private markAll(m: Market): void {
    this.eachOn(m.symbol, 'a stop', (state) => this.meetStops(m, state));
    this.eachOn(m.symbol, 'the margin check', (state) => this.checkMargin(state));
    this.eachOn(m.symbol, 'the check of a loan', (state) => this.checkLoan(state));
  }

  onPrices(p: RealPrices): void {
    const m = this.traded.get(symbolOf(p.coin));
    if (!m) return;
    this.turnDay();
    const at = this.clock();
    const first = m.prices === null;
    m.prices = {
      mark: parseAmount(p.mark),
      oracle: parseAmount(p.oracle),
      dayOpen: maybe(p.dayOpen),
      funding: maybe(p.funding),
      openInterest: maybe(p.openInterest),
      dayBaseVolume: maybe(p.dayBaseVolume),
      dayVolume: maybe(p.dayVolume),
      at,
    };
    const sample = (list: VenuePriceSample[], price: Amount) => {
      const last = list.at(-1);
      if (last && Math.floor(last.sampledAt.getTime() / SAMPLE_GAP_MS) === Math.floor(at.getTime() / SAMPLE_GAP_MS)) list.pop();
      list.push({ sampledAt: at, price });
      if (list.length > SAMPLES_KEPT) list.shift();
    };
    sample(m.samples.mark, m.prices.mark);
    sample(m.samples.index, m.prices.oracle);
    m.fresh.prices = true;
    const wasAway = this.back(m);
    if (first) this.eachOn(m.symbol, 'what waited for its price', (state) => this.meetOthers(m, state));
    if (m.away || !m.book) return;
    if (wasAway) this.meetAll(m);
    this.markAll(m);
  }

  /** An entry waits until every position of its account has had a price since the start, and this may have been the last one to get it. */
  private meetOthers(m: Market, { no, orders }: AccountState): void {
    for (const symbol of new Set([...orders.values()].map((o) => tradedAs(o.order.symbol)))) {
      const other = this.traded.get(symbol);
      if (!other?.book || other === m || other.away) continue;
      for (const meet of [this.meetBook, this.meetStops]) {
        const state = this.accounts.get(no);
        if (state) meet.call(this, other, state);
      }
    }
  }

  onTrades(coin: string, trades: readonly RealTrade[]): void {
    const m = this.traded.get(symbolOf(coin));
    if (!m) return;
    const sorted = [...trades].sort((a, b) => a.timeMs - b.timeMs);
    const prints: VenuePrint[] = [];
    for (const t of sorted) {
      // A trade can also repeat within this very message.
      if (m.seen.has(t.id)) continue;
      m.seen.add(t.id);
      prints.push({
        tradeId: t.id,
        symbol: m.symbol,
        price: parseAmount(t.px),
        amount: parseAmount(t.sz),
        takerSide: t.takerSide,
        tradedAt: new Date(t.timeMs),
      });
    }
    if (prints.length === 0) return;
    for (const id of m.seen) {
      if (m.seen.size <= SEEN_KEPT) break;
      m.seen.delete(id);
    }
    m.prints.push(...prints);
    if (m.prints.length > PRINTS_KEPT) m.prints.splice(0, m.prints.length - PRINTS_KEPT);
    for (const tell of m.tradeListeners) tell(prints, null);
    if (m.away || !m.book) return;
    this.eachOn(m.symbol, 'filling', (state) => this.meetTrades(m, state, prints));
  }

  onAway(coins: readonly string[], why: string): void {
    for (const coin of coins) {
      const m = this.traded.get(symbolOf(coin));
      if (m) this.goAway(m, why);
    }
  }

  private goAway(m: Market, why: string, prices: 'old' | 'live' = 'old'): void {
    m.fresh = { book: false, prices: prices === 'live' };
    m.book = null;
    for (const come of m.awaited) come();
    if (m.away) return;
    m.away = { since: m.prices?.at ?? this.clock(), why };
    this.listingChanged();
    const refusal: VenueRefusal = { venueId: this.options.id, code: 'feed_stale', detail: this.awayWords(m) };
    for (const tell of m.bookListeners) tell(refusal);
    for (const tell of m.tradeListeners) tell([], refusal);
  }

  /**
   * A market is back only when both its book and its prices are new, and one whose book nobody needs with its prices. True: it came back just
   * now, so whichever of the two came first is still to be judged. The next one may already have recovered, and a stop or an order it reached
   * would never know. While it isn't known what it charges, it stays away.
   */
  private back(m: Market): boolean {
    if (!m.away || !m.feeTerms.known || !m.fresh.prices || (!m.fresh.book && m.followedSince !== null)) return false;
    m.away = null;
    this.listingChanged();
    return true;
  }

  /** A market came, went away or is back. */
  protected listingChanged(): void {}

  protected awayWords(m: Market): string {
    if (!m.feeTerms.known)
      return `What ${m.symbol} charges is not known right now. Until it is you can only cancel, and nothing is filled.`;
    return `The live prices of ${m.symbol} are away. Until they are back you can only cancel, and nothing is filled.`;
  }

  /** Those ahead of a resting order at its price: what the real book shows there when it joins, and never more than it shows later. */
  private queue(m: Market): void {
    this.eachOn(m.symbol, 'the queue', (state) => {
      for (const [key, o] of state.orders) {
        if (tradedAs(o.order.symbol) !== m.symbol || isWaiting(o)) continue;
        const shown = this.shownAt(m, o.order.side, o.order.price);
        if (shown === null) continue;
        const at = `${state.no}/${key}`;
        const ahead = this.ahead.get(at) ?? null;
        this.ahead.set(at, ahead === null ? shown : min(ahead, shown));
      }
    });
  }

  private shownAt(m: Market, side: 'buy' | 'sell', price: Amount): Amount | null {
    const levels = (side === 'buy' ? m.book?.bids : m.book?.asks) ?? [];
    const last = levels.at(-1);
    if (!last || (side === 'buy' ? compare(price, last.price) < 0 : compare(price, last.price) > 0)) return null;
    return levels.find((l) => l.price === price)?.size ?? ZERO;
  }

  // Orders

  private against(m: Market, side: 'buy' | 'sell', far: FarBooks = new Map()): readonly Level[] {
    const near = (side === 'buy' ? m.book?.asks : m.book?.bids) ?? [];
    return (far.get(m.symbol) ?? []).reduce<readonly Level[]>(
      (levels, joined) => [...levels, ...behind(levels, side === 'buy' ? joined.asks : joined.bids, side)],
      near,
    );
  }

  /** What an order at the market gets, once `far` is read for it. */
  protected reach(m: Market, { far, ...want }: Parameters<typeof walkBook>[1] & { readonly far?: FarBooks }): Level[] {
    return walkBook(this.against(m, want.side, far), want, new Map());
  }

  /**
   * The live book shows its twenty nearest steps, and on the real exchange an order at the market also gets what rests behind them. For one that
   * needs more than half of what is near (the book moves meanwhile) the joined books are read. Without them it gets what is near, as before.
   */
  protected async farFor(orders: readonly PlaceUserOrderIntent[]): Promise<FarBooks> {
    const large = new Set<Market>();
    for (const { symbol, type, trigger, side, price, amount } of orders) {
      const m = type === 'market' && !trigger ? this.traded.get(tradedAs(symbol)) : undefined;
      if (!m?.book || m.away) continue;
      const last = this.against(m, side).at(-1);
      if (!last || (side === 'buy' ? compare(last.price, price) >= 0 : compare(last.price, price) <= 0)) continue;
      const size = add(amount, amount);
      if (this.reach(m, { side, limit: price, size }).reduce((sum, t) => add(sum, t.size), ZERO) < size) large.add(m);
    }
    const far = new Map<string, readonly FarBook[]>();
    await Promise.all(
      [...large].map(async (m) => {
        const joined = await this.joinedBooks(m);
        if (joined) far.set(m.symbol, joined);
      }),
    );
    return far;
  }

  /** Null: they didn't come in time. */
  private async joinedBooks({ coin }: Market): Promise<readonly FarBook[] | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, refuse) => {
      timer = setTimeout(() => refuse(new Error(`no answer within ${FAR_BOOK_MS} ms`)), FAR_BOOK_MS);
    });
    try {
      const read = FAR_FIGURES.map((figures) => this.options.history.wideBook({ coin, figures }));
      return (await Promise.race([Promise.all(read), late])).map(({ bids, asks }) => ({ bids: levelsOf(bids), asks: levelsOf(asks) }));
    } catch (error) {
      this.warn(`a large order got only the nearest steps of ${coin}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  protected closable(state: AccountState, o: Pick<UserVenueOrder, 'symbol' | 'side'>): Amount {
    const size = state.positions.get(o.symbol)?.size ?? ZERO;
    return size !== ZERO && size > ZERO === (o.side === 'sell') ? abs(size) : ZERO;
  }

  private fillable(tx: AccountChange, o: PlacedOrder): Amount {
    if (!o.order.reduceOnly) return o.order.remaining;
    const size = min(o.order.remaining, this.closable(tx.state, o.order));
    const left = this.leftToClose(tx, o);
    return left === null ? size : min(size, left);
  }

  /**
   * What an order that belongs to an entry may still close: what the entry filled, less what everything that belongs to it has closed.
   * So a stop on a part, the entry's own stop and its target never close another trade in the same market, in whichever order they go off.
   * Null: it belongs to none, or to a copied entry, whose exits also stand for what had filled before the copy.
   */
  private leftToClose(tx: AccountChange, o: PlacedOrder): Amount | null {
    const key = entryOf(o);
    const entry = key === null ? null : this.known(tx, key);
    if (!entry || compare(o.order.sentAmount ?? o.order.amount, entry.order.amount) > 0) return null;
    return atLeastZero(sub(entry.order.filled, entry.closed ?? ZERO));
  }

  private countClosed(tx: AccountChange, key: string, size: Amount): void {
    const entry = this.known(tx, key);
    if (!entry) return;
    const closed = add(entry.closed ?? ZERO, size);
    if (tx.state.orders.has(key)) {
      entry.closed = closed;
      tx.touched.add(key);
    } else tx.ended.set(key, { ...entry, closed });
    this.fitExits(tx, key);
  }

  /**
   * The stops of one entry together show no more than is left of it to close, and its targets likewise. The one signed with the entry
   * keeps its size first, then the newest. Several targets of one entry are covered in the order they were signed. One with nothing left
   * to close leaves.
   */
  private fitExits(tx: AccountChange, key: string): void {
    const live = tx.state.orders.get(key);
    const each = this.known(tx, key)?.protectEachFill;
    // Let a part already executing finish at its own bound. Only later fills wait for a new crossing.
    const priority = (o: PlacedOrder) => (each && o.closes && o.order.trigger?.state === 'triggered' ? 2 : Number(o.parent !== null));
    const standing = [...tx.state.orders.values()]
      .filter((o) => entryOf(o) === key && (each || !o.parent?.live))
      .sort(
        (x, y) =>
          priority(y) - priority(x) ||
          Number(x.part !== undefined) - Number(y.part !== undefined) ||
          (x.part === undefined ? y.seq - x.seq : x.seq - y.seq),
      );
    const room = new Map<string, Amount>();
    for (const o of standing) {
      const role = o.order.trigger?.role ?? 'close';
      const left = room.get(role) ?? this.leftToClose(tx, o);
      if (left === null) continue;
      const attached = each && o.parent !== null && isWaiting(o);
      if (attached && live && left === ZERO && o.part !== ZERO) {
        // Nothing open for this leg. Leave it behind the unfilled amount for the next fill.
        const behind = min(o.part ?? live.order.remaining, live.order.remaining);
        if (o.order.remaining !== behind) this.cutTo(tx, o, behind);
        if (!o.order.waitsForEntry) tx.update(o, { waitsForEntry: true });
        continue;
      }
      if (attached && o.order.waitsForEntry) this.standUp(tx, o);
      const keeps = attached ? min(o.part ?? left, left) : min(o.order.remaining, left);
      room.set(role, sub(left, keeps));
      if (keeps === ZERO) this.cancel(tx, o, 'linked');
      else if (keeps !== o.order.remaining) this.cutTo(tx, o, keeps);
    }
  }

  /** While an entry rests the same signed exits grow with it. A mark that crossed before this fill still counts. */
  protected coverFill(tx: AccountChange, entry: PlacedOrder): void {
    const key = orderKey(entry);
    this.fitExits(tx, key);
    const market = this.market(entry.order.symbol);
    const mark = market.prices?.mark;
    if (mark === undefined || market.away || !market.book) return;
    for (const o of tx.state.orders.values()) {
      if (
        o.parent?.cloid === key &&
        !o.order.waitsForEntry &&
        o.order.trigger?.state === 'waiting' &&
        crossesTrigger(o.order.side, o.order.trigger, mark)
      )
        this.fire(tx, market, o);
    }
  }

  private fill(
    tx: AccountChange,
    o: PlacedOrder,
    deal: Level & { readonly role: 'maker' | 'taker'; readonly free?: boolean },
  ): UserVenueFill {
    const s = tx.state;
    const m = this.market(o.order.symbol);
    const { price, size, role } = deal;
    const notional = mul(price, size);
    const tier = tierOf(s, tx.now);
    const rate = marketFeeRate({ known: true, value: role === 'taker' ? tier.taker : tier.maker }, m.feeTerms);
    // Never met: without them the market is away, and nothing but a free takeover is booked there.
    if (!rate.known && !deal.free) throw new Error(this.awayWords(m));
    const venueFee = deal.free || !rate.known ? ZERO : feeOn(notional, rate.value);
    const builderFee = o.builderFee ? feeOn(notional, o.builderFee.feeBps) : ZERO;
    const mark = m.prices?.mark ?? price;
    const booked = bookFill(s, m, { side: o.order.side, size, price, fees: add(venueFee, builderFee), at: tx.now, mark });
    const fillId = `${this.store.epoch}:${s.no}:${tx.next()}`;
    tx.book('fill', `fill:${fillId}`, sub(booked.change, booked.covered));
    tx.book('covered', `covered:${fillId}`, booked.covered);
    const filledNow: UserVenueFill = {
      fillId,
      venueClientOrderId: o.order.venueClientOrderId,
      symbol: m.symbol,
      side: o.order.side,
      price,
      amount: size,
      role,
      venueFee,
      builderFee,
      feeAsset: ASSET,
      realisedPnl: booked.pnl,
      ...(booked.pnl !== null && booked.pnl !== booked.settledPnl ? { settledPnl: booked.settledPnl } : {}),
      filledAt: tx.now,
      positionBefore: booked.before,
    };
    tx.fills.push(filledNow);
    const day = dayOf(tx.now);
    // External: growth mode takes the same nine tenths off a trade's volume as off a rebate (Hyperliquid's fees page, read 27 Dec 2026).
    s.volume.set(day, add(s.volume.get(day) ?? ZERO, m.feeTerms.known ? mul(notional, m.feeTerms.value.rebateTimes) : notional));
    for (const old of [...s.volume.keys()].sort().slice(0, -VOLUME_DAYS)) s.volume.delete(old);
    this.creditBuilder(tx, o.builderFee, builderFee);

    // An entry can first reduce the opposite position. Only the part that opened this side needs an exit.
    if (o.protectEachFill && booked.before !== ZERO && booked.before > ZERO === (o.order.side === 'sell'))
      o.closed = add(o.closed ?? ZERO, min(abs(booked.before), size));
    if (this.filledBy(tx, o, deal) === ZERO) {
      this.finish(tx, o);
      // A target for a part leaves the rest to the stop and the other targets.
      if (o.parent && o.part === undefined && !this.known(tx, o.parent.cloid)?.protectEachFill)
        this.cancelExits(tx, (exit) => exit.parent?.cloid === o.parent?.cloid, 'linked');
    }
    const entry = entryOf(o);
    if (entry !== null) this.countClosed(tx, entry, size);
    // External: what only closes leaves when the position it stood beside ends, also by turning round. One that was placed before there
    // was a position waits on beside a position of either side (Hyperliquid's test network, 25 Dec 2026).
    const now = s.positions.get(m.symbol)?.size ?? ZERO;
    if (booked.before !== ZERO && (now === ZERO || now > ZERO !== booked.before > ZERO)) {
      this.cancelExits(
        tx,
        (exit) => exit.order.symbol === m.symbol && !exit.parent?.live && !(o.protectEachFill && exit.parent?.cloid === orderKey(o)),
        'position_closed',
      );
      // A manual close retires the old fills too. A later entry in this market must never inherit their protection.
      for (const placed of s.orders.values()) {
        if (!placed.protectEachFill || placed === o || placed.order.symbol !== m.symbol || placed.order.filled === ZERO) continue;
        placed.closed = placed.order.filled;
        tx.touched.add(orderKey(placed));
        this.fitExits(tx, orderKey(placed));
      }
    }
    this.fitClosing(tx, m.symbol);
    if (o.protectEachFill) this.coverFill(tx, o);
    return filledNow;
  }

  /**
   * External: the resting orders that only close never add up to more than the position. The newest keeps its size, an older one is made
   * smaller, and one with nothing left to close is cancelled. A stop or a target keeps its size (Hyperliquid's test network, 25 Dec 2026).
   */
  private fitClosing(tx: AccountChange, symbol: string): void {
    const resting = [...tx.state.orders.values()]
      .filter(({ order: o }) => o.symbol === symbol && o.reduceOnly && !o.trigger && o.type === 'limit' && o.timeInForce !== 'IOC')
      .sort((x, y) => y.seq - x.seq);
    let left = abs(tx.state.positions.get(symbol)?.size ?? ZERO);
    for (const o of resting) {
      const keeps = min(o.order.remaining, left);
      left = sub(left, keeps);
      if (keeps === ZERO) this.cancel(tx, o, 'reduce_only');
      else if (keeps !== o.order.remaining) this.cutTo(tx, o, keeps);
    }
  }

  /** Resizes an order without a trade. Keep the amount it was signed for as its executable amount changes. */
  private cutTo(tx: AccountChange, o: PlacedOrder, remaining: Amount): void {
    const amount = add(o.order.filled, remaining);
    const sentAmount = o.order.sentAmount ?? o.order.amount;
    tx.update(o, { amount, remaining, ...(amount === sentAmount ? {} : { sentAmount }) });
  }

  private deal(tx: AccountChange, o: PlacedOrder, deal: Level & { readonly role: 'maker' | 'taker' }): void {
    const coin = coinOf(o.order.symbol);
    if (coin === null) this.fill(tx, o, deal);
    else this.fillCoin(tx, o, { ...deal, coin });
  }

  /** Writes a fill on its order, and says how much of it is left. */
  private filledBy(tx: AccountChange, o: PlacedOrder, { price, size }: Level): Amount {
    const filled = add(o.order.filled, size);
    const remaining = sub(o.order.amount, filled);
    const spent = add(mul(o.order.averagePrice ?? ZERO, o.order.filled), mul(price, size));
    tx.update(o, { filled, remaining, averagePrice: div(spent, filled), status: remaining === ZERO ? 'filled' : 'partially_filled' });
    return remaining;
  }

  /** A coin for dollars or dollars for a coin, on the book of the coin's own future: what it can have now, and the rest waits at its price. */
  private placeCoin(
    tx: AccountChange,
    intent: PlaceUserOrderIntent,
    { coin, cloid }: { readonly coin: string; readonly cloid: string },
  ): { order: UserVenueOrder; short: VenueRefusal | null } {
    const m = this.shownBy(intent.symbol);
    const s = tx.state;
    const { side, price, amount } = intent;
    this.checkWorth(s, m, intent);
    const takes = this.takesNow(tx, m, intent);
    if (side === 'sell') {
      const has = freeCoin(s, coin);
      if (compare(has, amount) < 0)
        throw new VenueRefusalError(
          this.shortOf(`you have ${formatAmount(has)} ${coin} free here, and this sells ${formatAmount(amount)}`),
        );
    }
    this.leaveOwn(tx, intent, takes);
    const o = this.place(tx, intent, { cloid, origin: 'user', amount });
    this.takeAll(tx, o, takes);
    if (s.orders.has(cloid)) {
      if (intent.timeInForce === 'IOC') this.cancel(tx, o, null);
      else tx.joined.set(cloid, this.shownAt(m, side, price));
    }
    const free = side === 'buy' ? this.leavesOf(s, this.riskNow(s)) : ZERO;
    if (free >= ZERO) return { order: o.order, short: null };
    return { order: o.order, short: this.shortOf(`this needs ${this.missing(free)} ${ASSET} more than the money you have free`) };
  }

  /** What an order gets from the real book at once. Refused: one that may only wait and wouldn't, and one that may only trade now and can't. */
  private takesNow(tx: AccountChange, m: Market, want: Pick<PlaceUserOrderIntent, 'side' | 'price' | 'amount' | 'type' | 'timeInForce'>) {
    const { side, price, amount, timeInForce } = want;
    const levels = this.against(m, side, want.type === 'market' ? tx.far : undefined);
    const best = levels[0]?.price;
    if (timeInForce === 'ALO') {
      if (best !== undefined && (side === 'buy' ? compare(best, price) <= 0 : compare(best, price) >= 0))
        this.refuse('venue_rejected', 'this order would fill at once, and it asked only to rest');
      return [];
    }
    const takes = walkBook(levels, { side, limit: price, size: amount }, this.takenIn(tx, m.symbol));
    if (takes.length === 0 && (want.type === 'market' || timeInForce === 'IOC')) this.nobodyThere(side, price);
    return takes;
  }

  /** One trade of a coin itself. No position comes of it: the dollars and the coin change places, under one key. */
  private fillCoin(
    tx: AccountChange,
    o: PlacedOrder,
    { coin, price, size, role }: Level & { readonly coin: string; readonly role: 'maker' | 'taker' },
  ): void {
    const s = tx.state;
    const { side, symbol, venueClientOrderId: cloid } = o.order;
    const tier = tierOf(s, tx.now);
    const rate = role === 'taker' ? tier.coinTaker : tier.coinMaker;
    const fillId = `${this.store.epoch}:${s.no}:${tx.next()}`;
    const worth = mul(price, size);
    const venueFee = side === 'buy' ? feeOn(size, rate, COIN_UNIT) : feeOn(worth, rate);
    const builderFee = o.builderFee ? feeOn(worth, o.builderFee.feeBps) : ZERO;
    bookCoin(tx, { coin, fillId, side, price, size, venueFee, builderFee });
    tx.fills.push({
      fillId,
      venueClientOrderId: cloid,
      symbol,
      side,
      price,
      amount: size,
      role,
      venueFee,
      builderFee,
      feeAsset: side === 'buy' ? coin : ASSET,
      realisedPnl: null,
      filledAt: tx.now,
    });
    this.creditBuilder(tx, o.builderFee, builderFee);
    if (this.filledBy(tx, o, { price, size }) === ZERO) this.finish(tx, o);
  }

  /** What a decision about dollars rests on: known only while every open position has its live price. */
  protected riskNow(s: AccountState): Risk {
    for (const symbol of s.positions.keys()) this.openFor(this.market(symbol));
    // Nor before the first price of a market in which only an hour is still owed. Not for longer: one that never gets a price again locks nobody out.
    if (this.clock().getTime() - this.startedAt < PRICES_SILENT_MS)
      for (const { symbol } of s.owed) if (this.traded.get(symbol)?.prices === null) this.openFor(this.market(symbol));
    return this.risk(s);
  }

  private missing(free: Amount): string {
    return formatAmount(toMoney(-free) + MONEY_UNIT);
  }

  private shortOf(detail: string): VenueRefusal {
    return { venueId: this.options.id, code: 'insufficient_balance', detail };
  }

  private nobodyThere(side: 'buy' | 'sell', price: Amount): never {
    return this.refuse(
      'venue_rejected',
      `nobody on the real market is ${side === 'buy' ? 'selling at or below' : 'buying at or above'} ${formatAmount(price)} right now`,
    );
  }

  private cancelExits(tx: AccountChange, which: (o: PlacedOrder) => boolean, reason: 'linked' | 'position_closed'): void {
    for (const o of tx.state.orders.values()) if (o.order.reduceOnly && which(o)) this.cancel(tx, o, reason);
  }

  /**
   * An order leaves for good. External: Hyperliquid's "TP/SL associated with a parent order": the exits behind a resting entry stand
   * from the moment it has filled whole, and leave with it when it ends before that. A practice group signed for each fill
   * keeps its exits on the amount already open when only the rest is cancelled.
   */
  private finish(tx: AccountChange, o: PlacedOrder): void {
    tx.end(o);
    const key = orderKey(o);
    for (const exit of tx.state.orders.values()) {
      if (exit.parent?.cloid !== key) continue;
      exit.parent.live = false;
      if (exit.order.waitsForEntry) this.standUp(tx, exit);
      else tx.update(exit, { waitsForEntry: false });
      if (o.order.remaining !== ZERO && (!o.protectEachFill || o.order.filled === ZERO)) this.cancel(tx, exit, 'entry_ended');
    }
    // A part of it that was closed before it had filled whole is not closed again by the exits that stand from here on.
    if (o.closed || o.protectEachFill) this.fitExits(tx, key);
  }

  protected cancel(tx: AccountChange, o: PlacedOrder, reason: NonNullable<UserVenueOrder['cancelReason']> | null): void {
    tx.update(o, { status: 'canceled', ...(reason ? { cancelReason: reason } : {}) });
    this.finish(tx, o);
  }

  protected openFor(m: Market): NonNullable<Market['prices']> {
    if (m.away || !m.book || !m.prices) this.refuse('feed_stale', this.awayWords(m));
    return m.prices;
  }

  protected checkPrice(m: Market, price: Amount, what: string): void {
    if (compare(price, ZERO) <= 0) this.refuse('venue_rejected', `${what} must be above zero`);
    const whole = price % parseAmount('1') === ZERO;
    if (!whole && price % m.tick !== ZERO)
      this.refuse('venue_rejected', `${what} is finer than ${m.symbol} takes: its step is ${formatAmount(m.tick)}`);
    if (!whole && significantFigures(price) > PRICE_SIGNIFICANT_FIGURES)
      this.refuse('venue_rejected', `${what} has more than ${PRICE_SIGNIFICANT_FIGURES} significant figures, the most ${m.symbol} takes`);
  }

  /** What can be told from the order alone, before the wallet is asked. */
  protected checkOrder(m: Market, intent: PlaceUserOrderIntent): void {
    const { mark } = this.openFor(m);
    if (intent.type !== 'market' && intent.type !== 'limit')
      this.refuse('not_offered', `${String(intent.type)} orders are not offered here`);
    if (intent.type === 'market' && intent.timeInForce !== 'IOC')
      this.refuse('venue_rejected', 'a market order fills at once or not at all');
    if (coinOf(intent.symbol) !== null) this.checkCoinOrder(intent);
    if (compare(intent.amount, ZERO) <= 0) this.refuse('venue_rejected', 'the size must be above zero');
    if (intent.amount % m.lot !== ZERO)
      this.refuse('venue_rejected', `the size is finer than ${intent.symbol} takes: its step is ${formatAmount(m.lot)}`);
    this.checkPrice(m, intent.price, 'the price');
    if (intent.price * FARTHEST_TIMES < mark || intent.price > mark * FARTHEST_TIMES)
      this.refuse(
        'price_outside_venue_band',
        `the price is less than a fifth or more than five times ${intent.symbol}'s price now, ${formatAmount(mark)}`,
      );
    const trigger = intent.trigger;
    if (!trigger) {
      if (intent.parentClientOrderKey) this.refuse('venue_rejected', 'only a stop or a target is attached to an entry');
      return;
    }
    if (trigger.source !== 'mark') this.refuse('not_offered', 'a stop or a target here watches the mark price');
    if (trigger.role !== 'take_profit' && trigger.role !== 'stop_loss')
      this.refuse('venue_rejected', 'a trigger order is a stop or a target');
    const problem = isTriggerEntry(intent) ? triggerEntryProblem(intent) : trailProblem(intent);
    if (problem) this.refuse('not_offered', problem);
    if (intent.type === 'limit' && intent.timeInForce !== 'GTC')
      this.refuse('not_offered', 'a limit that waits for its trigger rests until it fills');
    this.checkPrice(m, trigger.price, 'the trigger price');
  }

  /**
   * External: Hyperliquid counts an order's worth at the price it would get, so a limit past the market counts at the price of now. An
   * order that closes a part has to reach the smallest order too, and one that closes all of a position doesn't. A stop, a target or an
   * entry that waits for its price is taken at any size, and is judged when it goes off (its test network, 25 Dec 2026). A sale of all
   * the whole steps somebody has of a coin is free too, now or at a price: what another order holds counts as had (same network and day).
   */
  protected tooSmall(s: AccountState, m: Market, o: Pick<UserVenueOrder, 'symbol' | 'side' | 'price' | 'amount' | 'reduceOnly'>): boolean {
    if (o.reduceOnly && compare(o.amount, this.closable(s, o)) >= 0) return false;
    const coin = coinOf(o.symbol);
    if (coin !== null && o.side === 'sell' && compare(o.amount, (heldOf(s.coins, coin) / m.lot) * m.lot) >= 0) return false;
    const { mark } = this.openFor(m);
    return compare(mul(o.amount, o.side === 'buy' ? min(o.price, mark) : max(o.price, mark)), MIN_ORDER_NOTIONAL) < 0;
  }

  protected checkWorth(s: AccountState, m: Market, intent: PlaceUserOrderIntent): void {
    if (!intent.trigger && this.tooSmall(s, m, intent))
      this.refuse(
        'order_below_venue_min',
        `an order is worth at least ${formatAmount(MIN_ORDER_NOTIONAL)} ${ASSET}, unless it closes or sells all`,
      );
  }

  private checkCoinOrder(intent: PlaceUserOrderIntent): void {
    // External: triggers are for perpetuals (Hyperliquid's order-types page, read 27 Nov 2026).
    if (intent.trigger || intent.parentClientOrderKey)
      this.refuse('not_offered', 'the exchange takes no stop and no target for a coin itself');
    if (intent.reduceOnly) this.refuse('venue_rejected', 'an order that only closes needs a position, and a coin is none');
    // External: "Builder codes do not apply to the buying side of spot trades" (Hyperliquid's builder-codes page).
    if (intent.side === 'buy' && intent.builderFee) this.refuse('venue_rejected', 'a coin is bought without a builder fee');
  }

  protected known(tx: AccountChange, cloid: string): PlacedOrder | null {
    return tx.state.orders.get(cloid) ?? tx.ended.get(cloid) ?? this.store.order(tx.state.no, cloid);
  }

  private closesEntry(tx: AccountChange, intent: PlaceUserOrderIntent, entryKey: string): string {
    const entry = this.known(tx, venueClientOrderId(this.options.id, entryKey));
    if (!entry || !intent.reduceOnly || entry.order.symbol !== intent.symbol || entry.order.reduceOnly || entry.order.side === intent.side)
      return this.refuse('venue_rejected', 'an order that closes a part of an entry names an entry on this account and only closes');
    if (compare(intent.amount, entry.order.amount) > 0)
      this.refuse('venue_rejected', 'an order that closes a part of an entry is not larger than it');
    return orderKey(entry);
  }

  private place(
    tx: AccountChange,
    intent: PlaceUserOrderIntent,
    how: { readonly cloid: string; readonly origin: VenueOrderOrigin; readonly amount: Amount },
  ): PlacedOrder {
    if (tx.state.orders.size >= MAX_OPEN_ORDERS)
      this.refuse('open_orders_above_venue_cap', `an account holds at most ${MAX_OPEN_ORDERS} open orders`);
    const seq = tx.next();
    const o: PlacedOrder = {
      seq,
      placedAt: tx.now,
      builderFee: intent.builderFee ? builderFeeOnOrder(intent.builderFee) : null,
      parent: null,
      ...(intent.closesEntryKey ? { closes: this.closesEntry(tx, intent, intent.closesEntryKey) } : {}),
      ...(intent.trigger ? { triggerHistory: [{ atMs: tx.now.getTime(), triggerPrice: intent.trigger.price, price: intent.price }] } : {}),
      order: {
        venueOrderId: `${this.store.epoch}-${tx.state.no}-${seq}`,
        venueClientOrderId: how.cloid,
        symbol: intent.symbol,
        side: intent.side,
        type: intent.type,
        timeInForce: intent.timeInForce,
        price: intent.price,
        amount: how.amount,
        ...(how.amount === intent.amount ? {} : { sentAmount: intent.amount }),
        filled: ZERO,
        remaining: how.amount,
        averagePrice: null,
        status: 'open',
        locked: ZERO,
        lockedAsset: intent.side === 'sell' ? (coinOf(intent.symbol) ?? ASSET) : ASSET,
        reduceOnly: intent.reduceOnly,
        cancelReason: null,
        origin: how.origin,
        originRef: null,
        ...(intent.label ? { label: intent.label } : {}),
      },
    };
    tx.state.orders.set(how.cloid, o);
    tx.touched.add(how.cloid);
    return o;
  }

  /** Places one order, or refuses it and leaves the account as it was. `short` says what to do when the free money does not cover it. */
  protected placeOrder(
    tx: AccountChange,
    intent: PlaceUserOrderIntent,
    short: 'refuse' | 'tell' = 'refuse',
  ): { order: UserVenueOrder; short: VenueRefusal | null } {
    return tx.attempt(() => this.placeOrderDirect(tx, intent, short));
  }

  /** Same as `placeOrder`, for callers already wrapped in `tx.attempt` or `tx.attemptFromStart`. */
  protected placeOrderDirect(
    tx: AccountChange,
    intent: PlaceUserOrderIntent,
    short: 'refuse' | 'tell' = 'refuse',
  ): { order: UserVenueOrder; short: VenueRefusal | null } {
    const m = this.shownBy(intent.symbol);
    const cloid = venueClientOrderId(this.options.id, intent.clientOrderKey);
    const before = this.known(tx, cloid);
    if (before) throw new DuplicateClientOrderIdError(this.options.id);
    this.checkOrder(m, intent);
    this.checkBuilder(tx.state, intent);
    const coin = coinOf(intent.symbol);
    if (coin !== null) {
      const placed = this.placeCoin(tx, intent, { coin, cloid });
      if (placed.short && short === 'refuse') throw new VenueRefusalError(placed.short);
      return placed;
    }
    const { trigger } = intent;
    if (trigger) return { order: this.placeWaiting(tx, { ...intent, trigger }, cloid), short: null };
    const s = tx.state;
    const { side, price } = intent;
    const closable = this.closable(s, intent);
    if (intent.reduceOnly && closable === ZERO)
      this.refuse('venue_rejected', 'this order only closes, and there is no position for it to close');
    this.checkWorth(s, m, intent);
    const entry = intent.closesEntryKey ? this.known(tx, this.closesEntry(tx, intent, intent.closesEntryKey)) : null;
    const left = entry ? atLeastZero(sub(entry.order.filled, entry.closed ?? ZERO)) : null;
    if (left === ZERO) {
      // Another exit of the same entry has closed all of it meanwhile: nothing is traded, and this one ends as that one's sibling.
      const o = this.place(tx, intent, { cloid, origin: 'user', amount: intent.amount });
      this.cancel(tx, o, 'linked');
      return { order: o.order, short: null };
    }
    const closes = min(intent.amount, closable);
    const amount = !intent.reduceOnly ? intent.amount : left === null ? closes : min(closes, left);
    const withinPosition = !intent.reduceOnly && compare(amount, closable) <= 0;
    const holdsBefore = withinPosition ? holdsOf(s, this.marketOf) : null;
    const freeBefore = withinPosition ? (this.riskIn(s)?.free ?? null) : null;
    const immediate = intent.type === 'market' || intent.timeInForce === 'IOC';
    const takes = this.takesNow(tx, m, { ...intent, amount });
    this.leaveOwn(tx, { ...intent, amount }, takes);
    const o = this.place(tx, intent, { cloid, origin: 'user', amount });
    this.takeAll(tx, o, takes);
    if (o.order.remaining !== ZERO && s.orders.has(cloid)) {
      if (immediate) this.cancel(tx, o, null);
      else tx.joined.set(cloid, this.shownAt(m, side, price));
    }
    this.fitClosing(tx, m.symbol);
    if (intent.reduceOnly || (holdsBefore !== null && !this.addsHold(holdsBefore, s))) {
      return { order: o.order, short: null };
    }
    const { free } = this.riskNow(s);
    if (free >= ZERO || (withinPosition && freeBefore !== null && compare(free, freeBefore) > 0)) {
      return { order: o.order, short: null };
    }
    const lacks = this.shortOf(`this order needs ${this.missing(free)} ${ASSET} more than the money you have free`);
    if (short === 'refuse') throw new VenueRefusalError(lacks);
    return { order: o.order, short: lacks };
  }

  /** Who gets the fee of one trade: each address the order names its part, and the builder what is left. */
  private creditBuilder(tx: AccountChange, terms: OrderBuilderFee | null, fee: Amount): void {
    if (!terms) return;
    const { kept, given } = splitBuilderFee(fee, terms.shares);
    for (const { address, amount } of [{ address: terms.builder, amount: kept }, ...given])
      tx.builderEarned.set(address, add(tx.builderEarned.get(address) ?? ZERO, amount));
  }

  protected checkBuilder(s: AccountState, intent: PlaceUserOrderIntent): void {
    if (!intent.builderFee) return;
    const { builder, feeBps } = intent.builderFee;
    const problem = builderFeeSharesProblem(intent.builderFee);
    if (problem) this.refuse('not_offered', problem);
    if (compare(feeBps, ZERO) < 0) this.refuse('venue_rejected', 'a builder fee cannot be below zero');
    if (compare(feeBps, BUILDER_FEE_CAP_BPS) > 0)
      this.refuse('builder_fee_above_cap', `a builder fee is at most ${formatAmount(BUILDER_FEE_CAP_BPS)} bps`);
    if (compare(s.builderApprovals.get(builder.toLowerCase()) ?? ZERO, feeBps) < 0)
      this.refuse('builder_fee_not_approved', 'this account has approved less for the builder than the order carries');
  }

  private takeAll(tx: AccountChange, o: PlacedOrder, takes: readonly Level[]): void {
    const symbol = tradedAs(o.order.symbol);
    for (const take of takes) {
      if (!tx.state.orders.has(orderKey(o))) return;
      this.deal(tx, o, { ...take, role: 'taker' });
      tx.taken.push({ symbol, key: takenKey(o.order.side, take.price), size: take.size });
    }
  }

  /**
   * As the exchange does it, only a trade that would meet an own resting order cancels that order. It meets the ones before its last
   * fill, and every one up to its limit when the book held too little: hyperliquid.gitbook.io, trading/self-trade-prevention.
   */
  private leaveOwn(
    tx: AccountChange,
    { symbol, side, price, amount }: Pick<UserVenueOrder, 'symbol' | 'side' | 'price' | 'amount'>,
    takes: readonly Level[],
  ): void {
    const last = takes.at(-1);
    const filled = last && takes.reduce((sum, take) => add(sum, take.size), ZERO) >= amount ? last.price : null;
    const meets = (p: Amount) =>
      (side === 'buy' ? compare(p, price) <= 0 : compare(p, price) >= 0) &&
      (filled === null || (side === 'buy' ? compare(p, filled) < 0 : compare(p, filled) > 0));
    for (const own of tx.state.orders.values())
      if (own.order.symbol === symbol && own.order.side !== side && own.order.type === 'limit' && !isWaiting(own) && meets(own.order.price))
        this.cancel(tx, own, 'self_trade');
  }

  /** A stop or a target, or an order that opens a position once its price is reached. Nothing is set aside for it until then. */
  private placeWaiting(
    tx: AccountChange,
    intent: PlaceUserOrderIntent & { readonly trigger: VenueTrigger },
    cloid: string,
  ): UserVenueOrder {
    const s = tx.state;
    const m = this.market(intent.symbol);
    const { trigger } = intent;
    let parent: PlacedOrder | null = null;
    if (intent.parentClientOrderKey) {
      parent = this.known(tx, venueClientOrderId(this.options.id, intent.parentClientOrderKey));
      if (!parent || parent.order.symbol !== m.symbol || parent.order.reduceOnly || parent.order.side === intent.side)
        this.refuse('venue_rejected', 'the entry this stop or target belongs to is not an open entry on this account');
      if (compare(intent.amount, parent.order.amount) > 0) this.refuse('venue_rejected', 'a stop or a target is not larger than its entry');
      if (!s.orders.has(orderKey(parent)) && parent.order.filled === ZERO)
        this.refuse('venue_rejected', 'the entry ended without a fill, so there is nothing to protect');
    }
    // External: Hyperliquid takes a stop or a target that has nothing to close yet, and one whose price has already been passed: that one
    // goes off with the next price (its test network, 25 Dec 2026). So whoever signs one has to check both first.
    const waits = parent !== null && s.orders.has(orderKey(parent));
    const closes = trigger.role === 'take_profit' ? 'take_profit' : 'stop';
    const o = this.place(tx, intent, { cloid, origin: intent.reduceOnly ? closes : 'user', amount: intent.amount });
    if (parent) o.parent = { cloid: orderKey(parent), live: waits };
    if (parent && trigger.role === 'take_profit' && intent.amount < parent.order.amount) o.part = intent.amount;
    const { trail } = trigger;
    const from = waits && parent ? parent.order.price : m.prices?.mark;
    if (trail && (!from || !trailFrom({ side: intent.side, trail, trigger: trigger.price, worst: intent.price, mark: from, tick: m.tick })))
      this.refuse('venue_rejected', 'that far behind the price there is no price left for the stop');
    tx.update(o, {
      trigger: {
        price: trigger.price,
        source: trigger.source,
        role: trigger.role,
        ...(trail ? { trail: { by: trail.by, retracement: trail.retracement, watermark: null } } : {}),
        state: 'waiting',
        triggeredAt: null,
        failure: null,
      },
      parentClientOrderId: parent?.order.venueClientOrderId ?? null,
      ...(waits ? { waitsForEntry: true } : {}),
    });
    if (!waits && trail) this.beginTrail(tx, o);
    if (parent && (parent.protectEachFill || (o.part !== undefined && !waits))) this.fitExits(tx, orderKey(parent));
    if (o.closes) this.fitExits(tx, o.closes);
    return o.order;
  }

  // What the real market does to resting orders

  /** Whether nobody can say yet if the account carries a purchase of a coin: one of its positions has no price since the start. */
  private unsure(state: AccountState, o: PlacedOrder): boolean {
    return isForCoin(o) && o.order.side === 'buy' && this.riskIn(state) === null;
  }

  private meetBook(m: Market, state: AccountState): void {
    const met = (o: PlacedOrder): boolean => {
      if (tradedAs(o.order.symbol) !== m.symbol || isWaiting(o) || this.unsure(state, o)) return false;
      if (o.order.type === 'market') return true;
      const best = this.against(m, o.order.side)[0];
      return (
        best !== undefined && (o.order.side === 'buy' ? compare(best.price, o.order.price) <= 0 : compare(best.price, o.order.price) >= 0)
      );
    };
    if (![...state.orders.values()].some(met)) return;
    this.change(state.no, (tx) => {
      for (const key of this.inTurn(tx.state, met).map(orderKey)) {
        const o = tx.state.orders.get(key);
        if (!o) continue;
        if (o.order.type === 'market') {
          this.whileCarried(tx, o, { size: o.order.remaining, deal: (mine) => this.goOn(tx, m, mine) });
          continue;
        }
        const { side, price } = o.order;
        const through = walkBook(this.against(m, side), { side, limit: price, size: this.fillable(tx, o) }, this.takenIn(tx, m.symbol));
        const size = through.reduce((sum, t) => add(sum, t.size), ZERO);
        if (size === ZERO) continue;
        this.fillResting(tx, o, size);
        for (const t of through) tx.taken.push({ symbol: m.symbol, key: takenKey(side, t.price), size: t.size });
      }
    });
  }

  private meetTrades(m: Market, state: AccountState, prints: readonly VenuePrint[]): void {
    const met = (o: PlacedOrder, t: VenuePrint): boolean =>
      tradedAs(o.order.symbol) === m.symbol &&
      !isWaiting(o) &&
      !this.unsure(state, o) &&
      o.order.type === 'limit' &&
      t.takerSide !== null &&
      t.takerSide !== o.order.side &&
      t.tradedAt.getTime() > Math.max(o.placedAt.getTime(), this.startedAt) &&
      (o.order.side === 'buy' ? compare(t.price, o.order.price) <= 0 : compare(t.price, o.order.price) >= 0);
    for (const print of prints) {
      const live = this.accounts.get(state.no);
      if (!live || ![...live.orders.values()].some((o) => met(o, print))) continue;
      this.change(state.no, (tx) => {
        let left = print.amount;
        for (const key of this.inTurn(tx.state, (each) => met(each, print)).map(orderKey)) {
          if (left === ZERO) break;
          const o = tx.state.orders.get(key);
          if (!o) continue;
          if (print.price === o.order.price) {
            const at = `${state.no}/${key}`;
            const ahead = this.ahead.get(at) ?? null;
            if (ahead === null) continue;
            const theirs = min(ahead, left);
            this.ahead.set(at, sub(ahead, theirs));
            left = sub(left, theirs);
          }
          const size = min(left, this.fillable(tx, o));
          if (size === ZERO) continue;
          this.fillResting(tx, o, size);
          left = sub(left, size);
        }
      });
    }
  }

  private inTurn(state: AccountState, which: (o: PlacedOrder) => boolean): PlacedOrder[] {
    return [...state.orders.values()]
      .filter(which)
      .sort(
        (a, b) => (a.order.side === 'buy' ? compare(b.order.price, a.order.price) : compare(a.order.price, b.order.price)) || a.seq - b.seq,
      );
  }

  /** A resting order fills at its own price. One the account can no longer carry is cancelled, as the real exchange does. */
  private fillResting(tx: AccountChange, o: PlacedOrder, size: Amount): void {
    this.whileCarried(tx, o, { size, deal: (mine) => this.deal(tx, mine, { price: mine.order.price, size, role: 'maker' }) });
  }

  private whileCarried(
    tx: AccountChange,
    o: PlacedOrder,
    how: { readonly size: Amount; readonly deal: (mine: PlacedOrder) => void },
  ): void {
    const enough = (after: Risk) => sub(after.crossValue, after.crossInitial) >= ZERO;
    const mine = this.ifCarried(tx, o, { ...how, enough }) ? undefined : tx.state.orders.get(orderKey(o));
    if (mine) this.cancel(tx, mine, 'margin');
  }

  private addsHold(before: ReadonlyMap<string, Amount>, state: AccountState): boolean {
    for (const [id, after] of holdsOf(state, this.marketOf)) {
      if (compare(after, before.get(id) ?? ZERO) > 0) return true;
    }
    return false;
  }

  /** Does the deal unless the account can't carry what it opens. Then nothing of it happened, and the answer is false. */
  private ifCarried(
    tx: AccountChange,
    o: PlacedOrder,
    how: {
      readonly size: Amount;
      readonly deal: (mine: PlacedOrder) => void;
      readonly enough: (after: Risk) => boolean;
      readonly checkHolds?: boolean;
    },
  ): boolean {
    const key = orderKey(o);
    // A coin that is sold only brings dollars: there is nothing to carry.
    const opens = !(isForCoin(o) && o.order.side === 'sell') && compare(how.size, this.closable(tx.state, o.order)) > 0;
    const watchHolds = how.checkHolds === true && !opens && !(isForCoin(o) && o.order.side === 'sell');
    const holdsBefore = watchHolds ? holdsOf(tx.state, this.marketOf) : null;
    const freeBefore = watchHolds ? (this.riskIn(tx.state)?.free ?? null) : null;
    let short = false;
    try {
      tx.attempt(() => {
        const mine = tx.state.orders.get(key);
        if (!mine) throw new Error(`order ${key} left while it was filling`);
        how.deal(mine);
        const holdGrew = holdsBefore !== null && this.addsHold(holdsBefore, tx.state);
        const after = opens || holdGrew ? this.riskIn(tx.state) : null;
        const improved = !opens && holdGrew && freeBefore !== null && after !== null && compare(after.free, freeBefore) > 0;
        short = after !== null && !how.enough(after) && !improved;
        if (short) this.refuse('insufficient_balance', 'the account can no longer carry this order');
      });
    } catch (error) {
      if (!short) throw error;
    }
    return !short;
  }

  // Stops and targets

  /**
   * An exit stands from now on. One that follows the price begins here: what the price did before its entry filled is not its own. A book can
   * come a moment before the mark price that goes with it, so of the mark and the price of the entry the less good one counts. From the old
   * mark alone the stop could stand past the price of now, and close a trade that has only just begun.
   */
  private standUp(tx: AccountChange, o: PlacedOrder): void {
    tx.update(o, { waitsForEntry: false });
    const entry = o.parent ? this.known(tx, o.parent.cloid)?.order : undefined;
    if (o.order.trigger?.trail) this.beginTrail(tx, o, entry?.averagePrice ?? entry?.price);
  }

  private beginTrail(tx: AccountChange, o: PlacedOrder, entered?: Amount): void {
    const { trigger, side, price } = o.order;
    const m = this.market(o.order.symbol);
    const now = m.prices?.mark;
    if (!trigger?.trail || trigger.state !== 'waiting' || now === undefined) return;
    const mark = entered === undefined ? now : side === 'sell' ? min(now, entered) : max(now, entered);
    const begun = trailFrom({ side, trail: trigger.trail, trigger: trigger.price, worst: price, mark, tick: m.tick });
    // Placing it checked that there is such a price. A fill never fails over it: until there is one again, the stop stands where it was set.
    if (begun) this.moveStop(tx, o, begun);
  }

  /** Replay reads where a stop stood minute by minute, so one entry of each minute is kept. */
  private moveStop(tx: AccountChange, o: PlacedOrder, { trail, trigger, worst }: Trailed): void {
    if (!o.order.trigger) return;
    const atMs = tx.now.getTime();
    const before = o.triggerHistory ?? [{ atMs: o.placedAt.getTime(), triggerPrice: o.order.trigger.price, price: o.order.price }];
    const last = before.length > 1 ? before.at(-1) : undefined;
    const sameMinute = last !== undefined && Math.floor(last.atMs / MINUTE_MS) === Math.floor(atMs / MINUTE_MS);
    o.triggerHistory = [...(sameMinute ? before.slice(0, -1) : before), { atMs, triggerPrice: trigger, price: worst }];
    tx.update(o, { price: worst, trigger: { ...o.order.trigger, price: trigger, trail } });
  }

  /**
   * External: a trailing stop follows the best mark price since it began and never goes back (Hyperliquid's "Trailing stops" page, read
   * 31 Dec 2026). A stop that hasn't begun, because no price was there when its entry filled, begins with this one.
   */
  private followPrice(m: Market, state: AccountState): void {
    const mark = m.prices?.mark;
    if (mark === undefined) return;
    const next = ({ order: o }: PlacedOrder): Trailed | null => {
      if (o.symbol !== m.symbol || o.waitsForEntry || o.trigger?.state !== 'waiting' || !o.trigger.trail) return null;
      const { trail, price: trigger } = o.trigger;
      const standing = { side: o.side, trail, trigger, worst: o.price, mark, tick: m.tick };
      return trail.watermark == null ? trailFrom(standing) : trailOn(standing);
    };
    if (![...state.orders.values()].some((o) => next(o) !== null)) return;
    this.change(state.no, (tx) => {
      for (const o of tx.state.orders.values()) {
        const moved = next(o);
        if (moved) this.moveStop(tx, o, moved);
      }
    });
  }

  private readonly meetStops = (m: Market, state: AccountState): void => {
    this.followPrice(m, state);
    const now = this.accounts.get(state.no);
    if (now) this.fireStops(m, now);
  };

  private fireStops(m: Market, state: AccountState): void {
    const mark = m.prices?.mark;
    if (mark === undefined) return;
    const due = ({ order }: PlacedOrder): boolean =>
      order.symbol === m.symbol &&
      order.trigger?.state === 'waiting' &&
      !order.waitsForEntry &&
      crossesTrigger(order.side, order.trigger, mark) &&
      // Nobody can say yet whether the account carries a new position: one of its markets has no price since the start.
      (order.reduceOnly || this.riskIn(state) !== null);
    if (![...state.orders.values()].some(due)) return;
    this.change(state.no, (tx) => {
      const turns = [...tx.state.orders.values()].filter(due).sort((a, b) => a.seq - b.seq);
      for (const key of turns.map(orderKey)) {
        const o = tx.state.orders.get(key);
        if (o && due(o)) this.fire(tx, m, o);
      }
    });
  }

  private fire(tx: AccountChange, m: Market, o: PlacedOrder): void {
    const trigger = o.order.trigger;
    if (!trigger) return;
    const size = this.fillable(tx, o);
    if (size === ZERO && this.leftToClose(tx, o) === ZERO) {
      this.cancel(tx, o, 'linked');
      return;
    }
    if (size === ZERO) {
      this.failFired(tx, o, ['reduce_only', 'there was no position for it to close when its price was reached']);
      return;
    }
    // What is left of one that shrank because its entry was partly closed goes off at any size: nothing else stands for it.
    const shrank = entryOf(o) !== null && compare(size, o.order.sentAmount ?? o.order.amount) < 0;
    if (!shrank && this.tooSmall(tx.state, m, { ...o.order, amount: size })) {
      this.failFired(tx, o, ['below_minimum', 'it was for less than the smallest order the exchange takes, so nothing was traded']);
      return;
    }
    const fired = { ...trigger, state: 'triggered', triggeredAt: tx.now } as const;
    const goOff = (mine: PlacedOrder) => {
      this.cutTo(tx, mine, size);
      tx.update(mine, { trigger: fired });
      this.meetNow(tx, m, mine);
    };
    if (o.parent?.live && tx.state.orders.size >= MAX_OPEN_ORDERS) {
      // At the order limit the exit takes precedence over leaving the unfilled entry on the book.
      const entry = tx.state.orders.get(o.parent.cloid);
      if (entry) this.cancel(tx, entry, 'linked');
    }
    if (o.parent?.live) {
      // Keep the signed order for later fills. The part that crossed can span several books, even after a rebound.
      const key = o.parent.cloid;
      let seq: number;
      let id: string;
      do {
        seq = tx.next();
        id = venueClientOrderId(this.options.id, `part:${orderKey(o)}:${seq}`);
      } while (this.known(tx, id));
      const part: PlacedOrder = {
        seq,
        placedAt: tx.now,
        builderFee: o.builderFee,
        parent: null,
        closes: key,
        order: { ...o.order, venueClientOrderId: id, venueOrderId: `${this.store.epoch}-${tx.state.no}-${seq}`, parentClientOrderId: null },
      };
      tx.state.orders.set(id, part);
      if (o.part !== undefined) {
        o.part = atLeastZero(sub(o.part, size));
        tx.touched.add(orderKey(o));
      }
      goOff(part);
      this.fitExits(tx, key);
    } else if (o.order.reduceOnly) goOff(o);
    else if (!this.ifCarried(tx, o, { size, deal: goOff, enough: (after) => after.free >= ZERO, checkHolds: true })) this.failShort(tx, o);
  }

  private meetNow(tx: AccountChange, m: Market, o: PlacedOrder): void {
    if (o.order.type === 'market') return this.goOn(tx, m, o);
    const { side, price } = o.order;
    const takes = walkBook(this.against(m, side), { side, limit: price, size: this.fillable(tx, o) }, this.takenIn(tx, m.symbol));
    if (!o.order.reduceOnly) this.leaveOwn(tx, { ...o.order, amount: o.order.remaining }, takes);
    this.takeAll(tx, o, takes);
    if (tx.state.orders.has(orderKey(o))) tx.joined.set(orderKey(o), this.shownAt(m, side, price));
  }

  /** Its price was reached, and the free money didn't cover it: the exchange turns the whole order down, and says so on it. */
  private failShort(tx: AccountChange, waiting: PlacedOrder): void {
    this.failFired(tx, waiting, ['margin', 'the account did not have enough free margin when the trigger was reached']);
  }

  private failFired(tx: AccountChange, waiting: PlacedOrder, [cancelReason, failure]: readonly [VenueEndReason, string]): void {
    const o = tx.state.orders.get(orderKey(waiting));
    if (!o?.order.trigger) return;
    tx.update(o, { status: 'rejected', cancelReason, trigger: { ...o.order.trigger, state: 'failed', failure } });
    this.finish(tx, o);
  }

  /**
   * An order at the market that has gone off takes what the real book shows, and goes on with each new book until it is done or its worst
   * price is passed. One that opens a position goes on only as far as the account can carry it.
   */
  private goOn(tx: AccountChange, m: Market, o: PlacedOrder): void {
    const { side, price } = o.order;
    const takes = walkBook(this.against(m, side), { side, limit: price, size: this.fillable(tx, o) }, this.takenIn(tx, m.symbol));
    if (!o.order.reduceOnly && takes.length > 0) this.leaveOwn(tx, { ...o.order, amount: o.order.remaining }, takes);
    this.takeAll(tx, o, takes);
    if (takes.length > 0 || !tx.state.orders.has(orderKey(o))) return;
    if (this.against(m, side).length > 0 && this.takenIn(tx, m.symbol).size > 0) return;
    if (o.order.filled !== ZERO) return this.cancel(tx, o, null);
    const failure = `nobody on the real market was ${side === 'buy' ? 'selling at or below' : 'buying at or above'} its worst price ${formatAmount(price)}, so it did not fill`;
    const { trigger } = o.order;
    tx.update(o, { status: 'rejected', ...(trigger ? { trigger: { ...trigger, state: 'failed', failure } } : {}) });
    this.finish(tx, o);
  }

  // Liquidation

  private checkMargin(state: AccountState): void {
    if (state.positions.size === 0) return;
    // Nothing is closed on an old price: a cross account waits until every price it stands on is live.
    const live = (symbol: string) => {
      const m = this.traded.get(symbol);
      return m !== undefined && m.away === null && m.book !== null;
    };
    const now = this.riskIn(state);
    if (now === null) return;
    const cross = now.positions.filter((p) => p.mode === 'cross');
    const crossDue = cross.length > 0 && cross.every((p) => live(p.symbol)) && now.crossValue < now.crossMaintenance;
    const alone = now.positions.filter((p) => p.mode === 'isolated' && live(p.symbol) && this.aloneDue(p)).map((p) => p.symbol);
    if (!crossDue && alone.length === 0) {
      const settled = [...state.liquidating.keys()].filter((symbol) => live(symbol) || !state.positions.has(symbol));
      if (settled.length > 0) this.change(state.no, (tx) => settled.forEach((symbol) => this.endLiquidation(tx, symbol)));
      return;
    }
    this.change(state.no, (tx) => {
      for (const symbol of alone) this.liquidateAlone(tx, symbol);
      if (crossDue) this.liquidateCross(tx);
    });
  }

  /** The price a loan on this coin is counted at. Null while it isn't live: nothing is lent, freed or sold on an old one. */
  protected readonly loanPrice = (coin: string): Amount | null => {
    const m = this.traded.get(symbolOf(coin));
    return m?.away === null && m.prices ? m.prices.oracle : null;
  };

  private checkLoan({ no, loan }: AccountState): void {
    if (loan && loan.owed > ZERO && isDue(loan, this.loanPrice)) this.change(no, (tx) => sellBehind(tx, this.loanPrice));
  }

  /** What the real exchange asks for a loan a year, each time it is read. */
  onLoanRate(yearly: string): void {
    this.loanRate = { yearly: parseAmount(yearly), atMs: this.clock().getTime() };
    this.store.keepLoanRate(this.loanRate);
  }

  private aloneDue(p: PositionRisk): boolean {
    return add(p.position.margin, p.unrealised) < p.maintenance;
  }

  private liquidateCross(tx: AccountChange): void {
    const s = tx.state;
    const isCross = (symbol: string) => settingOf(s, this.market(symbol)).mode === 'cross';
    // A coin that waits to be bought holds dollars the positions stand on. One that waits to be sold holds none, so it stays.
    for (const o of s.orders.values()) if (isForCoin(o) ? o.order.side === 'buy' : isCross(o.order.symbol)) this.cancel(tx, o, 'margin');
    let now = this.risk(s);
    const largest = now.positions.filter((p) => p.mode === 'cross').sort((a, b) => compare(abs(b.value), abs(a.value)));
    // External: below two thirds of the maintenance margin the exchange's own vault takes the positions and all of the margin.
    if (now.crossValue * 3n < now.crossMaintenance * 2n) {
      let id = '';
      for (const p of largest) id = this.handOver(tx, p);
      this.empty(tx, id);
      return;
    }
    for (const p of largest) {
      if (now.crossValue >= now.crossMaintenance) break;
      this.closeOut(tx, p);
      now = this.risk(s);
    }
    if (now.crossValue >= now.crossMaintenance)
      for (const symbol of s.liquidating.keys()) if (isCross(symbol)) this.endLiquidation(tx, symbol);
    if (this.counted(s).cash < ZERO && ![...s.positions.keys()].some(isCross)) this.empty(tx, `${s.no}:${tx.next()}`);
  }

  private liquidateAlone(tx: AccountChange, symbol: string): void {
    const s = tx.state;
    for (const o of s.orders.values()) if (o.order.symbol === symbol) this.cancel(tx, o, 'margin');
    const p = this.risk(s).positions.find((each) => each.symbol === symbol);
    if (!p) return;
    if (add(p.position.margin, p.unrealised) * 3n < p.maintenance * 2n) {
      const [before, steps] = [s.cash, s.sinceOwed.length];
      const id = this.handOver(tx, p);
      this.forfeit(tx, id, sub(s.cash, before));
      s.sinceOwed = s.sinceOwed.map((step, at) => (at >= steps && step.is === 'closed' ? { ...step, taken: true } : step));
      return;
    }
    this.closeOut(tx, p);
    const after = this.risk(s).positions.find((each) => each.symbol === symbol);
    if (after && !this.aloneDue(after)) this.endLiquidation(tx, symbol);
  }

  private liquidationOf(tx: AccountChange, p: PositionRisk): OpenLiquidation {
    const kept = tx.state.liquidating.get(p.symbol);
    if (kept) return kept;
    const made: OpenLiquidation = {
      liquidationId: `${this.store.epoch}-${tx.state.no}-${tx.next()}`,
      symbol: p.symbol,
      side: p.position.size > ZERO ? 'long' : 'short',
      startedAt: tx.now,
      parts: [],
      wholeFrom: null,
    };
    tx.state.liquidating.set(p.symbol, made);
    return made;
  }

  private closeOut(tx: AccountChange, p: PositionRisk): void {
    const m = this.market(p.symbol);
    const l = this.liquidationOf(tx, p);
    const held = abs(p.position.size);
    let size = held;
    if (compare(abs(p.value), LARGE_POSITION) > 0) {
      if (l.wholeFrom === null) {
        const share = mul(held, LARGE_FIRST_SHARE, 'ceil');
        size = min(held, ((share + m.lot - 1n) / m.lot) * m.lot);
        l.wholeFrom = tx.now.getTime() + LARGE_REST_AFTER_MS;
      } else if (tx.now.getTime() < l.wholeFrom) return;
    }
    const side = p.position.size > ZERO ? 'sell' : 'buy';
    const takes = walkBook(this.against(m, side), { side, limit: null, size }, this.takenIn(tx, m.symbol));
    if (takes.length > 0) this.closeAt(tx, l, { side, takes, free: false });
    if (!tx.state.positions.has(p.symbol)) this.endLiquidation(tx, p.symbol);
    else if (takes.length > 0) this.tellLiquidation(tx, l, 'in_progress');
  }

  private handOver(tx: AccountChange, p: PositionRisk): string {
    const l = this.liquidationOf(tx, p);
    const side = p.position.size > ZERO ? 'sell' : 'buy';
    this.closeAt(tx, l, { side, takes: [{ price: p.mark, size: abs(p.position.size) }], free: true });
    this.endLiquidation(tx, p.symbol);
    return l.liquidationId;
  }

  private closeAt(
    tx: AccountChange,
    l: OpenLiquidation,
    how: { readonly side: 'buy' | 'sell'; readonly takes: readonly Level[]; readonly free: boolean },
  ): void {
    const last = how.takes.at(-1);
    if (!last) return;
    const amount = how.takes.reduce((sum, t) => add(sum, t.size), ZERO);
    const seq = tx.next();
    const id = `${this.store.epoch}-${tx.state.no}-${seq}`;
    const o: PlacedOrder = {
      seq,
      placedAt: tx.now,
      builderFee: null,
      parent: null,
      order: {
        venueOrderId: id,
        venueClientOrderId: null,
        symbol: l.symbol,
        side: how.side,
        type: 'market',
        timeInForce: 'IOC',
        price: last.price,
        amount,
        filled: ZERO,
        remaining: amount,
        averagePrice: null,
        status: 'open',
        locked: ZERO,
        lockedAsset: ASSET,
        reduceOnly: true,
        origin: 'liquidation',
        originRef: l.liquidationId,
      },
    };
    tx.state.orders.set(id, o);
    for (const take of how.takes) {
      const f = this.fill(tx, o, { ...take, role: 'taker', free: how.free });
      if (!how.free) tx.taken.push({ symbol: l.symbol, key: takenKey(how.side, take.price), size: take.size });
      l.parts.push({ partId: f.fillId, size: f.amount, price: f.price, fee: f.venueFee, feeAsset: ASSET, liquidatedAt: tx.now });
    }
  }

  private tellLiquidation(tx: AccountChange, l: OpenLiquidation, state: 'in_progress' | 'done'): void {
    const { liquidationId, symbol, side, startedAt, parts } = l;
    tx.liquidations.set(liquidationId, { liquidationId, symbol, side, state, startedAt, parts: [...parts] });
    tx.dirty = true;
  }

  private endLiquidation(tx: AccountChange, symbol: string): void {
    const l = tx.state.liquidating.get(symbol);
    if (!l) return;
    tx.state.liquidating.delete(symbol);
    if (l.parts.length > 0) this.tellLiquidation(tx, l, 'done');
    tx.dirty = true;
  }

  /** Takes what is left of the margin, or covers what the position lost beyond it: a person never owes practice money. */
  private forfeit(tx: AccountChange, id: string, left: Amount): void {
    tx.book(left > ZERO ? 'forfeit' : 'covered', `${left > ZERO ? 'forfeit' : 'covered'}:${id}`, -left);
    tx.state.cash = sub(tx.state.cash, left);
  }

  /** The same with all the dollars there are. */
  private empty(tx: AccountChange, id: string): void {
    this.forfeit(tx, id, tx.state.cash);
    if (tx.state.owed.length > 0) tx.state.sinceOwed.push({ is: 'emptied', atMs: tx.now.getTime() });
  }

  // Funding

  /** Each full hour a position is held is written down as owed before anything else touches the position. */
  private countHours(tx: AccountChange): void {
    this.countFunding(tx);
    countInterest(tx, this.loanRate);
  }

  private countFunding(tx: AccountChange): void {
    const now = tx.now.getTime();
    const hour = hourOf(now);
    for (const [symbol, p] of tx.state.positions) {
      if (p.fundedThrough >= hour) continue;
      const m = this.traded.get(symbol);
      const alone = tx.state.settings.get(symbol)?.mode === 'isolated';
      for (let h = p.fundedThrough + HOUR_MS; h <= hour; h += HOUR_MS) {
        const seen = h === hour && now - h < ORACLE_AT_HOUR_MS && m && !m.away ? m.prices : null;
        tx.state.owed.push({
          symbol,
          hour: h,
          size: p.size,
          price: seen?.oracle ?? null,
          expected: seen?.funding ?? null,
          own: alone ? { size: p.size, margin: p.margin, cost: p.cost, mark: seen?.mark ?? null } : null,
          after: tx.state.sinceOwed.length,
        });
      }
      p.fundedThrough = hour;
      tx.dirty = true;
    }
  }

  /** Pays every owed hour at the rate the real exchange published for it. An hour with no rate yet stays owed. */
  settleFunding(): Promise<void> {
    this.settling ??= this.payOwed().finally(() => {
      this.settling = null;
    });
    return this.settling;
  }

  private async payOwed(): Promise<void> {
    try {
      const rates = await this.ratesAtOnce();
      if (rates === 'not yet') return;
      const known = (symbol: string) => rates.get(this.traded.get(symbol)?.coin ?? '');
      if (rates.size > 0) await this.payAll((owed) => ({ rate: known(owed.symbol)?.get(owed.hour), price: owed.price }));
      const hour = hourOf(this.clock().getTime());
      let failed = 0;
      for (const [symbol, { from, blind }] of this.owing()) {
        // These reads take minutes. When the next hour strikes meanwhile, the one read of nearly all of them comes first again.
        if (hourOf(this.clock().getTime()) > hour) return;
        try {
          await this.payMarket(symbol, { from, blind, known: known(symbol) });
        } catch (error) {
          failed += 1;
          if (failed >= FAILED_AT_MOST) throw error;
          this.warn(`practice funding of ${symbol} waits: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    } catch (error) {
      this.warn(`practice funding waits: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async payMarket(
    symbol: string,
    {
      from,
      blind,
      known,
    }: { readonly from: readonly number[]; readonly blind: boolean; readonly known: ReadonlyMap<number, Amount> | undefined },
  ): Promise<void> {
    const coin = this.traded.get(symbol)?.coin;
    if (coin === undefined) return;
    const startMs = Math.min(...from);
    const [published, opens] = await Promise.all([
      from.every((hour) => known?.has(hour)) ? [] : this.options.history.fundingHistory({ coin, startMs: startMs - 1_000, turn: 'owed' }),
      blind ? this.options.history.candles({ coin, interval: '1h', startMs, endMs: this.clock().getTime(), turn: 'owed' }) : [],
    ]);
    const rates = new Map([...published.map((r) => [hourNear(r.timeMs), parseAmount(r.rate)] as const), ...(known ?? [])]);
    const prices = new Map(opens.map((c) => [c.openMs, parseAmount(c.open)]));
    await this.payAll(({ hour, price }) => ({ rate: rates.get(hour), price: price ?? prices.get(hour) ?? null }), symbol);
  }

  /**
   * The rates of nearly all markets in one read, which is asked once for each hour. A market that isn't in it is read by itself, which takes
   * minutes for many of them and changes no amount.
   */
  private async ratesAtOnce(): Promise<RatesByMarket | 'not yet'> {
    const { ratesOfMany } = this.options.history;
    const nowMs = this.clock().getTime();
    const { rates, hours } = this.atOnce;
    const wanted = [...this.accounts.values()].flatMap((s) =>
      s.owed.flatMap(({ hour }) => (nowMs - hour < AT_ONCE_REACH_MS && !hours.has(hour) ? [hour] : [])),
    );
    if (!ratesOfMany || wanted.length === 0) return rates;
    const newest = Math.max(...wanted);
    const soon = nowMs - newest < AT_ONCE_PATIENCE_MS;
    let read: RatesByMarket | null;
    try {
      read = await ratesOfMany({ startMs: Math.min(...wanted) - 1_000, nowMs });
    } catch (error) {
      if (soon) throw error;
      return rates;
    }
    for (const [coin, of] of read ?? [])
      for (const [hour, rate] of of) rates.set(coin, (rates.get(coin) ?? new Map<number, Amount>()).set(hour, rate));
    if (read && soon && ![...read.values()].some((of) => of.has(newest))) return 'not yet';
    for (const hour of wanted) hours.add(hour);
    for (const hour of hours) {
      if (nowMs - hour < AT_ONCE_REACH_MS) continue;
      hours.delete(hour);
      for (const of of rates.values()) of.delete(hour);
    }
    return rates;
  }

  /** What is still owed, by market: the hours, and whether one of them has no price yet. The market most accounts wait for comes first. */
  private owing(): [string, { readonly from: number[]; blind: boolean; accounts: number }][] {
    const all = new Map<string, { from: number[]; blind: boolean; accounts: number }>();
    for (const s of this.accounts.values())
      for (const { symbol, hour, price } of s.owed) {
        const one = all.get(symbol) ?? { from: [], blind: false, accounts: 0 };
        all.set(symbol, one);
        if (!one.from.includes(hour)) one.from.push(hour);
        one.blind ||= price === null;
        one.accounts += 1;
      }
    return [...all].sort(([, a], [, b]) => b.accounts - a.accounts);
  }

  /** Pays what can be paid now, some accounts at a time: whoever asks meanwhile gets an answer in between. */
  private async payAll(
    read: (owed: OwedFunding) => { readonly rate: Amount | undefined; readonly price: Amount | null },
    symbol?: string,
  ): Promise<void> {
    const terms = (owed: OwedFunding): HourTerms | null => {
      if (symbol !== undefined && owed.symbol !== symbol) return null;
      const { rate, price } = read(owed);
      return rate === undefined || price === null ? null : { rate, price };
    };
    const owing = [...this.accounts.values()].filter((s) => s.owed.some((owed) => terms(owed) !== null)).map((s) => s.no);
    // A market read by itself has every hour the exchange ever published since. In the one read of many an earlier hour can still be missing.
    const how = { terms, inOrder: symbol === undefined };
    for (let at = 0; at < owing.length; at += PAID_AT_ONCE) {
      if (at > 0) await new Promise((next) => setImmediate(next));
      this.changeEach(owing.slice(at, at + PAID_AT_ONCE), (tx) => this.payFunding(tx, how));
    }
  }

  /** `inOrder`: an hour waits for the one before it of the same isolated position, which decides what is left for it. */
  private payFunding(
    tx: AccountChange,
    { terms: termsOf, inOrder }: { readonly terms: (owed: OwedFunding) => HourTerms | null; readonly inOrder: boolean },
  ): void {
    const s = tx.state;
    const waits = new Set<string>();
    let last = '';
    for (const { symbol, hour } of s.owed) {
      const owed = s.owed.find((one) => one.symbol === symbol && one.hour === hour);
      if (!owed || waits.has(symbol)) continue;
      const terms = termsOf(owed);
      if (!terms) {
        if (inOrder && owed.own) waits.add(symbol);
        continue;
      }
      const { amount, rest } = settleOwed(s, owed, terms);
      const ref = `funding:${symbol}:${hour}`;
      last = ref;
      tx.book('funding', ref, amount);
      const unreached = rest.reduce((sum, one) => add(sum, one.amount), ZERO);
      tx.book(unreached > ZERO ? 'covered' : 'forfeit', `${unreached > ZERO ? 'covered' : 'forfeit'}:${ref}`, unreached);
      tx.unreached.push(...rest);
      tx.fundings.push({
        paymentId: ref,
        symbol,
        side: owed.size > ZERO ? 'long' : 'short',
        size: abs(owed.size),
        markPrice: terms.price,
        rate: terms.rate,
        amount,
        asset: ASSET,
        periodAt: new Date(hour),
      });
      tx.dirty = true;
    }
    // A person never owes practice money. Somebody who closed and took out everything meanwhile left with what the published rate is beyond the
    // expected one. That is known once no hour is owed any more that the dollars still have a part in.
    const isCross = (symbol: string): boolean => settingOf(s, this.market(symbol)).mode === 'cross';
    const reaches = ({ own, symbol }: OwedFunding): boolean =>
      !own || s.sinceOwed.some((step) => step.is === 'closed' && step.symbol === symbol);
    if (last !== '' && s.cash < ZERO && !s.owed.some(reaches) && ![...s.positions.keys()].some(isCross))
      this.forfeit(tx, `after:${last}`, s.cash);
  }

  // The clock

  /** Once a second: what happens by time and not by a price. */
  tick(): void {
    const now = this.clock().getTime();
    this.turnDay();
    for (const m of this.traded.values())
      if ((!m.away || m.fresh.prices) && m.prices && now - m.prices.at.getTime() > PRICES_SILENT_MS)
        this.goAway(m, 'no new price for a minute');
      else if (m.followedSince !== null && !this.isNeeded(m)) this.letGo(m);
      else if (m.followedSince !== null && !m.away && !m.book && now - m.followedSince > BOOK_COMES_MS)
        this.goAway(m, 'its live book has not come', 'live');
    const hour = hourOf(now);
    const points = now - this.pointsAt >= POINT_EVERY_MS;
    if (points) this.pointsAt = now;
    const duePoints: PointRow[] = [];
    let newestOwed = 0;
    const late = [...this.accounts.values()].filter(
      (s) => (s.loan && s.loan.owed > ZERO && s.loan.through < hour) || [...s.positions.values()].some((p) => p.fundedThrough < hour),
    );
    if (late.length > 0)
      this.changeEach(
        late.map((s) => s.no),
        () => undefined,
      );
    // An hour's interest alone can bring a debt to where the exchange sells.
    for (const { no } of late) if (this.isLoaded(no)) this.checkLoan(this.loaded(no));
    for (const s of this.accounts.values()) {
      try {
        if (s.cancelsAt !== null && s.cancelsAt.getTime() <= now) this.change(s.no, (tx) => this.fireScheduledCancel(tx));
        if (points && s.positions.size > 0) {
          const point = this.pointOf(s.no);
          if (point) duePoints.push(point);
        }
      } catch (error) {
        this.warn(`practice account ${s.no}: its hourly work waits: ${error instanceof Error ? error.message : String(error)}`);
      }
      for (const { hour: owed } of this.accounts.get(s.no)?.owed ?? []) newestOwed = Math.max(newestOwed, owed);
    }
    if (duePoints.length > 0) {
      try {
        this.store.points(duePoints);
      } catch (error) {
        this.warn(`practice account points wait: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const every = now - newestOwed < OWED_LONG_MS ? FUNDING_EVERY_MS : OWED_LONG_EVERY_MS;
    if (newestOwed > 0 && now - this.fundingAskedAt >= every) {
      this.fundingAskedAt = now;
      void this.settleFunding();
    }
  }

  private worthNow(no: number): { readonly value: Amount; readonly pnl: Amount } | null {
    const s = this.accounts.get(no);
    const now = s ? this.riskPaid(s) : null;
    return s && now ? { value: ownOf(s, now.equity), pnl: madeOf(s, now.equity) } : null;
  }

  private pointOf(no: number): PointRow | null {
    const now = this.worthNow(no);
    return now ? { no, at: this.clock().getTime(), ...now } : null;
  }

  /**
   * What each account was worth at midnight (UTC) itself, by the last prices of the day that ends. Asked before anything of the new day counts: a
   * month begins there, and nobody can work it out later for somebody with open trades. A midnight at which nothing ran has no such point.
   */
  private turnDay(): void {
    const day = midnightOf(this.clock().getTime());
    if (day <= this.day) return;
    this.day = day;
    const month = new Date(day).getUTCDate() === 1;
    const kept = new Map<number, { readonly value: Amount; readonly pnl: Amount }>();
    try {
      for (const s of this.accounts.values()) {
        const then = month || s.positions.size > 0 ? this.worthNow(s.no) : null;
        if (then) kept.set(s.no, then);
      }
      this.store.pointsAt(day, kept);
    } catch (error) {
      this.warn(`midnight was not kept: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private fireScheduledCancel(tx: AccountChange): void {
    let canceled = 0;
    for (const o of tx.state.orders.values()) {
      if (!tx.state.orders.has(orderKey(o))) continue;
      this.cancel(tx, o, 'scheduled_cancel');
      canceled += 1;
    }
    tx.state.cancelsAt = null;
    tx.state.lastFired = { firedAt: tx.now, canceled };
    tx.dirty = true;
  }
}
