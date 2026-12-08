import { parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  VenueReadsHeldError,
  VenueRefusalError,
  refuseTestVenueOutsideTest,
  type AsOf,
  type UserVenueAccount,
  type UserVenueDescriptor,
  type VenueRefusalCode,
} from '@intafaced/venue-contracts';
import { WeightBudget, type VenueLane, type VenueWeightBudget } from './budget.js';
import { marginTablesOf, marginTiersOf, type HlMarginTier } from './margin.js';
import { HyperliquidMarketStream, type MarketStreamSocket } from './market-stream.js';
import { HL_TESTNET_API_URL, assertTestnetUrl } from './signing.js';

/**
 * The Hyperliquid testnet adapter's base: its options, its transport to `POST /info`, and the venue's listing. The
 * reads (`reads.ts`) and the signed actions (`venue.ts`) build on it. What each part means is on
 * `HyperliquidTestnetUserVenue` in `venue.ts`.
 */

export const HL_TESTNET_VENUE_ID = 'hyperliquid-testnet';
/**
 * The chain the test network's bridge pays a withdrawal (`withdraw3`) on: Arbitrum Sepolia, where its deposits are made
 * too. A move that forwards what arrived to a pay-in on another chain can't finish, so it is refused before anything is
 * signed (INTAFACED/intafaced#13178).
 */
export const HL_TESTNET_BRIDGE_CHAIN_ID = 421_614;
/** The most orders one `cancel_orders` names on this venue: ours, as Hyperliquid publishes none (see the descriptor). */
export const HL_CANCELS_PER_ACTION = 20;
/** Hyperliquid's own rules on `scheduleCancel` (exchange endpoint, "Schedule cancel (dead man's switch)"). */
export const HL_SCHEDULED_CANCEL = {
  /** "The time must be at least 5 seconds after the current time." */
  minLeadMs: 5_000,
  /** "The max number of triggers per day is 10. This trigger count is reset at 00:00 UTC." */
  firesPerDay: 10,
} as const;

/**
 * The most orders one `place_orders` signs together on this venue, declared as the descriptor's `ordersPerAction`.
 * Hyperliquid's `order` action takes a list of orders, signed once and each answered on its own, with grouping `na`,
 * which links none of them (so a stop or target is never sent beside its entry). It publishes no cap on orders in one
 * action, only their weight (1, plus 1 per 40); this cap is ours: up to 10, which weighs 1.
 */
export const HL_ORDERS_PER_ACTION = 10;

/**
 * The perpetual account's USDC, reported apart from spot USDC: on this venue
 * they are two separate balances, and `UserVenueBalance` has no field for
 * which account a balance sits in (named as an interface gap in the PR).
 * It is also the only asset a withdrawal takes: `withdraw3` draws on the
 * perpetual account, so spot `USDC` is refused `not_offered`.
 */
export const PERP_COLLATERAL_ASSET = 'USDC-PERP';

export const PERP_QUOTE = 'USDC';
export const WITHDRAW_DECIMALS = 6;
export const BPS_PER_X = 10_000;

/** How long the venue's listing is trusted before it is read again. */
const MARKETS_TTL_MS = 5 * 60_000;
/** A symbol or coin we do not know reads the listing again at most this often. */
const MARKETS_MISS_REFRESH_MS = 10_000;
/**
 * How long a shared read's answer is kept (`shareReads`). The venue weighs most info reads at 20 and a few at 2, against
 * 1200 a minute per IP, shared by every process on the machine (its rate-limit docs); the account's fee rates and builder approval change only by its own
 * signed action, which drops every kept answer. Each is well inside a figure's 60-second staleness limit.
 */
const LIGHT_READS = new Set(['l2Book', 'allMids', 'clearinghouseState', 'orderStatus', 'spotClearinghouseState', 'exchangeStatus']);
const SLOW_READS = new Set(['meta', 'spotMeta', 'perpDexs']);
/**
 * An account's order history (`historicalOrders`, 20 a read and more with its orders): what is live on a desk (its open
 * orders, fills and positions) is read apart, and the account's own order or cancel drops it, so it is kept 45 s. Money's
 * activity polls it every few seconds on each open page; kept 15 s, five testers' pages were 140 a minute. Its value and
 * P&L series (`portfolio`) are polled by the desk the same way, and are kept the same way. So is each market's funding
 * (`predictedFundings`), which is paid once an hour: an answer kept from before the hour turned is read again (`info`).
 */
const HISTORY_READS = new Set(['historicalOrders', 'portfolio', 'predictedFundings']);
export const HOUR_MS = 3_600_000;
/**
 * An account's reads that change only by its own signed action of another kind than an order or a cancel: its fee
 * rates (`userFees`, by its volume over days), its builder approval (`maxBuilderFee`), its session keys (`extraAgents`)
 * a market's leverage (`activeAssetData`, of which only `leverage` is read) and its account mode (`userAbstraction`). Kept for minutes; an order or a cancel
 * keeps them (`ORDER_ACTIONS`), an action named in `RARE_CHANGED_BY` drops the ones it changes, and any other signed
 * action of the account drops them all.
 */
const RARE_READS = new Set(['userFees', 'maxBuilderFee', 'extraAgents', 'activeAssetData', 'userAbstraction']);
/**
 * The rare reads each of these actions changes, and no other: a session key changes the agents, a builder approval the
 * approval, a leverage or isolated-margin change the market's leverage, and a move of USDC none of them. A new tester's
 * agent, approval and first move each dropped all five, so six testers starting together re-read them three times over.
 */
const RARE_CHANGED_BY: Readonly<Record<string, readonly string[]>> = {
  approveAgent: ['extraAgents'],
  approveBuilderFee: ['maxBuilderFee'],
  updateLeverage: ['activeAssetData'],
  updateIsolatedMargin: ['activeAssetData'],
  usdClassTransfer: [],
  usdSend: [],
  sendAsset: [],
  spotSend: [],
  withdraw3: [],
};
export const READ_FRESH_MS = { light: 2_000, heavy: 15_000, slow: 30_000, history: 45_000, rare: 300_000, mode: 1_800_000 } as const;
/**
 * An account's mode (`userAbstraction`) changes only by its own signed switch, which drops it (`forgetReads`): kept 30
 * minutes, not 5. The margin-use watch reads 24 accounts a minute; with more than 120 accounts a 5-minute keep never held
 * one, and the mode alone weighed 480 of the box's idle minute.
 */
