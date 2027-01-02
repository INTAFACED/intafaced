import { randomUUID } from 'node:crypto';
import type { RealRecord } from '@intafaced/address-reader';
import { abs, add, compare, div, formatAmount, min, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  ACCOUNT_RATE_TERMS,
  PRACTICE_VENUE_ID,
  VENUE_BOOK_FIGURES,
  VENUE_CANDLE_INTERVALS,
  VenueReadsHeldError,
  VenueRefusalError,
  assertSignatureMatches,
  assertSignerMaySign,
  refuseTestVenueOutsideTest,
  entryWithExitsOf,
  entryWithExitsProblem,
  takesSeveralTargets,
  atMost,
  isTriggerEntry,
  marketFeeRates,
  pastPricesOf,
  triggerChangeRule,
  venueClientOrderId,
  quoteForPracticeAccount,
  builderFeeOnOrder,
  type AccountCopyForget,
  type PracticeRun,
  type AccountsTogether,
  type WithStrategies,
  type PracticeRunAdd,
  type PracticeRunBack,
  type PracticeRunStart,
  type UserVenuePracticeRuns,
  type AccountCopyFrom,
  type AccountBefore,
  type AccountTrades,
  type AccountTradesAsk,
  type AccountReading,
  type AccountCopyPast,
  type AccountCopyUndo,
  type AccountCopyWanted,
  type AccountFound,
  type AsOf,
  type BorrowedBook,
  type MaybeKnown,
  type PlaceUserOrderIntent,
  type SubAccountTransferIntent,
  type PreparedVenueAction,
  type ReplayAddressResult,
  type ReplayFrom,
  type ReplayLookupRequest,
  type ReplayLookupState,
  type ReplayOwnLookupRequest,
  type ReplayRunRequest,
  type ReplayRunResult,
  type ReplayScenarioPublic,
  type ReplayScenarioSummary,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueAccountCopy,
  type UserVenueAccountHistory,
  type UserVenueAccountMode,
  type UserVenueAccountSummary,
  type UserVenueAdlRules,
  type UserVenueAgent,
  type UserVenueArrival,
  type UserVenueBalance,
  type UserVenueBuilderClaim,
  type UserVenueDeleverage,
  type UserVenueDeparture,
  type UserVenueOwnMove,
  type UserVenueDeposit,
  type UserVenueDepositRoute,
  type UserVenueDescriptor,
  type UserVenueFill,
  type UserVenueReferral,
  type UserVenueFundingPayment,
  type UserVenueHistoryPoint,
  type UserVenueHistoryRange,
  type UserVenueInsuranceFund,
  type UserVenueIsolatedMargin,
  type UserVenueLeverage,
  type UserVenueLeverageChange,
  type UserVenueLiquidation,
  type UserVenueLiquidationStatus,
  type UserVenueMarginChange,
  type UserVenueMarket,
  type UserVenueOrder,
  type UserVenueOrderRecord,
  type UserVenuePosition,
  type UserVenueScheduledCancel,
  type UserVenueSubAccount,
  type UserVenueSubAccountOpening,
  type UserVenueSubAccountReads,
  type UserVenueTransfer,
  type UserVenueWithdrawal,
  type UserVenueWithdrawalNetwork,
  type UserVenueWithdrawalTerms,
  type VenueBestPrices,
  type VenueBook,
  type VenueBookFigures,
  type VenueBookLevel,
  type VenueBookListener,
  type VenueBuilderAccountMode,
  type VenueBuilderTotals,
  type VenueCandle,
  type VenueCandleInterval,
  type VenueCandleQuery,
  type VenueFeeRates,
  type VenueFeeStatus,
  type VenueFundingRow,
  type VenueIntent,
  type BorrowIntent,
  type RepayIntent,
  type UserVenueLoan,
  type VenueLegOutcome,
  type VenueMarginMode,
  type VenueMarksListener,
  type VenueMarksUpdate,
  type VenueOrderPreview,
  type VenuePerpetualPrice,
  type VenuePositionMode,
  type VenuePriceSample,
  type VenuePrint,
  type VenueOpenInterestChange,
  type VenuePastPrices,
  type VenueRefusal,
  type VenueSignature,
  type VenueSpotDay,
  type VenueSpotNow,
  type VenueSubmitOutcome,
  type VenueTradesListener,
} from '@intafaced/venue-contracts';
import { MarketReaderError, type ReadTurn, type RealCandle } from '@intafaced/market-reader';
import { keccak256, toHex } from 'viem';
import { homeTermsAt, requestCaller, requestLane } from '@intafaced/venue-hyperliquid';
import {
  atLeastZero,
  bookFill,
  coinHoldsOf,
  entryPriceOf,
  freeCoin,
  holdsOf,
  hourOf,
  HOUR_MS,
  isWaiting,
  madeOf,
  ownOf,
  moneyIn,
  newAccount,
  settingOf,
  type AccountState,
  type FarBooks,
  type Level,
  type PlacedOrder,
  type PositionRisk,
} from './account.js';
import type { ChainAccounts, ChainNow, WithdrawalEnd } from '@intafaced/venue-sim';
import { AccountChange } from './change.js';
import { lend, loanView, payBack, rateAt, standsBehind, tooLittle, toPledge } from './loans.js';
import { coinOf, coinSymbol, COIN_UNIT, isOwnable, tradedAs } from './coins.js';
import { BorrowedBooks, type BookReads, type Weighed } from './books.js';
import { AccountCopies, type AddressReads, type Standing, type Took } from './copies.js';
import { AccountPasts, type PastReads } from './past.js';
import { RealTrades, type TradeReads } from './real-trades.js';
import { lands, PracticeRuns, type RunSeen } from './runs.js';
import { bookedNet } from './earnings.js';
import { keptOf, toldOf, writeCopy, type CopySource, type KeptCopy } from './copy.js';
import {
  ASSET,
  BUILDER_FEE_CAP_BPS,
  crossesTrigger,
  waitingName,
  isolatedMarginLimits,
  marketsIn,
  MAX_OPEN_ORDERS,
  MIN_ORDER_NOTIONAL,
  DuplicateClientOrderIdError,
  PracticeEngine,
  toMoney,
  type Market,
  type PracticeOptions,
  type RealBook,
  type RealPrices,
  type RealTrade,
} from './engine.js';
import { feeOn, PRACTICE_FEE_SCHEDULE, REFERRAL_TERMS, tierAt, tierOf, volumeOf } from './fees.js';
import { BPS_PER_X, feeTermsOf, PRICE_SIGNIFICANT_FIGURES, symbolOf } from './market.js';
import { CANDLE_REACH_MS } from './replay/from-address.js';
import { MOST_INTEREST_HOURS, type InterestNow, type KeptInterest } from './interest-file.js';
import { ReplayManager } from './replay/manager.js';
import {
  arrivesOf,
  give,
  payIn,
  moveOwn,
  settle,
  takeOut,
  WITHDRAWAL_ARRIVAL_SECONDS,
  WITHDRAWAL_FEE,
  withdrawalProblem,
} from './moves.js';
import { withdrawalRoom } from './withdrawal-room.js';
import { digestOf, practiceTypedData, signerOf } from './signing.js';
import { isLive } from './store.js';

/** Everything that is asked about a public account of the real exchange. */
export type PublicReads = AddressReads & BookReads & PastReads & TradeReads;

export interface PracticeVenueOptions extends PracticeOptions {
  readonly appEnv: string | null | undefined;
  readonly betaPosture?: string | null;
  /** The chain the wallets are on: a wallet signs only for the chain it is on. */
  readonly chainId: number;
  /** Where dollars come in from a wallet and go out to one, on a TEST chain. Null: none can. */
  readonly deposit?: UserVenueDepositRoute | null;
  /** Reads a public account of the real exchange, for whoever wants it as play money. Null: nobody can copy one here. */
  readonly addresses?: PublicReads | null;
  /** Notes how many contracts are open in every market. Null: nobody keeps that, so no change of it can be told. */
  readonly interest?: KeptInterest | null;
  /**
   * External: Hyperliquid stands the exits of a resting entry only once it has filled whole. With this the exchange says so of itself, and the trading
   * service covers the parts, as it will there. For tests on a made-up market alone: `startPracticeServer` refuses it on the real one.
   */
  readonly exitsWaitForWholeEntry?: boolean;
  /** Hears how long each step of a copy took. */
  readonly took?: Took;
}

const DAY_MS = 86_400_000;
/** What a person allows or sets before they trade. None of it makes an account one they have traded on. */
const SETS_ONLY: ReadonlySet<VenueIntent['kind']> = new Set([
  'approve_agent',
  'approve_builder_fee',
  'set_referrer',
  'revoke_agent',
  'schedule_cancel',
  'update_leverage',
]);
const NONCE_WINDOW_MS = 2 * DAY_MS;
const NONCE_AHEAD_MS = DAY_MS;
const ACTIONS_FORGOTTEN_AFTER_MS = NONCE_WINDOW_MS + 2 * NONCE_AHEAD_MS;
const FORGET_EVERY_MS = 3_600_000;
const AGENT_VALIDITY_MAX_MS = 180 * DAY_MS;
/**
 * External: Hyperliquid removes a session some seconds after it was ended or replaced, and until then refuses every approval with these
 * words. On its test network that took 5.5 to 7.1 seconds, seven times over (25 Dec 2026).
 */
const REMOVAL_MS = 6_000;
const NAMED_AGENTS = 3;
const AGENT_NAME_MAX = 16;
const ORDERS_PER_ACTION = 10;
const CANCELS_PER_ACTION = 20;
const SCHEDULED_CANCEL_LEAD_MS = 5_000;
const ORDERS_KEPT_IN_HISTORY = 2_000;
const MOST_CANDLES = 5_000;
/** Twenty markets come in one answer. One whose candles are still on their way to us by then is left out, and is asked for alone. */
const PAST_WAITS_MS = 300;
/**
 * A line in a list may miss this much of its newest end: the app keeps it for five minutes anyway, and the price of now stands beside it. After a
 * break in the live line every market misses a few seconds, and it takes the reader some minutes to put those of the lists right.
 */
const PAST_LATE_MS = 900_000;
/** Whoever looks at a chart waits this long for its newest minutes, and sees what is held of it until they are here. */
const CHART_PATIENCE_MS = 700;
const HISTORY_POINTS = 400;
const FIGURES_OLD_AFTER_MS = 60_000;
/** Our own service waits five seconds for an answer. */
const CHAIN_PATIENCE_MS = 3_000;

const RANGE_MS: Readonly<Record<UserVenueHistoryRange, number>> = {
  day: DAY_MS,
  week: 7 * DAY_MS,
  month: 30 * DAY_MS,
  all: Number.POSITIVE_INFINITY,
};

const STAYS = 'this isn’t real money: it goes to a wallet and back, and nowhere else';
const NO_CHAIN = 'this isn’t real money, so it stays in your account here';
const FROM_MAIN = 'dollars leave from the main account: move them there first';
/** External: Hyperliquid opens ten for anybody, and more with volume. A strategy takes one, so here there is room for more. */
const SUB_ACCOUNTS = 50;
const SUB_ACCOUNT_NAME_MAX = 60;
/** Stands before the id in the owner of an account beside a main one. No wallet is called that, so nobody reaches it as an account of their own. */
const BESIDE = 'beside:';
const OWN_MOVE = 'own-move:';
const NOT_IN_PRACTICE: Readonly<Partial<Record<VenueIntent['kind'], string>>> = {
  usd_send: STAYS,
  market_margin_transfer: STAYS,
  spot_perps_transfer: STAYS,
  vault_transfer: STAYS,
  staking_transfer: STAYS,
  staking_delegate: STAYS,
  move_position: 'a position stays on the account it was opened on',
  set_account_mode: 'an account here has one mode',
  set_position_mode: 'an account here holds one position in each market',
  amend_order: 'an order here is changed by replacing it',
};

const PRICE_RULE =
  "The real market's mark price decides. A position closes when the money behind it falls below its maintenance margin, first on the real order book.";
const FEE_RULE = 'Closing a position this way costs the ordinary trading fee, and nothing on top.';
const STALE_RULE = 'While the live prices are away you can only cancel, and nothing is filled.';
const REMOVAL_RULE =
  'You can take out only posted margin. The position must keep at least the larger of its value divided by its leverage and a tenth of its value.';

const LISTING_KEPT_MS = 1_000;
/** Keeps the downstream marks stream alive during quiet stretches before its 10-second silence cut-off. */
const MARKS_HEARTBEAT_MS = 5_000;

/** What an order fills at one price. `mark`: where the market stands by then, for a part that waits. Without it: where it stands now. */
type Part = Level & { readonly mark?: Amount };
const known = <T>(value: T | null | undefined): MaybeKnown<T> =>
  value === null || value === undefined ? { known: false } : { known: true, value };
/** The trade service says who waits for an answer: a person, or a job of its own. */
const turnNow = (): ReadTurn => (requestLane() === 'background' ? 'later' : 'person');

/** What nobody changes any more: whatever is packed of it is packed once. */
const lasting = <T extends object>(value: T): Readonly<T> => Object.freeze(value);
const UNKNOWN = lasting({ known: false } as const);
const NONE: readonly never[] = lasting([]);
const ORDER_TYPES: UserVenueMarket['orderTypes'] = lasting(['limit', 'market']);
const TIMES_IN_FORCE: UserVenueMarket['timeInForce'] = lasting(['GTC', 'IOC', 'ALO']);
const TRIGGERED_BY: UserVenueMarket['triggerSources'] = lasting(['mark']);
const FEE_TERMS: UserVenueMarket['feeTerms'] = lasting({ known: true, value: ACCOUNT_RATE_TERMS });
const BUILDER_FEE_CAP: UserVenueMarket['builderFeeCapBps'] = lasting({ known: true, value: BUILDER_FEE_CAP_BPS });
const FUTURE_MARK_RULE: UserVenueMarket['markRule'] = lasting({ known: true, value: "The real market's own mark price, live." });
const COIN_MARK_RULE: UserVenueMarket['markRule'] = lasting({
  known: true,
  value: "The mark price of the coin's own future on the real market, live.",
});
const STALE_RULE_KNOWN = lasting({ known: true, value: STALE_RULE } as const);
const ONE_EACH: UserVenueMarket['contractSize'] = lasting({ known: true, value: parseAmount('1') });
const SELF_TRADE: UserVenueMarket['selfTrade'] = lasting({ known: true, value: 'cancel_resting' });

type HomeTerms = Pick<UserVenueMarket, 'session' | 'tradingHours'>;

/** What stays as it is until the real market lists its markets again: each time that gives a market new margin tiers. */
const termsOf = (m: Market) =>
  lasting({
    of: m.tiers,
    marginModes: lasting<UserVenueMarket['marginModes']>(m.onlyIsolated ? ['isolated'] : ['cross', 'isolated']),
    listedBy: lasting<UserVenueMarket['listedBy']>(m.dex ? { known: true, value: { kind: 'hip3', name: m.dex } } : { known: false }),
    marginTiers: lasting<NonNullable<UserVenueMarket['marginTiers']>>({ known: true, value: m.tiers }),
    feeTerms: lasting(m.feeTerms),
  });

interface MarketParts extends Pick<UserVenueMarket, 'openInterest' | 'funding'> {
  readonly prices: Market['prices'];
  readonly live: boolean;
  readonly nextFundingAt: number;
  readonly home: HomeTerms;
  readonly terms: ReturnType<typeof termsOf>;
  /** The rows made of these parts so far, by fee tier. */
  readonly rows: Map<string, { readonly future: UserVenueMarket; readonly coin: UserVenueMarket | null }>;
}

/** A change of open interest is told in steps of a millionth. */
const CHANGE_STEPS = 1_000_000n;
const CHANGE_STEP = parseAmount('1') / CHANGE_STEPS;

/** Whoever isn't signed in has no fee tier. */
const NO_RATES: VenueFeeRates = lasting({ makerFeeBps: UNKNOWN, takerFeeBps: UNKNOWN });

