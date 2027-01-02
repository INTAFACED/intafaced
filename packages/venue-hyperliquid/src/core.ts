import { parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  VenueReadsHeldError,
  ACCOUNT_RATE_TERMS,
  VENUE_CANDLE_INTERVALS,
  VenueRefusalError,
  refuseRealVenueOutsideProd,
  refuseTestVenueOutsideTest,
  type AsOf,
  type MaybeKnown,
  type UserVenueAccount,
  type UserVenueDescriptor,
  type UserVenueFeeTerms,
  type VenueRefusalCode,
} from '@intafaced/venue-contracts';
import { AccountFeed, isObj, PUSH_FRESH_MS, type AccountMove } from './account-feed.js';
import { AccountSeats } from './account-seats.js';
import {
  carriesAnOrder,
  WeightBudget,
  type BudgetRefusal,
  type Place,
  type Spent,
  type VenueLane,
  type VenueWeightBudget,
} from './budget.js';
import { deployedMarketTerms, spotPairTerms } from './fee-rates.js';
import { marginTablesOf, marginTiersOf, type HlMarginTier } from './margin.js';
import { GrownLists } from './grown-lists.js';
import { fastWithdrawalChains, FastWithdrawals } from './fast-withdrawal.js';
import type { HyperliquidMarketStream, MarketStreamOptions, MarketStreamSocket } from './market-stream.js';
import { HL_TESTNET, type HlNetwork } from './network.js';
import { HyperliquidNetworkRefusedError } from './signing.js';
import { atMarks } from './reprice.js';
import { afterQuietPress, holdsAny, sparesMoneyOf, type QuietPress } from './own-press.js';
import { CARRIED_READS, laterWhenFull, listOf, MONEY_READS, ORDER_LISTS, OVER_TIME_READS, StandingAnswers } from './standing.js';
import { stopsCover, WaitingOrders } from './waiting-orders.js';
import { amt, arr, int, messageOf, obj, str, type Json } from './wire-json.js';

export { amt, arr, int, messageOf, obj, str, type Json } from './wire-json.js';

export const HL_TESTNET_VENUE_ID = HL_TESTNET.venueId;
export const HL_CANCELS_PER_ACTION = 20;
/** Hyperliquid's own number of an order, or null for any other name. A client id starts with 0x, so the two are never mixed up. */
export function numberOfOrder(name: string): number | null {
  const number = /^[1-9]\d*$/.test(name) ? Number(name) : Number.NaN;
  return Number.isSafeInteger(number) ? number : null;
}
/** External: Hyperliquid's own rules on `scheduleCancel` (exchange endpoint, "Schedule cancel (dead man's switch)"). */
export const HL_SCHEDULED_CANCEL = {
  minLeadMs: 5_000,
  firesPerDay: 10,
} as const;

export const HL_ORDERS_PER_ACTION = 10;

/**
 * External: "Up to 10 sub-accounts can be created after reaching $100,000 in volume" (Hyperliquid's documentation, read 23 Dec 2026).
 * Its test network holds to it too: "Cannot create sub-accounts until enough volume traded. Required: $100000. Traded: $0."
 */
export const HL_SUB_ACCOUNT_VOLUME = '100000';

export const PERP_COLLATERAL_ASSET = 'USDC-PERP';

export const PERP_QUOTE = 'USDC';
export const WITHDRAW_DECIMALS = 6;
/**
 * External: Hyperliquid docs (exchange endpoint, "Initiate a withdrawal request"): "There is a $1 fee for withdrawing" and
 * "withdrawals take approximately 5 minutes to finalize". The fee comes out of what arrives: 10 asked paid 9 (intafaced#15457).
 */
export const WITHDRAWAL_FEE = parseAmount('1');
export const WITHDRAWAL_ARRIVAL_SECONDS = 300;
export const AGENT_EXPIRY_MAX_MS = 180 * 24 * 60 * 60 * 1000;
export const BPS_PER_X = 10_000;

const MARKETS_TTL_MS = 5 * 60_000;
const MARKETS_REFRESH_GRACE_MS = 60_000;
/** Instead of that, where our own full minute had no room to ask for them, which weighs 40: nobody's close waits for it. The list hardly ever changes. */
const MARKETS_NO_ROOM_GRACE_MS = 10 * 60_000;
const MARKETS_MISS_REFRESH_MS = 10_000;
const MARKETS_FAILED_HOLD_MS = 15_000;
const LIGHT_READS = new Set(['l2Book', 'allMids', 'clearinghouseState', 'orderStatus', 'spotClearinghouseState', 'exchangeStatus']);
const SLOW_READS = new Set(['meta', 'spotMeta', 'perpDexs', 'twapHistory']);
const HISTORY_READS = new Set(['historicalOrders', 'portfolio', 'predictedFundings']);
export const HOUR_MS = 3_600_000;
export const NO_ACCOUNT = '0x0000000000000000000000000000000000000000';
const MODE_READS = new Set(['userAbstraction']);
const RARE_READS = new Set(['userFees', 'maxBuilderFee', 'extraAgents', 'activeAssetData', 'userAbstraction', 'subAccounts']);
/** Changed by an action we send ourselves, which drops them, or on the exchange's own page, where an order then says so. */
const SETTLED_READS = new Set(['userFees', 'maxBuilderFee', 'extraAgents', 'subAccounts']);
const MARKET_LISTS = new Set(['meta', 'spotMeta']);
const SUB_ACCOUNTS = 'subAccounts';
const STATE = 'clearinghouseState';
/**
 * What goes before what: each goes ahead of whatever hasn't waited so much longer. `shown` is what moved of somebody whose figures are on their
 * screen: it weighs little, and nobody's money gets old because somebody new came. `first` is what a newcomer needs, one whole person after the
 * other, because money without the list of orders can't be told to stay true and would be asked for again and again.
 */
const AHEAD_MS = { shown: 600_000, markets: 600_000, first: 60_000, rest: 0 } as const;
const LACKED_MS = 60_000;
/** With the two seconds between two looks of a page no figure of it is older than ten. */
const MONEY_KEPT_MS = 6_000;
/** Money that was read so lately and is known to be true since is what an order is judged by, where more than half of the minute is spent. */
const JUDGED_BY_MS = 30_000;
/** A page asks for its waiting orders one by one, and so often for the whole list: what was placed at the exchange itself is only there. */
const SAID_MS = 5_000;
const ONE_BY_ONE: ReadonlySet<VenueLane> = new Set(['person', 'exit', 'watch']);
const WHOLE_AGAIN_MS = [60_000, 600_000] as const;
/** Of somebody who holds nothing and waits for nothing: what opens something reserves money, which is looked at far more often. */
const NOTHING_AGAIN_MS = [60_000, 1_800_000] as const;
/** So much longer a page goes on with what it has while the next whole list, or the account's mode, is read behind it: each weighs 20. */
const BEHIND_MS = { orders: 300_000, mode: 600_000 } as const;
/** A wait for a reading that lasts is no longer than this, and there is only one: somebody who trades all the time would wait for ever. */
const SETTLES_MOST_MS = 2_500;
/** Right after an action of ours a server of the exchange can still answer without it. What was read so soon after it is soon read again. */
const BEHIND_ACTION_MS = 10_000;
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
  sendToEvmWithData: [],
};
export const READ_FRESH_MS = { light: 2_000, heavy: 15_000, slow: 30_000, history: 45_000, rare: 300_000, mode: 1_800_000 } as const;
const ACCOUNT_HISTORY_READS = new Set(['portfolio', 'userFunding', 'userNonFundingLedgerUpdates']);
const NAMED_READS = new Set([...RARE_READS, ...ACCOUNT_HISTORY_READS]);
const APPROVALS: ReadonlySet<string> = new Set(['approveAgent', 'approveBuilderFee']);
const PUSHED_BY: Readonly<Record<AccountMove['what'], readonly string[]>> = {
  state: ['clearinghouseState', 'spotClearinghouseState'],
  orders: ['frontendOpenOrders', 'openOrders'],
  fills: ['userFillsByTime'],
};
const ORDER_ACTIONS: ReadonlySet<string> = new Set([
  'order',
  'cancel',
  'cancelByCloid',
  'modify',
  'batchModify',
  'scheduleCancel',
  'twapOrder',
  'twapCancel',
  'trailingStop',
]);
export const FILLS_GRID_MS = 3_600_000;
const READ_HOLD_MS = 10_000;
const READ_HOLD_MAX_MS = 60_000;
export const parseJson = (text: string): Json => JSON.parse(text);
// External: each of these weighs 1 more per 20 entries answered (Hyperliquid's rate limits, which call the last one `nonUserFundingUpdates`).
const PER_ITEM_READS = new Set([
  'recentTrades',
  'historicalOrders',
  'twapHistory',
  'userFills',
  'userFillsByTime',
  'userTwapSliceFillsByTime',
  'fundingHistory',
  'userFunding',
  'userNonFundingLedgerUpdates',
]);
/** The most a list can weigh. External: Hyperliquid answers at most 2,000 entries at once, and 500 of what funding paid. */
const FUNDING_LISTS = new Set(['fundingHistory', 'userFunding']);
const mostWeight = (type: string): number | null =>
  PER_ITEM_READS.has(type) && type !== 'recentTrades' ? baseWeight(type) + (FUNDING_LISTS.has(type) ? 25 : 100) : null;
/**
 * An account's lists that begin at a time and go up to now, oldest first: where a row has its time. Each costs 20 and 1 more per 20 rows, so for a
 * list this long or shorter the longest one that is read anyway answers for every later beginning, at less than a read of its own.
 */