const MODE_READS = new Set(['userAbstraction']);
/**
 * The exchange actions that change only an account's orders, positions, balances and fills, never its fee rates,
 * approvals, session keys or leverage: after one, only those reads of the account are read again.
 */
const ORDER_ACTIONS: ReadonlySet<string> = new Set([
  'order',
  'cancel',
  'cancelByCloid',
  'modify',
  'batchModify',
  'scheduleCancel',
  'twapOrder',
  'twapCancel',
]);
/**
 * A fill read's start is read from this grid, and the fills before the asked start are left out after: desks
 * and background reads asking from moments a few seconds apart share one read instead of each weighing 20.
 */
export const FILLS_GRID_MS = 3_600_000;
/**
 * How long every read is held back once the venue answers one 429, unless it says longer (Retry-After, capped at a
 * minute). The venue limits the box's one address by weight a minute and, past the limit, lets one request through every
 * 10 s (its rate-limit docs); a read sent inside the hold would only be refused and counted. The read it refused is tried
 * once more when the hold ends; any other read not kept is refused `venue_down` without a send, so open desks polling
 * every few seconds cannot keep the box over the limit.
 */
export const READ_HOLD_MS = 10_000;
const READ_HOLD_MAX_MS = 60_000;
/** A venue answer's text as JSON; `readOnce` has already checked that it parses. */
const parseJson = (text: string): Json => JSON.parse(text);
/**
 * The venue's weight for one request (its rate-limit docs): an info read weighs 2 when light (`LIGHT_READS`) and 20
 * otherwise, plus 1 per 20 items a list read answers (1 per 60 for candles); an exchange action weighs 1 plus 1 per 40
 * orders or cancels it carries.
 */
const PER_ITEM_READS = new Set(['recentTrades', 'historicalOrders', 'userFills', 'userFillsByTime', 'fundingHistory', 'userFunding']);
/** The words a background read refused for its share carries. */
const BACKGROUND_SPENT = "the box's background share of the venue's weight is spent";
const baseWeight = (type: string): number => (LIGHT_READS.has(type) ? 2 : 20);
function readWeight(type: string, answer: Json | undefined): number {
  const base = baseWeight(type);
  const items = Array.isArray(answer) ? answer.length : 0;
  if (type === 'candleSnapshot') return base + Math.floor(items / 60);
  return PER_ITEM_READS.has(type) ? base + Math.floor(items / 20) : base;
}
/**
 * One minute's spend at the venue: requests and weight by request type, the minute named by its start (UTC). A read of
 * one account also names how many different accounts it was read for (`accounts`), so a reader that reads every account
 * shows apart from one that reads a few often.
 */
export interface VenueWeightMinute {
  readonly minute: string;
  readonly weight: number;
  readonly byType: Readonly<Record<string, { readonly requests: number; readonly weight: number; readonly accounts?: number }>>;
  /** Reads the market stream answered that minute, by type, weighing nothing; absent when it answered none. */
  readonly streamed?: Readonly<Record<string, number>>;
  /** The market stream's live subscriptions at the minute's end; absent with no stream. */
  readonly subscriptions?: number;
}
const freshFor = (type: string) =>
  LIGHT_READS.has(type)
    ? READ_FRESH_MS.light
    : MODE_READS.has(type)
      ? READ_FRESH_MS.mode
      : RARE_READS.has(type)
        ? READ_FRESH_MS.rare
        : SLOW_READS.has(type)
          ? READ_FRESH_MS.slow
          : HISTORY_READS.has(type)
            ? READ_FRESH_MS.history
            : READ_FRESH_MS.heavy;
/** The venue's documented cap on one `userFillsByTime` answer ("at most 2000 fills per response"). */
export const FILLS_PAGE_CAP = 2000;
/** The venue's documented cap on one `userFunding` answer (its ranged reads answer at most 500 elements). */
export const FUNDING_PAGE_CAP = 500;

/**
 * Where nonces come from. The venue keeps the 100 highest nonces per signer
 * and refuses a used one, so every party that signs for one signer address
 * must draw from one source. `next` returns a millisecond nonce, strictly
 * greater than any it returned before for that signer, at or near `nowMs`.
 */
export interface HyperliquidNonceSource {
  next(signer: string, nowMs: number): Promise<string> | string;
}

/**
 * The default nonce source: a counter in this process's memory, per signer.
 * It is for ONE process only. Two processes (or two machines) signing for the
 * same wallet must share a source backed by something they both see, or
 * their nonces can collide in the same millisecond.
 */
export class InMemoryNonceSource implements HyperliquidNonceSource {
  private readonly last = new Map<string, number>();
  next(signer: string, nowMs: number): string {
    const key = signer.toLowerCase();
    const nonce = Math.max((this.last.get(key) ?? 0) + 1, nowMs);
    this.last.set(key, nonce);
    return String(nonce);
  }
}