/** Whether two plain values say the same, times included. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && same(Reflect.get(a, key), Reflect.get(b, key)))
  );
}
const times = (x: number): Amount => parseAmount(String(x));

export class PracticeVenue extends PracticeEngine implements UserVenue, UserVenueSubAccountReads, ChainAccounts {
  readonly venue: UserVenueDescriptor;
  readonly chainId: number;
  private readonly paysOn: UserVenueWithdrawalNetwork | null;
  private lastNonce = 0;
  private listings: Map<string, AsOf<readonly UserVenueMarket[]>> | null = null;
  /** What each market's rows were last made of, for as long as the market is here. */
  private readonly parts = new WeakMap<Market, MarketParts>();
  private home: {
    readonly minute: number;
    readonly worked: ReadonlyMap<string, HomeTerms>;
    readonly of: (coin: string) => HomeTerms;
  } | null = null;
  private spotDaysCache: AsOf<readonly VenueSpotDay[]> | null = null;
  private spotNowCache: AsOf<readonly VenueSpotNow[]> | null = null;
  private perpetualPricesCache: AsOf<readonly VenuePerpetualPrice[]> | null = null;
  private readonly joinFills = joiner<UserVenueFill>();
  private readonly joinFundings = joiner<UserVenueFundingPayment>();
  private readonly copies: AccountCopies | null;
  private readonly books: BorrowedBooks | null;
  /** Under this name the lent accounts are looked at ahead. Nobody else can ask under it, because no reply of ours holds it. */
  private readonly lending = `lent:${randomUUID()}`;
  private readonly realTrades: RealTrades | null;
  private readonly pasts: AccountPasts | null;
  private readonly runs: PracticeRuns;
  private readonly interest: KeptInterest | null;
  private readonly warns: (message: string) => void;
  private chain: ChainNow | null = null;
  private readonly replays: ReplayManager;
  private readonly markListeners = new Set<VenueMarksListener>();
  private readonly pendingMarks = new Map<string, Amount>();
  private pendingMarksWhole = false;
  private marksFlushQueued = false;
  private marksLive = false;
  private lastMarksSentAt = Number.NEGATIVE_INFINITY;
  private forgottenAt = 0;

  constructor(options: PracticeVenueOptions) {
    super(options);
    if (!Number.isSafeInteger(options.chainId) || options.chainId <= 0)
      throw new Error(`the practice venue's chain id must be a positive whole number, got ${options.chainId}`);
    this.chainId = options.chainId;
    this.lastNonce = this.store.lastTurn();
    this.interest = options.interest ?? null;
    this.warns = options.warn ?? (() => undefined);
    const { deposit } = options;
    this.paysOn = deposit
      ? { chainId: deposit.chainId, network: deposit.network ?? 'TEST chain', token: deposit.token, tokenDecimals: deposit.tokenDecimals }
      : null;
    this.venue = {
      id: options.id,
      displayName: options.displayName,
      kind: 'external-dex',
      sequencedDepth: true,
      proofLevel: 'simulator',
      practice: true,
      exitsWithEntry: true,
      countsExitsByEntry: true,
      ...(options.exitsWaitForWholeEntry ? {} : { protectsEachFill: true as const }),
      entersOnTrigger: true,
      figureStaleAfterMs: FIGURES_OLD_AFTER_MS,
      tradesSignedBy: 'session_key',
      ownerSignsCloses: true,
      signsExpiry: true,
      reduceOnly: { oversized: 'caps' },
      agentValidityMaxMs: AGENT_VALIDITY_MAX_MS,
      namedAgentsOnMain: NAMED_AGENTS,
      agentPermissionReach: 'own_account_only',
      positionModes: ['one_way'],
      ordersPerAction: ORDERS_PER_ACTION,
      cancelsPerAction: CANCELS_PER_ACTION,
      movesTriggersInPlace: true,
      trailsStops: true,
      severalTargets: true,
      scheduledCancel: { minLeadMs: SCHEDULED_CANCEL_LEAD_MS },
      ...(this.paysOn ? { withdrawalChainId: this.paysOn.chainId, withdrawalNetworks: [this.paysOn] } : {}),
    };
    refuseTestVenueOutsideTest(this.venue, options.appEnv, options.betaPosture);
    const nobody = (): AccountChange => new AccountChange(newAccount(0, '', this.clock()), this.clock());
    const books = options.addresses
      ? new BorrowedBooks(options.addresses, {
          lent: this.store.lent(),
          keepLent: (all) => this.store.keepLent(all),
          now: () => this.clock().getTime(),
          ours: (address) => this.store.knows(address) || (this.copies?.pasted(address) ?? false),
          look: (source) => this.writeCopy(nobody(), source),
          saves: (address) => this.savedIn(address),
          warn: (message) => options.warn?.(message),
        })
      : null;
    this.books = books;
    this.copies = options.addresses
      ? new AccountCopies(options.addresses, {
          now: () => this.clock().getTime(),
          standing: (owner) => this.standing(owner),
          look: (no, source) => this.writeCopy(no === null ? nobody() : this.successor(no), source),
          take: (standing, source, reading) => this.takeCopy(standing, source, reading),
          undo: (no, before) => this.goBack(no, before),
          books: (symbols) => this.withBooks(symbols),
          coming: (owner) => this.comingTo(owner),
          forget: (no) => this.store.forgetAddress(no),
          paidElsewhere: (owner) => this.store.arrivedElsewhere(owner),
          chart: (no) => this.store.copyChart(no),
          keepChart: (no, points) => this.store.keepChart(no, points),
          bookOf: (id) => books?.addressOf(id) ?? null,
          past: (no, source, record) => this.beginPast(no, source, record),
          took: options.took,
          warn: (message) => options.warn?.(message),
        })
      : null;
    this.realTrades = options.addresses
      ? new RealTrades(options.addresses, { now: () => this.clock().getTime(), warn: (message) => options.warn?.(message) })
      : null;
    this.pasts = options.addresses
      ? new AccountPasts(options.addresses, {
          now: () => this.clock().getTime(),
          missing: () =>
            this.store
              .withoutPast<KeptCopy>()
              .flatMap(({ no, body: { address, at, positions, futures = null }, begins }) =>
                address === null ? [] : [{ no, address, at, positions, futures, begins }],
              ),
          keep: (no, past) => this.store.keepPast(no, past),
          older: () =>
            this.store
              .withoutOlder<KeptCopy>()
              .flatMap(({ body: { address, positions }, ...one }) => (address === null ? [] : [{ ...one, address, positions }])),
          keepOlder: (no, part) => this.store.keepOlder(no, part),
          cloidOf: (no, id) => this.copiedOrder(no, id),
          madeNow: (no) => {
            const s = this.loaded(no);
            const now = s.used ? null : this.riskPaid(s);
            return now && madeOf(s, now.equity);
          },
          took: options.took,
          warn: (message) => options.warn?.(message),
        })
      : null;
    this.runs = new PracticeRuns({
      now: () => this.clock().getTime(),
      standing: (owner) => this.accountOf(owner).no,
      seen: (no) => this.runSeen(no),
      told: (seen) => this.runTold(seen),
      kept: (owner) => this.store.keptRuns(owner),
      since: (no) => this.store.standsSince(no),
      least: (owner) => this.startOf(owner) ?? this.refuse('not_offered', 'this account begins with nothing here'),
      grants: (no) => this.store.grants(no).nth,
      give: (no, nth, amount) => this.change(no, (tx) => give(tx, { asset: ASSET, amount, nth })),
      fresh: (no, start, { keeps }) => this.startFresh(no, start, { keeps, since: this.turns(no) }),
      back: (no, to, { keeps }) => {
        if (!this.store.addsUp(this.store.aside(to))) throw new Error(`practice account ${to} does not add up: it was not brought back`);
        this.goBack(no, to, { keeps, since: this.turns(no) });
      },
    });
    this.replays = new ReplayManager({
      now: () => this.clock().getTime(),
      listedCoins: () => {
        const stored = this.store.listing();
        return (stored.length > 0 ? stored : this.options.markets).filter((c) => feeTermsOf(c).known);
      },
      reads: options.addresses ?? null,
      history: this.options.history,
      bookOf: (id) => books?.addressOf(id) ?? null,
      nobody: this.lending,
    });
  }

  override tick(): void {
    const hadLiveMarks = this.markListeners.size > 0 ? this.countLiveMarks() : 0;
    super.tick();
    this.pasts?.tick();
    this.copies?.tick();
    const now = this.clock().getTime();
    this.creditDue(now);
    this.tickMarks(hadLiveMarks, now);
    this.noteInterest(now);
    if (now - this.forgottenAt < FORGET_EVERY_MS) return;
    this.forgottenAt = now;
    this.store.forgetActionsBefore(now - ACTIONS_FORGOTTEN_AFTER_MS);
  }

  override onBook(book: RealBook): void {
    super.onBook(book);
    if (this.spotNowCache !== null && isOwnable(book.coin) && this.traded.has(symbolOf(book.coin))) {
      this.spotNowCache = null;
    }
  }

  override onPrices(p: RealPrices): void {
    const m = this.traded.get(symbolOf(p.coin));
    if (!m) {
      super.onPrices(p);
      return;
    }
    const prevDayOpen = isOwnable(m.coin) ? (m.prices?.dayOpen ?? null) : null;
    const trackMarks = this.markListeners.size > 0;
    const prevLive = trackMarks ? this.hasLiveMark(m) : false;
    const prevMark = prevLive && m.prices !== null ? m.prices.mark : null;
    super.onPrices(p);
    this.perpetualPricesCache = null;
    if (isOwnable(m.coin) && (m.prices?.dayOpen ?? null) !== prevDayOpen) {
      this.spotDaysCache = null;
    }
    if (!trackMarks) return;
    const prices = m.prices;
    if (!m.fresh.prices || prices === null || prices.mark <= ZERO) {
      if (prevLive) {
        this.pendingMarks.delete(m.symbol);
        this.syncMarksAfterAway('mark price is not above zero');
      }
      return;
    }
    const nextMark = prices.mark;
    if (prevLive && prevMark === nextMark) return;
    if (!this.marksLive) {
      this.marksLive = true;
      this.pendingMarksWhole = true;
    }
    this.pendingMarks.set(m.symbol, nextMark);
    this.queueMarksFlush();
  }

  override onTrades(coin: string, trades: readonly RealTrade[]): void {
    const m = isOwnable(coin) ? this.traded.get(symbolOf(coin)) : undefined;
    const prevLast = m?.prints.at(-1);
    super.onTrades(coin, trades);
    if (m && m.prints.at(-1) !== prevLast) this.spotNowCache = null;
  }

  override onAway(coins: readonly string[], why: string): void {
    const trackMarks = this.markListeners.size > 0;
    let lostAny = false;
    let touched = false;
    let touchedOwnable = false;
    for (const coin of coins) {
      const m = this.traded.get(symbolOf(coin));
      if (!m) continue;
      touched = true;
      if (isOwnable(m.coin)) touchedOwnable = true;
      if (trackMarks && this.hasLiveMark(m)) {
        lostAny = true;
        this.pendingMarks.delete(m.symbol);
      }
    }
    super.onAway(coins, why);
    if (touched) this.perpetualPricesCache = null;
    if (touchedOwnable) this.spotNowCache = null;
    if (!lostAny) return;
    this.syncMarksAfterAway(why);
  }

  private asOf<T>(value: T, reportedAt?: Date): AsOf<T> {
    const now = this.clock();
    return { venueId: this.venue.id, value, asOf: now, reportedAt: reportedAt ?? now };
  }

  /** The same, about one account. A copy puts another one behind the same address, so each answer says which one it read. */
  private about<T>({ no }: Pick<AccountState, 'no'>, value: T, reportedAt?: Date): AsOf<T> {
    const { venueId, ...told } = this.asOf(value, reportedAt);
    return { venueId, account: String(no), ...told };
  }

  /** Figures that stand on prices are as old as the oldest price they stand on. */
  private priced<T>(state: AccountState, value: T): AsOf<T> {
    let oldest: Date | undefined;
    for (const symbol of state.positions.keys()) {
      const m = this.traded.get(symbol);
      if (m?.away && (!oldest || m.away.since < oldest)) oldest = m.away.since;
    }
    return this.about(state, value, oldest);
  }

  private of(account: UserVenueAccount): AccountState {
    if (account?.venueId !== this.venue.id) this.refuse('venue_rejected', 'this account belongs to another venue');
    if (typeof account.owner !== 'string' || !/^0x[0-9a-f]{40}$/i.test(account.owner))
      this.refuse('venue_rejected', 'an account belongs to a wallet address');
    const main = this.accountOf(account.owner);
    return account.subAccount === null ? main : this.besideOf(main, account.subAccount);
  }

  /** An account beside the main one, for whoever that one belongs to. The number of somebody else's is as unknown as one that was never opened. */
  private besideOf(main: AccountState, subAccount: string): AccountState {
    const wanted = typeof subAccount === 'string' ? subAccount.toLowerCase() : '';
    const beside = this.store.subAccounts(main.no).find(({ id }) => id === wanted);
    return beside ? this.loaded(beside.no) : this.refuse('unknown_sub_account', 'there is no such account beside yours');
  }

  /** The main one. A copy, a fresh start and more dollars belong to it alone. */
  private mainOf(account: UserVenueAccount): AccountState {
    if (account?.subAccount !== null) this.refuse('not_offered', 'this is done on your main account');
    return this.of(account);
  }

  protected override startOf(owner: string): Amount | null {
    return owner.startsWith(BESIDE) ? null : super.startOf(owner);
  }

  private openBeside(no: number): boolean {
    return this.store.subAccounts(no).some((beside) => {
      const { positions, orders, owed, liquidating } = this.loaded(beside.no);
      return positions.size > 0 || orders.size > 0 || owed.length > 0 || liquidating.size > 0;
    });
  }

  /** Another main account takes the place of this one only when nothing runs beside it: it would run on where nobody can stop it. */
  private nothingBeside(no: number): void {
    if (this.openBeside(no))
      this.refuse('venue_rejected', 'a strategy still has something open on an account beside this one: stop it first');
  }

  // The market

  protected override listingChanged(): void {
    this.listings = null;
    this.spotDaysCache = null;
    this.spotNowCache = null;
    this.perpetualPricesCache = null;
  }

  /** Everybody's pages ask for this list, and it is long: for a moment they all get the same one per fee tier, which says when it was made. */
  async markets(account: UserVenueAccount | null): Promise<AsOf<readonly UserVenueMarket[]>> {
    const now = this.clock();
    const tier = account === null ? null : tierOf(this.of(account), now);
    const key = ratesKey(tier);
    const kept = this.listings?.get(key);
    const age = kept ? now.getTime() - kept.asOf.getTime() : -1;
    if (kept && age >= 0 && age < LISTING_KEPT_MS) return kept;
    const built = Object.freeze(this.marketsFor(tier, now, kept?.value));
    (this.listings ??= new Map()).set(key, built);
    return built;
  }

  /** Every new list looks at every market again. One that didn't move keeps the very row it had, and with it what was packed of that row. */
  private marketsFor(
    tier: ReturnType<typeof tierAt> | null,
    now: Date,
    before: readonly UserVenueMarket[] | undefined,
  ): AsOf<readonly UserVenueMarket[]> {
    const home = this.homeAt(now);
    const key = ratesKey(tier);
    const nextFundingAt = hourOf(now.getTime()) + HOUR_MS;
    const list: UserVenueMarket[] = [];
    const coins: UserVenueMarket[] = [];
    for (const m of this.traded.values()) {
      const parts = this.partsOf(m, nextFundingAt, home(m.coin));
      let rows = parts.rows.get(key);
      if (!rows) {
        const future = this.futureMarket(m, parts, tier ? marketFeeRates(futuresRates(tier), m.feeTerms) : NO_RATES);
        const coin = isOwnable(m.coin) ? this.coinMarket(m, future, tier ? coinRates(tier) : NO_RATES) : null;
        parts.rows.set(key, (rows = { future, coin }));
      }
      list.push(rows.future);
      if (rows.coin) coins.push(rows.coin);
    }
    list.push(...coins);
    const unmoved = before?.length === list.length && list.every((row, i) => row === before[i]);
    return { venueId: this.venue.id, value: unmoved ? before : Object.freeze(list), asOf: now, reportedAt: now };
  }

  /** A home market opens and closes on the minute, so what its hours come to is worked out once in each. The same as before stays the same object. */
  private homeAt(now: Date): (coin: string) => HomeTerms {
    const minute = Math.floor(now.getTime() / 60_000);
    if (this.home?.minute !== minute) {
      const before = this.home?.worked;
      const worked = new Map<string, HomeTerms>();
      const termsAt = homeTermsAt(now);
      const of = (coin: string): HomeTerms => {
        let terms = worked.get(coin);
        if (!terms) {
          terms = termsAt(coin);
          const last = before?.get(coin);
          if (last && same(last, terms)) terms = last;
          lasting(terms.session);
          lasting(terms.tradingHours);
          worked.set(coin, terms);
        }
        return terms;
      };
      this.home = { minute, worked, of };
    }
    return this.home.of;
  }

  /** What a market's rows say apart from an account's fees. Each part that is still the same stays the same object, and so does the whole. */
  private partsOf(m: Market, nextFundingAt: number, home: HomeTerms): MarketParts {
    const p = m.prices;
    const live = m.away === null;
    const kept = this.parts.get(m);
    if (
      kept &&
      kept.prices === p &&
      kept.live === live &&
      kept.nextFundingAt === nextFundingAt &&
      kept.home === home &&
      kept.terms.of === m.tiers
    )
      return kept;
    const parts: MarketParts = {
      prices: p,
      live,
      nextFundingAt,
      home,
      terms: kept?.terms.of === m.tiers ? kept.terms : termsOf(m),
      openInterest:
        kept && kept.prices?.openInterest === p?.openInterest
          ? kept.openInterest
          : lasting(known(p?.openInterest ? { size: p.openInterest, capSize: null } : null)),
      funding:
        kept && kept.prices?.funding === p?.funding && kept.nextFundingAt === nextFundingAt
          ? kept.funding
          : lasting(
              known(
                p && p.funding !== null
                  ? { rate: p.funding, intervalSeconds: HOUR_MS / 1000, nextFundingAt: new Date(nextFundingAt) }
                  : null,
              ),
            ),
      rows: new Map(),
    };
    this.parts.set(m, parts);
    return parts;
  }

  private futureMarket(m: Market, { prices: p, live, terms, home, ...parts }: MarketParts, fees: VenueFeeRates): UserVenueMarket {
    return lasting({
      symbol: m.symbol,
      kind: 'perpetual',
      baseAsset: m.coin,
      quoteAsset: ASSET,
      marginBalance: ASSET,
      orderTypes: ORDER_TYPES,
      timeInForce: TIMES_IN_FORCE,
      marginModes: terms.marginModes,
      maxLeverageBps: m.maxLeverage * BPS_PER_X,
      tickSize: m.tick,
      priceSignificantFigures: PRICE_SIGNIFICANT_FIGURES,
      lotSize: m.lot,
      makerFeeBps: fees.makerFeeBps,
      takerFeeBps: fees.takerFeeBps,
      feeTerms: terms.feeTerms,
      status: live ? 'trading' : 'cancel_only',
      maxOrderQty: null,
      maxOrderNotional: null,
      minOrderNotional: MIN_ORDER_NOTIONAL,
      priceBandBps: null,
      priceBand: UNKNOWN,
      maxOpenOrders: MAX_OPEN_ORDERS,
      attachedExits: false,
      builderFeeCapBps: BUILDER_FEE_CAP,
      listedBy: terms.listedBy,
      oracleRule: UNKNOWN,
      markRule: FUTURE_MARK_RULE,
      feed: known(p && { state: live ? 'live' : 'stale', lastOracleUpdateAt: p.at, staleRule: STALE_RULE_KNOWN }),
      marginAccount: UNKNOWN,
      openInterest: parts.openInterest,
      lastEvent: UNKNOWN,
      contractSize: ONE_EACH,
      mark: known(p?.mark),
      index: known(p?.oracle),
      funding: parts.funding,
      triggerSources: TRIGGERED_BY,
      selfTrade: SELF_TRADE,
      marginTiers: terms.marginTiers,
      ...home,
    });
  }

  /** A coin is sold and bought where its future trades, so it has that market's steps and price. What only a future has, it hasn't. */
  private coinMarket(m: Market, future: UserVenueMarket, fees: VenueFeeRates): UserVenueMarket {
    return lasting({
      ...future,
      symbol: coinSymbol(m.coin),
      kind: 'spot',
      marginBalance: null,
      marginModes: NONE,
      maxLeverageBps: null,
      makerFeeBps: fees.makerFeeBps,
      takerFeeBps: fees.takerFeeBps,
      feeTerms: FEE_TERMS,
      markRule: COIN_MARK_RULE,
      openInterest: UNKNOWN,
      contractSize: UNKNOWN,
      funding: UNKNOWN,
      triggerSources: NONE,
      marginTiers: UNKNOWN,
      index: UNKNOWN,
    });
  }

  private away(m: Market): VenueRefusal {
    return { venueId: this.venue.id, code: 'feed_stale', detail: this.awayWords(m) };
  }

  private bookOf(m: Market, depth: number, symbol: string): AsOf<VenueBook> {
    const book = m.book;
    if (!book || m.away) throw new VenueRefusalError(this.away(m));
    const side = (levels: readonly Level[]): VenueBookLevel[] => levels.slice(0, depth).map((l) => ({ price: l.price, amount: l.size }));
    return this.asOf({ symbol, bids: side(book.bids), asks: side(book.asks), sequence: book.sequence }, book.at);
  }

  async book(symbol: string, depth: number): Promise<AsOf<VenueBook>> {
    const m = this.shownBy(symbol);
    const most = depthOf(depth);
    await this.withBooks([symbol]);
    return this.bookOf(m, most, symbol);
  }

  async wideBook(symbol: string, figures: VenueBookFigures): Promise<AsOf<VenueBook>> {
    if (!VENUE_BOOK_FIGURES.includes(figures)) throw new RangeError(`a wide book keeps 2, 3 or 4 figures, not ${figures}`);
    const m = this.shownBy(symbol);
    if (m.away) throw new VenueRefusalError(this.away(m));
    const book = await this.history(() => this.options.history.wideBook({ coin: m.coin, figures }));
    const side = (levels: RealBook['bids']): VenueBookLevel[] =>
      levels.map((l) => ({ price: parseAmount(l.px), amount: parseAmount(l.sz) }));
    return this.asOf({ symbol, bids: side(book.bids), asks: side(book.asks) }, new Date(book.timeMs));
  }

  watchBook(symbol: string, depth: number, listener: VenueBookListener): () => void {
    const most = depthOf(depth);
    const m = this.readable(symbol);
    if (!m) {
      listener.onRefusal({ venueId: this.venue.id, code: 'unknown_market', detail: `${symbol} isn’t traded here` });
      return () => {};
    }
    const tell = (refusal: VenueRefusal | null) => (refusal ? listener.onRefusal(refusal) : listener.onBook(this.bookOf(m, most, symbol)));
    this.need(m);
    // One that is on the way for the first time is told when it comes, and away when it doesn't.
    if (m.away) tell(this.away(m));
    else if (m.book) tell(null);
    m.bookListeners.add(tell);
    return () => this.stopped(m, m.bookListeners.delete(tell));
  }

  /** Whoever stops looking at a market may be back soon. */
  private stopped(m: Market, wasLooking: boolean): void {
    if (wasLooking) this.need(m);
  }

  watchTrades(symbol: string, listener: VenueTradesListener): () => void {
    const m = this.readable(symbol);
    if (!m) {
      listener.onRefusal({ venueId: this.venue.id, code: 'unknown_market', detail: `${symbol} isn’t traded here` });
      return () => {};
    }
    const tell = (prints: readonly VenuePrint[], refusal: VenueRefusal | null) =>
      refusal ? listener.onRefusal(refusal) : listener.onTrades(this.named(prints, symbol));
    this.need(m);
    if (m.away) listener.onRefusal(this.away(m));
    m.tradeListeners.add(tell);
    return () => this.stopped(m, m.tradeListeners.delete(tell));
  }

  watchMarks(listener: VenueMarksListener): () => void {
    if (this.markListeners.size > 0 && (this.pendingMarks.size > 0 || this.pendingMarksWhole)) this.flushPendingMarks();
    const marks = this.liveMarks();
    this.marksLive = marks.length > 0;
    const isFirst = this.markListeners.size === 0;
    if (marks.length > 0) {
      const payload = this.asOf<VenueMarksUpdate>({ whole: true, marks });
      if (isFirst) this.lastMarksSentAt = payload.asOf.getTime();
      listener.onMarks(payload);
    } else {
      listener.onRefusal({ venueId: this.venue.id, code: 'feed_stale', detail: 'The live prices have not arrived yet.' });
    }
    this.markListeners.add(listener);
    return () => {
      if (!this.markListeners.delete(listener)) return;
      if (this.markListeners.size === 0) {
        this.pendingMarks.clear();
        this.pendingMarksWhole = false;
        this.marksLive = false;
      }
    };
  }

  private hasLiveMark(m: Market): boolean {
    return m.fresh.prices && m.prices !== null && m.prices.mark > ZERO;
  }

  private liveMarks(): { readonly symbol: string; readonly mark: Amount }[] {
    const marks: { symbol: string; mark: Amount }[] = [];
    for (const m of this.traded.values()) {
      const prices = m.prices;
      if (m.fresh.prices && prices !== null && prices.mark > ZERO) this.pushMark(marks, m, prices.mark);
    }
    return marks;
  }

  /** A coin's mark is its future's (`coinMarket`), so the two always move in the same update. */
  private pushMark(marks: { symbol: string; mark: Amount }[], m: Market, mark: Amount): void {
    marks.push({ symbol: m.symbol, mark });
    if (isOwnable(m.coin)) marks.push({ symbol: coinSymbol(m.coin), mark });
  }

  private countLiveMarks(): number {
    let count = 0;
    for (const m of this.traded.values()) if (this.hasLiveMark(m)) count += 1;
    return count;
  }

  private emitMarks(update: VenueMarksUpdate): void {
    if (this.markListeners.size === 0) return;
    const payload = this.asOf(update);
    this.lastMarksSentAt = payload.asOf.getTime();
    for (const listener of this.markListeners) listener.onMarks(payload);
  }

  private emitMarksRefusal(detail: string): void {
    if (this.markListeners.size === 0) return;
    const refusal: VenueRefusal = { venueId: this.venue.id, code: 'feed_stale', detail };
    for (const listener of this.markListeners) listener.onRefusal(refusal);
  }

  private flushPendingMarks(): void {
    this.marksFlushQueued = false;
    if (this.markListeners.size === 0) {
      this.pendingMarks.clear();
      this.pendingMarksWhole = false;
      return;
    }
    const whole = this.pendingMarksWhole;
    this.pendingMarksWhole = false;
    if (whole) {
      this.pendingMarks.clear();
      const marks = this.liveMarks();
      if (marks.length === 0) return;
      this.emitMarks({ whole: true, marks });
      return;
    }
    if (this.pendingMarks.size === 0) return;
    const marks: { symbol: string; mark: Amount }[] = [];
    for (const [symbol, mark] of this.pendingMarks) {
      const m = this.traded.get(symbol);
      if (m) this.pushMark(marks, m, mark);
    }
    this.pendingMarks.clear();
    this.emitMarks({ whole: false, marks });
  }

  private queueMarksFlush(): void {
    if (this.marksFlushQueued) return;
    this.marksFlushQueued = true;
    queueMicrotask(() => this.flushPendingMarks());
  }

  private syncMarksAfterAway(why: string): void {
    const remaining = this.liveMarks();
    if (remaining.length === 0) {
      this.pendingMarks.clear();
      this.pendingMarksWhole = false;
      if (this.marksLive) {
        this.marksLive = false;
        this.emitMarksRefusal(`The live prices are away: ${why}.`);
      }
      return;
    }
    this.pendingMarks.clear();
    this.pendingMarksWhole = true;
    this.queueMarksFlush();
  }

  private tickMarks(hadLiveMarks: number, now: number): void {
    if (this.markListeners.size === 0) return;
    const nowLiveMarks = this.countLiveMarks();
    if (nowLiveMarks < hadLiveMarks) {
      this.syncMarksAfterAway('no new price for a minute');
      return;
    }
    if (this.marksLive && !this.marksFlushQueued && now - this.lastMarksSentAt >= MARKS_HEARTBEAT_MS) {
      this.emitMarks({ whole: false, marks: [] });
    }
  }

  async bestPrices(symbol: string): Promise<AsOf<VenueBestPrices>> {
    const m = this.shownBy(symbol);
    if (coinOf(symbol) === null) await this.withBooks([symbol]);
    const book = m.book;
    // Every coin's price is asked for in one answer for everybody: one whose price is away has none, and the others keep theirs.
    if (m.away || !book) {
      if (coinOf(symbol) !== null) return this.asOf({ symbol, bid: null, ask: null });
      throw new VenueRefusalError(this.away(m));
    }
    return this.asOf({ symbol, bid: book.bestBid, ask: book.bestAsk }, book.at);
  }

  /** A coin's day here is its future's. How much of the coin itself was traded nobody says. */
  async spotDays(): Promise<AsOf<readonly VenueSpotDay[]>> {
    if (this.spotDaysCache !== null) return this.spotDaysCache;
    const list: VenueSpotDay[] = [];
    for (const m of this.traded.values()) {
      if (!isOwnable(m.coin)) continue;
      const openPrice = m.prices?.dayOpen;
      list.push({ symbol: coinSymbol(m.coin), ...(openPrice ? { openPrice } : {}) });
    }
    this.spotDaysCache = Object.freeze(this.asOf(Object.freeze(list)));
    return this.spotDaysCache;
  }

  async spotNow(): Promise<AsOf<readonly VenueSpotNow[]>> {
    if (this.spotNowCache !== null) return this.spotNowCache;
    const list: VenueSpotNow[] = [];
    for (const m of this.traded.values()) {
      if (!isOwnable(m.coin)) continue;
      const symbol = coinSymbol(m.coin);
      const book = m.away ? null : m.book;
      const last = m.prints.at(-1);
      list.push({
        symbol,
        bid: book ? book.bestBid : null,
        ask: book ? book.bestAsk : null,
        newest: last ? { ...last, symbol } : null,
      });
    }
    this.spotNowCache = Object.freeze(this.asOf(Object.freeze(list)));
    return this.spotNowCache;
  }

  private readable(symbol: string): Market | null {
    try {
      return this.shownBy(symbol);
    } catch {
      return null;
    }
  }

  private named(prints: readonly VenuePrint[], symbol: string): readonly VenuePrint[] {
    return coinOf(symbol) === null ? prints : prints.map((p) => ({ ...p, symbol }));
  }

  async perpetualPrices(): Promise<AsOf<readonly VenuePerpetualPrice[]>> {
    if (this.perpetualPricesCache !== null) return this.perpetualPricesCache;
    const list: VenuePerpetualPrice[] = [];
    let live = false;
    let last: Date | undefined;
    for (const m of this.traded.values()) {
      const p = m.prices;
      if (!p) continue;
      if (!m.away) live = true;
      if (!last || p.at > last) last = p.at;
      list.push({
        symbol: m.symbol,
        markPrice: p.mark,
        indexPrice: p.oracle,
        ...(p.dayOpen === null ? {} : { openPrice: p.dayOpen }),
        ...(p.dayBaseVolume === null ? {} : { baseVolume: p.dayBaseVolume }),
        ...(p.dayVolume === null ? {} : { volume: p.dayVolume }),
        ...(m.away ? { pricesOf: p.at } : {}),
      });
    }
    if (list.length === 0) this.refuse('feed_stale', 'The live prices have not arrived yet.');
    list.sort((a, b) => a.symbol.localeCompare(b.symbol));
    this.perpetualPricesCache = Object.freeze(this.asOf(Object.freeze(list), live ? undefined : last));
    return this.perpetualPricesCache;
  }

  async priceHistory(
    symbol: string,
    kind: 'mark' | 'index',
    since: Date,
  ): Promise<AsOf<{ readonly known: true; readonly value: readonly VenuePriceSample[] }>> {
    const samples = this.shownBy(symbol).samples[kind === 'index' ? 'index' : 'mark'];
    return this.asOf({ known: true, value: samples.filter((s) => s.sampledAt >= since) });
  }

  async trades(symbol: string, limit: number): Promise<AsOf<readonly VenuePrint[]>> {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError(`trades limit must be a whole number above 0, not ${limit}`);
    const { prints } = this.shownBy(symbol);
    return this.asOf(this.named(prints.slice(-limit).reverse(), symbol), prints.at(-1)?.tradedAt);
  }

  /** What the real exchange published in the past. When it cannot be asked right now, that is said, never an empty chart. */
  private async history<T>(read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (error) {
      const waits = error instanceof MarketReaderError && error.code === 'busy' ? (error.retryAfterMs ?? 1_000) : 0;
      if (waits > 0) throw new VenueReadsHeldError(this.venue.id, "The real market's history is on its way.", waits);
      this.options.warn?.(`the real market's history was not read: ${error instanceof Error ? error.message : String(error)}`);
      return this.refuse('venue_down', "The real market's history can't be read right now. Try again in a moment.");
    }
  }

  async fundingHistory(symbol: string, since: Date): Promise<AsOf<readonly VenueFundingRow[]>> {
    const { coin } = this.market(symbol);
    const rows = await this.history(() => this.options.history.fundingHistory({ coin, startMs: since.getTime(), turn: turnNow() }));
    return this.asOf(
      rows.map((r) => ({
        fundingAt: new Date(r.timeMs),
        rate: parseAmount(r.rate),
        premium: r.premium === null ? null : parseAmount(r.premium),
      })),
    );
  }

  async pastPrices(symbols: readonly string[], interval: VenueCandleInterval, limit: number): Promise<AsOf<readonly VenuePastPrices[]>> {
    const here: VenuePastPrices[] = [];
    let wholeToMs = this.clock().getTime();
    const late = { patienceMs: PAST_WAITS_MS, goodForMs: PAST_LATE_MS };
    const reads = symbols.map(async (symbol) => {
      const read = await this.bars(symbol, interval, { limit, soFar: true, late });
      const toMs = read.wholeToMs ?? wholeToMs;
      if (this.clock().getTime() - toMs > PAST_LATE_MS) return;
      wholeToMs = Math.min(wholeToMs, toMs);
      here.push(pastPricesOf(symbol, interval, read.rows));
    });
    await atMost(PAST_WAITS_MS, Promise.allSettled(reads));
    return this.asOf([...here], new Date(wholeToMs));
  }

  /** Only prices of now are noted, and only what came in anyway: the exchange is asked for nothing. A note that can't be kept stops nothing else. */
  private noteInterest(now: number): void {
    try {
      this.interest?.note(now, () => this.openNow());
    } catch (error) {
      this.warns(`the open interest was not noted: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  private *openNow(): Generator<InterestNow> {
    for (const m of this.traded.values()) {
      // Its book can be away while its prices come in.
      const p = this.hasLiveMark(m) ? m.prices : null;
      if (p && p.openInterest !== null) yield { coin: m.coin, size: formatAmount(p.openInterest), mark: formatAmount(p.mark) };
    }
  }

  async openInterestChanges(hours: number): Promise<AsOf<readonly VenueOpenInterestChange[]>> {
    const { interest } = this;
    if (!interest) return this.refuse('not_offered', 'nobody notes the open interest here');
    if (!Number.isInteger(hours) || hours < 1 || hours > MOST_INTEREST_HOURS)
      return this.refuse('venue_rejected', `hours is a whole number from 1 to ${MOST_INTEREST_HOURS}`);
    const before = interest.ago(this.clock().getTime(), hours);
    const list: VenueOpenInterestChange[] = [];
    for (const m of this.traded.values()) {
      const then = before.get(m.coin);
      const p = this.hasLiveMark(m) ? m.prices : null;
      if (!then || !p || p.openInterest === null) continue;
      const size = parseAmount(then.size);
      // From nothing to something is no share of anything.
      if (size <= ZERO) continue;
      const change = (((p.openInterest - size) * CHANGE_STEPS) / size) * CHANGE_STEP;
      list.push({ symbol: m.symbol, since: new Date(then.atMs), change, markPrice: parseAmount(then.mark) });
    }
    return this.asOf(list);
  }

  // Keep only the last short page per chart. A deep history read stays on the ordinary path.
  private readonly candlePages = new Map<string, { source: readonly RealCandle[]; value: readonly VenueCandle[] }>();

  private candle(c: RealCandle): VenueCandle {
    const { openMs } = c;
    return Object.freeze({
      // A Date itself stays mutable even if frozen.
      get openAt() {
        return new Date(openMs);
      },
      openPrice: parseAmount(c.open),
      highPrice: parseAmount(c.high),
      lowPrice: parseAmount(c.low),
      closePrice: parseAmount(c.close),
      baseVolume: parseAmount(c.volume),
    });
  }

  async candles(symbol: string, interval: VenueCandleInterval, query: number | VenueCandleQuery): Promise<AsOf<readonly VenueCandle[]>> {
    const { rows, wholeToMs } = await this.bars(symbol, interval, typeof query === 'number' ? { limit: query } : query);
    const reportedAt = wholeToMs === null ? undefined : new Date(wholeToMs);
    if (rows.length > 1_000)
      return this.asOf(
        rows.map((c) => this.candle(c)),
        reportedAt,
      );
    const key = `${symbol}:${interval}`;
    const kept = this.candlePages.get(key);
    // Recheck every field, including older corrections and shifted windows. Snapshot the inputs
    // because a history provider can update its rows in place.
    const source = rows.map((c, i) => {
      const old = kept?.source[i];
      if (
        old &&
        old.openMs === c.openMs &&
        old.open === c.open &&
        old.high === c.high &&
        old.low === c.low &&
        old.close === c.close &&
        old.volume === c.volume
      )
        return old;
      return { ...c };
    });
    if (kept && kept.source.length === source.length && source.every((c, i) => c === kept.source[i]))
      return this.asOf(kept.value, reportedAt);
    const value = Object.freeze(source.map((c, i) => (kept && c === kept.source[i] ? kept.value[i] : undefined) ?? this.candle(c)));
    this.candlePages.set(key, { source, value });
    if (this.candlePages.size > 32) {
      const oldest = this.candlePages.keys().next().value;
      if (oldest !== undefined) this.candlePages.delete(oldest);
    }
    return this.asOf(value, reportedAt);
  }

  private async bars(
    symbol: string,
    interval: VenueCandleInterval,
    { limit, since, openBefore, soFar, late }: VenueCandleQuery & { readonly late?: { patienceMs: number; goodForMs: number } },
  ) {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError(`candle limit must be a whole number above 0, not ${limit}`);
    if (!Object.hasOwn(VENUE_CANDLE_INTERVALS, interval) || interval === '6h')
      this.refuse('not_offered', `the real market publishes no ${interval} candles`);
    const { coin } = this.shownBy(symbol);
    const stepMs = VENUE_CANDLE_INTERVALS[interval] * 1000;
    const next = (Math.floor(this.clock().getTime() / stepMs) + 1) * stepMs;
    const endMs = Math.min(openBefore?.getTime() ?? next, next);
    const startMs = Math.max(since?.getTime() ?? 0, endMs - Math.min(limit, MOST_CANDLES) * stepMs);
    if (startMs >= endMs) return { rows: [], wholeToMs: null };
    // Lists and scans are made of these. Behind everything else that nobody waits for they came hours after a start.
    const turn = interval === '30m' && soFar && turnNow() === 'later' ? 'lines' : turnNow();
    const want = { coin, interval, startMs, endMs: endMs - 1, turn };
    const { history } = this.options;
    // The shared day line asks once per round. Collect a quick repair in that same background
    // read, or the last completed hour stays missing until this market's next turn.
    const waits = late ?? { patienceMs: turn === 'person' || interval === '30m' ? CHART_PATIENCE_MS : 0 };
    const { rows, wholeToMs } = await this.history(async () =>
      soFar ? history.candlesSoFar({ ...want, ...waits }) : { rows: await history.candles(want), wholeToMs: null },
    );
    return { rows: rows.filter((c) => c.openMs < endMs).slice(-limit), wholeToMs };
  }

  // What an order would do

  async preview(account: UserVenueAccount, intent: PlaceUserOrderIntent): Promise<AsOf<VenueOrderPreview>> {
    if (intent?.kind !== 'place_order') this.refuse('not_offered', 'a preview takes one order');
    this.of(account);
    const m = this.shownBy(intent.symbol);
    await this.withBooks(this.pricesFor(account, intent));
    this.checkOrder(m, intent);
    const far = await this.farFor([intent]);
    // Read after the wait: the account may have changed meanwhile.
    const state = this.of(account);
    const coin = coinOf(intent.symbol);
    if (coin !== null) {
      this.checkQuoteAccount(state, intent);
      return this.asOf(this.coinPreview(state, m, { intent, coin, far }));
    }
    const waits = isTriggerEntry(intent);
    if (intent.trigger && !waits) this.refuse('not_offered', 'a stop or a target is not previewed: it fills only once its price is met');
    const { side, price } = intent;
    const { x, mode } = settingOf(state, m);
    const held = this.closable(state, intent);
    const amount = intent.reduceOnly ? min(intent.amount, held) : intent.amount;
    const rests = intent.type !== 'market' && intent.timeInForce !== 'IOC';
    const takes = this.reach(m, { side, limit: price, size: amount, far });
    const posted = intent.timeInForce === 'ALO';
    // One that waits for its price is worked out as if all of it filled at its own price then.
    const now: readonly Part[] = waits && intent.trigger ? [{ price, size: amount, mark: intent.trigger.price }] : posted ? [] : takes;
    const filled = now.reduce((sum, t) => add(sum, t.size), ZERO);
    const later = rests ? sub(amount, filled) : ZERO;

    const refusal = this.wouldRefuse(state, intent, far);
    const rates = marketFeeRates(this.ratesOf(state), m.feeTerms);
    const feesAt = (taker: Amount, maker: Amount): Amount =>
      add(
        now.reduce((sum, t) => add(sum, feeOn(mul(t.price, t.size), taker)), ZERO),
        later === ZERO ? ZERO : feeOn(mul(price, later), maker),
      );
    const venueFee = rates.takerFeeBps.known && rates.makerFeeBps.known ? feesAt(rates.takerFeeBps.value, rates.makerFeeBps.value) : null;
    const builderBps = intent.builderFee?.feeBps ?? ZERO;
    const builderFee = feesAt(builderBps, builderBps);

    const claimed = [...state.orders.values()]
      .filter((o) => o.order.symbol === m.symbol && o.order.side === side && !o.order.reduceOnly && !isWaiting(o))
      .reduce((sum, o) => add(sum, o.order.remaining), ZERO);
    const opening = intent.reduceOnly ? ZERO : atLeastZero(sub(amount, atLeastZero(sub(held, claimed))));
    const initialMargin = div(mul(price, opening, 'ceil'), times(x), 'ceil');

    return this.asOf({
      symbol: m.symbol,
      kind: 'perpetual',
      lock: { asset: ASSET, amount: initialMargin },
      role: filled !== ZERO || !rests ? 'taker' : 'maker',
      venueFee: venueFee === null ? { known: false } : { known: true, value: { asset: ASSET, amount: venueFee } },
      builderFee: { known: true, value: { asset: ASSET, amount: builderFee } },
      rates,
      ...(waits ? { atTrigger: { holds: { known: true, value: ZERO } } } : {}),
      fill: waits
        ? { known: false }
        : {
            known: true,
            value: {
              amount: filled,
              averagePrice:
                filled === ZERO
                  ? null
                  : div(
                      now.reduce((sum, t) => add(sum, mul(t.price, t.size)), ZERO),
                      filled,
                    ),
            },
          },
      refusal,
      perpetual: {
        leverageBps: x * BPS_PER_X,
        marginMode: mode,
        initialMargin: { known: true, value: initialMargin },
        liquidationPrice:
          refusal || venueFee === null
            ? { known: false }
            : this.liquidationWith(state, m, {
                side,
                parts: later === ZERO ? now : [...now, { price, size: later, mark: price }],
                fees: add(venueFee, builderFee),
              }),
      },
    });
  }

  private coinPreview(
    state: AccountState,
    m: Market,
    { intent, coin, far }: { readonly intent: PlaceUserOrderIntent; readonly coin: string; readonly far: FarBooks },
  ): VenueOrderPreview {
    const { side, price, amount } = intent;
    const takes = intent.timeInForce === 'ALO' ? [] : this.reach(m, { side, limit: price, size: amount, far });
    const sumBy = (of: (t: Level) => Amount, over: readonly Level[] = takes) => over.reduce((sum, t) => add(sum, of(t)), ZERO);
    const filled = sumBy((t) => t.size);
    const { coinTaker, coinMaker } = tierOf(state, this.clock());
    // What waits is counted as filled at its own price, with the fee of one that waited.
    const later = intent.timeInForce === 'IOC' || filled === amount ? [] : [{ price, size: sub(amount, filled) }];
    const feeAt = (bps: Amount) => (t: Level) => (side === 'buy' ? feeOn(t.size, bps, COIN_UNIT) : feeOn(mul(t.price, t.size), bps));
    const venueFee = add(sumBy(feeAt(coinTaker)), sumBy(feeAt(coinMaker), later));
    const builderBps = intent.builderFee?.feeBps ?? ZERO;
    return {
      symbol: intent.symbol,
      kind: 'spot',
      lock: side === 'buy' ? { asset: ASSET, amount: mul(price, amount, 'ceil') } : { asset: coin, amount },
      role: filled === ZERO && later.length > 0 ? 'maker' : 'taker',
      venueFee: { known: true, value: { asset: side === 'buy' ? coin : ASSET, amount: venueFee } },
      builderFee: {
        known: true,
        value: { asset: ASSET, amount: sumBy((t) => feeOn(mul(t.price, t.size), builderBps), [...takes, ...later]) },
      },
      rates: { makerFeeBps: { known: true, value: coinMaker }, takerFeeBps: { known: true, value: coinTaker } },
      fill: {
        known: true,
        value: {
          amount: filled,
          averagePrice:
            filled === ZERO
              ? null
              : div(
                  sumBy((t) => mul(t.price, t.size)),
                  filled,
                ),
        },
      },
      refusal: this.wouldRefuse(state, intent, far),
      perpetual: null,
    };
  }

  private wouldRefuse(state: AccountState, intent: PlaceUserOrderIntent, far: FarBooks): VenueRefusal | null {
    try {
      return this.rehearse(state, (tx) => {
        tx.far = far;
        // A person sees the preview first and approves the fee after it.
        if (intent.builderFee) tx.state.builderApprovals.set(intent.builderFee.builder.toLowerCase(), intent.builderFee.feeBps);
        return this.placeOrderDirect(tx, intent, 'tell').short;
      });
    } catch (error) {
      if (error instanceof VenueRefusalError) return error.refusal;
      throw error;
    }
  }

  /**
   * Where the position would be liquidated once the whole order had filled. Isolated margin is counted at the mark price of the fill, and an
   * order that waits fills when the market is at its price, not where it is now.
   */
  private liquidationWith(
    before: AccountState,
    m: Market,
    order: { readonly side: 'buy' | 'sell'; readonly parts: readonly Part[]; readonly fees: Amount },
  ): UserVenuePosition['liquidationPrice'] {
    const { state, now } = new AccountChange(before, this.clock());
    const { mark } = this.openFor(m);
    order.parts.forEach((part, i) => bookFill(state, m, { side: order.side, mark, ...part, fees: i === 0 ? order.fees : ZERO, at: now }));
    const after = this.riskIn(state);
    return after?.positions.find((p) => p.symbol === m.symbol)?.liquidation ?? { known: false };
  }

  // Signing and sending

  async prepare(...[account, signer, intent, landBy]: Parameters<UserVenue['prepare']>): Promise<PreparedVenueAction> {
    this.of(account);
    const inTime = () => {
      if (landBy && !(landBy.getTime() > this.clock().getTime()))
        this.refuse('venue_rejected', 'an action must expire after it is prepared');
    };
    inTime();
    await this.withBooks(this.pricesFor(account, intent));
    inTime();
    const state = this.of(account);
    this.checkSigner(state, { account, signer, intent });
    this.checkIntent(state, intent);
    const now = this.clock();
    this.lastNonce = Math.max(now.getTime(), this.lastNonce + 1);
    const nonce = String(this.lastNonce);
    const signedExpiryMs = landBy?.getTime();
    const typedData = practiceTypedData(this.venue.id, this.chainId, { account, signer, intent, nonce, signedExpiryMs });
    const fee =
      intent.kind === 'place_order' ? intent.builderFee : intent.kind === 'place_orders' ? (intent.orders[0]?.builderFee ?? null) : null;
    return {
      venueId: this.venue.id,
      account,
      signer,
      intent,
      nonce,
      venueClientOrderId: this.namedOrder(intent),
      typedData,
      digest: digestOf(typedData),
      builderFee: fee ? builderFeeOnOrder(fee) : null,
      preparedAt: now,
      expiresAtMs: signedExpiryMs ?? Number(nonce) + NONCE_WINDOW_MS,
      ...(signedExpiryMs === undefined ? {} : { signedExpiryMs }),
    };
  }

  private namedOrder(intent: VenueIntent): string | null {
    if (intent.kind === 'place_order' || intent.kind === 'cancel_order') return venueClientOrderId(this.venue.id, intent.clientOrderKey);
    if (intent.kind === 'replace_order') return venueClientOrderId(this.venue.id, intent.order.clientOrderKey);
    const group = intent.kind === 'place_orders' ? entryWithExitsOf(intent.orders) : null;
    return group && venueClientOrderId(this.venue.id, group.entry.clientOrderKey);
  }

  private checkSigner(state: AccountState, { account, signer, intent }: Pick<PreparedVenueAction, 'account' | 'signer' | 'intent'>): void {
    assertSignerMaySign(account, signer, intent);
    if (signer.role !== 'agent') return;
    const agent = state.agents.get(signer.address.toLowerCase());
    if (!agent || (agent.validUntil !== null && agent.validUntil <= this.clock()))
      this.refuse('signer_not_authorised', 'this trading session is not approved on your account, or has ended');
  }

  /** What is wrong with an action whatever happens next. What depends on the account or the price is judged when it arrives. */
  private checkIntent(state: AccountState, intent: VenueIntent, arrived = false): void {
    const absent = NOT_IN_PRACTICE[intent.kind];
    if (absent) this.refuse('not_offered', absent);
    switch (intent.kind) {
      case 'withdraw': {
        if (state.owner.startsWith(BESIDE)) this.refuse('not_offered', FROM_MAIN);
        if (!this.paysOn) this.refuse('not_offered', NO_CHAIN);
        if (intent.asset !== ASSET) this.refuse('not_offered', `only ${ASSET} leaves your account: sell a coin first`);
        if (intent.route) this.refuse('not_offered', `this isn’t real money, so it leaves only on ${this.paysOn.network}`);
        const problem = withdrawalProblem(intent.amount, intent.destination, toMoney);
        if (problem) this.refuse('venue_rejected', problem);
        return;
      }
      case 'place_order':
        if (intent.parentClientOrderKey)
          this.refuse('not_offered', 'a stop or a target that belongs to an entry is signed together with it');
        this.checkOne(state, intent);
        return;
      case 'place_orders': {
        const orders = Array.isArray(intent.orders) ? intent.orders : [];
        if (orders.length < 2 || orders.length > ORDERS_PER_ACTION)
          this.refuse('venue_rejected', `orders sent together are 2 to ${ORDERS_PER_ACTION}`);
        if (new Set(orders.map((o) => o?.clientOrderKey)).size !== orders.length)
          this.refuse('venue_rejected', 'each order sent together has its own key');
        const group = entryWithExitsOf(orders);
        for (const order of orders) {
          if (order?.kind !== 'place_order') this.refuse('venue_rejected', 'only orders are sent together');
          if (!group && order.trigger) this.refuse('not_offered', 'a stop or a target goes with the entry it belongs to, or on its own');
          if (!arrived) this.checkOne(state, order);
        }
        const problem = group && entryWithExitsProblem(group, { severalTargets: takesSeveralTargets(this.venue) });
        if (problem) this.refuse('not_offered', problem);
        // Each part is an order of its own when its price is reached, and would be turned down there for its size. So it is said before.
        const small = group?.exits.some(
          ({ amount, trigger }) => trigger && amount < group.entry.amount && compare(mul(amount, trigger.price), MIN_ORDER_NOTIONAL) < 0,
        );
        if (small)
          this.refuse(
            'order_below_venue_min',
            `each take profit is an order of its own, worth at least ${formatAmount(MIN_ORDER_NOTIONAL)} ${ASSET}`,
          );
        return;
      }
      case 'replace_order': {
        const { order } = intent;
        if (order?.kind !== 'place_order') this.refuse('venue_rejected', 'a replacement is an order');
        if (order.symbol !== intent.symbol) this.refuse('venue_rejected', 'a replacement is on the market of the order it replaces');
        if (order.type !== 'limit' || order.trigger || order.parentClientOrderKey)
          this.refuse('not_offered', 'a replacement is a limit order that rests on the book');
        if (venueClientOrderId(this.venue.id, order.clientOrderKey) === intent.venueClientOrderId.toLowerCase())
          this.refuse('venue_rejected', 'a replacement order must carry a new client order key');
        this.checkOne(state, order);
        return;
      }
      case 'move_trigger': {
        const m = this.market(intent.symbol);
        this.openFor(m);
        this.checkPrice(m, intent.triggerPrice, 'the trigger price');
        this.checkPrice(m, intent.price, 'the price');
        return;
      }
      case 'cancel_orders': {
        const ids = (Array.isArray(intent.orders) ? intent.orders : []).map((o) => o?.venueClientOrderId?.toLowerCase());
        if (ids.length < 1 || ids.length > CANCELS_PER_ACTION)
          this.refuse('venue_rejected', `orders cancelled together are 1 to ${CANCELS_PER_ACTION}`);
        if (new Set(ids).size !== ids.length) this.refuse('venue_rejected', 'each order cancelled together is named once');
        return;
      }
      case 'schedule_cancel':
        this.cancelTimeOf(intent.time);
        return;
      case 'update_leverage':
        this.checkLeverage(intent.symbol, intent.leverageBps, intent.marginMode);
        return;
      case 'approve_builder_fee': {
        if (!/^0x[0-9a-f]{40}$/i.test(intent.builder)) this.refuse('venue_rejected', 'a builder is a wallet address');
        if (compare(intent.maxFeeBps, ZERO) < 0) this.refuse('venue_rejected', 'a builder fee cannot be below zero');
        if (compare(intent.maxFeeBps, BUILDER_FEE_CAP_BPS) > 0)
          this.refuse('builder_fee_above_cap', `a builder fee is at most ${formatAmount(BUILDER_FEE_CAP_BPS)} bps`);
        return;
      }
      case 'set_referrer':
        if (state.referredBy) this.refuse('venue_rejected', 'this account has named who brought it here, and that stands for good');
        return;
      case 'approve_agent':
        this.checkAgent(state, intent);
        return;
      case 'create_sub_account': {
        const name = typeof intent.name === 'string' ? intent.name.trim() : '';
        if (name === '' || name.length > SUB_ACCOUNT_NAME_MAX)
          this.refuse('venue_rejected', `an account beside yours has a name of 1 to ${SUB_ACCOUNT_NAME_MAX} characters`);
        const there = this.store.subAccounts(state.no);
        if (there.some((one) => one.name === name))
          this.refuse('venue_rejected', `there is already an account named "${name}" beside yours`);
        if (there.length >= SUB_ACCOUNTS) this.refuse('venue_rejected', `there are at most ${SUB_ACCOUNTS} accounts beside yours`);
        return;
      }
      case 'sub_account_transfer': {
        if (intent.asset !== ASSET) this.refuse('not_offered', `only ${ASSET} moves between your accounts: sell a coin first`);
        if (toMoney(intent.amount) !== intent.amount) this.refuse('venue_rejected', 'a move has at most 6 decimal places');
        const beside = this.besideOf(state, intent.subAccount);
        // One that was made already is told what became of it, whatever the account could spare by now.
        if (!arrived && !this.store.ownMoveAsked(state.no, intent.moveKey.trim())) this.checkSpares({ main: state, beside }, intent);
        return;
      }
      case 'borrow':
      case 'repay': {
        if (!this.options.lends && (intent.kind === 'borrow' || !state.loan)) this.refuse('not_offered', 'nothing is lent here yet');
        if (intent.asset !== ASSET) this.refuse('not_offered', `only ${ASSET} is lent and paid back`);
        if (toMoney(intent.amount) !== intent.amount) this.refuse('venue_rejected', 'a loan has at most 6 decimal places');
        if (intent.kind === 'repay') return;
        if (!standsBehind(intent.behind.asset)) this.refuse('not_offered', `nothing is lent on ${intent.behind.asset}`);
        const little = tooLittle(intent.amount);
        if (little) this.refuse('order_below_venue_min', little);
        if (intent.behind.amount % COIN_UNIT !== ZERO) this.refuse('venue_rejected', 'a coin has at most 8 decimal places');
        return;
      }
      case 'cancel_order':
      case 'update_isolated_margin':
      case 'revoke_agent':
        return;
      default:
        this.refuse('not_offered', `${intent.kind} is not offered here`);
    }
  }

  private checkQuoteAccount(state: AccountState, order: PlaceUserOrderIntent): void {
    if (!quoteForPracticeAccount(order.clientOrderKey, state.no))
      this.refuse('venue_rejected', 'it was meant for the account you had before: review it again');
  }

  private checkOne(state: AccountState, order: PlaceUserOrderIntent): void {
    // Run at prepare and again in the synchronous transaction that applies it.
    this.checkQuoteAccount(state, order);
    this.checkOrder(this.shownBy(order.symbol), order);
    this.checkBuilder(state, order);
    venueClientOrderId(this.venue.id, order.clientOrderKey);
  }

  private checkAgent(state: AccountState, intent: Extract<VenueIntent, { kind: 'approve_agent' }>): void {
    const address = intent.agentAddress?.toLowerCase() ?? '';
    const now = this.clock().getTime();
    if (!/^0x[0-9a-f]{40}$/.test(address)) this.refuse('venue_rejected', 'a trading session is approved by its address');
    if (address === state.owner) this.refuse('venue_rejected', 'a wallet is not a trading session of its own');
    if (state.retiredAgents.has(address)) this.refuse('venue_rejected', 'this trading session has ended for good: start a new one');
    if (typeof intent.agentName !== 'string' || intent.agentName.trim() === '' || intent.agentName.length > AGENT_NAME_MAX)
      this.refuse('venue_rejected', `a trading session has a name of 1 to ${AGENT_NAME_MAX} characters`);
    const until = intent.validUntil?.getTime() ?? null;
    if (until !== null && (Number.isNaN(until) || until <= now)) this.refuse('venue_rejected', 'a trading session ends in the future');
    if (until !== null && until > now + AGENT_VALIDITY_MAX_MS) this.refuse('venue_rejected', 'a trading session lasts at most 180 days');
    const others = this.agentsOf(state).filter((a) => a.name !== intent.agentName && a.address !== address);
    if (others.length >= NAMED_AGENTS)
      this.refuse('venue_rejected', `an account has at most ${NAMED_AGENTS} trading sessions: end one first`);
  }

  private cancelTimeOf(time: string | null): Date | null {
    if (time === null) return null;
    const at = Date.parse(time);
    if (!Number.isSafeInteger(at)) this.refuse('venue_rejected', 'a scheduled cancel names its time');
    if (at - this.clock().getTime() < SCHEDULED_CANCEL_LEAD_MS)
      this.refuse('venue_rejected', `a scheduled cancel is at least ${SCHEDULED_CANCEL_LEAD_MS / 1000} seconds ahead`);
    return new Date(at);
  }

  private checkLeverage(symbol: string, leverageBps: number, mode: VenueMarginMode): { m: Market; x: number } {
    const m = this.market(symbol);
    if (!Number.isSafeInteger(leverageBps) || leverageBps < BPS_PER_X || leverageBps % BPS_PER_X !== 0)
      this.refuse('not_offered', 'leverage is a whole number from 1x');
    const x = leverageBps / BPS_PER_X;
    if (x > m.maxLeverage) this.refuse('leverage_above_cap', `${symbol} offers at most ${m.maxLeverage}x`);
    if (mode !== 'cross' && mode !== 'isolated') this.refuse('venue_rejected', 'margin is cross or isolated');
    if (mode === 'cross' && m.onlyIsolated) this.refuse('not_offered', `${symbol} offers isolated margin only`);
    return { m, x };
  }

  async submit(prepared: PreparedVenueAction, signature: VenueSignature): Promise<VenueSubmitOutcome> {
    assertSignatureMatches(prepared, signature);
    const typedData = practiceTypedData(this.venue.id, this.chainId, prepared);
    const digest = digestOf(typedData);
    if (digest.toLowerCase() !== prepared.digest.toLowerCase())
      this.refuse('signature_mismatch', 'what was signed is not what was prepared');
    if ((await signerOf(digest, signature.signature)) !== prepared.signer.address.toLowerCase())
      this.refuse('signature_mismatch', 'the signature was not made by the wallet or the session it names');
    const { intent } = prepared;
    // An order in a market nobody looked at waits here for its live book. It is judged by that one, or refused when it doesn't come.
    await this.withBooks(this.pricesFor(prepared.account, intent));
    const far = await this.farFor(
      intent.kind === 'place_order'
        ? [intent]
        : intent.kind === 'place_orders'
          ? intent.orders
          : intent.kind === 'replace_order'
            ? [intent.order]
            : [],
    );
    // From here to the end nothing waits: two copies of one signed action can never both be applied.
    const { no } = this.of(prepared.account);
    const seen = this.store.action(no, prepared.nonce);
    // External: Hyperliquid does one signed action once, and answers the second copy only that it was used ("duplicate nonce"), never with
    // what the first one did. Whoever lost the first answer has to read the account. Only the wait for a live price is ours and not the real
    // exchange's, so how it ended is told again: that action never reached the market.
    if (seen) return seen.digest === digest && neverPriced(seen.outcome) ? seen.outcome : { definite: false, reason: 'already_submitted' };
    const now = this.clock();
    const nonce = /^\d{1,16}$/.test(prepared.nonce) ? Number(prepared.nonce) : 0;
    if (nonce + NONCE_WINDOW_MS <= now.getTime() || nonce > now.getTime() + NONCE_AHEAD_MS)
      return this.refused({ venueId: this.venue.id, code: 'nonce_rejected', detail: 'this action was signed too long ago: sign it again' });
    if (prepared.signedExpiryMs !== undefined && now.getTime() >= prepared.signedExpiryMs)
      return this.refused({ venueId: this.venue.id, code: 'venue_rejected', detail: 'the action arrived after its signed expiry' });
    // It was reviewed on the account from before a fresh start, with the money and the positions of that one. It never reaches another.
    if (nonce <= this.store.standsSince(no) && !SETS_ONLY.has(intent.kind))
      return this.refused({
        venueId: this.venue.id,
        code: 'venue_rejected',
        detail: 'it was meant for the account you had before: review it again',
      });
    if (intent.kind === 'sub_account_transfer') return this.moveBetween(no, prepared, { intent, digest });
    return this.change(no, (tx) => {
      tx.far = far;
      let outcome: VenueSubmitOutcome;
      try {
        outcome = tx.attemptFromStart(() => {
          this.checkSigner(tx.state, prepared);
          return this.act(tx, prepared.intent, prepared.nonce);
        });
      } catch (error) {
        if (error instanceof DuplicateClientOrderIdError) {
          outcome = { definite: false, reason: 'already_submitted' };
        } else if (error instanceof VenueRefusalError) {
          outcome = this.refused(error.refusal);
        } else {
          throw error;
        }
      }
      tx.action = { nonce: prepared.nonce, digest, outcome };
      return outcome;
    });
  }

  /** Dollars between the main account and one beside it. Both are written at once, and the action with them: a stop between them can't be. */
  private moveBetween(
    no: number,
    prepared: PreparedVenueAction,
    { intent, digest }: { readonly intent: SubAccountTransferIntent; readonly digest: string },
  ): VenueSubmitOutcome {
    const { nonce } = prepared;
    const main = this.loaded(no);
    try {
      this.checkSigner(main, prepared);
      this.checkIntent(main, intent, true);
      const beside = this.besideOf(main, intent.subAccount);
      const places = { main: prepared.account.owner.toLowerCase(), beside: intent.subAccount.toLowerCase() };
      const into = intent.direction === 'into_sub_account';
      const asked = intent.moveKey.trim();
      const before = this.store.ownMoveAsked(no, asked);
      if (before) return this.movedAlready(no, { before, prepared, intent, digest });
      return this.changeBoth([no, beside.no], (mainTx, besideTx) => {
        const [from, to] = into ? [mainTx, besideTx] : [besideTx, mainTx];
        this.checkSpares({ main: mainTx.state, beside: besideTx.state }, intent);
        const leaves = atLeastZero(this.leavesOf(from.state, this.riskNow(from.state)));
        if (compare(intent.amount, leaves) > 0)
          this.refuse(
            'insufficient_balance',
            `${formatAmount(leaves)} ${ASSET} can leave the ${into ? 'main account' : 'account beside it'}`,
          );
        moveOwn(from, to, {
          nonce,
          asked,
          asset: ASSET,
          amount: intent.amount,
          places: into ? { from: places.main, to: places.beside } : { from: places.beside, to: places.main },
        });
        for (const tx of [mainTx, besideTx]) tx.state.used = true;
        const outcome = { definite: true, accepted: true, venueRef: nonce, order: null, asOf: this.clock() } as const;
        mainTx.action = { nonce, digest, outcome };
        return outcome;
      });
    } catch (error) {
      if (!(error instanceof VenueRefusalError)) throw error;
      const refused = this.refused(error.refusal);
      return this.change(no, (tx) => {
        tx.action = { nonce, digest, outcome: refused };
        return refused;
      });
    }
  }

  /** The same wish signed again, as after an answer that was lost: it is told what became of the first one, and nothing moves. */
  private movedAlready(
    no: number,
    {
      before,
      prepared,
      intent,
      digest,
    }: {
      readonly before: UserVenueOwnMove;
      readonly prepared: PreparedVenueAction;
      readonly intent: SubAccountTransferIntent;
      readonly digest: string;
    },
  ): VenueSubmitOutcome {
    const same =
      before.amount === intent.amount &&
      before.place === intent.subAccount.toLowerCase() &&
      (before.direction === 'out') === (intent.direction === 'into_sub_account');
    if (!same) this.refuse('venue_rejected', 'this move was already made with other terms: a new one has a key of its own');
    const venueRef = before.moveId.slice(OWN_MOVE.length);
    return this.change(no, (tx) => {
      const outcome = { definite: true, accepted: true, venueRef, order: null, asOf: this.clock() } as const;
      tx.action = { nonce: prepared.nonce, digest, outcome };
      return outcome;
    });
  }

  /** The markets whose live book and price this action is judged by: those it is about, and those the account stands in. A cancel needs none. */
  private pricesFor(account: UserVenueAccount, intent: VenueIntent): ReadonlySet<string> {
    const about =
      intent.kind === 'place_orders'
        ? (Array.isArray(intent.orders) ? intent.orders : []).map((order) => order?.symbol)
        : intent.kind === 'place_order' || intent.kind === 'replace_order' || intent.kind === 'move_trigger'
          ? [intent.symbol]
          : intent.kind === 'update_isolated_margin' || intent.kind === 'update_leverage' || intent.kind === 'withdraw'
            ? []
            : intent.kind === 'borrow' || intent.kind === 'repay'
              ? // What stands behind the loan already counts too, also when some of it is to come free.
                [...(intent.kind === 'borrow' ? [intent.behind.asset] : []), ...(this.of(account).loan?.pledged.keys() ?? [])]
                  .filter(isOwnable)
                  .map(coinSymbol)
              : null;
    if (intent.kind === 'sub_account_transfer') {
      const main = this.of(account);
      return new Set([main, this.besideOf(main, intent.subAccount)].flatMap((state) => [...state.positions.keys()]));
    }
    if (about === null) return new Set();
    const known = about.filter((symbol) => typeof symbol === 'string' && this.traded.has(tradedAs(symbol)));
    return new Set([...known, ...this.of(account).positions.keys()]);
  }

  private refused(refusal: VenueRefusal): VenueLegOutcome {
    return { definite: true, accepted: false, refusal, asOf: this.clock() };
  }

  private accepted(order: UserVenueOrder | null, legs?: readonly VenueLegOutcome[]): VenueLegOutcome {
    return { definite: true, accepted: true, venueRef: order?.venueOrderId ?? null, order, ...(legs ? { legs } : {}), asOf: this.clock() };
  }

  /** One part of a bundle: refused on its own, and nothing of it stays. */
  private leg(tx: AccountChange, work: () => UserVenueOrder): VenueLegOutcome {
    try {
      return this.accepted(tx.attempt(work));
    } catch (error) {
      if (error instanceof VenueRefusalError) return this.refused(error.refusal);
      throw error;
    }
  }

  /** Inside the signed action's rollback boundary. No fill can stand without its stop,
   * even if it fired between the scheduler's last read and this piece arriving. */
  private spreadPiece(
    tx: AccountChange,
    entry: PlaceUserOrderIntent,
    guard: NonNullable<PlaceUserOrderIntent['practiceSpreadStop']>,
  ): UserVenueOrder {
    const { symbol, side } = entry;
    const { mark } = this.openFor(this.market(symbol));
    const held = tx.state.positions.get(symbol)?.size ?? ZERO;
    const closing = side === 'buy' ? 'sell' : 'buy';
    const stopId = venueClientOrderId(this.venue.id, guard.key);
    const current = tx.state.orders.get(stopId)?.order;
    if (
      coinOf(symbol) !== null ||
      entry.type !== 'market' ||
      entry.reduceOnly ||
      entry.trigger ||
      guard.total < entry.amount ||
      (side === 'buy' ? guard.trigger >= mark || guard.price > guard.trigger : guard.trigger <= mark || guard.price < guard.trigger)
    )
      return this.refuse('venue_rejected', 'The spread stop would fire now or cannot cover this piece.');
    if (guard.first) {
      if (held !== ZERO || [...tx.state.orders.values()].some((o) => o.order.symbol === symbol) || this.known(tx, stopId))
        return this.refuse('venue_rejected', 'A protected spread needs a market with no open position or orders.');
    } else if (
      !current ||
      current.symbol !== symbol ||
      current.side !== closing ||
      !current.reduceOnly ||
      current.trigger?.role !== 'stop_loss' ||
      current.trigger.state !== 'waiting' ||
      current.trigger.price !== guard.trigger ||
      current.price !== guard.price ||
      current.remaining !== guard.total ||
      (side === 'buy' ? held <= ZERO : held >= ZERO) ||
      abs(held) + entry.amount > guard.total
    ) {
      return this.refuse('venue_rejected', 'The spread stop has fired, changed or can no longer cover this piece.');
    }
    const order = this.placeOrderDirect(tx, entry).order;
    if (guard.first) {
      if (order.filled === ZERO) return this.refuse('venue_rejected', 'No first fill to protect.');
      this.placeOrderDirect(tx, {
        kind: 'place_order',
        symbol,
        side: closing,
        type: 'market',
        timeInForce: 'IOC',
        amount: guard.total,
        price: guard.price,
        reduceOnly: true,
        trigger: { price: guard.trigger, source: 'mark', role: 'stop_loss' },
        clientOrderKey: guard.key,
        builderFee: entry.builderFee,
      });
    }
    return order;
  }

  private singleOrder(tx: AccountChange, intent: PlaceUserOrderIntent): UserVenueOrder {
    const { symbol, practiceSpreadSinceMs: since } = intent;
    const held = tx.state.positions.get(symbol);
    const before = held?.size ?? ZERO;
    const previous = held?.beforePieces ?? [];
    if (since !== undefined) {
      if (!Number.isSafeInteger(since) || since <= (tx.state.spreadClosedThrough?.get(symbol) ?? -1))
        return this.refuse('venue_rejected', 'That trade has closed. Its spread has ended.');
      const order = intent.practiceSpreadStop
        ? this.spreadPiece(tx, intent, intent.practiceSpreadStop)
        : this.placeOrderDirect(tx, intent).order;
      const after = tx.state.positions.get(symbol);
      if (after && order.filled > ZERO && before !== ZERO && before > ZERO === after.size > ZERO && abs(after.size) > abs(before))
        after.beforePieces = [...previous, abs(before)];
      return order;
    }
    if (intent.practiceSpreadStop) return this.spreadPiece(tx, intent, intent.practiceSpreadStop);
    if (intent.practiceCloseSpread === true && intent.reduceOnly && intent.type === 'market' && !intent.trigger && !intent.closesEntryKey) {
      // Only an explicitly signed whole close may include intervening spread fills.
      // The original price limit and reduce-only cap still apply. No second order.
      const amount = previous.includes(intent.amount) ? abs(before) : intent.amount;
      const order = this.placeOrderDirect(tx, { ...intent, amount }).order;
      (tx.state.spreadClosedThrough ??= new Map()).set(symbol, tx.now.getTime());
      return order;
    }
    return this.placeOrderDirect(tx, intent).order;
  }

  private act(tx: AccountChange, intent: VenueIntent, nonce: string): VenueSubmitOutcome {
    this.checkIntent(tx.state, intent, true);
    if (!SETS_ONLY.has(intent.kind)) tx.state.used = true;
    const seen = (order: UserVenueOrder): UserVenueOrder => this.shown(order, this.holdsIn(tx.state));
    switch (intent.kind) {
      case 'place_order':
        return this.accepted(seen(this.singleOrder(tx, intent)));
      case 'place_orders': {
        // An entry that is refused leaves its stop and target nothing to belong to: the whole is refused.
        const group = entryWithExitsOf(intent.orders);
        const reducing = group && intent.protectEachFill ? this.closable(tx.state, group.entry) : ZERO;
        const entry = group ? this.placeOrderDirect(tx, group.entry).order : null;
        const resting = entry?.venueClientOrderId && intent.protectEachFill ? tx.state.orders.get(entry.venueClientOrderId) : null;
        if (resting) {
          resting.protectEachFill = true;
          if (reducing !== ZERO) resting.closed = min(reducing, resting.order.filled);
          // With no service orders behind these exits, take all of them or roll the entry back too.
          const exits = intent.orders.slice(1).map((o) => this.placeOrderDirect(tx, o).order);
          if (resting.order.filled !== ZERO) this.coverFill(tx, resting);
          const legs = exits.map((exit) => {
            const latest = exit.venueClientOrderId ? this.known(tx, exit.venueClientOrderId) : null;
            return this.accepted(latest?.order ?? exit);
          });
          return this.accepted(null, [this.accepted(resting.order), ...legs]);
        }
        const legs = (group?.exits ?? intent.orders).map((o) => this.leg(tx, () => this.placeOrderDirect(tx, o).order));
        return this.accepted(null, [...(entry ? [this.accepted(entry)] : []), ...legs]);
      }
      case 'cancel_order':
        return this.accepted(this.cancelNamed(tx, intent.symbol, venueClientOrderId(this.venue.id, intent.clientOrderKey)));
      case 'cancel_orders':
        return this.accepted(
          null,
          intent.orders.map((o) => this.leg(tx, () => this.cancelNamed(tx, o.symbol, o.venueClientOrderId.toLowerCase()))),
        );
      case 'replace_order': {
        const old = this.resting(tx, intent.symbol, intent.venueClientOrderId.toLowerCase());
        if (old.order.trigger) this.refuse('not_offered', triggerChangeRule(old.order.trigger.role));
        this.cancel(tx, old, null);
        const placed = seen(this.placeOrderDirect(tx, intent.order).order);
        return this.accepted(placed, [this.accepted(old.order), this.accepted(placed)]);
      }
      case 'move_trigger':
        return this.accepted(this.moveTrigger(tx, intent));
      case 'schedule_cancel':
        tx.state.cancelsAt = this.cancelTimeOf(intent.time);
        tx.dirty = true;
        return this.accepted(null);
      case 'update_leverage':
        this.setLeverage(tx, intent);
        return this.accepted(null);
      case 'update_isolated_margin':
        this.changeMargin(tx, intent, nonce);
        return this.accepted(null);
      case 'withdraw': {
        const { amount, destination } = intent;
        // Only the served practice venue has customer withdrawals. Independent exchange simulations
        // keep their raw margin and settlement rules, including historical replays.
        if (this.protectsWithdrawals) {
          const room = this.roomToWithdraw(tx.state, amount);
          if (!room?.allowed)
            this.refuse(
              'insufficient_balance',
              room?.most == null
                ? 'How much can leave trading is not known.'
                : `Up to ${formatAmount(room.most)} USDC can leave trading safely.${room.why ? ` ${room.why}` : ''}`,
            );
        }
        takeOut(tx, { asset: ASSET, amount, destination, nonce });
        const leaves = this.leavesOf(tx.state, this.riskNow(tx.state));
        if (leaves < ZERO)
          this.refuse('insufficient_balance', `${formatAmount(atLeastZero(add(leaves, amount)))} ${ASSET} of your money can leave`);
        return { definite: true, accepted: true, venueRef: nonce, order: null, asOf: this.clock() };
      }
      case 'borrow':
      case 'repay':
        return this.loanMove(tx, intent, nonce);
      case 'create_sub_account': {
        const main = tx.state.no;
        const id = keccak256(toHex(`${this.venue.id}\u0000${this.store.epoch}\u0000${main}\u0000${nonce}`)).slice(0, 42);
        const no = this.store.nextNo();
        // Our fee was allowed for the person's trades, wherever they stand. Trading keys and limits are the new account's own.
        const opened = { ...newAccount(no, `${BESIDE}${id}`, tx.now), builderApprovals: new Map(tx.state.builderApprovals) };
        tx.opens = { state: opened, sub: { id, no, main, name: intent.name.trim() } };
        tx.dirty = true;
        return { definite: true, accepted: true, venueRef: id, order: null, asOf: this.clock() };
      }
      case 'approve_builder_fee':
        tx.state.builderApprovals.set(intent.builder.toLowerCase(), intent.maxFeeBps);
        tx.dirty = true;
        return this.accepted(null);
      case 'set_referrer':
        tx.state.referredBy = { address: keccak256(toHex(`${this.venue.id}\u0000${intent.code}`)).slice(0, 42), code: intent.code };
        tx.dirty = true;
        return this.accepted(null);
      case 'approve_agent': {
        const address = intent.agentAddress.toLowerCase();
        this.checkRemoval(tx.state.no);
        for (const a of tx.state.agents.values()) {
          if (a.name === intent.agentName) this.removals.set(tx.state.no, tx.now.getTime() + REMOVAL_MS);
          if (a.name === intent.agentName || (a.validUntil !== null && a.validUntil <= tx.now)) this.retire(tx, a.address);
        }
        tx.state.agents.set(address, { address, name: intent.agentName, validUntil: intent.validUntil });
        tx.dirty = true;
        return this.accepted(null);
      }
      case 'revoke_agent': {
        const address = intent.agentAddress.toLowerCase();
        this.checkRemoval(tx.state.no);
        if (!tx.state.agents.has(address)) this.refuse('venue_rejected', 'this trading session is not open on your account');
        this.retire(tx, address);
        this.removals.set(tx.state.no, tx.now.getTime() + REMOVAL_MS);
        return this.accepted(null);
      }
      default:
        return this.refuse('not_offered', `${intent.kind} is not offered here`);
    }
  }

  /** The same wish signed again, as after an answer that was lost, is told what became of the first one. */
  private loanMove(tx: AccountChange, intent: BorrowIntent | RepayIntent, nonce: string): VenueSubmitOutcome {
    const { asset, amount } = intent;
    const asked = intent.moveKey.trim();
    const done = (venueRef: string) => ({ definite: true, accepted: true, venueRef, order: null, asOf: this.clock() }) as const;
    const before = this.store.ownMoveAsked(tx.state.no, asked);
    if (before) {
      const isSame =
        intent.kind === 'borrow'
          ? before.direction === 'in' && before.amount === amount
          : before.direction === 'out' && before.amount <= amount;
      if (before.with !== 'loan' || !isSame)
        this.refuse('venue_rejected', 'this was already done with other terms: a new one has a key of its own');
      return done(before.moveId.slice(OWN_MOVE.length));
    }
    // Pressed on another device too, or in another tab, before this one could show it.
    if (intent.changes !== undefined && intent.changes !== this.store.loanChanges(tx.state.no))
      this.refuse('venue_rejected', 'your loan changed after you looked at it: look at it again first');
    if (intent.kind === 'repay') {
      if (!tx.state.loan || tx.state.loan.owed === ZERO) this.refuse('venue_rejected', 'nothing is owed here');
      const paid = payBack(tx, { asset, amount, nonce, asked }, this.loanPrice);
      const leaves = this.leavesOf(tx.state, this.riskNow(tx.state));
      if (leaves < ZERO)
        this.refuse(
          'insufficient_balance',
          `${formatAmount(atLeastZero(add(leaves, paid)))} ${ASSET} of your money is free to pay it back with`,
        );
      return done(nonce);
    }
    const coin = intent.behind.asset;
    if (rateAt(this.loanRate, tx.now.getTime()) === null)
      this.refuse('feed_stale', 'What a loan costs now is not known, so nothing is lent.');
    const [needs, more] = [toPledge(tx.state.loan, { amount, coin }, this.loanPrice), intent.behind.amount];
    if (needs === null) return this.refuse('feed_stale', `The live price of ${coin} is not known right now, so nothing is lent.`);
    const free = freeCoin(tx.state, coin);
    const wanted = compare(needs, more) > 0 ? needs : more;
    if (compare(wanted, free) > 0)
      this.refuse(
        'insufficient_balance',
        `${formatAmount(wanted)} ${coin} would have to stand behind it, and ${formatAmount(atLeastZero(free))} is free`,
      );
    if (wanted !== more)
      this.refuse(
        'venue_rejected',
        `the price moved: it takes ${formatAmount(needs)} ${coin} now, and you agreed to ${formatAmount(more)}`,
      );
    lend(tx, { asset, amount, coin, more, nonce, asked });
    return done(nonce);
  }

  /** Null: nothing is lent here, and nothing is owed. */
  async loan(account: UserVenueAccount): Promise<AsOf<UserVenueLoan>> {
    const s = this.mainOf(account);
    if (!this.options.lends && !s.loan) this.refuse('not_offered', 'nothing is lent here yet');
    const yearly = this.options.lends ? rateAt(this.loanRate, this.clock().getTime()) : null;
    return this.about(
      s,
      loanView(s.loan, {
        asset: ASSET,
        yearly,
        changes: this.store.loanChanges(s.no),
        free: (coin) => atLeastZero(freeCoin(s, coin)),
        priceOf: this.loanPrice,
      }),
    );
  }

  private readonly removals = new Map<number, number>();

  private checkRemoval(no: number): void {
    if (this.clock().getTime() < (this.removals.get(no) ?? 0)) this.refuse('agent_removal_pending', 'User has pending agent removal');
    this.removals.delete(no);
  }

  private retire(tx: AccountChange, address: string): void {
    tx.state.agents.delete(address);
    tx.state.retiredAgents.add(address);
    tx.dirty = true;
  }

  private resting(tx: AccountChange, symbol: string, cloid: string): PlacedOrder {
    const live = tx.state.orders.get(cloid);
    if (live && live.order.symbol === symbol) return live;
    const gone = this.known(tx, cloid);
    if (!gone || gone.order.symbol !== symbol) return this.refuse('unknown_order', 'there is no such order on your account');
    return this.refuse('order_final', `the order is already ${gone.order.status}`);
  }

  private cancelNamed(tx: AccountChange, symbol: string, cloid: string): UserVenueOrder {
    const o = this.resting(tx, symbol, cloid);
    this.cancel(tx, o, null);
    return o.order;
  }

  private moveTrigger(tx: AccountChange, intent: Extract<VenueIntent, { kind: 'move_trigger' }>): UserVenueOrder {
    const { mark } = this.openFor(this.market(intent.symbol));
    const o = this.resting(tx, intent.symbol, intent.venueClientOrderId.toLowerCase());
    const { trigger } = o.order;
    if (!trigger || trigger.state !== 'waiting')
      return this.refuse('order_final', `this ${waitingName(o.order, trigger ?? { role: 'stop_loss' })} has already gone off`);
    if (trigger.trail) this.refuse('not_offered', 'a stop that follows the price is moved by the exchange: place another one in its stead');
    const moved = { ...trigger, price: intent.triggerPrice };
    const entry = o.parent?.live ? tx.state.orders.get(o.parent.cloid) : undefined;
    const now = entry && (o.order.waitsForEntry || crossesTrigger(o.order.side, moved, entry.order.price)) ? entry.order.price : mark;
    if (crossesTrigger(o.order.side, moved, now))
      this.refuse('venue_rejected', `this ${waitingName(o.order, trigger)} would go off at once: the price is ${formatAmount(now)}`);
    const baseHistory =
      o.triggerHistory && o.triggerHistory.length > 0
        ? o.triggerHistory
        : [{ atMs: o.placedAt.getTime(), triggerPrice: trigger.price, price: o.order.price }];
    o.triggerHistory = [...baseHistory, { atMs: tx.now.getTime(), triggerPrice: intent.triggerPrice, price: intent.price }];
    tx.update(o, { trigger: moved, price: intent.price });
    return o.order;
  }

  private setLeverage(tx: AccountChange, intent: Extract<VenueIntent, { kind: 'update_leverage' }>): { m: Market; x: number } {
    const { m, x } = this.checkLeverage(intent.symbol, intent.leverageBps, intent.marginMode);
    const s = tx.state;
    const before = settingOf(s, m);
    const p = this.counted(s).positions.get(m.symbol);
    if (p && before.mode !== intent.marginMode)
      this.refuse('venue_rejected', 'cross and isolated margin are changed while no position is open in this market');
    if (p) {
      const { mark } = this.openFor(m);
      const needed = div(mul(abs(p.size), mark, 'ceil'), times(x), 'ceil');
      // External: Hyperliquid moves no money for this. "Isolated position does not have sufficient margin available to decrease leverage.
      // To decrease leverage, add margin to the position." (its test network, 25 Dec 2026).
      if (before.mode === 'isolated' && x < before.x && compare(needed, add(p.margin, sub(mul(p.size, mark), p.cost))) > 0)
        this.refuse('venue_rejected', `this position's own margin is too small for ${x}x: add margin to it first`);
    }
    s.settings.set(m.symbol, { x, mode: intent.marginMode });
    tx.dirty = true;
    if (x < before.x && this.risk(s).free < ZERO)
      this.refuse('insufficient_balance', `${x}x needs more margin than the money you have free`);
    return { m, x };
  }

  private changeMargin(tx: AccountChange, intent: Extract<VenueIntent, { kind: 'update_isolated_margin' }>, nonce: string): void {
    this.openFor(this.market(intent.symbol));
    if (toMoney(intent.amount) !== intent.amount) this.refuse('venue_rejected', 'a margin change has at most 6 decimal places');
    const s = tx.state;
    const now = this.isolatedOf(s, intent.symbol);
    if (intent.direction === 'add' && compare(intent.amount, now.free) > 0)
      this.refuse('insufficient_balance', `you have ${formatAmount(now.free)} ${ASSET} of practice money free`);
    if (intent.direction === 'remove' && compare(intent.amount, now.removable) > 0)
      this.refuse('venue_rejected', `at most ${formatAmount(now.removable)} ${ASSET} can be taken out of this position's margin`);
    const p = s.positions.get(intent.symbol);
    if (!p) return this.refuse('venue_rejected', `no isolated position is open on ${intent.symbol}`);
    const signed = intent.direction === 'add' ? intent.amount : -intent.amount;
    s.cash = sub(s.cash, signed);
    p.margin = add(p.margin, signed);
    tx.marginChanges.push({ nonce, symbol: intent.symbol, direction: intent.direction, amount: intent.amount, appliedAt: tx.now });
    tx.dirty = true;
  }

  // The account

  /** What each resting order keeps aside, in its own `lockedAsset`: dollars, or the coin a sale is about. */
  private holdsIn(s: AccountState): ReadonlyMap<string, Amount> {
    return new Map([...holdsOf(s, this.marketOf), ...coinHoldsOf(s)]);
  }

  private shown(order: UserVenueOrder, holds: ReadonlyMap<string, Amount>): UserVenueOrder {
    return { ...order, locked: holds.get(String(order.venueClientOrderId ?? order.venueOrderId)) ?? ZERO };
  }

  async balances(account: UserVenueAccount): Promise<AsOf<readonly UserVenueBalance[]>> {
    const s = this.of(account);
    const total = moneyIn(s);
    const now = s.positions.size === 0 && s.owed.length === 0 ? null : this.risk(s);
    const inOrders = now?.held ?? [...holdsOf(s, this.marketOf).values()].reduce(add, ZERO);
    const free = min(atLeastZero(now ? this.leavesOf(s, now) : sub(total, inOrders)), atLeastZero(total));
    const locked = sub(total, free);
    const ordered = min(inOrders, atLeastZero(locked));
    const lockedBy = { inOrders: ordered, margin: sub(locked, ordered), staked: ZERO };
    const positions = (now?.positions ?? [])
      .map((p) => this.viewOf(p))
      .map(({ symbol, side, margin }) => ({ symbol, side, margin: atLeastZero(margin) }))
      .sort((a, b) => a.symbol.localeCompare(b.symbol));
    const marginFor = positions.length > 0 && locked > ZERO ? { amount: lockedBy.margin, positions } : undefined;
    // Said wherever something could be borrowed, also when it is nothing: then nobody has to ask whether a debt was left out.
    const owed = s.loan?.owed ?? (this.options.lends ? ZERO : null);
    const coins = [...s.coins]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([asset, total]): UserVenueBalance => {
        const free = freeCoin(s, asset);
        return { asset, free, locked: sub(total, free), total };
      });
    return this.priced(s, [
      { asset: ASSET, free, locked, total, lockedBy, ...(marginFor ? { marginFor } : {}), ...(owed === null ? {} : { owed }) },
      ...coins,
    ]);
  }

  /** Here every figure is our own, so what is free is always known. */
  async accountSummary(account: UserVenueAccount): Promise<AsOf<UserVenueAccountSummary & { readonly free: Amount }>> {
    const s = this.of(account);
    const r = this.risk(s);
    const isolated = r.positions.filter((p) => p.mode === 'isolated');
    const maintenance = isolated.reduce((sum, p) => add(sum, p.maintenance), r.crossMaintenance);
    const free = atLeastZero(r.free);
    const raw = toMoney(atLeastZero(this.leavesOf(s, r)));
    const beside = account.subAccount !== null;
    // Of an account beside the main one all may go home as long as nothing is open there.
    const customer = this.protectsWithdrawals && (!beside || s.positions.size + s.orders.size > 0);
    // The largest venue amount remains exact when it is safe down to the last millionth.
    // Omit an unread amount rather than suggesting there is nothing to withdraw.
    const room = customer && (this.paysOn || beside) ? this.roomToWithdraw(s, raw, beside ? ZERO : undefined) : null;
    const withdrawable = customer && !room?.allowed ? room?.most : raw;
    const strategies = beside ? null : this.strategiesOf(s);
    return this.priced(s, {
      asset: ASSET,
      equity: r.equity,
      ...(strategies && { strategies }),
      hasPlacedOrder: this.store.hasPlacedOrder(s.owner),
      free,
      // The fee comes out of what arrives. Money of an account beside the main one can go home also where nothing is paid out.
      ...((this.paysOn || beside) && withdrawable != null ? { withdrawable } : {}),
      ...(room?.by && room.by.length > 0 ? { heldBack: room.by } : {}),
      usedMargin: isolated.reduce((sum, p) => add(sum, atLeastZero(p.position.margin)), r.crossInitial),
      maintenanceMargin: maintenance,
      marginRatio: compare(r.equity, ZERO) > 0 ? { known: true, value: div(maintenance, r.equity, 'ceil') } : { known: false },
      crossAvailable: { known: true, value: sub(r.crossValue, r.crossMaintenance) },
    });
  }

  async accountMode(account: UserVenueAccount): Promise<AsOf<UserVenueAccountMode>> {
    return this.about(this.of(account), { mode: 'unified', spot: null, perps: null, actions: null });
  }

  async positionMode(account: UserVenueAccount, symbol: string): Promise<AsOf<VenuePositionMode>> {
    const s = this.of(account);
    this.market(symbol);
    return this.about(s, 'one_way');
  }

  async accountHistory(account: UserVenueAccount, range: UserVenueHistoryRange): Promise<AsOf<UserVenueAccountHistory>> {
    const s = this.of(account);
    const now = this.clock();
    const span = Object.hasOwn(RANGE_MS, range) ? RANGE_MS[range] : RANGE_MS.day;
    const since = Math.max(0, now.getTime() - span);
    // The last point before the range is where it starts, or the range would miss what the first trade in it cost.
    const kept = this.store.line(s.no, since, HISTORY_POINTS).map((p) => (p.at.getTime() < since ? { ...p, at: new Date(since) } : p));
    const live = this.riskIn(s);
    const ends = live ? [...kept, { at: now, value: ownOf(s, live.equity), pnl: madeOf(s, live.equity) }] : kept;
    const line = (of: (p: (typeof ends)[number]) => Amount): readonly UserVenueHistoryPoint[] =>
      ends.map((p) => ({ at: p.at, value: of(p) }));
    const first = ends[0]?.pnl ?? ZERO;
    return this.priced(s, {
      range,
      asset: ASSET,
      accountValue: { known: true, value: line((p) => p.value) },
      pnl: { known: true, value: line((p) => sub(p.pnl, first)) },
    });
  }

  private viewOf(p: PositionRisk): UserVenuePosition {
    return {
      symbol: p.symbol,
      side: p.position.size > ZERO ? 'long' : 'short',
      size: abs(p.position.size),
      entryPrice: entryPriceOf(p.position, this.market(p.symbol).tick),
      markPrice: p.mark,
      unrealisedPnl: p.unrealised,
      marginMode: p.mode,
      margin: p.mode === 'isolated' ? p.position.margin : p.initial,
      leverageBps: p.x * BPS_PER_X,
      liquidationPrice: p.liquidation,
      maintenanceMargin: { known: true, value: p.maintenance },
    };
  }

  async positions(account: UserVenueAccount, opts?: { readonly fresh?: boolean }): ReturnType<UserVenue['positions']> {
    const s = this.of(account);
    const read =
      s.positions.size === 0
        ? this.about(s, [])
        : this.priced(
            s,
            this.risk(s)
              .positions.map((p) => this.viewOf(p))
              .sort((a, b) => a.symbol.localeCompare(b.symbol)),
          );
    return opts?.fresh ? { ...read, practiceRevision: this.store.revision(s.no) } : read;
  }

  async openOrders(account: UserVenueAccount): Promise<AsOf<readonly UserVenueOrder[]>> {
    const s = this.of(account);
    const holds = this.holdsIn(s);
    return this.about(
      s,
      [...s.orders.values()].sort((a, b) => a.seq - b.seq).map((o) => this.shown(o.order, holds)),
    );
  }

  async orderByClientId(account: UserVenueAccount, cloid: string): Promise<AsOf<UserVenueOrder | null>> {
    const s = this.of(account);
    const id = String(cloid).toLowerCase();
    const live = s.orders.get(id);
    if (live) return this.about(s, this.shown(live.order, this.holdsIn(s)));
    return this.about(s, this.store.order(s.no, id)?.order ?? null);
  }

  async orderHistory(account: UserVenueAccount): Promise<AsOf<readonly UserVenueOrderRecord[]>> {
    const s = this.of(account);
    const holds = this.holdsIn(s);
    const read = () => this.store.orderHistory(s.no, ORDERS_KEPT_IN_HISTORY).map((r) => ({ ...r, order: this.shown(r.order, holds) }));
    return this.about(s, this.store.orderLists.list(s.no, [...holds].join(), read));
  }

  /** The name of these books, for whoever keeps figures beside them. */
  get epoch(): string {
    return this.store.epoch;
  }
  /** The account at an address. An exchange gives the ones beside a main account an address of their own, and there nobody says whose they are. */
  accountAt(address: string): UserVenueAccount {
    const id = address.toLowerCase();
    const main = this.store.mainOf(id);
    return main === null
      ? { venueId: this.venue.id, owner: id, subAccount: null }
      : { venueId: this.venue.id, owner: this.ownerOf(main), subAccount: id };
  }

  /** The orders whole, as they are written down: for whoever follows one to its end in another exchange's words (`hyperliquid-face.ts`). */
  placed(account: UserVenueAccount): {
    readonly byClientId: (cloid: string) => PlacedOrder | null;
    readonly waiting: () => readonly PlacedOrder[];
    readonly newest: (most: number) => readonly PlacedOrder[];
  } {
    const { no, orders } = this.of(account);
    return {
      byClientId: (cloid) => this.store.order(no, cloid.toLowerCase()),
      waiting: () => [...orders.values()].filter(isLive).sort((a, b) => b.placedAt.getTime() - a.placedAt.getTime()),
      newest: (most) => this.store.newestOrders(no, most),
    };
  }

  now(): Date {
    return this.clock();
  }

  async fills(account: UserVenueAccount, since: Date, past = false): Promise<AsOf<readonly UserVenueFill[]>> {
    const { no } = this.of(account);
    const before = past ? this.store.pastFills(no, since.getTime()) : [];
    const own = this.store.fills(no, since.getTime());
    return this.about({ no }, this.joinFills(before, own));
  }

  async fundingPayments(account: UserVenueAccount, since: Date, past = false): Promise<AsOf<readonly UserVenueFundingPayment[]>> {
    const { no, owed } = this.of(account);
    // The read is current, but the ledger is complete only up to the first unpaid hour.
    let complete: Date | undefined;
    for (const { hour } of owed) {
      if (hour >= since.getTime() && (!complete || hour < complete.getTime())) complete = new Date(hour);
    }
    const before = past ? this.store.pastFundings(no, since.getTime()) : [];
    const own = this.store.fundings(no, since.getTime());
    return this.about({ no }, this.joinFundings(before, own), complete);
  }

  async liquidations(account: UserVenueAccount, since: Date): Promise<AsOf<readonly UserVenueLiquidation[]>> {
    const s = this.of(account);
    return this.about(s, this.store.liquidations(s.no, since.getTime()));
  }

  async liquidationStatus(account: UserVenueAccount, symbol: string): Promise<AsOf<UserVenueLiquidationStatus>> {
    const { no } = this.of(account);
    this.market(symbol);
    const last = this.store.liquidations(no, 0).findLast((l) => l.symbol === symbol);
    return this.about(
      { no },
      {
        symbol,
        state: last?.state ?? 'none',
        liquidationId: last?.liquidationId ?? null,
        priceRule: PRICE_RULE,
        feeRule: FEE_RULE,
      },
    );
  }

  async leverage(account: UserVenueAccount, symbol: string): Promise<AsOf<UserVenueLeverage | null>> {
    const s = this.of(account);
    const { x, mode } = settingOf(s, this.market(symbol));
    return this.about(s, { symbol, leverageBps: x * BPS_PER_X, marginMode: mode });
  }

  async leverageChange(
    ...[account, symbol, leverageBps, marginMode]: Parameters<NonNullable<UserVenue['leverageChange']>>
  ): Promise<AsOf<UserVenueLeverageChange>> {
    const s = this.of(account);
    // Try the signed change on a copy. A refusal has no figures to quote.
    const { m, x } = this.setLeverage(new AccountChange(s, this.clock()), { kind: 'update_leverage', symbol, leverageBps, marginMode });
    const p = s.positions.has(symbol) ? this.risk(s).positions.find((each) => each.symbol === symbol) : undefined;
    const marginNow = p ? (p.mode === 'isolated' ? p.position.margin : p.initial) : ZERO;
    const marginAfter = p?.mode === 'cross' ? div(abs(p.value), times(x), 'ceil') : marginNow;
    return this.priced(s, {
      symbol,
      leverageBps,
      marginMode,
      maxLeverageBps: m.maxLeverage * BPS_PER_X,
      positionSize: p ? abs(p.position.size) : ZERO,
      marginNow,
      marginAfter,
      difference: sub(marginAfter, marginNow),
    });
  }

  private isolatedOf(s: AccountState, symbol: string): UserVenueIsolatedMargin {
    this.market(symbol);
    const r = this.risk(s);
    const p = r.positions.find((each) => each.symbol === symbol);
    if (!p || p.mode !== 'isolated') return this.refuse('venue_rejected', `no isolated position is open on ${symbol}`);
    const limits = isolatedMarginLimits(p);
    const sure = this.riskSure(s)?.positions.find((each) => each.symbol === symbol) ?? p;
    return {
      symbol,
      side: p.position.size > ZERO ? 'long' : 'short',
      size: abs(p.position.size),
      margin: p.position.margin,
      ...limits,
      removable: min(limits.removable, isolatedMarginLimits(sure).removable),
      free: atLeastZero(r.free),
      asset: ASSET,
      liquidationPrice: p.liquidation,
      rule: REMOVAL_RULE,
    };
  }

  async isolatedMargin(account: UserVenueAccount, symbol: string): Promise<AsOf<UserVenueIsolatedMargin>> {
    const s = this.of(account);
    return this.priced(s, this.isolatedOf(s, symbol));
  }

  async marginChange(account: UserVenueAccount, nonce: string): Promise<AsOf<UserVenueMarginChange | null>> {
    const s = this.of(account);
    return this.about(s, this.store.marginChange(s.no, nonce));
  }

  async scheduledCancel(account: UserVenueAccount): Promise<AsOf<UserVenueScheduledCancel>> {
    const { no, cancelsAt, lastFired } = this.of(account);
    return this.about({ no }, { cancelsAt, lastFired });
  }

  /** The account's own rates, before a market's terms. */
  private ratesOf(s: AccountState): VenueFeeRates {
    return futuresRates(tierOf(s, this.clock()));
  }

  async feeStatus(account: UserVenueAccount | null): Promise<AsOf<VenueFeeStatus>> {
    const s = account ? this.of(account) : null;
    const volume = s ? volumeOf(s.volume, this.clock()) : ZERO;
    const status: VenueFeeStatus = {
      ratesByTier: true,
      schedule: PRACTICE_FEE_SCHEDULE,
      account: s
        ? {
            tierName: tierAt(volume).name,
            volume: { known: true, value: volume },
            spot: coinRates(tierOf(s, this.clock())),
            perpetual: this.ratesOf(s),
            tierUpdatedAt: null,
          }
        : null,
    };
    return s ? this.about(s, status) : this.asOf(status);
  }

  async referral(account: UserVenueAccount): Promise<AsOf<UserVenueReferral>> {
    const s = this.of(account);
    return this.about(s, { ...REFERRAL_TERMS, referredBy: s.referredBy ?? null });
  }

  async builderFeeApproval(account: UserVenueAccount, builder: string): Promise<AsOf<Amount>> {
    const s = this.of(account);
    return this.about(s, s.builderApprovals.get(builder.toLowerCase()) ?? ZERO);
  }

  async builderTotals(builder: string): Promise<AsOf<MaybeKnown<VenueBuilderTotals>>> {
    const earned = this.store.builderEarned(builder.toLowerCase());
    return this.asOf({ known: true, value: { builder: builder.toLowerCase(), assets: [{ asset: ASSET, earned, unclaimed: earned }] } });
  }

  async builderClaims(): Promise<AsOf<readonly UserVenueBuilderClaim[]>> {
    return this.asOf([]);
  }

  async builderAccountMode(builder: string): Promise<AsOf<VenueBuilderAccountMode>> {
    return this.asOf({
      builder: builder.toLowerCase(),
      mode: { known: true, value: 'standard' },
      required: { known: true, value: 'standard' },
    });
  }

  private agentsOf(s: AccountState): UserVenueAgent[] {
    const now = this.clock();
    return [...s.agents.values()].filter((a) => a.validUntil === null || a.validUntil > now);
  }

  async agents(account: UserVenueAccount): Promise<AsOf<readonly UserVenueAgent[]>> {
    const s = this.of(account);
    return this.about(s, this.agentsOf(s));
  }

  // Dollars in from a wallet on the TEST chain, and out to one

  /** The served exchange always applies this policy. A historical simulator has no bank attached. */
  protected get protectsWithdrawals(): boolean {
    return this.venue.id === PRACTICE_VENUE_ID;
  }

  /**
   * Dollars that go from one of a person's accounts to another stand behind the first one's trades no longer, just like those that are paid out.
   * An account with nothing open is asked nothing: what nobody can read right now never keeps money there that no trade needs.
   */
  private checkSpares(
    { main, beside }: { readonly main: AccountState; readonly beside: AccountState },
    { direction, amount }: SubAccountTransferIntent,
  ): void {
    const into = direction === 'into_sub_account';
    const from = into ? main : beside;
    if (!this.protectsWithdrawals || (!from.positions.size && !from.orders.size)) return;
    const room = this.roomToWithdraw(from, amount, ZERO);
    if (room?.allowed) return;
    if (room?.most == null)
      this.refuse(
        'insufficient_balance',
        `How much ${into ? 'your open trades' : 'the trades on this account'} can spare is not known right now.${room?.why ? ` ${room.why}` : ''}${into ? '' : ' Close them first, or ask again in a moment.'}`,
      );
    this.refuse(
      'insufficient_balance',
      `${into ? 'Your open trades' : 'The trades on this account'} can spare up to ${formatAmount(room.most)} ${ASSET}.${room.why ? ` ${room.why}` : ''}${into ? '' : ' For the rest, close what is open there first.'}`,
    );
  }

  private roomToWithdraw(state: AccountState, out: Amount, fee = WITHDRAWAL_FEE) {
    try {
      const risk = this.riskNow(state);
      const now = this.clock();
      const rates = futuresRates(tierOf(state, now));
      const subAccountsInUse = this.store.subAccounts(state.no).filter(({ no }) => {
        const sub = this.loaded(no);
        return sub.booked !== ZERO || sub.positions.size || sub.orders.size || sub.coins.size;
      }).length;
      return withdrawalRoom(
        {
          now: now.getTime(),
          state,
          positions: risk.positions.map((p) => this.viewOf(p)),
          equity: risk.equity,
          free: toMoney(atLeastZero(this.leavesOf(state, risk))),
          idle: atLeastZero(risk.free),
          subAccountsInUse,
          market: (symbol) => this.market(symbol),
          fee: (m) => {
            const rate = marketFeeRates(rates, m.feeTerms).takerFeeBps;
            return rate.known ? rate.value : null;
          },
        },
        { out, fee },
      );
    } catch {
      return null;
    }
  }

  async practiceWithdrawal(account: UserVenueAccount, amount: Amount) {
    const state = this.mainOf(account);
    return this.about(state, this.paysOn ? this.roomToWithdraw(state, amount) : null);
  }

  async withdrawalTerms(asset: string): Promise<AsOf<UserVenueWithdrawalTerms>> {
    if (!this.paysOn || asset !== ASSET) this.refuse('not_offered', this.paysOn ? `only ${ASSET} leaves the practice account` : NO_CHAIN);
    return this.asOf({
      asset,
      fee: { known: true, value: ZERO },
      networkFee: { known: true, value: WITHDRAWAL_FEE },
      arrivalSeconds: WITHDRAWAL_ARRIVAL_SECONDS,
      arrivesOn: this.paysOn,
    });
  }

  async withdrawal(account: UserVenueAccount, nonce: string): Promise<AsOf<UserVenueWithdrawal | null>> {
    const s = this.of(account);
    return this.about(s, this.store.withdrawalBy(s.owner, nonce));
  }

  async deposits(account: UserVenueAccount): Promise<AsOf<readonly UserVenueDeposit[]>> {
    const s = this.of(account);
    return this.about(s, this.store.chainDeposits(s.no));
  }

  async arrivals(account: UserVenueAccount, past = false): Promise<AsOf<readonly UserVenueArrival[]>> {
    const { no } = this.of(account);
    const before = past ? this.store.pastMoves(no).flatMap((one) => (one.is === 'arrival' ? [one.row] : [])) : [];
    return this.about({ no }, [...before, ...this.store.arrivals(no)]);
  }

  async departures(account: UserVenueAccount, past = false): Promise<AsOf<readonly UserVenueDeparture[]>> {
    const { no } = this.of(account);
    const before = past ? this.store.pastMoves(no).flatMap((one) => (one.is === 'departure' ? [one.row] : [])) : [];
    const list = this.store.withdrawals(no).filter((w) => w.status !== 'failed');
    return this.about({ no }, [
      ...before,
      ...list.map((one) => ({
        departureId: `withdrawal:${one.nonce}`,
        kind: 'withdrawal' as const,
        asset: one.asset,
        // what arrives, and beside it what leaving cost: together they are what was asked for
        amount: arrivesOf(one),
        accountFee: sub(one.amount, arrivesOf(one)),
        destination: one.destination,
        leftAt: one.requestedAt,
        nonce: one.nonce,
      })),
    ]);
  }

  /**
   * Dollars the chain shows at the exchange's address. The same transfer is credited once, whatever happens in between, and to the account it was
   * confirmed for, wherever that is by now. One that names none is for the account that stands there.
   */
  credit(account: UserVenueAccount, paid: Parameters<ChainAccounts['credit']>[1]): boolean {
    const { no, owner } = this.of(account);
    if (this.store.arrived(owner, paid.ref)) return false;
    const to = this.runNamed(account, paid.run);
    if (to === no) this.change(no, (tx) => payIn(tx, paid));
    else this.changeAside(to, no, (tx) => payIn(tx, paid));
    return true;
  }

  readonly namedRuns = {
    asks: (ref: string): boolean => this.store.chainDeposit(ref)?.status !== 'credited',
    has: (account: UserVenueAccount, run: string): boolean => this.store.isOf(Number(run), this.of(account).owner),
  };

  private runNamed(account: UserVenueAccount, run: string | undefined): number {
    const { no, owner } = this.of(account);
    if (run === undefined) return no;
    if (!this.store.isOf(Number(run), owner)) throw new Error(`practice account ${run} is not one of the wallet that paid`);
    return Number(run);
  }

  trackChainDeposit(account: UserVenueAccount, seen: Omit<UserVenueDeposit, 'seenAt' | 'explorerUrl'>, run?: string): void {
    const no = this.runNamed(account, run);
    const before = this.store.chainDeposit(seen.depositRef);
    if (before?.status === 'credited' || (before?.status === seen.status && before.confirmations >= seen.confirmations)) return;
    this.store.keepChainDeposit(no, { ...seen, seenAt: before?.seenAt ?? this.clock(), explorerUrl: null });
  }

  /** Who reads the chain where dollars come in. From then on no other account takes the place of one that a deposit was sent to. */
  follows(chain: ChainNow): void {
    this.chain = chain;
  }

  /**
   * Asked right before another account takes the place of this person's, with nothing to wait for in between. The chain names the wallet and not the
   * account, so whatever was sent until now has to reach the one that stands there first. When this ends, what is in a block is on it. True: more is sent.
   */
  private async comingTo(owner: string): Promise<boolean> {
    if (!this.chain) return false;
    let late: NodeJS.Timeout | undefined;
    const patience = new Promise<never>((_, refuse) => {
      late = setTimeout(() => refuse(new Error(`no answer within ${CHAIN_PATIENCE_MS} ms`)), CHAIN_PATIENCE_MS);
    });
    try {
      return await Promise.race([this.chain.comingFrom(owner), patience]);
    } catch (error) {
      this.options.warn?.(`an account was not changed, the chain was not read: ${error instanceof Error ? error.message : String(error)}`);
      return this.refuse('venue_down', 'Nobody can say right now whether a deposit is on its way, so the account stays as it is.');
    } finally {
      clearTimeout(late);
    }
  }

  /** A deposit that takes days, as one over a slow bridge does. It is on its way until `due`, and in no balance before that. */
  expectDeposit(owner: string, { ref, amount, due }: { readonly ref: string; readonly amount: Amount; readonly due: Date }): void {
    const { no } = this.of({ venueId: this.venue.id, owner, subAccount: null });
    if (this.store.chainDeposit(ref)) return;
    const seen = { depositRef: ref, txHash: keccak256(toHex(ref)), asset: ASSET, amount, confirmations: 1, required: 2, reason: null };
    this.store.keepChainDeposit(no, { ...seen, status: 'confirming', seenAt: this.clock(), explorerUrl: null }, due.getTime());
  }

  private creditDue(now: number): void {
    for (const { no, deposit } of this.store.depositsDue(now)) {
      const { asset, amount, depositRef, required } = deposit;
      this.credit({ venueId: this.venue.id, owner: this.ownerOf(no), subAccount: null }, { asset, amount, ref: depositRef });
      this.store.keepChainDeposit(no, { ...deposit, status: 'credited', confirmations: required });
    }
  }

  pendingWithdrawals(): ReturnType<ChainAccounts['pendingWithdrawals']> {
    return this.store.pendingWithdrawals().map(({ no, withdrawal }) => ({
      account: { venueId: this.venue.id, owner: this.ownerOf(no), subAccount: null },
      nonce: withdrawal.nonce,
      withdrawal,
      arrives: arrivesOf(withdrawal),
      submittedAt: withdrawal.requestedAt,
    }));
  }

  settleWithdrawal(account: UserVenueAccount, nonce: string, end: WithdrawalEnd): boolean {
    const { no } = this.of(account);
    const now = this.store.withdrawal(no, nonce);
    if (now?.status !== 'pending') return false;
    this.change(no, (tx) => settle(tx, now, end));
    return true;
  }

  // A public account of the real exchange, as play money

  private standing(owner: string): Standing {
    const { no, used, loan } = this.accountOf(owner);
    const copy = this.store.copyOf<KeptCopy>(no);
    return {
      no,
      traded: used || this.store.hasPast(no),
      moving: this.store.moving(no) || lands(this.store.landing(no), this.clock().getTime()),
      owes: loan !== undefined && loan.owed > ZERO,
      copy: copy && { ...toldOf(copy.body), past: this.pastTold(no, copy.body.address !== null) },
      before: copy?.before ?? null,
    };
  }

  /** `readable`: its address is still here, so what is missing can be read. */
  private pastTold(no: number, readable: boolean): AccountCopyPast | null {
    const kept = this.store.pastOf(no);
    if (kept) {
      const { olderTo, ...told } = kept;
      return { ...told, older: olderTo !== null && readable && this.pasts !== null && this.pasts.olderComes(no) };
    }
    if (!readable) return null;
    return { state: this.pasts?.notHere(no) ?? 'missing', trades: 0, tradesFrom: null, fundingFrom: null, left: 0, older: false };
  }

  /** What happened there before is read while they look at it. Whose a borrowed book is stays unread. */
  private async beginPast(no: number, source: CopySource, record: Promise<RealRecord>): Promise<void> {
    const { address, shown, real } = source;
    if (!shown || !this.pasts) return;
    const positions = real.lists.reduce((sum, list) => sum + list.positions.length, 0);
    await this.pasts.begin({ address, at: new Date(real.atMs), positions }, record, () => {
      const tx = this.successor(no);
      const now = this.writeCopy(tx, source) && this.riskIn(tx.state);
      return now && madeOf(tx.state, now.equity);
    });
  }

  /** The name here of an order from there. */
  private copiedOrder(no: number, id: string): string {
    return venueClientOrderId(this.venue.id, `copy:${this.store.epoch}-${no}:${id}`);
  }

  private writeCopy(tx: AccountChange, source: CopySource): AccountFound | null {
    const { epoch } = this.store;
    const cloidOf = (id: string) => this.copiedOrder(tx.state.no, id);
    return writeCopy(tx, source, { epoch, cloidOf, marketOf: (symbol) => this.traded.get(symbol), markOf: this.markOf });
  }

  private takeCopy({ no, traded, before }: Standing, source: CopySource, reading: string): void {
    const tx = this.successor(no);
    const found = this.writeCopy(tx, source);
    // A copy nobody touched is not what a person wants back.
    if (!found) return;
    const openResult = this.riskIn(tx.state)?.positions.reduce((sum, p) => add(sum, p.unrealised), ZERO);
    const made = { reading, copiedAt: tx.now, ...(openResult === undefined ? {} : { openResult }) };
    this.succeed(no, tx, { before: traded ? no : (before ?? no), body: keptOf(found, source, made) });
    this.pasts?.wake();
  }

  private copying(): AccountCopies {
    return this.copies ?? this.refuse('not_offered', 'no public account can be copied here');
  }

  async accountCopy(account: UserVenueAccount): Promise<AsOf<UserVenueAccountCopy>> {
    return this.asOf(this.copying().view(this.mainOf(account).owner));
  }

  async readForCopy(account: UserVenueAccount, from: AccountCopyFrom): Promise<AsOf<UserVenueAccountCopy>> {
    return this.asOf(this.copying().read(this.mainOf(account).owner, from));
  }

  async visitorReading(visitor: string, from: AccountCopyFrom | null): Promise<AsOf<AccountReading | null>> {
    const copies = this.copying();
    return this.asOf(from === null ? copies.readingFor(visitor) : copies.readFor(visitor, from));
  }

  async visitorBefore(visitor: string, reading: string): Promise<AsOf<AccountBefore | null>> {
    return this.asOf(this.copying().beforeFor(visitor, reading));
  }

  async visitorTrades(visitor: string, ask: AccountTradesAsk): Promise<AsOf<AccountTrades | null>> {
    return this.asOf((this.realTrades ?? this.refuse('not_offered', 'no public account is read here')).tell(visitor, ask));
  }

  async accountBefore(account: UserVenueAccount, reading: string): Promise<AsOf<AccountBefore | null>> {
    return this.asOf(this.copying().before(this.mainOf(account).owner, reading));
  }

  async borrowedBooks(): Promise<AsOf<readonly BorrowedBook[]>> {
    return this.asOf(this.books?.list() ?? this.refuse('not_offered', 'no public account can be copied here'));
  }

  async copyAccount(account: UserVenueAccount, wanted: AccountCopyWanted): Promise<AsOf<UserVenueAccountCopy>> {
    const { owner } = this.mainOf(account);
    await this.withBooks(this.copying().marketsRead(owner));
    const coming = await this.comingTo(owner);
    this.nothingBeside(this.mainOf(account).no);
    return this.asOf(this.copying().copy(owner, wanted, coming));
  }

  async undoCopy(account: UserVenueAccount, undo: AccountCopyUndo): Promise<AsOf<UserVenueAccountCopy>> {
    const { no, owner } = this.mainOf(account);
    const before = this.store.copyOf<KeptCopy>(no)?.before ?? null;
    if (before !== null) await this.withBooks(marketsIn(this.store.aside(before)));
    const coming = await this.comingTo(owner);
    this.nothingBeside(this.mainOf(account).no);
    return this.asOf(this.copying().undo(owner, undo, coming));
  }

  async forgetCopied(account: UserVenueAccount, forget: AccountCopyForget): Promise<AsOf<UserVenueAccountCopy>> {
    return this.asOf(this.copying().forget(this.mainOf(account).owner, forget));
  }

  // A fresh start, and the accounts from before

  private runSeen(no: number): RunSeen {
    const state = this.isLoaded(no) ? this.loaded(no) : this.store.aside(no);
    return {
      state,
      traded: state.used || this.store.hasPast(no),
      moving: this.store.moving(no),
      landing: this.store.landing(no),
      openBeside: this.isLoaded(no) && this.openBeside(no),
      before: this.store.copyOf(no)?.before ?? null,
    };
  }

  /** Null: everything of theirs stands on the main account. */
  private strategiesOf(main: AccountState): WithStrategies | null {
    const seen = (state: AccountState): AccountsTogether => {
      const worth = this.riskIn(state)?.equity ?? null;
      return { worth, made: worth === null ? null : madeOf(state, worth), open: state.positions.size };
    };
    const beside = this.store
      .subAccounts(main.no)
      .map(({ no }) => seen(this.isLoaded(no) ? this.loaded(no) : this.store.aside(no)))
      .filter(({ worth, made, open }) => worth !== ZERO || made !== ZERO || open > 0);
    if (beside.length === 0) return null;
    const plus = (a: Amount | null, b: Amount | null) => (a === null || b === null ? null : add(a, b));
    const together = (all: readonly AccountsTogether[]): AccountsTogether =>
      all.reduce((sum, one) => ({ worth: plus(sum.worth, one.worth), made: plus(sum.made, one.made), open: sum.open + one.open }), {
        worth: ZERO,
        made: ZERO,
        open: 0,
      });
    return { accounts: beside.filter(({ worth }) => worth !== ZERO).length, ...together(beside), whole: together([seen(main), ...beside]) };
  }

  private runTold({ state, before }: RunSeen): PracticeRun {
    const worth = this.riskIn(state)?.equity ?? null;
    return {
      run: String(state.no),
      startedAt: state.createdAt,
      start: before === null ? state.granted : null,
      added: this.store.grants(state.no).added,
      worth,
      made: worth === null ? null : madeOf(state, worth),
      coins: [...state.coins].sort(([a], [b]) => a.localeCompare(b)).map(([coin, size]) => ({ coin, size })),
      open: state.positions.size,
      strategies: this.strategiesOf(state),
    };
  }

  /** Everything that was prepared until now was meant for the account that goes. What is prepared from now on is for the next one. */
  private turns(no: number): number {
    this.copies?.forgetReading(this.ownerOf(no));
    this.lastNonce = Math.max(this.clock().getTime(), this.lastNonce);
    return this.lastNonce;
  }

  async practiceEarnings(
    account: UserVenueAccount,
    { since, until, asset }: { since: Date; until: Date; asset: string },
  ): Promise<AsOf<Amount>> {
    const main = this.mainOf(account);
    if (asset !== ASSET || !(since < until)) this.refuse('not_offered', 'choose a trading period in dollars');
    let complete: Date | undefined;
    let net = ZERO;
    const accounts = this.store.accountsOf(main.owner);
    if (!accounts.includes(main.no)) this.refuse('not_offered', 'the trading history is still being read');
    // Synchronous snapshot. Only locally booked fills and funding, never the copied account's past or money moved between accounts.
    for (const no of accounts) {
      for (const { hour } of this.store.aside(no).owed) {
        if (hour >= since.getTime() && (!complete || hour < complete.getTime())) complete = new Date(hour);
      }
      const fills = this.store.fills(no, 0);
      const copy = this.store.copyOf<KeptCopy>(no)?.body;
      net = add(
        net,
        bookedNet(fills, this.store.fundings(no, since.getTime()), {
          quoteOf: new Map(fills.map((f) => [f.symbol, ASSET])),
          asset,
          from: since,
          until,
          copy,
        }),
      );
    }
    return this.about(main, net, complete);
  }

  async practiceRuns(account: UserVenueAccount): Promise<AsOf<UserVenuePracticeRuns>> {
    return this.asOf(this.runs.view(this.mainOf(account).owner));
  }

  async startRun(account: UserVenueAccount, wanted: PracticeRunStart): Promise<AsOf<UserVenuePracticeRuns>> {
    const { owner } = this.mainOf(account);
    const coming = await this.comingTo(owner);
    return this.asOf(this.runs.start(owner, wanted, coming));
  }

  async addToRun(account: UserVenueAccount, wanted: PracticeRunAdd): Promise<AsOf<UserVenuePracticeRuns>> {
    return this.asOf(this.runs.add(this.mainOf(account).owner, wanted));
  }

  async bringRunBack(account: UserVenueAccount, wanted: PracticeRunBack): Promise<AsOf<UserVenuePracticeRuns>> {
    const { owner } = this.mainOf(account);
    const to = this.store.keptRuns(owner).find(({ no }) => String(no) === wanted.run);
    // A stop on it must be able to go off from the first moment on.
    if (to) await this.withBooks(marketsIn(this.store.aside(to.no)));
    const coming = await this.comingTo(owner);
    return this.asOf(this.runs.back(owner, wanted, coming));
  }

  // Isolated ten-minute twin-future replay

  /** Of an account that we lend: the same search and the same sum that a visitor gets, one at a time, so that a place stays free for whoever waits. */
  private async savedIn(address: string): Promise<Weighed | null> {
    const looked = await this.replays.fromAddress(this.lending, { address });
    if (!looked.ok) return null;
    const closed = await this.replays.run(this.lending, {
      scenarioId: looked.scenario.id,
      decisionB: { kind: 'close_all' },
      decisionA: null,
    });
    if (!closed || closed.changed.refused !== null) return null;
    const { change } = closed.baseline,
      its = closed.traderChangeBeforeFunding;
    // A fee or a fill is less than a hundredth of it. More than that, and the account traded in the middle.
    return { saves: closed.difference, heldOn: its !== undefined && abs(sub(its, change)) * 100n <= abs(change) };
  }

  async replayScenarios(): Promise<AsOf<readonly ReplayScenarioSummary[]>> {
    return this.asOf(this.replays.list());
  }

  async replayScenario(scope: string, scenarioId: string): Promise<AsOf<ReplayScenarioPublic | null>> {
    return this.asOf(this.replays.get(scope, scenarioId));
  }

  async replayFromAddress(scope: string, from: ReplayFrom): Promise<AsOf<ReplayAddressResult>> {
    return this.asOf(await this.replays.fromAddress(scope, from, requestCaller() ?? undefined));
  }

  async replayLookup(scope: string, req: ReplayLookupRequest): Promise<AsOf<ReplayLookupState | null>> {
    return this.asOf(this.replays.lookup(scope, req));
  }

  async replayOwnAccount(scope: string, account: UserVenueAccount, req: ReplayOwnLookupRequest): Promise<AsOf<ReplayLookupState | null>> {
    const s = this.of(account);
    if (req.kind !== 'start') return this.asOf(this.replays.lookup(scope, req));
    const copy = this.store.copyOf<KeptCopy>(s.no);
    const trade = req.trade;
    const no = s.no;
    const localFills = this.store.fills(no, 0);
    if (copy !== null && copy.body.address !== null) {
      if (!trade) {
        return this.asOf(this.replays.lookup(scope, { kind: 'start', from: { address: copy.body.address } }));
      }
      const copiedAtMs = copy.body.copiedAt.getTime();
      const hasLocalFill = localFills.some(
        (f) => f.symbol === trade.symbol && f.filledAt.getTime() >= trade.openedAt && f.filledAt.getTime() <= trade.closedAt + 60_000,
      );
      if (trade.closedAt <= copiedAtMs && !hasLocalFill) {
        return this.asOf(this.replays.lookupAddressTrade(scope, copy.body.address, trade));
      }
    }
    const nowMs = this.clock().getTime();
    const positions = new Map([...s.positions.entries()].map(([symbol, p]) => [symbol, { size: p.size, cost: p.cost, margin: p.margin }]));
    const settings = new Map([...s.settings.entries()].map(([symbol, cfg]) => [symbol, { x: cfg.x, mode: cfg.mode }]));
    const liqFillIds = new Set(this.store.liquidations(no, 0).flatMap((l) => l.parts.map((p) => p.partId)));
    const points = this.store
      .line(no, nowMs - CANDLE_REACH_MS, 1_500)
      .map((pt) => ({ atMs: pt.at.getTime(), value: pt.value, pnl: pt.pnl }));
    return this.asOf(
      this.replays.lookupPractice(
        scope,
        {
          accountStartMs: copy ? copy.body.copiedAt.getTime() : s.createdAt.getTime(),
          isCopy: copy !== null,
          fills: localFills,
          orders: this.store.allOrders(no),
          liqFillIds,
          positions,
          settings,
          volume14d: volumeOf(s.volume, new Date(nowMs)),
          ...(req.fees ? { platformFees: req.fees } : {}),
          points,
          bookedBefore: (beforeMs) => this.store.bookedBefore(no, beforeMs),
          ownMarginBefore: (symbol, beforeMs) => this.store.ownMarginBefore(no, symbol, beforeMs),
        },
        trade,
      ),
    );
  }

  async replayRun(scope: string, request: ReplayRunRequest): Promise<AsOf<ReplayRunResult | null>> {
    return this.asOf(await this.replays.run(scope, request));
  }

  // What practice money never does

  /** What went to and from an account beside it. There is no vault here, so of those there are only the ones from before a copy. */
  async ownMoves(account: UserVenueAccount, past = false): Promise<AsOf<readonly UserVenueOwnMove[]>> {
    const { no } = this.of(account);
    const before = past ? this.store.pastMoves(no).flatMap((one) => (one.is === 'own' ? [one.row] : [])) : [];
    const [moves, costs] = [this.store.ownMoves(no), this.store.loanCosts(no, ASSET)];
    const all = costs.length === 0 ? moves : [...moves, ...costs].sort((a, b) => a.movedAt.getTime() - b.movedAt.getTime());
    return this.about({ no }, [...before, ...all]);
  }

  async subAccounts(account: UserVenueAccount): Promise<AsOf<readonly UserVenueSubAccount[]>> {
    const main = this.mainOf(account);
    return this.about(
      main,
      this.store.subAccounts(main.no).map(({ id, name }) => ({ subAccount: id, name })),
    );
  }

  async subAccountOpening(account: UserVenueAccount): Promise<AsOf<UserVenueSubAccountOpening>> {
    return this.about(this.mainOf(account), { volumeRule: null });
  }

  async transfer(account: UserVenueAccount, nonce: string): Promise<AsOf<UserVenueTransfer | null>> {
    const main = this.mainOf(account);
    // one that was signed again answers with the move that the first one made
    const outcome = this.store.action(main.no, nonce)?.outcome;
    const ref = outcome?.definite && outcome.accepted ? outcome.venueRef : nonce;
    const move = this.store.ownMove(main.no, `${OWN_MOVE}${ref}`);
    if (move?.with !== 'sub_account') return this.about(main, null);
    const { asset, amount, place, movedAt } = move;
    const direction = move.direction === 'out' ? 'into_sub_account' : 'out_of_sub_account';
    return this.about(main, { nonce: ref ?? nonce, subAccount: place, direction, asset, amount, status: 'done', settledAt: movedAt });
  }

  async insuranceFund(): Promise<AsOf<MaybeKnown<UserVenueInsuranceFund>>> {
    return this.asOf({ known: false });
  }

  async adlRules(): Promise<AsOf<UserVenueAdlRules | null>> {
    return this.asOf(null);
  }

  async deleverages(account: UserVenueAccount, _since: Date): Promise<AsOf<readonly UserVenueDeleverage[]>> {
    return this.about(this.of(account), []);
  }
}