const LISTS_SINCE: Readonly<Record<string, (row: Json) => Json | undefined>> = {
  userFillsByTime: (row) => obj(row, 'fill').time,
  userFunding: (row) => obj(row, 'funding entry').time,
  userTwapSliceFillsByTime: (row) => obj(obj(row, 'twap slice fill').fill, 'twap slice fill.fill').time,
};
/** How many rows of each the exchange answers at once. */
const pageOf = (type: string): number => (FUNDING_LISTS.has(type) ? FUNDING_PAGE_CAP : FILLS_PAGE_CAP);
/** What the end of such a list weighs at most, as good as always. One that is longer is counted as it is, like every other. */
const END_WEIGHT = 30;
const LONGEST_SHARED = 400;
/** So long after somebody asked for the longest one it is still read for the others. */
const LONGEST_WANTED_MS = 10 * 60_000;
const LONGEST_KEPT = 2_000;
/** The long ones: what somebody did so far, and candles. What an account holds now, and the markets it is in, are none of them. */
const isLongList = (type: string): boolean => mostWeight(type) !== null || type === 'portfolio' || type === 'candleSnapshot';
const BACKGROUND_SPENT = "the box's background share of the venue's weight is spent";
const baseWeight = (type: string): number => (LIGHT_READS.has(type) ? 2 : 20);
const userOf = (key: string): string | null => {
  const body = parseJson(key);
  return isObj(body) && typeof body.user === 'string' ? body.user.toLowerCase() : null;
};
function readWeight(type: string, answer: Json | undefined): number {
  const base = baseWeight(type);
  const items = Array.isArray(answer) ? answer.length : 0;
  if (type === 'candleSnapshot') return base + Math.floor(items / 60);
  return PER_ITEM_READS.has(type) ? base + Math.floor(items / 20) : base;
}
// External: Hyperliquid answers at most 5,000 candles to one candleSnapshot and weighs it 20 plus 1 per 60 answered.
const CANDLES_PER_SNAPSHOT = 5_000;
const candleStepsMs: Readonly<Record<string, number>> = Object.fromEntries(
  Object.entries(VENUE_CANDLE_INTERVALS).map(([interval, seconds]) => [interval, seconds * 1000]),
);
function askedWeight(body: Record<string, Json>): number {
  const type = String(body.type);
  const req = body.req;
  if (type !== 'candleSnapshot' || req === null || req === undefined || typeof req !== 'object' || Array.isArray(req))
    return baseWeight(type);
  const { interval, startTime, endTime } = req;
  const stepMs = typeof interval === 'string' ? candleStepsMs[interval] : undefined;
  if (stepMs === undefined || typeof startTime !== 'number' || typeof endTime !== 'number' || endTime < startTime) return baseWeight(type);
  const bars = Math.min(CANDLES_PER_SNAPSHOT, Math.ceil((endTime - startTime + 1) / stepMs));
  return baseWeight(type) + Math.floor(bars / 60);
}
interface Kept {
  readonly text: string;
  readonly atMs: number;
  readonly askedMs: number;
  readonly user: string | null;
  readonly type: string;
  /** Worked out from what we sent since it was read: a page that shows it asks again first. */
  readonly isCarried?: boolean;
  /** Orders that were asked for one by one: one that was placed at the exchange itself can be missing. `uncovered`: also a stop that somebody lacks. */
  readonly short?: 'covered' | 'uncovered';
  /** Asked for right after an action of ours that it may not know of yet. */
  readonly isSoonAfter?: boolean;
}
/** What was known to be true of an account at a moment. */
export interface StandsNow {
  readonly user: string;
  readonly atMs: number;
  readonly epoch: number;
  readonly answers: ReadonlyMap<string, Kept>;
}
export interface VenueWeightMinute {
  readonly minute: string;
  readonly weight: number;
  readonly byType: Readonly<Record<string, { readonly requests: number; readonly weight: number; readonly accounts?: number }>>;
  readonly streamed?: Readonly<Record<string, number>>;
  readonly subscriptions?: number;
}
/** A perp DEX's markets carry its name, as in `xyz:TSLA`. */
const dexOf = (coin: string): string => (coin.includes(':') ? coin.slice(0, coin.indexOf(':')) : '');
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
export const FILLS_PAGE_CAP = 2000;
export const FUNDING_PAGE_CAP = 500;

export interface HyperliquidNonceSource {
  next(signer: string, nowMs: number): Promise<string> | string;
}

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
  readonly headers?: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export interface HyperliquidOptions {
  readonly baseUrl?: string;
  readonly appEnv: string | null | undefined;
  readonly betaPosture?: string | null;
  readonly fetch?: FetchLike;
  readonly clock?: () => Date;
  readonly timeoutMs?: number;
  readonly nonceSource?: HyperliquidNonceSource;
  /** External: A wallet refuses an EIP-712 domain on any chain other than the one it is on when it signs a user-signed action. */
  readonly walletChainId?: number;
  readonly shareReads?: boolean;
  readonly ownRead?: () => boolean;
  readonly marketStream?:
    | true
    | {
        readonly connect: (url: string) => MarketStreamSocket;
        readonly every?: (ms: number, tick: () => void) => () => void;
        readonly after?: (ms: number, run: () => void) => () => void;
        readonly reconnectMs?: number;
      };
  /** So many accounts that send orders are followed over a live connection of their own. Left out: none. */
  readonly accountSeats?: number;
  readonly onAccountMoved?: (move: AccountMove) => void;
  readonly onAccountLive?: (user: string, live: boolean) => void;
  readonly onWeightMinute?: (spent: VenueWeightMinute) => void;
  readonly onStreamed?: (body: Record<string, Json>, text: string) => void;
  readonly budget?: VenueWeightBudget;
  readonly keepMs?: Readonly<Record<string, number>>;
  readonly lane?: () => VenueLane;
  /** Aborted once whoever asked for the read has left. Left out or null: the read is always wanted. */
  readonly caller?: () => AbortSignal | null;
  readonly perpDexs?: readonly string[];
  readonly warn?: (message: string) => void;
  readonly readBackGapMs?: number;
  /** Reaches the other networks a fast withdrawal arrives on. Left out: only the bridge's own withdrawal is offered. */
  readonly fastWithdrawals?: FetchLike;
  /** Networks no fast withdrawal is offered to, by chain id. One that was sent there is still followed until it arrives. */
  readonly fastWithdrawalsNotTo?: readonly number[];
}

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

/** What an order traded: how much, and at which average price. */
export interface Traded {
  readonly size: Amount;
  readonly price: Amount | null;
}

export interface HlMarket {
  readonly symbol: string;
  readonly kind: 'spot' | 'perpetual';
  readonly asset: number;
  readonly coin: string;
  readonly base: string;
  readonly quote: string;
  readonly szDecimals: number;
  readonly maxLeverage: number | null;
  readonly onlyIsolated: boolean;
  readonly marginTiers: readonly HlMarginTier[] | null;
  readonly feeTerms: MaybeKnown<UserVenueFeeTerms>;
  readonly dex: HlDex | null;
}

export interface HlDex {
  readonly name: string;
  readonly fullName: string;
  readonly collateral: HlToken | null;
  /** External: the deployer's cap on this market's open interest, as a notional and not a size (Hyperliquid's hip-3-deployer-actions docs). */
  readonly openInterestCapNotional: Amount | null;
}

export interface HlToken {
  readonly name: string;
  readonly wire: string;
  readonly weiDecimals: number;
}

type DexTokenRow = { readonly name: string; readonly wire: string | null; readonly weiDecimals: number | null };

export interface MarketIndex {
  readonly bySymbol: Map<string, HlMarket>;
  readonly byCoin: Map<string, HlMarket>;
  /** Collateral token name of each configured HIP-3 DEX whose metadata was read (`null` if its collateral token was unlisted). */
  readonly dexCollateral: ReadonlyMap<string, string | null>;
  /** Only unambiguous spot tokens from this listing. Never restore a name from a DEX whose latest listing failed. */
  readonly dexEquityAssets: ReadonlyMap<string, string>;
  /** What the venue calls each spot token, by its number. */
  readonly tokenNames: ReadonlyMap<number, string>;
}

export function refusal(venueId: string, code: VenueRefusalCode, detail: string): VenueRefusalError {
  return new VenueRefusalError({ venueId, code, detail });
}

/** A read that was dropped while it waited for room, because everybody who asked for it had left. */
class NobodyWaitsError extends VenueRefusalError {}
/** A read that our own minute had no room for: the exchange was never asked. */
class NoRoomError extends VenueRefusalError {}

/** The server's stream unpacks with Node's zlib; the browser's follows only the trader's own account, which comes unpacked, and never loads it. */
export type OpenMarketStream = (options: MarketStreamOptions) => HyperliquidMarketStream;