export type FetchLike = (
  input: string,
  init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<{
  readonly ok: boolean;
  readonly status: number;
  /** Read for a 429's Retry-After only; a fake may leave it out. */
  readonly headers?: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export interface HyperliquidTestnetOptions {
  /** Must be the testnet URL; defaults to it. Anything else is refused. */
  readonly baseUrl?: string;
  /** The RAW `process.env.APP_ENV`. A TEST venue is refused unless it is exactly `dev` or `test`. */
  readonly appEnv: string | null | undefined;
  /** The RAW `process.env.INTAFACED_BETA_POSTURE`: `test-networks` beside APP_ENV `staging` also lets a TEST venue run (the beta posture). */
  readonly betaPosture?: string | null;
  readonly fetch?: FetchLike;
  readonly clock?: () => Date;
  /** How long a request may take before it counts as a timeout. */
  readonly timeoutMs?: number;
  /**
   * Where nonces come from. Defaults to an `InMemoryNonceSource` of this
   * instance's own, which is safe for one instance in one process only: pass
   * one shared source to every instance that signs for the same wallet.
   */
  readonly nonceSource?: HyperliquidNonceSource;
  /**
   * The chain the person's wallet is on when it signs a user-signed action (approve agent, withdraw, a transfer): the
   * EIP-712 domain's chain id and the action's `signatureChainId`. A wallet refuses a domain on any other chain, and the
   * venue takes whichever chain the action names. Defaults to the app's chain, `WALLET_CHAIN_ID`.
   */
  readonly walletChainId?: number;
  /**
   * Share reads across callers (the live venue server): every tester's desk is read through this one process, on the
   * machine's one IP, and the venue limits each IP by the weight of its requests a minute. On, an answer is kept for a few
   * seconds by its weight (`READ_FRESH_MS`), one read is in flight per request, a signed action drops what was kept of its own accounts,
   * and a read the venue answers 429 is tried once more. Off (the default), every read goes to the venue.
   */
  readonly shareReads?: boolean;
  /**
   * Whether the read being sent now is a journey's own (`isJourneyRead`, journey-read.ts): with `shareReads`, such a read
   * is sent to the venue, never answered from a kept or streamed answer, so a recording run records the answer it got.
   * Given by the venue server; the browser's wallet reads never mark a read.
   */
  readonly ownRead?: () => boolean;
  /**
   * Take each viewed market's book, trades and candles from one WebSocket to the venue (`HyperliquidMarketStream`,
   * market-stream.ts) instead of REST, which weighs them against the machine's one IP. Only with `shareReads`. `true`
   * opens the platform's own WebSocket to the test network; tests pass their own `connect` and `every`.
   */
  readonly marketStream?:
    | true
    | {
        readonly connect: (url: string) => MarketStreamSocket;
        readonly every?: (ms: number, tick: () => void) => () => void;
        readonly after?: (ms: number, run: () => void) => () => void;
        readonly reconnectMs?: number;
      };
  /**
   * Told once a minute what this instance spent at the venue the minute before (`VenueWeightMinute`), at its first
   * request in the next minute: every request that left for the venue, by type, weighed as the venue weighs it.
   */
  readonly onWeightMinute?: (spent: VenueWeightMinute) => void;
  /**
   * The box's one weight budget for every read that leaves for the venue (`WeightBudget`, budget.ts): a person's read
   * first, a background job's only inside its share, and no one account past its own share. Absent (a browser's own
   * reads, a recording, a test): every read goes, as the venue's own limit allows.
   */
  readonly budget?: VenueWeightBudget;
  /**
   * How long a shared read of these types is kept, past `READ_FRESH_MS` (`shareReads` only). The box keeps an account's
   * fills and funding history as it keeps its order history (`BOX_HISTORY_KEEP_MS`): its readers are jobs and the trade
   * journal, none of which shows a fill within seconds; a person's own desk reads them from their browser.
   */
  readonly keepMs?: Readonly<Record<string, number>>;
  /** Which lane the read being made is in (`VenueLane`), asked at each read. Absent: background, so nothing unmarked takes a person's room. */
  readonly lane?: () => VenueLane;
  /**
   * The HIP-3 perp DEXs whose markets are listed beside the main one: Hyperliquid lists its stock, index and
   * gold perpetuals on DEXs a deployer runs (`xyz`), each read apart (`metaAndAssetCtxs` with `dex`). Named, not every
   * DEX: the test network lists hundreds, most of them empty, and each read weighs 20. Defaults to none.
   */
  readonly perpDexs?: readonly string[];
  /**
   * Where a warning goes: a named perp DEX left out of the listing (not listed by the venue, or its read failed), so the
   * main listing stays up. Defaults to standard error.
   */
  readonly warn?: (message: string) => void;
  /**
   * How long to wait between read-backs of an order the venue answered "success" to cancelling while its record still
   * lists it live (`CANCEL_READ_BACKS`): the venue's reads lag its own cancel by a moment. Defaults to 500 ms; tests pass 0.
   */
  readonly readBackGapMs?: number;
}

/** The chain the customer app holds a wallet on (Base Sepolia, 84532; apps/customer `APP_CHAIN_ID`), which is not INTACHAIN. */
const WALLET_CHAIN_ID = 84532;

export interface HlBookLevel {
  readonly price: Amount;
  readonly size: Amount;
}

export interface HlBook {
  readonly symbol: string;
  readonly bids: readonly HlBookLevel[];
  readonly asks: readonly HlBookLevel[];
}

export interface HlMarket {
  readonly symbol: string;
  readonly kind: 'spot' | 'perpetual';
  /** The venue's asset number: the perp's index, or 10000 + the spot pair's index. */
  readonly asset: number;
  /** The coin name the venue uses in reads (`ETH`, `PURR/USDC`, `@107`). */
  readonly coin: string;
  readonly base: string;
  readonly quote: string;
  readonly szDecimals: number;
  readonly maxLeverage: number | null;
  readonly onlyIsolated: boolean;
  /** A perpetual's margin tiers (`margin.ts`), or null where the listing names none. */
  readonly marginTiers: readonly HlMarginTier[] | null;
  /** The HIP-3 DEX a perp is listed on and that DEX's own name for itself, or null on the main DEX and spot. */
  readonly dex: HlDex | null;
}

/**
 * A HIP-3 DEX as the venue lists it: its name, its own name for itself, and the collateral its deployer set for its
 * markets (`meta` with `dex`: `collateralToken`, a `spotMeta` token index), or null where the listing names no token
 * `spotMeta` lists. Each DEX keeps its own margin, apart from the main account ("each perp dex features independent
 * margining", Hyperliquid's HIP-3 page, read 7 Dec 2026).
 */
export interface HlDex {
  readonly name: string;
  readonly fullName: string;
  readonly collateral: HlToken | null;
}

/** A `spotMeta` token: its name, its `<name>:<tokenId>` as `sendAsset` takes it, and the decimals it moves in. */
export interface HlToken {
  readonly name: string;
  readonly wire: string;
  readonly weiDecimals: number;
}

/** A `spotMeta` token as `readMarkets` reads it; `wire` and `weiDecimals` null where the listing leaves them out. */
type DexTokenRow = { readonly name: string; readonly wire: string | null; readonly weiDecimals: number | null };

export interface MarketIndex {
  readonly bySymbol: Map<string, HlMarket>;
  readonly byCoin: Map<string, HlMarket>;
}

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export function refusal(venueId: string, code: VenueRefusalCode, detail: string): VenueRefusalError {
  return new VenueRefusalError({ venueId, code, detail });
}

export function str(value: Json | undefined, what: string): string {
  if (typeof value !== 'string') throw new Error(`venue answer: ${what} is not a string`);
  return value;
}

/** A money figure from the venue: always a decimal string, never a JSON number. */
export function amt(value: Json | undefined, what: string): Amount {
  return parseAmount(str(value, what));
}

export function int(value: Json | undefined, what: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new Error(`venue answer: ${what} is not a whole number`);
  return value;
}

export function obj(value: Json | undefined, what: string): { [key: string]: Json } {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(`venue answer: ${what} is not an object`);
  return value;
}

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function arr(value: Json | undefined, what: string): Json[] {
  if (!Array.isArray(value)) throw new Error(`venue answer: ${what} is not a list`);
  return value;
}

export abstract class HyperliquidCore {
  readonly venue: UserVenueDescriptor;
  protected readonly baseUrl: string;
  protected readonly fetchImpl: FetchLike;
  protected readonly clock: () => Date;
  protected readonly timeoutMs: number;
  protected readonly readBackGapMs: number;
  protected readonly nonceSource: HyperliquidNonceSource;
  private marketsCache: { index: MarketIndex; loadedAtMs: number } | null = null;
  /** Until when no read is sent: set by a 429 (`READ_HOLD_MS`). */
  private readsHeldUntilMs = 0;
  /** One listing read at a time: concurrent callers share it. */
  private marketsInFlight: Promise<MarketIndex> | null = null;
  private lastMissRefreshMs = Number.NEGATIVE_INFINITY;
  private readonly shareReads: boolean;
  private readonly weightBudget: WeightBudget | null;
  private readonly laneOf: () => VenueLane;
  private readonly keepMs: Readonly<Record<string, number>>;
  private readonly ownRead: () => boolean;
  /** Viewed markets' public reads from one WebSocket (`marketStream`), or null. */
  protected readonly marketStream: HyperliquidMarketStream | null;
  /** The HIP-3 perp DEXs listed beside the main one (`HyperliquidTestnetOptions.perpDexs`). */
  protected readonly perpDexs: readonly string[];
  protected readonly warn: (message: string) => void;
  /** Shared reads (`shareReads`): each answer's text by its request body, and the reads in flight, with the account read. */
  private readonly kept = new Map<string, { text: string; atMs: number; user: string | null; type: string }>();
  private readonly reading = new Map<string, { read: Promise<string>; user: string | null; type: string }>();
  /** Per account, bumped by every signed action for it, so a read of it that began before the action is not kept after. */
  private readonly readsEpoch = new Map<string, { orders: number; rare: Map<string, number> }>();
  private readonly onWeightMinute: ((spent: VenueWeightMinute) => void) | null;
  private weightMinute: {
    startMs: number;
    byType: Map<string, { requests: number; weight: number; users: Set<string> }>;
    streamed: Map<string, number>;
  } | null = null;
  /**
   * Destinations of withdrawals signed and sent through this instance, by
   * nonce. The venue's ledger read does not report one; this is the
   * destination in the signed bytes the venue ran under that nonce.
   */
  protected readonly withdrawalDestinations = new Map<string, string>();
  /**
   * Sub-account moves signed and sent through this instance, by nonce. The venue's ledger entry for one names no nonce,
   * so `transfer` matches it by what was signed under that nonce.
   */
  protected readonly subAccountMoves = new Map<
    string,
    {
      readonly subAccount: string;
      readonly direction: 'into_sub_account' | 'out_of_sub_account';
      readonly asset: string;
      readonly amount: Amount;
    }
  >();
  /** The nonce each `subAccountTransfer` ledger entry was matched to, by the entry's hash: two equal moves never read as one. */
  protected readonly subAccountMoveEntries = new Map<string, string>();
  /**
   * The last firing of each account's scheduled cancel read from the venue's order history, by the address it acts on,
   * with the latest due time it was read for: read again only once a later time has come.
   */
  protected readonly scheduledCancelFirings = new Map<
    string,
    { readonly due: number; readonly lastFired: { readonly firedAt: Date; readonly canceled: number } | null }
  >();
  /** Monotonic book sequence per symbol, shared by `book()` and `watchBook()`. */
  private readonly bookSequences = new Map<string, { lastTimeMs: number; sequence: number; digest: string; dropped: boolean }>();
  /** The wallet's chain: every user-signed action is signed under it (`walletChainId`). */
  readonly chainId: number;

  protected constructor(options: HyperliquidTestnetOptions) {
    this.baseUrl = assertTestnetUrl(options.baseUrl ?? HL_TESTNET_API_URL);
    this.venue = {
      id: HL_TESTNET_VENUE_ID,
      displayName: 'TEST venue (testnet)',
      kind: 'external-dex',
      sequencedDepth: false,
      proofLevel: 'partner-sandbox',
      // b2 change 6: how old this venue's balance and position figures may be before they show as old. Hyperliquid
      // publishes no such limit, so this adapter declares ours: a minute, the same as the TEST venue's.
      figureStaleAfterMs: 60_000,
      // An order, cancel or leverage change is an L1 action whose EIP-712 domain names chain 1337 (signing.ts L1_DOMAIN),
      // which no wallet signs on: it is signed by the trading session's agent key, approved once by the owner's wallet.
      tradesSignedBy: 'session_key',
      // Hyperliquid's "Nonces and API wallets": a master account keeps one unnamed agent and up to three named ones; a fourth
      // name is refused. The trading session's key, the protections, grid and auto top-up keys are each named.
      namedAgentsOnMain: 3,
      // `cancel_orders`: Hyperliquid's `cancelByCloid` names any resting order by its client id, so an order this page
      // or this stack did not place (another browser's, or a run's that was cut short) is still cancelled from the desk.
      // Hyperliquid publishes no cap on cancels in one action, only their weight (1, plus 1 per 40); this adapter declares
      // ours: up to 20, which weighs 1.
      cancelsPerAction: HL_CANCELS_PER_ACTION,
      scheduledCancel: { minLeadMs: HL_SCHEDULED_CANCEL.minLeadMs, firesPerDay: HL_SCHEDULED_CANCEL.firesPerDay },
      ordersPerAction: HL_ORDERS_PER_ACTION,
      replacesCarryBuilderFee: false,
      withdrawalAssets: { [PERP_QUOTE]: PERP_COLLATERAL_ASSET },
      // `subAccountTransfer` moves only the perpetual account's USDC (venue.ts, case `sub_account_transfer`).
      subAccountTransferAssets: { [PERP_QUOTE]: PERP_COLLATERAL_ASSET },
      withdrawalChainId: HL_TESTNET_BRIDGE_CHAIN_ID,
    };
    refuseTestVenueOutsideTest(this.venue, options.appEnv, options.betaPosture);
    this.fetchImpl = options.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.clock = options.clock ?? (() => new Date());
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.readBackGapMs = options.readBackGapMs ?? 500;
    this.nonceSource = options.nonceSource ?? new InMemoryNonceSource();
    const chainId = options.walletChainId ?? WALLET_CHAIN_ID;
    if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new Error(`wallet chain ${String(chainId)} is not a chain id`);
    this.chainId = chainId;
    this.shareReads = options.shareReads === true;
    this.weightBudget = options.budget ? new WeightBudget(options.budget, this.clock) : null;
    this.laneOf = options.lane ?? (() => 'background');
    this.keepMs = options.keepMs ?? {};
    this.ownRead = options.ownRead ?? (() => false);
    const stream = options.marketStream;
    this.marketStream =
      this.shareReads && stream !== undefined
        ? new HyperliquidMarketStream({
            url: `${this.baseUrl.replace(/^https:/, 'wss:')}/ws`,
            clock: this.clock,
            warn: (message) => this.warn(message),
            ...(stream === true
              ? {}
              : {
                  connect: stream.connect,
                  ...(stream.every ? { every: stream.every } : {}),
                  ...(stream.after ? { after: stream.after } : {}),
                  ...(stream.reconnectMs !== undefined ? { reconnectMs: stream.reconnectMs } : {}),
                }),
          })
        : null;
    this.onWeightMinute = options.onWeightMinute ?? null;
    this.perpDexs = [...new Set(options.perpDexs ?? [])];
    this.warn = options.warn ?? ((message) => process.stderr.write(`${message}\n`));
    for (const dex of this.perpDexs) {
      if (!/^[a-z0-9]{1,15}$/.test(dex)) throw new Error(`a perp DEX is named by its lower-case name, as xyz, not ${JSON.stringify(dex)}`);
    }
  }

  /**
   * A read. Any failure to get a readable answer is `venue_down`: nothing was changed by a read. `fresh` goes to the venue
   * past an answer kept for its seconds (a read-back after the venue's record lagged), and keeps what it brings.
   */
  protected async info(body: Record<string, Json>, { fresh = false }: { fresh?: boolean } = {}): Promise<Json> {
    if (!this.shareReads) return parseJson(await this.readOnce(body));
    if (this.ownRead()) return parseJson(await this.readOnce(body, true));
    const streamed = this.marketStream?.answer(body);
    if (streamed !== undefined) {
      this.streamed(String(body.type));
      return parseJson(streamed);
    }
    const key = JSON.stringify(body);
    const user = typeof body.user === 'string' ? body.user.toLowerCase() : null;
    const type = String(body.type);
    const now = this.clock().getTime();
    const kept = this.kept.get(key);
    const paidSince = type === 'predictedFundings' && kept && Math.floor(now / HOUR_MS) !== Math.floor(kept.atMs / HOUR_MS);
    if (!fresh && kept && !paidSince && now - kept.atMs < (this.keepMs[type] ?? freshFor(type))) return parseJson(kept.text);
    let inFlight = fresh ? undefined : this.reading.get(key);
    if (!inFlight) {
      const epoch = this.epochOf(user, type);
      let startedMs = now;
      const send = () => {
        startedMs = this.clock().getTime();
        return this.readOnce(body, true);
      };
      const live = this.marketStream?.untilLive(body) ?? null;
      const onceLive = () => {
        const text = this.marketStream?.answer(body);
        if (text === undefined) return send();
        this.streamed(type);
        return text;
      };
      const read: Promise<string> = (live === null ? send() : live.then(onceLive))
        .then((text) => {
          this.marketStream?.seed(body, text, startedMs);
          if (epoch === this.epochOf(user, type)) this.keep(key, { text, user, type });
          return text;
        })
        .finally(() => {
          if (this.reading.get(key)?.read === read) this.reading.delete(key);
        });
      inFlight = { read, user, type };
      this.reading.set(key, inFlight);
    }
    try {
      return parseJson(await inFlight.read);
    } catch (error) {
      if (this.laneOf() === 'person' && error instanceof VenueRefusalError && error.refusal.detail.includes(BACKGROUND_SPENT)) {
        return parseJson(await this.readOnce(body, true));
      }
      throw error;
    }
  }

  /**
   * A signed action changes what its own accounts read (orders, positions, balances, fees, agents and approvals), not
   * another person's: only reads of `users` kept before it are dropped, and a read of them begun before it is not kept.
   * An order or a cancel (`ORDER_ACTIONS`) changes only the account's orders, positions, balances and fills, so its fee
   * rates, approvals, session keys and leverage (`RARE_READS`) stay kept; an action in `RARE_CHANGED_BY` drops the ones it
   * changes; any other action, or none named, drops them all.
   * Market reads (books, trades, candles, prices) are kept for their few seconds whoever trades.
   */
  protected forgetReads(users: readonly string[], actionType?: string): void {
    const forget = new Set(users.map((u) => u.toLowerCase()));
    const named = actionType !== undefined && Object.hasOwn(RARE_CHANGED_BY, actionType) ? RARE_CHANGED_BY[actionType] : undefined;
    const changed: readonly string[] = actionType !== undefined && ORDER_ACTIONS.has(actionType) ? [] : (named ?? [...RARE_READS]);
    const drops = (type: string) => !RARE_READS.has(type) || changed.includes(type);
    for (const u of forget) {
      const epoch = this.readsEpoch.get(u) ?? { orders: 0, rare: new Map<string, number>() };
      for (const type of changed) epoch.rare.set(type, (epoch.rare.get(type) ?? 0) + 1);
      this.readsEpoch.set(u, { orders: epoch.orders + 1, rare: epoch.rare });
    }
    for (const [k, v] of this.kept) if (v.user !== null && forget.has(v.user) && drops(v.type)) this.kept.delete(k);
    for (const [k, v] of this.reading) if (v.user !== null && forget.has(v.user) && drops(v.type)) this.reading.delete(k);
  }

  private epochOf(user: string | null, type: string): number {
    if (user === null) return 0;
    const epoch = this.readsEpoch.get(user);
    return epoch === undefined ? 0 : RARE_READS.has(type) ? (epoch.rare.get(type) ?? 0) : epoch.orders;
  }

  private keep(key: string, read: { text: string; user: string | null; type: string }): void {
    const now = this.clock().getTime();
    if (this.kept.size >= 2_000)
      for (const [k, v] of this.kept) if (now - v.atMs >= (this.keepMs[v.type] ?? freshFor(v.type))) this.kept.delete(k);
    this.kept.set(key, { ...read, atMs: now });
  }

  /** Counts one request that left for the venue, and tells `onWeightMinute` the last minute's spend once a new one starts. */
  protected spend(type: string, weight: number, user: string | null = null): void {
    const current = this.minuteNow();
    if (current === null) return;
    const row = current.byType.get(type) ?? { requests: 0, weight: 0, users: new Set<string>() };
    row.requests += 1;
    row.weight += weight;
    if (user !== null) row.users.add(user.toLowerCase());
    current.byType.set(type, row);
  }

  /** Closes the market stream's socket, if one is open (`marketStream`). */
  closeMarketStream(): void {
    this.marketStream?.close();
  }

  /** Marks a watched market's book as interrupted so the next snapshot after recovery advances the sequence. */
  protected markBookDropped(symbol: string): void {
    const prev = this.bookSequences.get(symbol);
    if (prev) prev.dropped = true;
  }

  /**
   * Monotonic sequence for one market's `l2Book`, derived from the venue's `time` (epoch ms): strictly rising on every
   * book change or recovery after a drop, unchanged on an identical same-millisecond snapshot, and refused when `time`
   * goes backwards or is not a safe non-negative integer.
   */
  protected nextBookSequence(
    symbol: string,
    timeMs: number,
    digest: string,
  ): { readonly ok: true; readonly sequence: number; readonly changed: boolean } | { readonly ok: false; readonly reason: string } {
    if (!Number.isSafeInteger(timeMs) || timeMs < 0) {
      return { ok: false, reason: `${symbol}: venue book carries no integer time` };
    }
    const prev = this.bookSequences.get(symbol);
    if (!prev) {
      this.bookSequences.set(symbol, { lastTimeMs: timeMs, sequence: timeMs, digest, dropped: false });
      return { ok: true, sequence: timeMs, changed: true };
    }
    if (timeMs < prev.lastTimeMs) {
      return { ok: false, reason: `${symbol}: venue book time went backwards (${timeMs} < ${prev.lastTimeMs})` };
    }
    if (timeMs === prev.lastTimeMs) {
      if (digest === prev.digest && !prev.dropped) {
        return { ok: true, sequence: prev.sequence, changed: false };
      }
      const sequence = prev.sequence + 1;
      this.bookSequences.set(symbol, { lastTimeMs: timeMs, sequence, digest, dropped: false });
      return { ok: true, sequence, changed: true };
    }
    const sequence = Math.max(prev.sequence + 1, timeMs);
    this.bookSequences.set(symbol, { lastTimeMs: timeMs, sequence, digest, dropped: false });
    return { ok: true, sequence, changed: true };
  }

  /** Counts one read the market stream answered, weighing nothing. */
  private streamed(type: string): void {
    const current = this.minuteNow();
    if (current !== null) current.streamed.set(type, (current.streamed.get(type) ?? 0) + 1);
  }

  /** This minute's tally, after telling `onWeightMinute` the last one's once a new minute starts; null when nobody is told. */
  private minuteNow() {
    if (this.onWeightMinute === null) return null;
    const startMs = Math.floor(this.clock().getTime() / 60_000) * 60_000;
    let current = this.weightMinute;
    if (current === null || current.startMs !== startMs) {
      if (current !== null) {
        const byType: Record<string, { requests: number; weight: number; accounts?: number }> = {};
        let total = 0;
        for (const [t, v] of [...current.byType].sort(([, a], [, b]) => b.weight - a.weight)) {
          byType[t] = { requests: v.requests, weight: v.weight, ...(v.users.size > 0 ? { accounts: v.users.size } : {}) };
          total += v.weight;
        }
        this.onWeightMinute({
          minute: new Date(current.startMs).toISOString(),
          weight: total,
          byType,
          ...(current.streamed.size > 0 ? { streamed: Object.fromEntries(current.streamed) } : {}),
          ...(this.marketStream !== null ? { subscriptions: this.marketStream.live } : {}),
        });
      }
      current = { startMs, byType: new Map(), streamed: new Map() };
      this.weightMinute = current;
    }
    return current;
  }

  private async readOnce(body: Record<string, Json>, retry429 = false, held = false): Promise<string> {
    const type = String(body.type);
    const user = typeof body.user === 'string' ? body.user : null;
    let counted: Awaited<ReturnType<WeightBudget['admit']>> | null = null;
    if (this.weightBudget !== null) {
      const lane = this.laneOf();
      counted = await this.weightBudget.admit(lane, user, baseWeight(type));
      if (!counted.ok) {
        const { reason, retryInMs } = counted.refusal;
        const words =
          reason === 'background_share_spent'
            ? BACKGROUND_SPENT
            : reason === 'account_share_spent'
              ? "this account's share of the box's venue weight is spent"
              : "the box's venue weight is spent";
        throw refusal(this.venue.id, 'venue_down', `info ${type} not sent: ${words} for ${Math.ceil(retryInMs / 1000)} s more`);
      }
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      // The read a 429 refused is the one sent when its hold ends (`held`), whatever the clock says by then.
      const heldMs = held ? 0 : this.readsHeldUntilMs - this.clock().getTime();
      if (heldMs > 0) {
        throw new VenueReadsHeldError(
          this.venue.id,
          `info ${String(body.type)} not sent: the venue's rate limit holds reads for ${Math.ceil(heldMs / 1000)} s more`,
          heldMs,
        );
      }
      const res = await this.fetchImpl(`${this.baseUrl}/info`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await res.text();
      let answer: Json | undefined;
      try {
        answer = parseJson(text);
      } catch {
        answer = undefined;
      }
      const weight = readWeight(type, answer);
      this.spend(type, weight, user);
      if (counted?.ok) this.weightBudget?.settle(counted.entry, weight);
      if (res.status === 429) {
        const said = Number(res.headers?.get('retry-after') ?? NaN);
        const holdMs = Number.isFinite(said) && said > 0 ? Math.min(Math.max(said * 1000, READ_HOLD_MS), READ_HOLD_MAX_MS) : READ_HOLD_MS;
        this.readsHeldUntilMs = Math.max(this.readsHeldUntilMs, this.clock().getTime() + holdMs);
        if (retry429) {
          clearTimeout(timer);
          await new Promise((r) => setTimeout(r, holdMs));
          return await this.readOnce(body, false, true);
        }
        throw new VenueReadsHeldError(
          this.venue.id,
          `info ${String(body.type)} answered HTTP 429`,
          this.readsHeldUntilMs - this.clock().getTime(),
        );
      }
      if (!res.ok) throw refusal(this.venue.id, 'venue_down', `info ${String(body.type)} answered HTTP ${res.status}`);
      if (answer === undefined) throw new Error('the answer is not JSON');
      return text;
    } catch (error) {
      if (error instanceof VenueRefusalError) throw error;
      throw refusal(this.venue.id, 'venue_down', `info ${String(body.type)} failed: ${(error as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
  }

  protected asOf<T>(value: T, venueTimeMs?: number): AsOf<T> {
    // `reportedAt` is the venue's own time, or null when it sent none (b2 change 6): never our read time.
    const venueTime = venueTimeMs !== undefined ? new Date(venueTimeMs) : null;
    return { venueId: this.venue.id, value, asOf: venueTime ?? this.clock(), reportedAt: venueTime };
  }

  protected user(account: UserVenueAccount): string {
    return (account.subAccount ?? account.owner).toLowerCase();
  }

  /**
   * The venue's listing. Read again after `MARKETS_TTL_MS`, or sooner when a
   * caller meets a symbol or coin it does not know (`onMiss`), at most once
   * per `MARKETS_MISS_REFRESH_MS`. One read is in flight at a time.
   */
  protected async loadMarkets(onMiss = false): Promise<MarketIndex> {
    const now = this.clock().getTime();
    const cached = this.marketsCache;
    if (cached && !onMiss && now - cached.loadedAtMs < MARKETS_TTL_MS) return cached.index;
    if (cached && onMiss) {
      if (now - this.lastMissRefreshMs < MARKETS_MISS_REFRESH_MS) return cached.index;
      this.lastMissRefreshMs = now;
    }
    if (!this.marketsInFlight) {
      this.marketsInFlight = this.readMarkets()
        .then((index) => {
          this.marketsCache = { index, loadedAtMs: this.clock().getTime() };
          return index;
        })
        .finally(() => {
          this.marketsInFlight = null;
        });
    }
    return this.marketsInFlight;
  }

  protected async marketOfCoin(coin: string): Promise<HlMarket | undefined> {
    return (await this.loadMarkets()).byCoin.get(coin) ?? (await this.loadMarkets(true)).byCoin.get(coin);
  }

  private async readMarkets(): Promise<MarketIndex> {
    const [meta, spotMeta] = await Promise.all([this.info({ type: 'meta' }), this.info({ type: 'spotMeta' })]);
    const list: (HlMarket & { canonical: boolean })[] = [];
    const tables = marginTablesOf(obj(meta, 'meta').marginTables);
    arr(obj(meta, 'meta').universe, 'meta.universe').forEach((entry, index) => {
      const u = obj(entry, 'meta.universe[]');
      if (u.isDelisted === true) return;
      const coin = str(u.name, 'meta name');
      list.push({
        symbol: `${coin}-PERP`,
        kind: 'perpetual',
        asset: index,
        coin,
        base: coin,
        quote: PERP_QUOTE,
        szDecimals: int(u.szDecimals, 'szDecimals'),
        maxLeverage: int(u.maxLeverage, 'maxLeverage'),
        onlyIsolated: u.onlyIsolated === true,
        marginTiers: marginTiersOf(u, tables),
        dex: null,
        canonical: true,
      });
    });
    const spot = obj(spotMeta, 'spotMeta');
    const tokens = new Map<number, { name: string; szDecimals: number; wire: string | null; weiDecimals: number | null }>();
    for (const t of arr(spot.tokens, 'spotMeta.tokens')) {
      const token = obj(t, 'token');
      const name = str(token.name, 'token name');
      tokens.set(int(token.index, 'token index'), {
        name,
        szDecimals: int(token.szDecimals, 'token szDecimals'),
        wire: typeof token.tokenId === 'string' && token.tokenId !== '' ? `${name}:${token.tokenId}` : null,
        weiDecimals: typeof token.weiDecimals === 'number' && Number.isSafeInteger(token.weiDecimals) ? token.weiDecimals : null,
      });
    }
    list.push(...(await this.readDexMarkets(tokens)));
    for (const p of arr(spot.universe, 'spotMeta.universe')) {
      const pair = obj(p, 'spot pair');
      const [b, q] = arr(pair.tokens, 'pair tokens').map((x) => int(x, 'pair token'));
      const base = tokens.get(b!);
      const quote = tokens.get(q!);
      if (!base || !quote) continue;
      list.push({
        symbol: `${base.name}-${quote.name}`,
        kind: 'spot',
        asset: 10_000 + int(pair.index, 'pair index'),
        coin: str(pair.name, 'pair name'),
        base: base.name,
        quote: quote.name,
        szDecimals: base.szDecimals,
        maxLeverage: null,
        onlyIsolated: false,
        marginTiers: null,
        dex: null,
        canonical: pair.isCanonical === true,
      });
    }
    // Two markets never share a symbol. Where display names collide, a perp,
    // then a canonical pair, then the lowest asset number keeps the plain
    // symbol; every other one is named by its own pair index.
    const groups = new Map<string, (typeof list)[number][]>();
    for (const m of list) groups.set(m.symbol, [...(groups.get(m.symbol) ?? []), m]);
    const bySymbol = new Map<string, HlMarket>();
    const byCoin = new Map<string, HlMarket>();
    for (const group of groups.values()) {
      group.sort(
        (x, y) =>
          Number(y.kind === 'perpetual') - Number(x.kind === 'perpetual') || Number(y.canonical) - Number(x.canonical) || x.asset - y.asset,
      );
      group.forEach(({ canonical: _canonical, ...m }, i) => {
        const market: HlMarket = i === 0 ? m : { ...m, symbol: `${m.symbol}@${m.asset - 10_000}` };
        if (bySymbol.has(market.symbol) || byCoin.has(market.coin)) {
          throw new Error(`venue listing: ${market.symbol} (${market.coin}) is not unique`);
        }
        bySymbol.set(market.symbol, market);
        byCoin.set(market.coin, market);
      });
    }
    return { bySymbol, byCoin };
  }

  /**
   * The live markets of each named HIP-3 DEX. `perpDexs` lists the main DEX first (as null), then each HIP-3 DEX
   * by its index; a market's asset number is 100000 + that index × 10000 + its index in the DEX's own listing
   * (Hyperliquid's asset-ids docs). Its coin already carries the DEX (`xyz:TSLA`), and so does its symbol
   * (`xyz:TSLA-PERP`). A market the venue flags delisted, or with no open interest, is not listed: on the venue, a DEX
   * keeps delisted tickers with frozen prices far from the live one. A named DEX the venue doesn't list, or whose read
   * fails, is left out with a warning naming it, so the main listing and every other DEX stay up.
   */
  private async readDexMarkets(tokens: ReadonlyMap<number, DexTokenRow>): Promise<(HlMarket & { canonical: boolean })[]> {
    if (this.perpDexs.length === 0) return [];
    let dexs: Json[];
    try {
      dexs = arr(await this.info({ type: 'perpDexs' }), 'perpDexs');
    } catch (error) {
      this.warn(`venue listing: the perp DEXs ${this.perpDexs.join(', ')} are left out: ${messageOf(error)}`);
      return [];
    }
    const out: (HlMarket & { canonical: boolean })[] = [];
    for (const name of this.perpDexs) {
      const index = dexs.findIndex((d) => d !== null && typeof d === 'object' && !Array.isArray(d) && d.name === name);
      if (index < 1) {
        this.warn(`venue listing: the perp DEX ${name} is left out: it is not listed by perpDexs`);
        continue;
      }
      try {
        out.push(...(await this.readDex({ name, index, dex: obj(dexs[index], 'perpDexs[]'), tokens })));
      } catch (error) {
        this.warn(`venue listing: the perp DEX ${name} is left out: ${messageOf(error)}`);
      }
    }
    return out;
  }

  /** One named DEX's live markets; it throws when its read fails or its answer can't be read, so all of it is left out. */
  private async readDex({
    name,
    index,
    dex,
    tokens,
  }: {
    readonly name: string;
    readonly index: number;
    readonly dex: Record<string, Json>;
    readonly tokens: ReadonlyMap<number, DexTokenRow>;
  }): Promise<(HlMarket & { canonical: boolean })[]> {
    const fullName = typeof dex.fullName === 'string' && dex.fullName !== '' ? dex.fullName : name;
    const both = arr(await this.info({ type: 'metaAndAssetCtxs', dex: name }), `metaAndAssetCtxs ${name}`);
    const ctxs = arr(both[1], `asset contexts ${name}`);
    const out: (HlMarket & { canonical: boolean })[] = [];
    const meta = obj(both[0], `metaAndAssetCtxs ${name} meta`);
    const tables = marginTablesOf(meta.marginTables);
    const token = typeof meta.collateralToken === 'number' ? tokens.get(meta.collateralToken) : undefined;
    const collateral: HlToken | null =
      token && token.wire !== null && token.weiDecimals !== null
        ? { name: token.name, wire: token.wire, weiDecimals: token.weiDecimals }
        : null;
    arr(obj(both[0], `metaAndAssetCtxs ${name} meta`).universe, `${name} universe`).forEach((entry, i) => {
      const u = obj(entry, `${name} universe[]`);
      if (u.isDelisted === true) return;
      const ctx = ctxs[i];
      if (!ctx || amt(obj(ctx, `${name} asset ctx`).openInterest, 'openInterest') === ZERO) return;
      const coin = str(u.name, `${name} universe name`);
      if (!coin.startsWith(`${name}:`)) throw new Error(`venue listing: ${coin} on the perp DEX ${name} does not carry its prefix`);
      out.push({
        symbol: `${coin}-PERP`,
        kind: 'perpetual',
        asset: 100_000 + index * 10_000 + i,
        coin,
        base: coin,
        quote: PERP_QUOTE,
        szDecimals: int(u.szDecimals, 'szDecimals'),
        maxLeverage: int(u.maxLeverage, 'maxLeverage'),
        onlyIsolated: u.onlyIsolated === true,
        marginTiers: marginTiersOf(u, tables),
        dex: { name, fullName, collateral },
        canonical: true,
      });
    });
    return out;
  }

  protected async market(symbol: string): Promise<HlMarket> {
    const m = (await this.loadMarkets()).bySymbol.get(symbol) ?? (await this.loadMarkets(true)).bySymbol.get(symbol);
    if (!m) throw refusal(this.venue.id, 'unknown_market', `${symbol} is not listed on this venue`);
    return m;
  }

  protected async symbolOfCoin(coin: string): Promise<string> {
    return (await this.marketOfCoin(coin))?.symbol ?? coin;
  }

  protected checkAccount(account: UserVenueAccount): void {
    if (account.venueId !== this.venue.id)
      throw refusal(this.venue.id, 'venue_rejected', `account is on ${account.venueId}, not ${this.venue.id}`);
  }
}