/** Keeps one frozen combination for each pair of frozen lists, releasing automatically when either list is replaced. */
function joiner<T>(): (before: readonly T[], own: readonly T[]) => readonly T[] {
  const cache = new WeakMap<readonly T[], WeakMap<readonly T[], readonly T[]>>();
  return (before, own) => {
    if (before.length === 0) return own;
    if (own.length === 0) return before;
    let byOwn = cache.get(before);
    if (!byOwn) {
      byOwn = new WeakMap();
      cache.set(before, byOwn);
    }
    const existing = byOwn.get(own);
    if (existing !== undefined) return existing;
    const combined = Object.freeze([...before, ...own]);
    byOwn.set(own, combined);
    return combined;
  };
}

/** Refused as a whole because the live price was not there. */
function neverPriced(outcome: VenueSubmitOutcome): boolean {
  if (!outcome.definite) return false;
  if (!outcome.accepted) return outcome.refusal.code === 'feed_stale';
  return outcome.legs !== undefined && outcome.legs.length > 0 && outcome.legs.every(neverPriced);
}

/** The listing one fee tier sees, with or without a referral's share off it. */
const ratesKey = (tier: ReturnType<typeof tierAt> | null): string => (tier ? `${tier.name}/${tier.taker}` : '');

const futuresRates = ({ maker, taker }: Pick<ReturnType<typeof tierAt>, 'maker' | 'taker'>): VenueFeeRates => ({
  makerFeeBps: { known: true, value: maker },
  takerFeeBps: { known: true, value: taker },
});

function coinRates({ coinMaker, coinTaker }: Pick<ReturnType<typeof tierAt>, 'coinMaker' | 'coinTaker'>): VenueFeeRates {
  return { makerFeeBps: { known: true, value: coinMaker }, takerFeeBps: { known: true, value: coinTaker } };
}

function depthOf(depth: number): number {
  if (!Number.isSafeInteger(depth) || depth < 1) throw new RangeError(`book depth must be a whole number above 0, not ${depth}`);
  return depth;
}