export abstract class HyperliquidCore {
  readonly venue: UserVenueDescriptor;
  /** Fixed at the start. Every host, chain, token and signing word comes from it. */
  readonly network: HlNetwork;
  protected readonly baseUrl: string;
  protected readonly fetchImpl: FetchLike;
  protected readonly clock: () => Date;
  protected readonly timeoutMs: number;
  protected readonly readBackGapMs: number;
  protected readonly nonceSource: HyperliquidNonceSource;
  private marketsCache: { index: MarketIndex; loadedAtMs: number } | null = null;
  /** What each perp DEX settles in, by its name. */
  private readonly dexCoins = new Map<string, string>();
  /** Until when the venue's refusal holds reads: `lists` the long ones, for everybody, and `all` each of them. */
  private readonly heldUntilMs = { lists: 0, all: 0 };
  private marketsInFlight: Promise<MarketIndex> | null = null;
  private marketsFailed: { error: VenueRefusalError; untilMs: number } | null = null;
  private marketsHadNoRoom = false;
  private lastMissRefreshMs = Number.NEGATIVE_INFINITY;
  private readonly shareReads: boolean;
  private readonly weightBudget: WeightBudget | null;
  private readonly laneOf: () => VenueLane;
  private readonly callerOf: () => AbortSignal | null;
  private readonly keepMs: Readonly<Record<string, number>>;
  private readonly ownRead: () => boolean;
  protected readonly marketStream: HyperliquidMarketStream | null;
  private readonly grown = new GrownLists();
  private readonly waiting = new WaitingOrders();
  /** What is being read behind a page that goes on with what it has. */
  private readonly behind = new Set<string>();
  private readonly lackingSince = new Map<string, { readonly sinceMs: number; readonly askedMs: number }>();
  private sweptMs = 0;
  private readonly came = new Map<string, { readonly sinceMs: number; readonly askedMs: number }>();
  /** Room that both halves of somebody's money are waiting for, by account. */
  private readonly moneyRoom = new Map<string, { readonly halves: Set<string>; readonly admitted: ReturnType<WeightBudget['admit']> }>();
  private readonly seats: AccountSeats | null;
  /** Which kept answers about an account are still true. Null where no live connection tells of every trade. */
  private readonly standing: StandingAnswers | null;
  private marks: Map<string, string> | null = null;
  protected readonly perpDexs: readonly string[];
  protected readonly warn: (message: string) => void;
  private readonly kept = new Map<string, Kept>();
  /** By account and list, without its beginning: the earliest one that was asked for lately and is short enough to share. */
  private readonly longest = new Map<string, { readonly startTime: number; wantedMs: number }>();
  private readonly reading = new Map<
    string,
    { read: Promise<string>; user: string | null; type: string; waitsForRoom: () => boolean; callers: Set<AbortSignal | null> }
  >();
  private readonly readsEpoch = new Map<string, { orders: number; named: Map<string, number>; openedMs?: number }>();
  private readonly onWeightMinute: ((spent: VenueWeightMinute) => void) | null;
  private readonly onStreamed: ((body: Record<string, Json>, text: string) => void) | null;
  private readonly streamKept = new Map<string, { atMs: number; text: string }>();
  private weightMinute: {
    startMs: number;
    byType: Map<string, { requests: number; weight: number; users: Set<string> }>;
    streamed: Map<string, number>;
  } | null = null;
  protected readonly withdrawalDestinations = new Map<string, string>();
  protected readonly fastWithdrawals: FastWithdrawals | null;
  /** The network each fast withdrawal sent from here goes to, by its nonce. */
  protected readonly fastWithdrawalChains = new Map<string, number>();
  protected readonly subAccountMoves = new Map<
    string,
    {
      readonly subAccount: string;
      readonly direction: 'into_sub_account' | 'out_of_sub_account';
      readonly asset: string;
      readonly amount: Amount;
    }
  >();
  protected readonly subAccountMoveEntries = new Map<string, string>();
  protected readonly scheduledCancelFirings = new Map<
    string,
    { readonly due: number; readonly lastFired: { readonly firedAt: Date; readonly canceled: number } | null }
  >();
  /** What an order that only closes really traded, by its number and what was left of it then (`reads.ts`, `sized`). */
  protected readonly closedSizes = new Map<string, Traded>();
  private readonly bookSequences = new Map<string, { lastTimeMs: number; sequence: number; digest: string; dropped: boolean }>();
  readonly chainId: number;

  protected constructor(options: HyperliquidOptions, network: HlNetwork, openStream?: OpenMarketStream) {
    this.network = network;
    this.baseUrl = (options.baseUrl ?? network.apiUrl).replace(/\/+$/, '');
    if (this.baseUrl !== network.apiUrl)
      throw new HyperliquidNetworkRefusedError(`base URL ${this.baseUrl} is not ${network.apiUrl}`, network.signing.name);
    this.venue = {
      id: network.venueId,
      displayName: 'Hyperliquid',
      kind: 'external-dex',
      sequencedDepth: false,
      proofLevel: network.proofLevel,
      figureStaleAfterMs: 60_000,
      publicAccounts: true,
      // External: An order, cancel or leverage change is an L1 action whose EIP-712 domain names chain 1337, which no wallet signs on.
      tradesSignedBy: 'session_key',
      signsExpiry: true,
      // External: Hyperliquid's "Nonces and API wallets": a master account keeps one unnamed agent and up to three named ones; a fourth name is refused.
      namedAgentsOnMain: 3,
      agentValidityMaxMs: AGENT_EXPIRY_MAX_MS,
      subAccountVolume: HL_SUB_ACCOUNT_VOLUME,
      cancelsPerAction: HL_CANCELS_PER_ACTION,
      scheduledCancel: { minLeadMs: HL_SCHEDULED_CANCEL.minLeadMs, firesPerDay: HL_SCHEDULED_CANCEL.firesPerDay },
      ordersPerAction: HL_ORDERS_PER_ACTION,
      exitsWithEntry: true,
      entersOnTrigger: true,
      trailsStops: true,
      trailsStopsUnnamed: true,
      targetsByPart: true,
      replacesCarryBuilderFee: false,
      // External: Hyperliquid's "Modify an order": without `always_place`, a replacement that is good till cancelled has its time in force overridden to ALO.
      replacedOrdersPostOnly: true,
      withdrawalAssets: { [PERP_QUOTE]: PERP_COLLATERAL_ASSET },
      subAccountTransferAssets: { [PERP_QUOTE]: PERP_COLLATERAL_ASSET },
      withdrawalChainId: network.bridgePays.chainId,
      withdrawalNetworks: [
        network.bridgePays,
        ...(options.fastWithdrawals
          ? fastWithdrawalChains(network.circle, options.fastWithdrawalsNotTo).map(({ chainId, network, token, tokenDecimals }) => ({
              chainId,
              network,
              token,
              tokenDecimals,
            }))
          : []),
      ],
      withdrawalDecimals: WITHDRAW_DECIMALS,
    };
    refuseTestVenueOutsideTest(this.venue, options.appEnv, options.betaPosture);
    refuseRealVenueOutsideProd(this.venue, options.appEnv, options.betaPosture);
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
    this.callerOf = options.caller ?? (() => null);
    this.keepMs = options.keepMs ?? {};
    this.ownRead = options.ownRead ?? (() => false);
    const stream = options.marketStream;
    const { onAccountMoved } = options;
    const account =
      onAccountMoved === undefined
        ? null
        : new AccountFeed((move) => {
            this.forgetOutdated(move);
            onAccountMoved(move);
          });
    const open =
      this.shareReads && stream !== undefined && openStream !== undefined
        ? (of: AccountFeed | null): HyperliquidMarketStream =>
            openStream({
              url: `${this.baseUrl.replace(/^https:/, 'wss:')}/ws`,
              clock: this.clock,
              warn: (message) => this.warn(message),
              ...(of === null ? {} : { account: of }),
              ...(options.onAccountLive === undefined ? {} : { onAccountLive: options.onAccountLive }),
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
    this.marketStream = open?.(account) ?? null;
    this.seats =
      open === null || account !== null || options.accountSeats === undefined
        ? null
        : new AccountSeats({ seats: options.accountSeats, clock: this.clock, open, moved: (move) => this.seatMoved(move) });
    const trades = this.marketStream;
    this.standing =
      trades === null || account !== null
        ? null
        : new StandingAnswers({
            trades,
            clock: this.clock,
            lists: ['', ...new Set(options.perpDexs ?? [])],
            spent: () => this.fullness(),
          });
    this.weightBudget?.beforeTheHour(() => this.standing?.paidAtTheHour() ?? 0);
    this.onWeightMinute = options.onWeightMinute ?? null;
    this.onStreamed = options.onStreamed ?? null;
    this.perpDexs = [...new Set(options.perpDexs ?? [])];
    this.warn = options.warn ?? ((message) => process.stderr.write(`${message}\n`));
    this.fastWithdrawals = options.fastWithdrawals
      ? new FastWithdrawals({
          fetch: options.fastWithdrawals,
          circle: network.circle,
          to: fastWithdrawalChains(network.circle, options.fastWithdrawalsNotTo),
          clock: this.clock,
          timeoutMs: this.timeoutMs,
          warn: (message) => this.warn(message),
        })
      : null;
    for (const dex of this.perpDexs) {
      if (!/^[a-z0-9]{1,15}$/.test(dex)) throw new Error(`a perp DEX is named by its lower-case name, as xyz, not ${JSON.stringify(dex)}`);
    }
  }

  /**
   * `withinMs`: the oldest answer this caller can use, where that is newer than the read is kept for.
   * `forAll`: more callers than this one wait for the answer, so it is read even when this one leaves.
   */
  protected async info(
    body: Record<string, Json>,
    how: { fresh?: boolean; withinMs?: number; forAll?: boolean; hasRoom?: boolean } = {},
  ): Promise<Json> {
    return parseJson(await this.infoText(body, how));
  }

  /** What only the live connection says: waited for a moment where it has just begun. Null: there is none, or it said nothing. */
  protected async pushed(body: Record<string, Json>): Promise<Json | null> {
    const stream = this.marketStream;
    let text = stream?.answer(body);
    if (text === undefined) {
      await stream?.untilLive(body);
      text = stream?.answer(body);
    }
    return text === undefined ? null : parseJson(text);
  }

  /** Asked at the venue now, and never answered with what was kept or pushed: for answers that have to follow one another. */
  protected async infoNow(body: Record<string, Json>): Promise<Json> {
    const caller = this.callerOf();
    return parseJson(await this.readOnce(body, { retry429: true, wanted: () => caller?.aborted !== true }));
  }

  /** The answer, and when it was asked for: what happened after that can be missing from it, also where it was kept since. */
  protected async infoAsked(
    body: Record<string, Json>,
    how: { readonly withinMs?: number } = {},
  ): Promise<{ readonly answer: Json; readonly askedAt: Date }> {
    const now = this.clock();
    const answer = await this.info(body, how);
    return { answer, askedAt: this.trueAt(body) ?? now };
  }

  /** The newest moment for which the kept answer is known to be true, or null where none is kept. `asked`: when it was asked for. */
  protected trueAt(body: Record<string, Json>, of: 'known' | 'asked' = 'known'): Date | null {
    const key = JSON.stringify(body);
    const kept = this.kept.get(key);
    if (kept === undefined) return null;
    if (of === 'asked') return new Date(kept.askedMs);
    return new Date((kept.user === null ? null : this.standing?.trueUntil(key, kept.user)) ?? kept.askedMs);
  }

  /** The answer as it came, for a caller that needs to know whether it is still the same one. */
  protected async infoText(
    body: Record<string, Json>,
    how: {
      fresh?: boolean;
      withinMs?: number;
      forAll?: boolean;
      forShorter?: boolean;
      /** It is counted already, together with others. */
      hasRoom?: boolean;
      /** It waited for a reading that lasts. */
      hasSettled?: boolean;
    } = {},
  ): Promise<string> {
    const { fresh = false, withinMs, forAll = false, forShorter = false, hasRoom = false, hasSettled = false } = how;
    const caller = forAll ? null : this.callerOf();
    const callerWaits = () => caller?.aborted !== true;
    if (!this.shareReads) return await this.readOnce(body, { wanted: callerWaits });
    if (this.ownRead()) return await this.readOnce(body, { retry429: true, wanted: callerWaits });
    const key = JSON.stringify(body);
    const user = typeof body.user === 'string' ? body.user.toLowerCase() : null;
    const type = String(body.type);
    const rare = RARE_READS.has(type);
    // A rare read is good for minutes, so it opens a stream only for a caller that needs it newer than that.
    // What an order is judged by is asked for: an account can also move where no trade tells of it. In a full minute it is judged by what is known
    // to be true, because a close that waits costs more than it can know better.
    const isJudged =
      MONEY_READS.has(type) &&
      carriesAnOrder(this.laneOf()) &&
      this.weightBudget?.hasRoom(this.laneOf(), user, 2) !== false &&
      !(this.fullness() >= 0.5 && this.clock().getTime() - (this.kept.get(key)?.askedMs ?? Number.NEGATIVE_INFINITY) < JUDGED_BY_MS);
    const seat = user === null || isJudged ? null : (this.seats?.of(user) ?? null);
    const stream = seat?.stream ?? (rare && withinMs === undefined ? null : this.marketStream);
    // Orders and fills arrive on separate channels. Confirm a reduced order with a read started after that order.
    const confirmFills = fresh && type === 'userFillsByTime';
    const streamed = confirmFills || seat !== null ? undefined : stream?.answer(body);
    if (streamed !== undefined) {
      if (rare) this.keep(key, { text: streamed, user, type });
      else if (user !== null) this.kept.delete(key);
      this.streamed(body, streamed);
      return streamed;
    }
    const now = this.clock().getTime();
    const pushed = confirmFills ? undefined : seat?.latest(body);
    if (pushed !== undefined) this.keepPushed(key, { ...pushed, user, type });
    if (type === 'frontendOpenOrders' && !fresh && user !== null && this.laneOf() === 'person') {
      const dueMs = this.wholeDueMs(key, user);
      if (dueMs !== null && now >= dueMs) this.readBehind(key, body);
    }
    const last = this.kept.get(key);
    const kept = last !== undefined && this.isEnough(last) ? last : undefined;
    const paidSince = type === 'predictedFundings' && kept && Math.floor(now / HOUR_MS) !== Math.floor(kept.atMs / HOUR_MS);
    // Whether a stop still waits is never answered from before, except to a page, which says of when it is.
    const wantsRead = ORDER_LISTS.has(type) && (this.laneOf() !== 'person' || kept?.isCarried === true);
    const gotMs = kept && (wantsRead ? kept.askedMs : kept.atMs);
    const isLight = MONEY_READS.has(type) || type === 'frontendOpenOrders';
    const settlesMs = user !== null && isLight && this.laneOf() === 'person' && !fresh ? (this.standing?.settlesMs(user) ?? 0) : 0;
    // One that was asked for in the seconds after something happened says nothing that lasts, and the next one does.
    const isEarly = kept !== undefined && settlesMs <= now && kept.askedMs < settlesMs && this.fullness() >= 0.6;
    const keptMs = now - (gotMs ?? 0);
    if (!fresh && !isEarly && kept && !paidSince && keptMs < (withinMs ?? this.keptFor(type, kept))) return kept.text;
    if (MODE_READS.has(type) && this.laneOf() === 'person' && !fresh && kept && keptMs < this.keptFor(type) + BEHIND_MS.mode) {
      this.readBehind(key, body);
      return kept.text;
    }
    const isAsked = fresh || isJudged || wantsRead;
    const trueMs = isAsked || user === null || !kept ? null : (this.standing?.trueUntil(key, user) ?? null);
    if (kept && trueMs !== null && now - trueMs < (withinMs ?? Number.POSITIVE_INFINITY)) {
      const text = this.textAt(body, kept, trueMs);
      const longest = forShorter ? undefined : this.longest.get(this.longestKey(body));
      if (longest !== undefined && longest.startTime === body.startTime) longest.wantedMs = now;
      if (text !== null) return text;
    }
    if (pushed !== undefined && now - pushed.atMs < Math.min(PUSH_FRESH_MS, withinMs ?? PUSH_FRESH_MS)) {
      this.streamed(body, pushed.text);
      return pushed.text;
    }
    const sinceOf = body.endTime === undefined ? LISTS_SINCE[type] : undefined;
    const finished = sinceOf && this.grown.finished(key, pageOf(type));
    if (finished !== undefined) {
      this.keep(key, { text: finished, user, type }, now);
      return finished;
    }
    if (sinceOf && !fresh) {
      const longer = this.longerThan(body, now);
      if (longer !== null) {
        const rows = arr(parseJson(await this.infoText({ ...body, startTime: longer }, { ...how, forShorter: true })), type);
        // One that has grown past it may be cut at its end: then this caller reads its own.
        if (rows.length <= LONGEST_SHARED)
          return JSON.stringify(rows.filter((row) => int(sinceOf(row), `${type} time`) >= Number(body.startTime)));
      }
    }
    // A new order, and whoever decides that nothing is left, needs the whole list. An exit and the watch need to know how each stop stands now.
    const isOneByOne =
      type === 'frontendOpenOrders' && !fresh && user !== null && ONE_BY_ONE.has(this.laneOf()) && this.knowsOrders(key, user);
    const readKey = isOneByOne ? `${key} one by one: ${this.laneOf()}` : key;
    let inFlight = fresh ? undefined : this.reading.get(readKey);
    if (carriesAnOrder(this.laneOf()) && inFlight?.waitsForRoom() === true) inFlight = undefined;
    // In a full minute a page sees its positions at once after a press, and everything else as soon as one reading of it lasts.
    if (!inFlight && settlesMs > now && type !== STATE && !hasRoom && !hasSettled && this.fullness() >= 0.6) {
      await new Promise((done) => setTimeout(done, Math.min(settlesMs - now, SETTLES_MOST_MS)));
      return await this.infoText(body, { ...how, hasSettled: true });
    }
    if (!inFlight) {
      const epoch = this.epochOf(user, type);
      const callers = new Set([caller]);
      const wanted = () => [...callers].some((one) => one?.aborted !== true);
      let startedMs = now;
      let waitsForRoom = this.weightBudget !== null;
      let short: Kept['short'];
      const send = () => {
        startedMs = this.clock().getTime();
        const how = { retry429: true, onRoom: () => void (waitsForRoom = false), wanted, hasRoom };
        if (type === 'frontendOpenOrders' && user !== null) {
          const whole = async () => {
            const askedMs = (startedMs = this.clock().getTime());
            const text = await this.readOnce(body, how);
            if (epoch === this.epochOf(user, type)) this.waiting.whole({ key, user, askedMs }, text);
            return text;
          };
          if (!isOneByOne) return whole();
          const isLeaving = this.laneOf() === 'exit';
          return this.ordersOneByOne({ key, user }, { ...how, of: (askedMs) => (startedMs = askedMs) }).then(async (text) => {
            // Nobody hears that a trade has no stop, or too small a one, because they set it at the exchange itself a minute ago.
            if (text === null || !(isLeaving || (await this.coversAll(key, user, text)))) return whole();
            short = isLeaving ? 'uncovered' : 'covered';
            return text;
          });
        }
        const isPageMoney = MONEY_READS.has(type) && user !== null && body.dex === undefined && this.laneOf() === 'person' && !hasRoom;
        if (isPageMoney && (this.moneyRoom.has(user) || this.weightBudget?.hasRoom('person', user, 4) === false))
          return this.moneyAtOnce(body, { ...how, user });
        if (!sinceOf || typeof body.startTime !== 'number') return this.readOnce(body, how);
        const list = {
          key,
          startTime: body.startTime,
          page: pageOf(type),
          timeOf: (row: Json) => int(sinceOf(row), `${type} time`),
          read: (startTime: number, isEnd: boolean) =>
            this.readOnce({ ...body, startTime }, { ...how, ...(isEnd ? { most: END_WEIGHT } : {}) }),
        };
        return this.grown.read(list, () => startedMs);
      };
      const soon = seat === null ? (stream?.untilLive(body) ?? null) : carriesAnOrder(this.laneOf()) ? null : seat.untilPushed(body);
      const live = confirmFills ? null : soon;
      const onceLive = () => {
        const text = seat === null ? stream?.answer(body) : seat.latest(body)?.text;
        if (text === undefined) return send();
        this.streamed(body, text);
        return text;
      };
      const read: Promise<string> = (live === null ? send() : live.then(onceLive))
        .then((answered) => {
          stream?.seed(body, answered, startedMs);
          const newer = type === 'l2Book' ? stream?.answer(body) : undefined;
          const text = newer ?? answered;
          if (text !== answered) this.streamed(body, text);
          if (epoch === this.epochOf(user, type)) {
            this.keep(key, { text, user, type, ...(short === undefined ? {} : { short }) }, startedMs);
            if (user !== null) this.standing?.learn({ key, user, type, text, askedMs: startedMs });
          }
          if (sinceOf) this.noteLongest(body, text, forShorter);
          return text;
        })
        .finally(() => {
          if (this.reading.get(readKey)?.read === read) this.reading.delete(readKey);
        });
      inFlight = { read, user, type, waitsForRoom: () => waitsForRoom, callers };
      this.reading.set(readKey, inFlight);
    }
    inFlight.callers.add(caller);
    try {
      return await inFlight.read;
    } catch (error) {
      // It was dropped just as this caller joined it.
      if (error instanceof NobodyWaitsError && callerWaits()) return await this.readOnce(body, { retry429: true, wanted: callerWaits });
      if (this.laneOf() !== 'background' && error instanceof VenueRefusalError && error.refusal.detail.includes(BACKGROUND_SPENT)) {
        return await this.readOnce(body, { retry429: true, wanted: callerWaits });
      }
      throw error;
    }
  }

  private longestKey(body: Record<string, Json>): string {
    return JSON.stringify({ ...body, startTime: null });
  }

  /** Where the longest list begins that is read anyway and holds this one. Null: this one is read by itself. */
  private longerThan(body: Record<string, Json>, now: number): number | null {
    const one = this.longest.get(this.longestKey(body));
    if (!one || typeof body.startTime !== 'number' || now - one.wantedMs >= LONGEST_WANTED_MS) return null;
    return one.startTime < body.startTime ? one.startTime : null;
  }

  private noteLongest(body: Record<string, Json>, text: string, forShorter: boolean): void {
    if (typeof body.startTime !== 'number') return;
    const key = this.longestKey(body);
    const now = this.clock().getTime();
    const known = this.longest.get(key);
    if (known && known.startTime < body.startTime && now - known.wantedMs < LONGEST_WANTED_MS) return;
    const answer = parseJson(text);
    // A longer one than that serves nobody else, and the next longest takes its place.
    if (!Array.isArray(answer) || answer.length > LONGEST_SHARED) {
      if (known?.startTime === body.startTime) this.longest.delete(key);
      return;
    }
    this.longest.delete(key);
    const [oldest] = this.longest.keys();
    if (oldest !== undefined && this.longest.size >= LONGEST_KEPT) this.longest.delete(oldest);
    this.longest.set(key, { startTime: body.startTime, wantedMs: forShorter && known ? known.wantedMs : now });
  }

  /** `isTold`: `goesOut` heard of it, so its orders are known by name, or it is known that they have none. */
  protected forgetReads(users: readonly string[], actionType?: string, { isTold = false } = {}): void {
    const forget = new Set(users.map((u) => u.toLowerCase()));
    const named = actionType !== undefined && Object.hasOwn(RARE_CHANGED_BY, actionType) ? RARE_CHANGED_BY[actionType] : undefined;
    const approval = actionType !== undefined && APPROVALS.has(actionType);
    const order = actionType !== undefined && ORDER_ACTIONS.has(actionType);
    const changed: readonly string[] = [...(order ? [] : (named ?? RARE_READS)), ...(order || approval ? [] : ACCOUNT_HISTORY_READS)];
    const isOverTime = actionType === 'twapOrder' || actionType === 'twapCancel' || actionType === undefined;
    const stays = (type: string) => this.standing !== null && order && !isOverTime && OVER_TIME_READS.has(type);
    const drops = (type: string) => (NAMED_READS.has(type) ? changed.includes(type) : !approval && !stays(type));
    for (const u of forget) {
      const epoch = this.readsEpoch.get(u) ?? { orders: 0, named: new Map<string, number>() };
      for (const type of changed) epoch.named.set(type, (epoch.named.get(type) ?? 0) + 1);
      // No list of actions says which one opens an account beside this one.
      const openedMs = named === undefined && !order ? this.clock().getTime() : epoch.openedMs;
      this.readsEpoch.set(u, {
        orders: epoch.orders + (approval ? 0 : 1),
        named: epoch.named,
        ...(openedMs === undefined ? {} : { openedMs }),
      });
      if (!approval) this.standing?.sent(u, { isOverTime, isOrder: order });
      this.seats?.sent(u);
      if (!isTold) this.waiting.forget(u, this.clock().getTime());
    }
    for (const [k, v] of this.kept) if (v.user !== null && forget.has(v.user) && drops(v.type)) this.kept.delete(k);
    for (const [k, v] of this.reading) if (v.user !== null && forget.has(v.user) && drops(v.type)) this.reading.delete(k);
  }

  /** Whether this kept answer may be given in this lane: a short list of orders never where the whole one is needed. */
  private isEnough({ short }: Kept): boolean {
    const lane = this.laneOf();
    return short === undefined || lane === 'exit' || (short === 'covered' && ONE_BY_ONE.has(lane));
  }

  /** Whether the list of what waits was read whole lately enough to go on from there. A page goes on a little longer, while it is read whole. */
  private knowsOrders(key: string, user: string): boolean {
    const dueMs = this.wholeDueMs(key, user);
    return dueMs !== null && this.clock().getTime() < dueMs + (this.laneOf() === 'person' ? BEHIND_MS.orders : 0);
  }

  /** When the list has to be read whole again. Null: now, because something happened that it may lack. */
  private wholeDueMs(key: string, user: string): number | null {
    const wholeMs = this.waiting.wholeMs(key);
    if (wholeMs === null || wholeMs <= (this.standing?.elsewhereMs(user) ?? Number.POSITIVE_INFINITY)) return null;
    return wholeMs + laterWhenFull(this.fullness(), this.standing?.hasNothing(user) === true ? NOTHING_AGAIN_MS : WHOLE_AGAIN_MS);
  }

  /** Read for whoever asks next. Nobody waits for it, so one that finds no room is asked for again with the next question, in its old place. */
  private readBehind(key: string, body: Record<string, Json>): void {
    if (this.behind.has(key)) return;
    this.behind.add(key);
    void this.infoText(body, { fresh: true, forAll: true })
      .catch(() => {})
      .finally(() => this.behind.delete(key));
  }

  /** Whether the stops in this list cover every trade. Where they don't, one that was set at the exchange itself could be missing from it. */
  private async coversAll(key: string, user: string, orders: string): Promise<boolean> {
    const dex = listOf(key);
    return stopsCover(await this.info({ type: 'clearinghouseState', user, ...(dex === '' ? {} : { dex }) }), parseJson(orders));
  }

  /**
   * A page shows somebody's money from two reads. One that is there while the other still waits is too old by the time that comes, and is asked for
   * again. So they wait as one and are asked for together.
   */
  private async moneyAtOnce(
    body: Record<string, Json>,
    {
      user,
      wanted,
      ...how
    }: { readonly user: string; readonly wanted: () => boolean; readonly retry429: boolean; readonly onRoom: () => void },
  ): Promise<string> {
    const budget = this.weightBudget;
    if (budget === null) return await this.readOnce(body, { ...how, wanted });
    const type = String(body.type);
    const other = { ...body, type: type === STATE ? 'spotClearinghouseState' : STATE };
    let room = this.moneyRoom.get(user);
    const isFirst = room?.halves.has(type) !== true;
    if (room === undefined) {
      const place = this.placeOf(JSON.stringify({ ...body, type: STATE }), STATE);
      const halves = new Set([type]);
      const both = async () => {
        // Whoever asks for both asks at the same moment.
        await Promise.resolve();
        const isShown = halves.has(other.type) || (this.kept.has(JSON.stringify(other)) && !this.isKnown(other, user));
        const weight = isShown ? 4 : 2;
        if (weight === 2) halves.add(other.type);
        return await budget.admit('person', user, { weight, wanted, place });
      };
      room = { halves, admitted: both() };
      this.moneyRoom.set(user, room);
      void room.admitted.finally(() => this.moneyRoom.delete(user)).catch(() => {});
    }
    room.halves.add(type);
    const admitted = await room.admitted;
    if (!admitted.ok) throw this.noRoomFor(type, admitted.refusal);
    // It waited for less than both.
    if (!isFirst) return await this.readOnce(body, { ...how, wanted });
    this.lackingSince.delete(JSON.stringify({ ...body, type: STATE }));
    if (!room.halves.has(other.type)) {
      room.halves.add(other.type);
      void this.infoText(other, { hasRoom: true }).catch(() => {});
    }
    const text = await this.readOnce(body, { ...how, wanted, hasRoom: true });
    budget.settle(admitted.entry, admitted.entry.weight);
    return text;
  }

  /** Whether a page would be given the kept answer to this. */
  private isKnown(body: Record<string, Json>, user: string): boolean {
    const key = JSON.stringify(body);
    const kept = this.kept.get(key);
    if (kept === undefined) return false;
    return this.clock().getTime() - kept.atMs < this.keptFor(kept.type) || (this.standing?.trueUntil(key, user) ?? null) !== null;
  }

  /** `of` hears when the first of the answers was asked for. What the exchange said of one after our last press needn't be asked again. */
  private async ordersOneByOne(
    { key, user }: { readonly key: string; readonly user: string },
    { of, onRoom, wanted }: { readonly of: (askedMs: number) => void; readonly onRoom: () => void; readonly wanted: () => boolean },
  ): Promise<string | null> {
    let firstMs = this.clock().getTime();
    const sinceSentMs = Math.min(SAID_MS, firstMs - (this.standing?.sentMs(user) ?? firstMs));
    const askedOf = (oid: string | number) => ({ type: 'orderStatus', user, oid });
    let counted: Spent | null = null;
    return await this.waiting.again(key, {
      room: async (orders) => {
        const isSaid = (order: string | number) => firstMs - (this.kept.get(JSON.stringify(askedOf(order)))?.atMs ?? 0) < sinceSentMs;
        const weight = orders.filter((order) => !isSaid(order)).length * 2;
        if (this.weightBudget !== null && weight > 0) {
          const place = this.placeOf(key, 'orderStatus', ' one by one');
          const admitted = await this.weightBudget.admit(this.laneOf(), user, { weight, wanted, place });
          if (!admitted.ok) throw this.noRoomFor('orderStatus', admitted.refusal);
          counted = admitted.entry;
          this.lackingSince.delete(place.key);
        }
        onRoom();
        firstMs = this.clock().getTime();
      },
      ask: async (oid) => {
        const asked = askedOf(oid);
        const answer = await this.info(asked, { withinMs: sinceSentMs, hasRoom: true });
        if (counted !== null) this.weightBudget?.settle(counted, counted.weight);
        of((firstMs = Math.min(firstMs, this.trueAt(asked)?.getTime() ?? firstMs)));
        return answer;
      },
      isHere: (coin) => listOf(key) === dexOf(coin),
      now: () => this.clock().getTime(),
    });
  }

  /** What goes out now can add to the orders that wait. Gives back whether those are known by name. */
  protected goesOut(user: string, action: unknown): boolean {
    this.standing?.goesOut(user);
    return this.waiting.sent(user, action, this.clock().getTime());
  }

  /** The last answer to this read, if one is kept. */
  protected lastSaid(body: Record<string, Json>): Json | undefined {
    const last = this.kept.get(JSON.stringify(body));
    return last === undefined ? undefined : parseJson(last.text);
  }

  /** Before a permission goes out: afterwards `is` leaves the answer as it must be by then, if nothing else went out for them meanwhile. */
  protected beforeApproval(body: Record<string, Json>): { readonly said: Json | undefined; readonly is: (answer: Json) => void } {
    const key = JSON.stringify(body);
    const user = typeof body.user === 'string' ? body.user.toLowerCase() : null;
    const type = String(body.type);
    const last = this.kept.get(key);
    const isNew = last !== undefined && this.clock().getTime() - last.atMs < READ_FRESH_MS.history;
    const epoch = this.epochOf(user, type);
    return {
      said: isNew ? parseJson(last.text) : undefined,
      is: (answer) => {
        if (this.epochOf(user, type) === epoch + 1) this.keep(key, { text: JSON.stringify(answer), user, type });
      },
    };
  }

  /** What stands about an account just before something is sent for it. */
  protected standsNow(user: string): StandsNow {
    const { standing } = this;
    const answers = [...this.kept].filter(
      ([key, one]) =>
        one.user === user &&
        (CARRIED_READS.has(one.type) || MONEY_READS.has(one.type)) &&
        (standing?.trueUntil(key, user) ?? null) !== null,
    );
    return { user, atMs: this.clock().getTime(), epoch: this.epochOf(user, 'userFillsByTime'), answers: new Map(answers) };
  }

  /** The order that was sent since traded nothing. So what stood before it stands on, and the list of what waits is the same but for that order. */
  protected afterQuietPress({ user, atMs, epoch, answers }: StandsNow, press: QuietPress): void {
    if (this.standing === null || this.epochOf(user, 'userFillsByTime') !== epoch + 1) return;
    const coin = 'added' in press && isObj(press.added) ? String(press.added.coin) : null;
    const dex = coin === null ? null : dexOf(coin);
    const lists = [...answers.values()].filter(({ type }) => type === 'frontendOpenOrders').map(({ text }) => parseJson(text));
    const sparesMoney = sparesMoneyOf(lists, press);
    for (const [key, one] of answers) {
      const isMoney = MONEY_READS.has(one.type);
      if (isMoney && !sparesMoney) continue;
      const now = this.kept.get(key);
      if (now !== undefined && now.askedMs !== one.askedMs) continue;
      let { text } = one;
      if (one.type === 'frontendOpenOrders') {
        const rows = parseJson(one.text);
        const isHere = dex === null ? 'gone' in press && holdsAny(rows, press.gone) : dex === listOf(key);
        const patched = isHere ? afterQuietPress(rows, press) : rows;
        if (patched === null) continue;
        text = JSON.stringify(patched);
      }
      if (this.standing.carry({ key, user, text, fromMs: atMs }))
        this.kept.set(key, {
          ...one,
          text,
          atMs: this.clock().getTime(),
          askedMs: isMoney || ORDER_LISTS.has(one.type) ? one.askedMs : atMs,
          ...(ORDER_LISTS.has(one.type) ? { isCarried: true } : {}),
        });
    }
  }

  private forgetOutdated({ user, outdated }: AccountMove): void {
    if (outdated.length === 0) return;
    const epoch = this.readsEpoch.get(user) ?? { orders: 0, named: new Map<string, number>() };
    this.readsEpoch.set(user, { ...epoch, orders: epoch.orders + 1 });
    for (const reads of [this.kept, this.reading])
      for (const [k, v] of reads) if (v.user === user && outdated.includes(v.type)) reads.delete(k);
  }

  /** What the exchange pushed about an account is an answer like one that was asked for, as old as the push. */
  private keepPushed(
    key: string,
    of: { readonly text: string; readonly atMs: number; readonly user: string | null; readonly type: string },
  ) {
    const { text, atMs, user, type } = of;
    if (user === null || (this.kept.get(key)?.askedMs ?? Number.NEGATIVE_INFINITY) >= atMs) return;
    this.kept.set(key, { text, user, type, atMs, askedMs: atMs });
    this.standing?.learn({ key, user, type, text, askedMs: atMs, isPushed: true });
  }

  private seatMoved(move: AccountMove): void {
    this.forgetOutdated(move);
    for (const [k, v] of this.kept) if (v.user === move.user && PUSHED_BY[move.what].includes(v.type)) this.kept.delete(k);
  }

  /** A kept answer as it is at a later moment for which it is still true, or null where that can't be told. */
  private textAt(body: Record<string, Json>, kept: { readonly text: string; readonly askedMs: number }, trueMs: number): string | null {
    const said = parseJson(kept.text);
    if (said === null || typeof said !== 'object' || Array.isArray(said)) return kept.text;
    const time = typeof said.time === 'number' ? { time: said.time + trueMs - kept.askedMs } : {};
    if (body.type !== 'clearinghouseState' || arr(said.assetPositions ?? [], 'assetPositions').length === 0)
      return JSON.stringify({ ...said, ...time });
    const { type: _type, ...of } = body;
    const orders = this.kept.get(JSON.stringify({ type: 'frontendOpenOrders', ...of }));
    const markets = this.marketsCache?.index.byCoin;
    const marks = this.marksNow();
    if (orders === undefined || markets === undefined) return null;
    const now = atMarks(said, {
      markOf: (coin) => marks.get(coin),
      tiersOf: (coin) => markets.get(coin)?.marginTiers ?? null,
      orders: arr(parseJson(orders.text), 'open orders').map((one) => obj(one, 'open order')),
    });
    return now && JSON.stringify({ ...now, ...time });
  }

  /** Every market's mark as the live connection says it, followed from the first time somebody needs one. */
  private marksNow(): ReadonlyMap<string, string> {
    if (this.marks === null) {
      const marks = (this.marks = new Map<string, string>());
      this.marketStream?.watchMarks({
        onMarks: (pushed, isWhole) => {
          if (isWhole) marks.clear();
          for (const [coin, mark] of pushed) marks.set(coin, mark);
        },
        onRefusal: () => marks.clear(),
      });
    }
    return this.marks;
  }

  /**
   * So long an answer is good by itself. Fees, permissions, sub-accounts and the curve of months last longer while the minute is full. And so
   * does the money on a page, which is read in two parts: where the second has to wait, the first would be too old again by the time it comes.
   */
  private keptFor(type: string, kept?: Kept): number {
    const keptMs = this.keepMs[type] ?? freshFor(type);
    // Only a page goes on for minutes with the accounts it knows. Who counts all that somebody has, for a limit or an alarm, counts a new one too.
    if (type === SUB_ACCOUNTS && (this.laneOf() !== 'person' || kept?.isSoonAfter === true)) return Math.min(keptMs, READ_FRESH_MS.heavy);
    if (MONEY_READS.has(type) && this.laneOf() === 'person' && this.fullness() >= 0.6) return Math.max(keptMs, MONEY_KEPT_MS);
    if (MODE_READS.has(type) && this.laneOf() === 'person' && this.fullness() >= 0.6) return keptMs * 2;
    return (SETTLED_READS.has(type) || type === 'portfolio' || type === 'predictedFundings') && this.fullness() >= 0.5
      ? keptMs * 6
      : keptMs;
  }

  /** How much of what one address may ask in a minute is spent, from 0 to 1. */
  protected fullness(): number {
    return this.weightBudget === null ? 0 : this.weightBudget.used() / this.weightBudget.budget.limit;
  }

  private epochOf(user: string | null, type: string): number {
    if (user === null) return 0;
    const epoch = this.readsEpoch.get(user);
    return epoch === undefined ? 0 : NAMED_READS.has(type) ? (epoch.named.get(type) ?? 0) : epoch.orders;
  }

  private keep(key: string, read: Pick<Kept, 'text' | 'user' | 'type' | 'short'>, askedMs?: number): void {
    const now = this.clock().getTime();
    if (this.kept.size >= 2_000)
      for (const [k, v] of this.kept) {
        const stands = v.user !== null && this.standing !== null && this.standing.trueUntil(k, v.user, { isAsked: false }) !== null;
        if (!stands && now - v.atMs >= this.keptFor(v.type)) this.kept.delete(k);
      }
    const openedMs = read.type === SUB_ACCOUNTS && read.user !== null ? this.readsEpoch.get(read.user)?.openedMs : undefined;
    const isSoonAfter = openedMs !== undefined && (askedMs ?? now) - openedMs < BEHIND_ACTION_MS;
    this.kept.set(key, { ...read, atMs: now, askedMs: askedMs ?? now, ...(isSoonAfter ? { isSoonAfter } : {}) });
  }

  protected spend(type: string, weight: number, user: string | null = null): void {
    const current = this.minuteNow();
    if (current === null) return;
    const row = current.byType.get(type) ?? { requests: 0, weight: 0, users: new Set<string>() };
    row.requests += 1;
    row.weight += weight;
    if (user !== null) row.users.add(user.toLowerCase());
    current.byType.set(type, row);
  }

  /** A signed action that goes out now: it spends the same minute as the reads, and is never held back for it. */
  protected spendSent(action: string, weight: number, user: string): void {
    this.spend(`exchange:${action}`, weight);
    this.weightBudget?.sent(this.laneOf(), user, weight);
    this.seats?.presses(user.toLowerCase(), { isOrder: ORDER_ACTIONS.has(action) || action === 'updateLeverage' });
  }

  /** What one address may ask of the exchange is counted here: what is left of it for a page right now. Null where nothing is counted. */
  weightLeft(): number | null {
    return this.weightBudget?.left() ?? null;
  }

  closeMarketStream(): void {
    this.marketStream?.close();
    this.seats?.close();
  }

  protected markBookDropped(symbol: string): void {
    const prev = this.bookSequences.get(symbol);
    if (prev) prev.dropped = true;
  }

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

  private streamed(body: Record<string, Json>, text: string): void {
    const type = String(body.type);
    const current = this.minuteNow();
    if (current !== null) current.streamed.set(type, (current.streamed.get(type) ?? 0) + 1);
    if (this.onStreamed === null) return;
    const key = JSON.stringify(body);
    const now = this.clock().getTime();
    const last = this.streamKept.get(key);
    const moved = type === 'l2Book' && text !== last?.text;
    if (last !== undefined && !moved && now - last.atMs < (this.keepMs[type] ?? freshFor(type))) return;
    this.streamKept.set(key, { atMs: now, text });
    this.onStreamed(body, text);
  }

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

  /** Where this read stands: by when it was first asked for since it was last there. Somebody asks again every few seconds, so a place is kept. */
  private placeOf(key: string, type: string, part = ''): Place {
    const now = this.clock().getTime();
    if (now - this.sweptMs >= 1_000) {
      this.sweptMs = now;
      for (const [one, { askedMs }] of this.lackingSince) if (now - askedMs >= LACKED_MS) this.lackingSince.delete(one);
    }
    // The whole list, read behind a page that asks for each, waits on its own: each of theirs would send it back to the end.
    const at = key + part;
    const lacked = this.lackingSince.get(at);
    const lacksMs = lacked !== undefined && now - lacked.askedMs < LACKED_MS ? lacked.sinceMs : now;
    this.lackingSince.set(at, { sinceMs: lacksMs, askedMs: now });
    const isState = MONEY_READS.has(type) || type === 'orderStatus' || type === 'frontendOpenOrders';
    const user = isState || MODE_READS.has(type) ? userOf(key) : null;
    const has = user === null ? null : (this.standing?.hasAll(user) ?? null);
    // A whole list goes before what newcomers wait for only where money can't be told to be true without it.
    const isShown = isState && (has === 'outdated orders' || (has === 'all' && type !== 'frontendOpenOrders'));
    const ahead = MARKET_LISTS.has(type) ? 'markets' : isShown ? 'shown' : user !== null ? 'first' : 'rest';
    const sinceMs = ahead === 'first' && user !== null ? Math.min(lacksMs, this.cameMs(user, has !== null)) : lacksMs;
    const isLater = ahead === 'rest' && (RARE_READS.has(type) || type === 'referral' || isLongList(type));
    return { key: at, sinceMs: sinceMs - AHEAD_MS[ahead], isLater, isShown };
  }

  /** When a newcomer was first asked about. All that they lack waits since then, and not each part since it was last there. */
  private cameMs(user: string, isThere: boolean): number {
    const now = this.clock().getTime();
    if (isThere) {
      this.came.delete(user);
      return now;
    }
    const known = this.came.get(user);
    const sinceMs = known !== undefined && now - known.askedMs < LACKED_MS ? known.sinceMs : now;
    if (this.came.size >= 2_000) for (const [one, { askedMs }] of this.came) if (now - askedMs >= LACKED_MS) this.came.delete(one);
    this.came.set(user, { sinceMs, askedMs: now });
    return sinceMs;
  }

  private noRoomFor(type: string, { reason, retryInMs }: BudgetRefusal): VenueRefusalError {
    if (reason === 'nobody_waits')
      return new NobodyWaitsError({
        venueId: this.venue.id,
        code: 'venue_down',
        detail: `info ${type} not sent: nobody waits for it any more`,
      });
    const words =
      reason === 'background_share_spent'
        ? BACKGROUND_SPENT
        : reason === 'account_share_spent'
          ? "this account's share of the box's venue weight is spent"
          : "the box's venue weight is spent";
    const retryAfterSeconds = Math.max(1, Math.ceil(retryInMs / 1000));
    const detail = `info ${type} not sent: ${words} for ${retryAfterSeconds} s more`;
    return new NoRoomError({ venueId: this.venue.id, code: 'venue_down', detail, retryAfterSeconds });
  }

  private async readOnce(
    body: Record<string, Json>,
    {
      retry429 = false,
      held = false,
      onRoom,
      wanted = () => true,
      most = mostWeight(String(body.type)),
      hasRoom = false,
    }: {
      retry429?: boolean;
      held?: boolean;
      onRoom?: () => void;
      wanted?: () => boolean;
      most?: number | null;
      hasRoom?: boolean;
    } = {},
  ): Promise<string> {
    const type = String(body.type);
    const user = typeof body.user === 'string' ? body.user : null;
    const lane = this.laneOf();
    let counted: Awaited<ReturnType<WeightBudget['admit']>> | null = null;
    let listDone = () => {};
    if (this.weightBudget !== null && !hasRoom) {
      const who = user?.toLowerCase() === NO_ACCOUNT ? null : user;
      // A list is asked from another moment each time, and is still the same list.
      const { startTime: _from, endTime: _until, ...what } = body;
      const key = JSON.stringify(what);
      const ask = { weight: askedWeight(body), wanted, place: this.placeOf(key, type) };
      if (most === null) counted = await this.weightBudget.admit(lane, who, ask);
      else ({ admitted: counted, done: listDone } = await this.weightBudget.admitList(lane, who, { ...ask, most }));
      if (!counted.ok) throw this.noRoomFor(type, counted.refusal);
      this.lackingSince.delete(key);
    }
    onRoom?.();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      // A refusal that somebody's history brought on holds up no order, close or cancel, and nobody's balances, positions or open orders: those ask
      // all the same. Only when one of them is refused too, everything but the orders waits.
      const which = isLongList(type) ? 'lists' : 'all';
      const heldUntilMs = which === 'lists' ? Math.max(this.heldUntilMs.lists, this.heldUntilMs.all) : this.heldUntilMs.all;
      const heldMs = held || carriesAnOrder(lane) ? 0 : heldUntilMs - this.clock().getTime();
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
      listDone();
      if (res.status === 429) {
        const said = Number(res.headers?.get('retry-after') ?? NaN);
        const holdMs = Number.isFinite(said) && said > 0 ? Math.min(Math.max(said * 1000, READ_HOLD_MS), READ_HOLD_MAX_MS) : READ_HOLD_MS;
        this.heldUntilMs[which] = Math.max(this.heldUntilMs[which], this.clock().getTime() + holdMs);
        if (retry429) {
          clearTimeout(timer);
          await new Promise((r) => setTimeout(r, holdMs));
          return await this.readOnce(body, { held: true, wanted, most });
        }
        throw new VenueReadsHeldError(
          this.venue.id,
          `info ${String(body.type)} answered HTTP 429`,
          this.heldUntilMs[which] - this.clock().getTime(),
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
      listDone();
    }
  }

  protected asOf<T>(value: T, venueTimeMs?: number): AsOf<T> {
    const venueTime = venueTimeMs !== undefined ? new Date(venueTimeMs) : null;
    return { venueId: this.venue.id, value, asOf: venueTime ?? this.clock(), reportedAt: venueTime };
  }

  /** The same for a list whose answer may have been kept: it is of the time it was asked for, and can't know what happened since. */
  protected asAsked<T>(value: T, askedAt: Date): AsOf<T> {
    return { venueId: this.venue.id, value, asOf: askedAt, reportedAt: null };
  }

  protected user(account: UserVenueAccount): string {
    return (account.subAccount ?? account.owner).toLowerCase();
  }

  protected async loadMarkets(onMiss = false): Promise<MarketIndex> {
    const now = this.clock().getTime();
    const cached = this.marketsCache;
    const ageMs = cached ? now - cached.loadedAtMs : Number.POSITIVE_INFINITY;
    if (cached && !onMiss && ageMs < MARKETS_TTL_MS) return cached.index;
    if (cached && onMiss) {
      if (now - this.lastMissRefreshMs < MARKETS_MISS_REFRESH_MS) return cached.index;
      this.lastMissRefreshMs = now;
    }
    const usable =
      cached !== null && !onMiss && ageMs < MARKETS_TTL_MS + (this.marketsHadNoRoom ? MARKETS_NO_ROOM_GRACE_MS : MARKETS_REFRESH_GRACE_MS);
    const failed = this.marketsFailed;
    // An order never waits out a failure that another caller met: it asks again itself.
    if (failed && now < failed.untilMs && this.marketsInFlight === null && (usable || !carriesAnOrder(this.laneOf()))) {
      if (usable) return cached.index;
      throw failed.error;
    }
    const refreshing = this.marketsInFlight !== null;
    const fresh = this.refreshMarkets();
    if (!usable) return fresh;
    if (!refreshing) fresh.catch((error: unknown) => this.warn(`venue listing: kept as last read: ${messageOf(error)}`));
    return cached.index;
  }

  private refreshMarkets(): Promise<MarketIndex> {
    this.marketsInFlight ??= this.readMarkets()
      .then((index) => {
        this.marketsCache = { index, loadedAtMs: this.clock().getTime() };
        this.marketsFailed = null;
        this.marketsHadNoRoom = false;
        return index;
      })
      .finally(() => {
        this.marketsInFlight = null;
      });
    return this.marketsInFlight;
  }

  protected async marketOfCoin(coin: string): Promise<HlMarket | undefined> {
    return (await this.loadMarkets()).byCoin.get(coin) ?? (await this.loadMarkets(true)).byCoin.get(coin);
  }

  /**
   * The coin a perpetual pays its funding in. External: every market of a perp DEX settles in that DEX's own collateral (`USDH`, `USDE`),
   * and `userFunding` still calls the amount `usdc`. An account may have traded on a DEX that isn't listed here, so that one is asked for.
   */
  protected async settlesIn(coin: string): Promise<string> {
    const dex = /^([^:]+):/.exec(coin)?.[1];
    if (dex === undefined) return PERP_COLLATERAL_ASSET;
    const asset = this.dexCoins.get(dex) ?? (await this.loadMarkets()).dexCollateral.get(dex) ?? (await this.collateralOf(dex));
    this.dexCoins.set(dex, asset);
    return asset === PERP_QUOTE ? PERP_COLLATERAL_ASSET : asset;
  }

  private async collateralOf(dex: string): Promise<string> {
    const [meta, spot] = await Promise.all([
      this.info({ type: 'meta', dex }, { forAll: true }),
      this.info({ type: 'spotMeta' }, { forAll: true }),
    ]);
    const index = obj(meta, `meta ${dex}`).collateralToken;
    const token = arr(obj(spot, 'spotMeta').tokens, 'spotMeta.tokens').find(
      (one) => typeof index === 'number' && obj(one, 'token').index === index,
    );
    if (token === undefined) throw refusal(this.venue.id, 'venue_down', `the coin that the perp DEX ${dex} settles in is not known`);
    return str(obj(token, 'token').name, 'token name');
  }

  /** A read the venue was asked and failed is remembered. One held back here (it says for how long) cost nothing, so the next caller may ask. */
  private async listingRead(type: 'meta' | 'spotMeta'): Promise<Json> {
    try {
      return await this.info({ type }, { forAll: true });
    } catch (error) {
      const now = this.clock().getTime();
      const stands = this.marketsFailed !== null && now < this.marketsFailed.untilMs;
      this.marketsHadNoRoom = error instanceof NoRoomError || error instanceof VenueReadsHeldError;
      if (!stands && error instanceof VenueRefusalError && error.refusal.retryAfterSeconds === undefined)
        this.marketsFailed = { error, untilMs: now + MARKETS_FAILED_HOLD_MS };
      throw error;
    }
  }

  private async readMarkets(): Promise<MarketIndex> {
    const [meta, spotMeta] = await Promise.all([this.listingRead('meta'), this.listingRead('spotMeta')]);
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
        feeTerms: { known: true, value: ACCOUNT_RATE_TERMS },
        dex: null,
        canonical: true,
      });
    });
    const spot = obj(spotMeta, 'spotMeta');
    const tokens = new Map<number, { name: string; szDecimals: number; wire: string | null; weiDecimals: number | null }>();
    const tokenRows = arr(spot.tokens, 'spotMeta.tokens');
    for (const t of tokenRows) {
      const token = obj(t, 'token');
      const name = str(token.name, 'token name');
      tokens.set(int(token.index, 'token index'), {
        name,
        szDecimals: int(token.szDecimals, 'token szDecimals'),
        wire: typeof token.tokenId === 'string' && token.tokenId !== '' ? `${name}:${token.tokenId}` : null,
        weiDecimals: typeof token.weiDecimals === 'number' && Number.isSafeInteger(token.weiDecimals) ? token.weiDecimals : null,
      });
    }
    const { markets: dexMarkets, dexCollateral, dexEquityAssets } = await this.readDexMarkets(tokens);
    if (tokens.size !== tokenRows.length) dexEquityAssets.clear();
    list.push(...dexMarkets);
    const pairs = arr(spot.universe, 'spotMeta.universe').map((p) => {
      const pair = obj(p, 'spot pair');
      const [base, quote] = arr(pair.tokens, 'pair tokens').map((x) => tokens.get(int(x, 'pair token')));
      return { pair, base, quote };
    });
    const quotes = new Set(pairs.flatMap(({ quote }) => (quote ? [quote.name] : [])));
    for (const { pair, base, quote } of pairs) {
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
        feeTerms: spotPairTerms({ base: base.name, quote: quote.name }, quotes),
        dex: null,
        canonical: pair.isCanonical === true,
      });
    }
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
    const tokenNames = new Map([...tokens].map(([index, { name }]) => [index, name]));
    return { bySymbol, byCoin, dexCollateral, dexEquityAssets, tokenNames };
  }

  /** External: A HIP-3 market's asset number is 100000 + the DEX's index × 10000 + its index in the DEX's own listing (Hyperliquid's asset-ids docs). */
  private async readDexMarkets(tokens: ReadonlyMap<number, DexTokenRow>): Promise<{
    readonly markets: (HlMarket & { canonical: boolean })[];
    readonly dexCollateral: Map<string, string | null>;
    readonly dexEquityAssets: Map<string, string>;
  }> {
    const dexCollateral = new Map<string, string | null>();
    const dexEquityAssets = new Map<string, string>();
    if (this.perpDexs.length === 0) return { markets: [], dexCollateral, dexEquityAssets };
    const restoreCollateral = (name: string) => {
      const kept = this.marketsCache?.index.dexCollateral.get(name);
      if (kept !== undefined) dexCollateral.set(name, kept);
    };
    let dexs: Json[];
    try {
      dexs = arr(await this.info({ type: 'perpDexs' }, { forAll: true }), 'perpDexs');
    } catch (error) {
      const kept = this.perpDexs.flatMap((name) => {
        restoreCollateral(name);
        return this.lastReadOfDex(name);
      });
      this.warn(
        `venue listing: the perp DEXs ${this.perpDexs.join(', ')} are ${kept.length > 0 ? 'kept as last read' : 'left out'}: ${messageOf(error)}`,
      );
      return { markets: kept, dexCollateral, dexEquityAssets };
    }
    const out: (HlMarket & { canonical: boolean })[] = [];
    for (const name of this.perpDexs) {
      const index = dexs.findIndex((d) => d !== null && typeof d === 'object' && !Array.isArray(d) && d.name === name);
      if (index < 1) {
        this.warn(`venue listing: the perp DEX ${name} is left out: it is not listed by perpDexs`);
        continue;
      }
      try {
        const read = await this.readDex({ name, index, dex: obj(dexs[index], 'perpDexs[]'), tokens });
        dexCollateral.set(name, read.collateralAsset);
        if (read.equityAsset) dexEquityAssets.set(name, read.equityAsset);
        out.push(...read.markets);
      } catch (error) {
        restoreCollateral(name);
        const kept = this.lastReadOfDex(name);
        this.warn(`venue listing: the perp DEX ${name} is ${kept.length > 0 ? 'kept as last read' : 'left out'}: ${messageOf(error)}`);
        out.push(...kept);
      }
    }
    return { markets: out, dexCollateral, dexEquityAssets };
  }

  private lastReadOfDex(name: string): (HlMarket & { canonical: boolean })[] {
    const last = this.marketsCache?.index.bySymbol.values() ?? [];
    return [...last].filter((m) => m.dex?.name === name).map((m) => ({ ...m, canonical: true }));
  }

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
  }): Promise<{
    readonly markets: (HlMarket & { canonical: boolean })[];
    readonly collateralAsset: string | null;
    readonly equityAsset: string | null;
  }> {
    const fullName = typeof dex.fullName === 'string' && dex.fullName !== '' ? dex.fullName : name;
    const both = arr(await this.info({ type: 'metaAndAssetCtxs', dex: name }, { forAll: true }), `metaAndAssetCtxs ${name}`);
    const ctxs = arr(both[1], `asset contexts ${name}`);
    const out: (HlMarket & { canonical: boolean })[] = [];
    const meta = obj(both[0], `metaAndAssetCtxs ${name} meta`);
    const tables = marginTablesOf(meta.marginTables);
    const caps = Array.isArray(dex.assetToStreamingOiCap) ? dex.assetToStreamingOiCap : [];
    const capOf = (coin: string): Amount | null => {
      const row = caps.find((c) => Array.isArray(c) && c[0] === coin);
      if (!Array.isArray(row) || typeof row[1] !== 'string') return null;
      try {
        return amt(row[1], 'assetToStreamingOiCap');
      } catch (error) {
        this.warn(`venue listing: open interest cap for ${coin} left not known: ${messageOf(error)}`);
        return null;
      }
    };
    const token = typeof meta.collateralToken === 'number' ? tokens.get(meta.collateralToken) : undefined;
    const collateralAsset = token?.name ?? null;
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
        // External: an "aligned" collateral lowers these fees again, and the venue's info endpoint doesn't say which coins are; USDC
        // isn't (Hyperliquid's aligned-quote-assets page and the fees of public fills, read 23 Dec 2026).
        feeTerms: token?.name === PERP_QUOTE ? deployedMarketTerms(u) : { known: false },
        dex: { name, fullName, collateral, openInterestCapNotional: capOf(coin) },
        canonical: true,
      });
    });
    // Money prices a coin by name. Require the token ID even for a DEX with no open markets, and reserve USDC for spot token zero.
    const equityAsset =
      collateral &&
      (meta.collateralToken === 0) === (collateral.name === PERP_QUOTE) &&
      ![...tokens.values()].some((other) => other !== token && other.name === collateral.name)
        ? collateral.name
        : null;
    return { markets: out, collateralAsset, equityAsset };
  }

  protected async market(symbol: string): Promise<HlMarket> {
    const m = (await this.loadMarkets()).bySymbol.get(symbol) ?? (await this.loadMarkets(true)).bySymbol.get(symbol);
    if (!m) throw refusal(this.venue.id, 'unknown_market', `${symbol} is not listed on this venue`);
    return m;
  }

  protected async marketByNumber(asset: number): Promise<HlMarket> {
    const m = [...(await this.loadMarkets()).byCoin.values()].find((one) => one.asset === asset);
    if (!m) throw refusal(this.venue.id, 'unknown_market', `market number ${asset} is not listed on this venue`);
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
