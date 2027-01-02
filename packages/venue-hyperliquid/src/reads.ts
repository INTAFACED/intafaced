import { keccak256, toHex } from 'viem';
import { abs, add, compare, div, max, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  VenueRefusalError,
  maintenanceMarginOf,
  marketFeeRates,
  type AsOf,
  type LiquidationPrice,
  type MaybeKnown,
  type UserVenueAdlRules,
  type UserVenueInsuranceFund,
  type UserVenueLiquidationStatus,
  type PlaceUserOrderIntent,
  type UserVenueAccount,
  type UserVenueAccountMode,
  type VenueAccountMode,
  type VenueBuilderAccountMode,
  type UserVenueAgent,
  type UserVenueAccountSummary,
  type UserVenueAccountHistory,
  type UserVenueHistoryPoint,
  type UserVenueHistoryRange,
  type UserVenueBalance,
  type UserVenueBalanceGlance,
  type UserVenueFill,
  type UserVenueFundingPayment,
  type UserVenueLiquidation,
  type UserVenueIsolatedMargin,
  type UserVenueLeverage,
  type UserVenueSubAccount,
  type UserVenueSubAccountOpening,
  type TrailingStopAsked,
  type UserVenueTransfer,
  type VenueTrail,
  type UserVenueFunding,
  type UserVenueFundingRead,
  type UserVenueMarket,
  type UserVenueMarketMargin,
  type UserVenueOrder,
  type UserVenueOrderRecord,
  type UserVenueOrderOverTime,
  type VenueEndReason,
  type UserVenuePosition,
  type UserVenueScheduledCancel,
  type UserVenueFastWithdrawal,
  type UserVenueWithdrawal,
  type UserVenueWithdrawalTerms,
  type UserVenueArrival,
  type UserVenueDeparture,
  type UserVenueLentCoin,
  type UserVenueOwnMove,
  type UserVenueDeposit,
  type UserVenueBuilderClaim,
  type UserVenueReferral,
  type UserVenueAssetRoute,
  type VenueBuilderTotals,
  type SignedScheduledCancels,
  VENUE_CANDLE_INTERVALS,
  type VenueBestPrices,
  type VenuePerpetualPrice,
  type VenueSpotDay,
  VENUE_BOOK_FIGURES,
  type VenueBook,
  type VenueBookFigures,
  type VenueBookLevel,
  type VenueBookListener,
  type VenueTradesListener,
  type VenueCandle,
  type VenueCandleInterval,
  type VenuePrint,
  type VenuePriceSample,
  type VenueFundingRow,
  type VenueFeeStatus,
  type VenueFeeTier,
  type VenueOrderStatus,
  type VenueTimeInForce,
  type VenueMarksListener,
  type VenueMarksUpdate,
} from '@intafaced/venue-contracts';
import {
  BPS_PER_X,
  FILLS_GRID_MS,
  FILLS_PAGE_CAP,
  FUNDING_PAGE_CAP,
  HL_SUB_ACCOUNT_VOLUME,
  HyperliquidCore,
  PERP_COLLATERAL_ASSET,
  WITHDRAWAL_ARRIVAL_SECONDS,
  WITHDRAWAL_FEE,
  PERP_QUOTE,
  amt,
  arr,
  int,
  messageOf,
  obj,
  refusal,
  str,
  type HlBook,
  type HlBookLevel,
  type HlMarket,
  type MarketIndex,
  parseJson,
  HOUR_MS,
  NO_ACCOUNT,
  type HyperliquidOptions,
  type OpenMarketStream,
  type Json,
  type Traded,
  numberOfOrder,
  READ_FRESH_MS,
} from './core.js';
import { OPENING_FEE, owesOpeningFee, USDC_SYSTEM_ADDRESS, type FastWithdrawalArrival, type FastWithdrawals } from './fast-withdrawal.js';
import { accountFeeRates, REFERRAL_TERMS } from './fee-rates.js';
import { homeTermsAt } from './home-hours.js';
import {
  freeOfSeparate,
  freeOfUnified,
  heldApart,
  MAIN_LIST,
  NON_PERP_COIN,
  oneBalanceOf,
  type OneBalance,
  type Resting,
} from './free-margin.js';
import { heldPosition, liquidationAfterFill } from './margin.js';
import type { HlNetwork } from './network.js';
import { ordersMayLack } from './wire-json.js';
import {
  BUILDER_FEE_CAP_BPS,
  DEFAULT_MAX_OPEN_ORDERS,
  MIN_ORDER_NOTIONAL,
  PERP_CONTRACT_SIZE,
  unreadMarketTerms,
  type ReadMarketTerms,
} from './market-terms.js';
import {
  markOfPosition,
  rateToBps,
  tenthsToBps,
  toUsdInt,
  unit,
  MAX_PRICE_SIG_FIGS,
  PERP_MAX_DECIMALS,
  SPOT_MAX_DECIMALS,
} from './wire.js';
import { laterWhenFull } from './standing.js';
import { TAKES } from './waiting-orders.js';

/** External: the coin Hyperliquid's `nativeTokenFee` is in. */
const NATIVE_TOKEN = 'HYPE';
/** What each `operation` of the exchange's own lending does to the account. */
const LENDS: ReadonlyMap<unknown, Pick<UserVenueOwnMove, 'with' | 'direction'>> = new Map([
  ['supply', { with: 'lending', direction: 'out' }],
  ['withdraw', { with: 'lending', direction: 'in' }],
  ['borrow', { with: 'loan', direction: 'in' }],
  ['repay', { with: 'loan', direction: 'out' }],
]);
/** What the exchange gave or took itself, by the kind it lists. */
const AT_THE_EXCHANGE: ReadonlyMap<unknown, UserVenueOwnMove['with']> = new Map([
  ['rewardsClaim', 'reward'],
  ['spotGenesis', 'airdrop'],
  ['accountActivationGas', 'opening'],
  ['deployGasAuction', 'auction'],
  ['gossipPriorityGasAuction', 'auction'],
]);

interface AccountCredit {
  readonly kind: UserVenueArrival['kind'];
  readonly ref: string;
  readonly txHash: string;
  readonly asset: string;
  readonly amount: Amount;
  readonly fee: Amount;
  readonly at: Date;
}

const SUB_ACCOUNT_VOLUME = parseAmount(HL_SUB_ACCOUNT_VOLUME);

const REMOVAL_FLOOR_SHARE = parseAmount('0.1');
/** A list of ledger updates with fewer entries than this was not cut short by the venue. */
const LEDGER_UPDATES_SURELY_WHOLE = 500;
const LISTED_WITHDRAWALS_KEPT = 10_000;
/** How often a withdrawal that isn't listed yet is looked for, while the minute has room and while it has hardly any, and for how long. */
const WITHDRAWAL_AGAIN_MS = [60_000, 300_000] as const;
const WITHDRAWAL_LOOKED_FOR_MS = 24 * HOUR_MS;
const LONG_LEDGERS_KEPT = 50;
/**
 * An account that still owes the opening fee is looked at again this often. What it sends from here is seen at once. Until the next look only a move
 * made elsewhere can be missed, and that can only take the fee away: nobody is charged more than they were shown.
 */
const OPENING_FEE_AGAIN_MS = 5 * 60_000;
const OPENED_KEPT = 10_000;
const ORDER_HISTORIES_KEPT = 50;
/** Each weighs 2 of the 300 an account has a minute, and the list may be read every 15 seconds. */
const ORDERS_ASKED_SINGLY = 20;

interface ListedWithdrawal {
  readonly type: 'send' | 'withdraw';
  readonly time: Json | undefined;
  readonly hash: Json | undefined;
  readonly delta: { readonly [key: string]: Json };
}

/** An account's ledger updates from before `startTime`, all of them. */
interface LongLedger {
  readonly before: readonly Json[];
  readonly startTime: number;
}

/** What an account lends out and owes of one coin. `basis`: without its interest. */
interface HlLoan {
  readonly supply: { readonly basis: Amount; readonly value: Amount };
  readonly borrow: { readonly basis: Amount; readonly value: Amount };
}
const LENDING_TRIES = 3;
/** Nothing was lent, borrowed, taken back or paid back between the two. */
function sameLoans(a: ReadonlyMap<number, HlLoan>, b: ReadonlyMap<number, HlLoan>): boolean {
  const same = (of: 'supply' | 'borrow', token: number) => (a.get(token)?.[of].basis ?? ZERO) === (b.get(token)?.[of].basis ?? ZERO);
  return [...new Set([...a.keys(), ...b.keys()])].every((token) => same('supply', token) && same('borrow', token));
}

/** The entry of the withdrawal signed with `nonce`: a fast one's `send`, or the bridge's `withdraw`. */
function withdrawalIn(updates: readonly Json[], nonce: string): ListedWithdrawal | null {
  for (const entry of updates) {
    const { time, hash, delta: raw } = obj(entry, 'ledger update');
    const delta = obj(raw, 'ledger delta');
    if (delta.type === 'send' && String(delta.nonce) === nonce && String(delta.destination).toLowerCase() === USDC_SYSTEM_ADDRESS)
      return { type: 'send', time, hash, delta };
    if (delta.type === 'withdraw' && String(delta.nonce) === `${nonce}000`) return { type: 'withdraw', time, hash, delta };
  }
  return null;
}

const SCHEDULED_CANCEL_SETTLE_MS = 5_000;

const HYPEREVM_NETWORK = 'HyperEVM';

const PRICE_SAMPLE_GAP_MS = 60_000;
const PRICE_SAMPLES_KEPT = 240;

const PORTFOLIO_RANGE: Record<UserVenueHistoryRange, string> = {
  day: 'perpDay',
  week: 'perpWeek',
  month: 'perpMonth',
  all: 'perpAllTime',
};
/**
 * External: the same record for all of the account. That of the futures leaves cents out at every change, up to $337.85 in all, and has no dollar of a
 * balance that stands behind everything (1,064 accounts, 1 January 2027).
 */
const PORTFOLIO_WHOLE: Record<UserVenueHistoryRange, string> = { day: 'day', week: 'week', month: 'month', all: 'allTime' };

const ABSTRACTION_MODE: Readonly<Record<string, VenueAccountMode>> = {
  default: 'standard',
  disabled: 'standard',
  unifiedAccount: 'unified',
  portfolioMargin: 'portfolio_margin',
};

const BUILDER_REQUIRED_MODE: VenueAccountMode = 'standard';

const OLDER_CANDLES_SPAN = 720;
const OLDER_CANDLES_READS = 8;
const HL_CANDLE_INTERVALS: ReadonlySet<VenueCandleInterval> = new Set([
  '1m',
  '3m',
  '5m',
  '15m',
  '30m',
  '1h',
  '2h',
  '4h',
  '12h',
  '1d',
  '1w',
]);

type OrdersIn = (list: string) => Promise<readonly { [key: string]: Json }[] | null>;
/** Orders that couldn't be read count as resting. */
function restingOf(orders: Awaited<ReturnType<OrdersIn>>): Resting {
  if (!orders) return { futures: true, any: true, coins: true };
  const opens = orders.filter((one) => one.reduceOnly !== true);
  const coins = opens.filter((one) => NON_PERP_COIN.test(String(one.coin))).length;
  return { futures: opens.length > coins, any: opens.length > 0, coins: coins > 0 };
}

/** What an account whose lists each have money of their own keeps beside the main one, and what the venue said of each. */
interface SeparateMoney extends Pick<UserVenueAccountSummary, 'dexEquity' | 'freeOn'> {
  readonly states: readonly (readonly [dex: string, state: { [key: string]: Json }])[];
}

function openInterestOf(m: HlMarket, openInterests: ReadonlyMap<string, Amount>): UserVenueMarket['openInterest'] {
  const size = m.kind === 'perpetual' ? openInterests.get(m.coin) : undefined;
  if (size === undefined) return { known: false };
  if (m.dex === null) return { known: true, value: { size, capSize: null } };
  const cap = m.dex.openInterestCapNotional;
  return { known: true, value: { size, capSize: null, capNotional: cap === null ? { known: false } : { known: true, value: cap } } };
}

export function marginAccountOf(m: HlMarket): UserVenueMarket['marginAccount'] {
  if (m.kind !== 'perpetual' || m.dex === null || m.dex.collateral === null) return { known: false };
  return {
    known: true,
    value: { name: `${m.dex.fullName} margin`, collateralAsset: m.dex.collateral.name, marginMode: m.onlyIsolated ? 'isolated' : 'cross' },
  };
}

function venueLiquidationPx(px: Json | undefined): LiquidationPrice {
  if (typeof px === 'string') return { known: true, value: amt(px, 'liquidationPx') };
  return px === null ? { known: false, none: true } : { known: false };
}

function firstChargeAfter(nowMs: number, publishedMs: number, intervalMs: number): Date {
  const chargesSincePublished = Math.max(0, Math.floor((nowMs - publishedMs) / intervalMs) + 1);
  return new Date(publishedMs + chargesSincePublished * intervalMs);
}

/** What the venue last said about its perpetuals, as it came: each DEX's own listing and the coming funding. Null: not read. */
interface PerpTexts {
  readonly ctxs: readonly (string | null)[];
  readonly predicted: string | null;
}

const samePerpTexts = (a: PerpTexts, b: PerpTexts): boolean =>
  a.predicted === b.predicted && a.ctxs.length === b.ctxs.length && a.ctxs.every((text, i) => text === b.ctxs[i]);

interface PerpPrice {
  readonly coin: string;
  readonly mark: Amount;
  readonly oracle: Amount | undefined;
}

/** The public list of markets and all it was made from. It is long and asked for all the time, and most of the time nothing in it has moved. */
interface MadeList {
  readonly list: readonly UserVenueMarket[];
  readonly index: MarketIndex;
  readonly texts: PerpTexts;
  readonly prices: readonly PerpPrice[];
  readonly fromMs: number;
  /** A funding time that passes and a home market that opens change the list by themselves; those hours are whole minutes. */
  readonly untilMs: number;
}

interface MadeOrderHistory {
  readonly list: readonly UserVenueOrderRecord[];
  readonly text: string;
  readonly index: MarketIndex | null;
  readonly closedSizesVersion: number;
  readonly leverages: readonly (readonly [string, number | null])[];
}

/** External: the first piece of an order over time follows its start by 2 to 3 seconds, and each next one by half a minute. */
const FIRST_PIECE_MS = 2 * 60_000;
const TWAP_PIECES = {
  request: (user: string, startTime: number): Record<string, Json> => ({ type: 'userTwapSliceFillsByTime', user, startTime }),
  unwrap: (entry: Json): { [key: string]: Json } => obj(obj(entry, 'twap slice fill').fill, 'twap slice fill.fill'),
  what: 'twap slice fills',
};

/** External: a claim in dollars names no token (`token: ""`), one in another coin names it. */
const claimedIn = (delta: { readonly [key: string]: Json }): string => str(delta.token, 'rewardsClaim token') || PERP_QUOTE;

/** How one order is asked for: by our own name for it, or by the exchange's number. */
export const orderAsked = (user: string, name: string) => ({ type: 'orderStatus', user, oid: numberOfOrder(name) ?? name.toLowerCase() });

export abstract class HyperliquidReads extends HyperliquidCore {
  private madeList: MadeList | null = null;
  private readonly madeHistories = new Map<string, MadeOrderHistory>();
  private closedSizesVersion = 0;
  /** Withdrawals the venue has listed, by account and signed nonce. */
  private readonly listedWithdrawals = new Map<string, ListedWithdrawal>();
  private readonly withdrawalsLookedMs = new Map<string, number>();
  private readonly longLedgers = new Map<string, LongLedger>();
  /** Accounts whose one-time opening fee is paid. It never comes back, so their list of moves isn't read for it again. */
  private readonly opened = new Set<string>();
  /** The second answer about the loans of an account is the first one of its next reading. */
  private readonly lastLoans = new Map<string, ReadonlyMap<number, HlLoan>>();
  private readonly priceSamples = new Map<string, { mark: VenuePriceSample[]; index: VenuePriceSample[] }>();

  protected constructor(options: HyperliquidOptions, network: HlNetwork, openStream?: OpenMarketStream) {
    super(options, network, openStream);
  }

  async markets(account: UserVenueAccount | null): Promise<AsOf<readonly UserVenueMarket[]>> {
    const index = await this.loadMarkets();
    const { bySymbol } = index;
    const own = account ? accountFeeRates(obj(await this.info({ type: 'userFees', user: this.user(account) }), 'userFees')) : null;
    const texts = await this.perpTexts();
    const now = this.clock();
    const fromMs = now.getTime();
    const made = own === null ? this.madeList : null;
    if (made && made.index === index && fromMs >= made.fromMs && fromMs < made.untilMs && samePerpTexts(made.texts, texts)) {
      for (const p of made.prices) this.keepPrices(p.coin, p.mark, p.oracle);
      return this.asOf(made.list);
    }
    const { marks, fundingOf, openInterests, prices, nextFundingMs } = this.perpFigures(texts, now);
    const known = <T>(value: T | undefined): MaybeKnown<T> => (value === undefined ? { known: false } : { known: true, value });
    const homeTerms = homeTermsAt(now);
    const list: UserVenueMarket[] = [...bySymbol.values()].map((m) => {
      const read: ReadMarketTerms = {
        symbol: m.symbol,
        kind: m.kind,
        baseAsset: m.base,
        quoteAsset: m.quote,
        marginBalance: m.kind === 'perpetual' ? PERP_COLLATERAL_ASSET : null,
        orderTypes: ['limit', 'market'],
        timeInForce: ['GTC', 'IOC', 'ALO'],
        marginModes: m.kind === 'spot' ? [] : m.onlyIsolated ? ['isolated'] : ['cross', 'isolated'],
        maxLeverageBps: m.maxLeverage === null ? null : m.maxLeverage * BPS_PER_X,
        tickSize: unit((m.kind === 'spot' ? SPOT_MAX_DECIMALS : PERP_MAX_DECIMALS) - m.szDecimals),
        priceSignificantFigures: MAX_PRICE_SIG_FIGS,
        lotSize: unit(m.szDecimals),
        minOrderNotional: MIN_ORDER_NOTIONAL,
        maxOpenOrders: DEFAULT_MAX_OPEN_ORDERS,
        ...(own ? marketFeeRates(own[m.kind], m.feeTerms) : { makerFeeBps: { known: false }, takerFeeBps: { known: false } }),
        feeTerms: m.feeTerms,
        builderFeeCapBps: { known: true, value: BUILDER_FEE_CAP_BPS[m.kind] },
        // External: "Stop orders" and "take profit orders" are "triggered when the mark price reaches the trigger price", on
        // perpetuals (Hyperliquid's order-types page, read 27 Nov 2026); a spot market takes none here.
        triggerSources: m.kind === 'perpetual' ? ['mark'] : [],
        status: 'trading',
        contractSize: m.kind === 'perpetual' ? { known: true, value: PERP_CONTRACT_SIZE } : { known: false },
        mark: known(m.kind === 'perpetual' ? marks.get(m.coin) : undefined),
        funding: m.kind === 'perpetual' ? fundingOf(m) : { known: false },
        openInterest: openInterestOf(m, openInterests),
        marginTiers: known(m.marginTiers ?? undefined),
        ...homeTerms(m.coin),
      };
      const listedBy: UserVenueMarket['listedBy'] = m.dex
        ? { known: true, value: { kind: 'hip3', name: m.dex.fullName } }
        : { known: false };
      return { ...read, ...unreadMarketTerms(), listedBy, marginAccount: marginAccountOf(m) };
    });
    if (own === null) {
      const nextMinuteMs = (Math.floor(fromMs / 60_000) + 1) * 60_000;
      this.madeList = { list: Object.freeze(list), index, texts, prices, fromMs, untilMs: Math.min(nextMinuteMs, nextFundingMs) };
    }
    return this.asOf(list);
  }

  private async perpTexts(): Promise<PerpTexts> {
    const [ctxs, predicted] = await Promise.all([
      this.perDex((dex) =>
        this.infoText({ type: 'metaAndAssetCtxs', ...dex }).catch((error: unknown) => {
          if (dex.dex === undefined) this.warn(`venue listing: marks left not known: ${messageOf(error)}`);
          return null;
        }),
      ),
      this.infoText({ type: 'predictedFundings' }).catch((error: unknown) => {
        this.warn(`venue listing: funding left not known: ${messageOf(error)}`);
        return null;
      }),
    ]);
    return { ctxs, predicted };
  }

  private perpFigures(
    texts: PerpTexts,
    now: Date,
  ): {
    marks: Map<string, Amount>;
    fundingOf: (m: HlMarket) => UserVenueFundingRead;
    openInterests: Map<string, Amount>;
    prices: readonly PerpPrice[];
    nextFundingMs: number;
  } {
    const marks = new Map<string, Amount>();
    const prices: PerpPrice[] = [];
    const openInterests = new Map<string, Amount>();
    const fundings = new Map<string, UserVenueFunding>();
    const unreadable = new Set<string>();
    const publishesNone = new Set<string>();
    const readOut = <T extends Json>(text: string | null, read: (answer: Json) => T, unread: (error: unknown) => void): T | null => {
      if (text === null) return null;
      try {
        return read(parseJson(text));
      } catch (error) {
        unread(error);
        return null;
      }
    };
    const ctxs = texts.ctxs.map((text, i) =>
      readOut(
        text,
        (answer) => arr(answer, 'metaAndAssetCtxs'),
        (error) => {
          if (i === 0) this.warn(`venue listing: marks left not known: ${messageOf(error)}`);
        },
      ),
    );
    const predicted = readOut(
      texts.predicted,
      (answer) => answer,
      (error) => this.warn(`venue listing: funding left not known: ${messageOf(error)}`),
    );
    ctxs.forEach((both, dexIndex) => {
      if (!both) return;
      const meta = both[0];
      const universe = meta && typeof meta === 'object' && !Array.isArray(meta) && Array.isArray(meta.universe) ? meta.universe : [];
      const assetCtxs = Array.isArray(both[1]) ? both[1] : [];
      universe.forEach((u, i) => {
        const ctx = assetCtxs[i];
        if (!u || typeof u !== 'object' || Array.isArray(u) || typeof u.name !== 'string') return;
        if (!ctx || typeof ctx !== 'object' || Array.isArray(ctx) || typeof ctx.markPx !== 'string') return;
        const mark = this.figure(() => amt(ctx.markPx, 'markPx'), `mark for ${u.name}`);
        if (mark !== undefined) {
          marks.set(u.name, mark);
          const oracle =
            typeof ctx.oraclePx === 'string' ? this.figure(() => amt(ctx.oraclePx, 'oraclePx'), `oracle for ${u.name}`) : undefined;
          prices.push({ coin: u.name, mark, oracle });
          this.keepPrices(u.name, mark, oracle);
        }
        // External: predictedFundings "is only supported for the first perp dex", so a named DEX's rate is the hourly one its own
        // context publishes; funding is paid every hour (Hyperliquid's perpetuals info endpoint and funding pages, read 22 Dec 2026).
        if (dexIndex !== 0 && ctx.funding == null) publishesNone.add(u.name);
        if (dexIndex !== 0 && typeof ctx.funding === 'string') {
          const rate = this.figure(() => amt(ctx.funding, 'funding'), `funding for ${u.name}`);
          if (rate !== undefined)
            fundings.set(u.name, {
              rate,
              intervalSeconds: HOUR_MS / 1000,
              nextFundingAt: firstChargeAfter(now.getTime(), 0, HOUR_MS),
            });
        }
        if (typeof ctx.openInterest !== 'string') return;
        const open = this.figure(() => amt(ctx.openInterest, 'openInterest'), `open interest for ${u.name}`);
        if (open !== undefined) openInterests.set(u.name, open);
      });
    });
    if (Array.isArray(predicted)) {
      for (const row of predicted) {
        if (!Array.isArray(row) || typeof row[0] !== 'string' || !Array.isArray(row[1])) continue;
        const own = row[1].find((v) => Array.isArray(v) && v[0] === 'HlPerp');
        const f = Array.isArray(own) && own[1] && typeof own[1] === 'object' && !Array.isArray(own[1]) ? own[1] : null;
        if (f) unreadable.add(row[0]);
        if (!f || typeof f.fundingRate !== 'string' || typeof f.nextFundingTime !== 'number' || typeof f.fundingIntervalHours !== 'number')
          continue;
        if (f.fundingIntervalHours <= 0) continue;
        const rate = this.figure(() => amt(f.fundingRate, 'fundingRate'), `funding for ${row[0]}`);
        if (rate === undefined) continue;
        const nextFundingAt = firstChargeAfter(now.getTime(), f.nextFundingTime, f.fundingIntervalHours * HOUR_MS);
        fundings.set(row[0], { rate, intervalSeconds: f.fundingIntervalHours * 3600, nextFundingAt });
      }
    }
    const fundingOf = (m: HlMarket): UserVenueFundingRead => {
      const value = fundings.get(m.coin);
      if (value !== undefined) return { known: true, value };
      const answered = m.dex === null ? Array.isArray(predicted) && !unreadable.has(m.coin) : publishesNone.has(m.coin);
      return answered ? { known: false } : { known: false, unread: true };
    };
    const nextFundingMs = Math.min(...[...fundings.values()].map((f) => f.nextFundingAt.getTime()));
    return { marks, fundingOf, openInterests, prices, nextFundingMs };
  }

  private figure(read: () => Amount, what: string): Amount | undefined {
    try {
      return read();
    } catch (error) {
      this.warn(`venue listing: ${what} left not known: ${messageOf(error)}`);
      return undefined;
    }
  }

  /** External: `nSigFigs` joins the levels at 2, 3 or 4 leading figures; left out, each level is a price of its own. */
  async l2Book(symbol: string, figures?: VenueBookFigures): Promise<AsOf<HlBook>> {
    const m = await this.market(symbol);
    const book = obj(await this.info({ type: 'l2Book', coin: m.coin, ...(figures ? { nSigFigs: figures } : {}) }), 'l2Book');
    const [bids, asks] = arr(book.levels, 'l2Book levels');
    const side = (levels: Json | undefined, what: string): HlBookLevel[] =>
      arr(levels, what).map((l) => {
        const level = obj(l, `${what}[]`);
        return { price: amt(level.px, 'px'), size: amt(level.sz, 'sz') };
      });
    return this.asOf(
      { symbol: m.symbol, bids: side(bids, 'bids'), asks: side(asks, 'asks') },
      typeof book.time === 'number' ? book.time : undefined,
    );
  }

  async book(symbol: string, depth: number): Promise<AsOf<VenueBook>> {
    if (!Number.isSafeInteger(depth) || depth < 1) throw new RangeError(`book depth must be a whole number above 0, not ${depth}`);
    const read = await this.l2Book(symbol);
    const side = (levels: readonly HlBookLevel[]): VenueBookLevel[] =>
      levels.slice(0, depth).map((l) => ({ price: l.price, amount: l.size }));
    const timeMs = read.reportedAt?.getTime();
    let sequence: number | undefined;
    if (timeMs !== undefined) {
      const seq = this.nextBookSequence(read.value.symbol, timeMs, bookDigest(read.value.bids, read.value.asks));
      if (!seq.ok) throw refusal(this.venue.id, 'venue_down', seq.reason);
      sequence = seq.sequence;
    }
    return {
      ...read,
      value: {
        symbol: read.value.symbol,
        bids: side(read.value.bids),
        asks: side(read.value.asks),
        ...(sequence !== undefined ? { sequence } : {}),
      },
    };
  }

  async wideBook(symbol: string, figures: VenueBookFigures): Promise<AsOf<VenueBook>> {
    if (!VENUE_BOOK_FIGURES.includes(figures)) throw new RangeError(`a wide book keeps 2, 3 or 4 figures, not ${figures}`);
    const read = await this.l2Book(symbol, figures);
    const side = (levels: readonly HlBookLevel[]): VenueBookLevel[] => levels.map((l) => ({ price: l.price, amount: l.size }));
    return { ...read, value: { symbol: read.value.symbol, bids: side(read.value.bids), asks: side(read.value.asks) } };
  }

  watchBook(symbol: string, depth: number, listener: VenueBookListener): () => void {
    if (!Number.isSafeInteger(depth) || depth < 1) throw new RangeError(`book depth must be a whole number above 0, not ${depth}`);
    const stream = this.marketStream;
    if (stream === null) {
      listener.onRefusal({
        venueId: this.venue.id,
        code: 'venue_down',
        detail: `${this.venue.displayName}: no live market stream is enabled for book pushes`,
      });
      return () => {};
    }
    let stopped = false;
    let unwatch: (() => void) | null = null;
    const refuse = (detail: string) => {
      if (!stopped) listener.onRefusal({ venueId: this.venue.id, code: 'venue_down', detail });
    };
    void this.market(symbol).then(
      (m) => {
        if (stopped) return;
        unwatch = stream.watchBook(m.coin, {
          onBook: ({ payload, timeMs }) => {
            if (stopped) return;
            try {
              const [rawBids, rawAsks] = arr(payload.levels, 'l2Book levels');
              const parseSide = (levels: Json | undefined, what: string): HlBookLevel[] =>
                arr(levels, what).map((l) => {
                  const level = obj(l, `${what}[]`);
                  return { price: amt(level.px, 'px'), size: amt(level.sz, 'sz') };
                });
              const bidsAll = parseSide(rawBids, 'bids');
              const asksAll = parseSide(rawAsks, 'asks');
              const seq = this.nextBookSequence(m.symbol, timeMs, bookDigest(bidsAll, asksAll));
              if (!seq.ok) {
                this.markBookDropped(m.symbol);
                refuse(seq.reason);
                return;
              }
              const toSide = (levels: readonly HlBookLevel[]): VenueBookLevel[] =>
                levels.slice(0, depth).map((l) => ({ price: l.price, amount: l.size }));
              listener.onBook(
                this.asOf(
                  {
                    symbol: m.symbol,
                    bids: toSide(bidsAll),
                    asks: toSide(asksAll),
                    sequence: seq.sequence,
                  },
                  timeMs,
                ),
              );
            } catch (err) {
              this.markBookDropped(m.symbol);
              refuse(`${m.symbol}: unreadable l2Book push: ${messageOf(err)}`);
            }
          },
          onRefusal: (detail) => {
            this.markBookDropped(m.symbol);
            refuse(detail);
          },
        });
      },
      (err: unknown) => {
        if (stopped) return;
        if (err instanceof VenueRefusalError) listener.onRefusal(err.refusal);
        else refuse(messageOf(err));
      },
    );
    return () => {
      stopped = true;
      unwatch?.();
      unwatch = null;
    };
  }

  watchTrades(symbol: string, listener: VenueTradesListener): () => void {
    const stream = this.marketStream;
    if (stream === null) {
      listener.onRefusal({
        venueId: this.venue.id,
        code: 'venue_down',
        detail: `${this.venue.displayName}: no live market stream is enabled for trade pushes`,
      });
      return () => {};
    }
    let stopped = false;
    let unwatch: (() => void) | null = null;
    const refuse = (detail: string) => {
      if (!stopped) listener.onRefusal({ venueId: this.venue.id, code: 'venue_down', detail });
    };
    void this.market(symbol).then(
      (m) => {
        if (stopped) return;
        unwatch = stream.watchTrades(m.coin, {
          onTrades: (rows) => {
            if (stopped) return;
            let prints: VenuePrint[];
            try {
              prints = rows.map((raw) => printOf(m.symbol, raw));
            } catch (err) {
              refuse(`${m.symbol}: unreadable trades push: ${messageOf(err)}`);
              return;
            }
            listener.onTrades(prints);
          },
          onRefusal: refuse,
        });
      },
      (err: unknown) => {
        if (stopped) return;
        if (err instanceof VenueRefusalError) listener.onRefusal(err.refusal);
        else refuse(messageOf(err));
      },
    );
    return () => {
      stopped = true;
      unwatch?.();
      unwatch = null;
    };
  }

  watchMarks(listener: VenueMarksListener): () => void {
    const stream = this.marketStream;
    const refuse = (detail: string) => listener.onRefusal({ venueId: this.venue.id, code: 'venue_down', detail });
    if (stream === null) {
      refuse(`${this.venue.displayName}: no live market stream is enabled for mark pushes`);
      return () => {};
    }
    let stopped = false;
    let reading: Promise<unknown> = Promise.resolve();
    let known: ReadonlyMap<string, HlMarket> | null = null;
    const all = new Map<string, string>();
    const tell = async (changed: ReadonlyMap<string, string>, whole: boolean) => {
      const { byCoin } = await this.loadMarkets();
      if (stopped) return;
      const relisted = known !== null && known !== byCoin && [...byCoin.keys()].some((coin) => !known?.has(coin));
      known = byCoin;
      const marks: { symbol: string; mark: Amount }[] = [];
      for (const [coin, mark] of relisted ? all : changed) {
        const m = byCoin.get(coin);
        if (m?.kind === 'perpetual') marks.push({ symbol: m.symbol, mark: amt(mark, `mark of ${coin}`) });
      }
      const value: VenueMarksUpdate = { whole: whole || relisted, marks };
      listener.onMarks(this.asOf(value));
    };
    const inOrder = (run: () => Promise<void> | void) => {
      reading = reading.then(run).catch((err: unknown) => {
        if (!stopped) refuse(messageOf(err));
      });
    };
    const unwatch = stream.watchMarks({
      onMarks: (pushed, whole) => {
        if (whole) all.clear();
        for (const [coin, mark] of pushed) all.set(coin, mark);
        const changed = new Map(pushed);
        inOrder(() => tell(changed, whole));
      },
      onRefusal: (detail) => inOrder(() => (stopped ? undefined : refuse(detail))),
    });
    return () => {
      stopped = true;
      unwatch();
    };
  }

  async mids(): Promise<AsOf<ReadonlyMap<string, Amount>>> {
    const { byCoin } = await this.loadMarkets();
    const answers = await this.perDex(async (dex) => obj(await this.info({ type: 'allMids', ...dex }), 'allMids'));
    const out = new Map<string, Amount>();
    for (const [coin, px] of answers.flatMap((answer) => Object.entries(answer))) {
      const m = byCoin.get(coin);
      if (m) out.set(m.symbol, amt(px, `mid of ${coin}`));
    }
    return this.asOf(out);
  }

  async bestPrices(symbol: string): Promise<AsOf<VenueBestPrices>> {
    const read = await this.l2Book(symbol);
    return {
      ...read,
      value: { symbol: read.value.symbol, bid: read.value.bids[0]?.price ?? null, ask: read.value.asks[0]?.price ?? null },
    };
  }

  async perpetualPrices(): Promise<AsOf<readonly VenuePerpetualPrice[]>> {
    const { byCoin } = await this.loadMarkets();
    const failed: unknown[] = [];
    const read = await this.perDex(async (dex) => {
      try {
        return arr(await this.info({ type: 'metaAndAssetCtxs', ...dex }), 'metaAndAssetCtxs');
      } catch (error) {
        failed.push(error);
        this.warn(`perpetual prices: ${typeof dex.dex === 'string' ? dex.dex : 'main'} dex left out: ${messageOf(error)}`);
        return null;
      }
    });
    const dexes = read.filter((both): both is Json[] => both !== null);
    if (dexes.length === 0 && failed.length > 0) throw failed[0];
    const optional = (value: Json | undefined, what: string): Amount | undefined =>
      typeof value === 'string' ? amt(value, what) : undefined;
    const list: VenuePerpetualPrice[] = [];
    for (const both of dexes) {
      const universe = arr(obj(both[0], 'metaAndAssetCtxs meta').universe, 'metaAndAssetCtxs universe');
      const ctxs = arr(both[1], 'asset contexts');
      universe.forEach((u, i) => {
        const coin = str(obj(u, 'universe entry').name, 'universe name');
        const m = byCoin.get(coin);
        const ctx = ctxs[i] === undefined ? undefined : obj(ctxs[i], 'asset ctx');
        if (!m || m.kind !== 'perpetual' || !ctx || typeof ctx.markPx !== 'string') return;
        const published = {
          indexPrice: optional(ctx.oraclePx, 'oraclePx'),
          openPrice: optional(ctx.prevDayPx, 'prevDayPx'),
          baseVolume: optional(ctx.dayBaseVlm, 'dayBaseVlm'),
          volume: optional(ctx.dayNtlVlm, 'dayNtlVlm'),
        };
        const price: VenuePerpetualPrice = { symbol: m.symbol, markPrice: amt(ctx.markPx, 'markPx') };
        for (const [key, value] of Object.entries(published)) if (value !== undefined) Object.assign(price, { [key]: value });
        this.keepPrices(coin, price.markPrice, published.indexPrice);
        list.push(price);
      });
    }
    list.sort((a, b) => a.symbol.localeCompare(b.symbol));
    return this.asOf(list);
  }

  async priceHistory(
    symbol: string,
    kind: 'mark' | 'index',
    since: Date,
  ): Promise<AsOf<{ known: true; value: readonly VenuePriceSample[] } | { known: false; reason: string }>> {
    const m = await this.market(symbol);
    if (m.kind !== 'perpetual') throw refusal(this.venue.id, 'not_offered', `${symbol} is cash spot: it has no ${kind} price`);
    const now = (await this.perpetualPrices()).value.find((p) => p.symbol === m.symbol);
    const samples = this.priceSamples.get(m.coin)?.[kind] ?? [];
    if (kind === 'index' && now?.indexPrice === undefined && samples.length === 0)
      return this.asOf({ known: false, reason: `${this.venue.displayName} publishes no index for ${m.symbol}` });
    return this.asOf({ known: true, value: samples.filter((x) => x.sampledAt.getTime() >= since.getTime()) });
  }

  private keepPrices(coin: string, mark: Amount, index: Amount | undefined): void {
    let kept = this.priceSamples.get(coin);
    if (!kept) {
      kept = { mark: [], index: [] };
      this.priceSamples.set(coin, kept);
    }
    const at = this.clock();
    const keep = (list: VenuePriceSample[], price: Amount | undefined) => {
      if (price === undefined) return;
      const last = list.at(-1);
      if (last && Math.floor(last.sampledAt.getTime() / PRICE_SAMPLE_GAP_MS) === Math.floor(at.getTime() / PRICE_SAMPLE_GAP_MS)) {
        list[list.length - 1] = { sampledAt: at, price };
        return;
      }
      list.push({ sampledAt: at, price });
      if (list.length > PRICE_SAMPLES_KEPT) list.shift();
    };
    keep(kept.mark, mark);
    keep(kept.index, index);
  }

  async spotDays(): Promise<AsOf<readonly VenueSpotDay[]>> {
    const { byCoin } = await this.loadMarkets();
    const both = arr(await this.info({ type: 'spotMetaAndAssetCtxs' }), 'spotMetaAndAssetCtxs');
    const optional = (value: Json | undefined, what: string): Amount | undefined =>
      typeof value === 'string' ? amt(value, what) : undefined;
    const list: VenueSpotDay[] = [];
    for (const raw of arr(both[1], 'spot asset contexts')) {
      const ctx = obj(raw, 'spot asset ctx');
      const m = typeof ctx.coin === 'string' ? byCoin.get(ctx.coin) : undefined;
      if (!m || m.kind !== 'spot') continue;
      const published = {
        openPrice: optional(ctx.prevDayPx, 'prevDayPx'),
        baseVolume: optional(ctx.dayBaseVlm, 'dayBaseVlm'),
        volume: optional(ctx.dayNtlVlm, 'dayNtlVlm'),
      };
      const day: VenueSpotDay = { symbol: m.symbol };
      for (const [key, value] of Object.entries(published)) if (value !== undefined) Object.assign(day, { [key]: value });
      list.push(day);
    }
    list.sort((a, b) => a.symbol.localeCompare(b.symbol));
    return this.asOf(list);
  }

  async trades(symbol: string, limit: number): Promise<AsOf<readonly VenuePrint[]>> {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError(`trades limit must be a whole number above 0, not ${limit}`);
    const m = await this.market(symbol);
    const rows = arr(await this.info({ type: 'recentTrades', coin: m.coin }), 'recentTrades').map((raw) => printOf(m.symbol, raw));
    rows.sort((x, y) => y.tradedAt.getTime() - x.tradedAt.getTime());
    return this.asOf(rows.slice(0, limit), rows[0]?.tradedAt.getTime());
  }

  async fundingHistory(symbol: string, since: Date): Promise<AsOf<readonly VenueFundingRow[]>> {
    const m = await this.market(symbol);
    if (m.kind !== 'perpetual') throw refusal(this.venue.id, 'not_offered', `${symbol} is not a perpetual: it pays no funding`);
    const sinceMs = since.getTime();
    const rows = arr(await this.info({ type: 'fundingHistory', coin: m.coin, startTime: sinceMs }), 'fundingHistory').flatMap((raw) => {
      const r = obj(raw, 'fundingHistory[]');
      const at = int(r.time, 'funding time');
      if (at < sinceMs) return [];
      return {
        fundingAt: new Date(at),
        rate: amt(r.fundingRate, 'fundingRate'),
        premium: typeof r.premium === 'string' ? amt(r.premium, 'premium') : null,
      };
    });
    rows.sort((x, y) => x.fundingAt.getTime() - y.fundingAt.getTime());
    return this.asOf(rows);
  }

  async candles(
    symbol: string,
    interval: VenueCandleInterval,
    query: number | { readonly limit: number; readonly since?: Date; readonly openBefore?: Date },
  ): Promise<AsOf<readonly VenueCandle[]>> {
    const { limit, since, openBefore } = typeof query === 'number' ? { limit: query, since: undefined, openBefore: undefined } : query;
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError(`candle limit must be a whole number above 0, not ${limit}`);
    if (!HL_CANDLE_INTERVALS.has(interval)) throw refusal(this.venue.id, 'not_offered', `this venue publishes no ${interval} candles`);
    const m = await this.market(symbol);
    const stepMs = VENUE_CANDLE_INTERVALS[interval] * 1000;
    const now = (Math.floor(this.clock().getTime() / stepMs) + 1) * stepMs;
    let end = Math.min(openBefore?.getTime() ?? now, now);
    const span = (openBefore ? Math.max(limit, OLDER_CANDLES_SPAN) : limit) * stepMs;
    let rows: VenueCandle[] = [];
    for (let reads = 0; reads < OLDER_CANDLES_READS; reads += 1) {
      const startTime = Math.max(since ? since.getTime() : 0, end - span);
      const held = arr(
        await this.info({ type: 'candleSnapshot', req: { coin: m.coin, interval, startTime, endTime: end - 1 } }),
        'candleSnapshot',
      );
      rows = held.flatMap((raw) => {
        const c = obj(raw, 'candleSnapshot[]');
        if (c.n === 0) return [];
        const openAt = new Date(int(c.t, 't'));
        if (openBefore && openAt >= openBefore) return [];
        return {
          openAt,
          openPrice: amt(c.o, 'o'),
          highPrice: amt(c.h, 'h'),
          lowPrice: amt(c.l, 'l'),
          closePrice: amt(c.c, 'c'),
          baseVolume: amt(c.v, 'v'),
        };
      });
      if (rows.length > 0 || held.length === 0 || !openBefore || since) break;
      end = startTime;
    }
    rows.sort((x, y) => x.openAt.getTime() - y.openAt.getTime());
    return this.asOf(rows.slice(-limit));
  }

  async balances(account: UserVenueAccount): Promise<AsOf<readonly UserVenueBalance[]>> {
    const user = this.user(account);
    const [mode, { spot, perps, perp, time }] = await Promise.all([this.reportedMode(account), this.spotAndPerps(user)]);
    const list: UserVenueBalance[] = [];
    if (mode === 'unified' || mode === 'portfolio_margin') {
      const states = [perp, ...(await this.usdcDexStates(user))];
      for (const row of spot) list.push(row.asset === PERP_QUOTE ? withPositionMargin(row, states) : row);
    } else {
      list.push(...spot);
      for (const p of perps) list.push(withPositionMargin({ ...p, asset: PERP_COLLATERAL_ASSET }, [perp]));
    }
    list.sort((a, b) => a.asset.localeCompare(b.asset));
    return this.asOf(list, time);
  }

  /**
   * External: the account's mode weighs 20 and these two reads weigh 2 each. `accountValue` is `totalRawUsd` plus what the open
   * positions are worth, a short one counted below zero, so a moving price never touches `totalRawUsd`.
   */
  async balanceGlance(account: UserVenueAccount): Promise<AsOf<UserVenueBalanceGlance>> {
    const { spot, perps, perp, time } = await this.spotAndPerps(this.user(account));
    const raw = obj(perp.marginSummary, 'marginSummary').totalRawUsd;
    return this.asOf(
      {
        spot: spot.map(({ asset, total }) => ({ asset, total })),
        perps: {
          asset: PERP_COLLATERAL_ASSET,
          total: perps.reduce((sum, p) => add(sum, p.total), ZERO),
          settled: raw === undefined ? null : amt(raw, 'totalRawUsd'),
        },
      },
      time,
    );
  }

  async accountMode(account: UserVenueAccount): Promise<AsOf<UserVenueAccountMode>> {
    const user = this.user(account);
    const [mode, both] = await Promise.all([this.reportedMode(account), this.spotAndPerps(user)]);
    const standard = mode === 'standard';
    return this.asOf({ mode, spot: standard ? both.spot : null, perps: standard ? both.perps : null, actions: null }, both.time);
  }

  protected async reportedMode(account: UserVenueAccount, { fresh = false }: { fresh?: boolean } = {}): Promise<VenueAccountMode | null> {
    const reported = await this.info({ type: 'userAbstraction', user: this.user(account) }, { fresh });
    return typeof reported === 'string' ? (ABSTRACTION_MODE[reported] ?? null) : null;
  }

  async builderAccountMode(builder: string): Promise<AsOf<VenueBuilderAccountMode>> {
    const b = builder.toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(b)) throw refusal(this.venue.id, 'venue_rejected', 'builder must be a 0x address');
    const reported = await this.info({ type: 'userAbstraction', user: b }, { fresh: true });
    const mode = typeof reported === 'string' ? (ABSTRACTION_MODE[reported] ?? null) : null;
    return this.asOf({
      builder: b,
      mode: mode === null ? { known: false } : { known: true, value: mode },
      required: { known: true, value: BUILDER_REQUIRED_MODE },
    });
  }

  /** The other perp DEXs that take USDC: a unified account's one USDC balance backs their positions too. One that can't be read is left out, so what it holds stays unexplained. */
  private async usdcDexStates(user: string): Promise<{ [key: string]: Json }[]> {
    const read = await Promise.all(
      this.perpDexs.map(async (dex) => {
        try {
          const state = obj(await this.info({ type: 'clearinghouseState', user, dex }), 'clearinghouseState');
          const first = arr(state.assetPositions, 'assetPositions')[0];
          if (first === undefined) return [];
          const market = await this.marketOfCoin(str(obj(obj(first, 'assetPosition').position, 'position').coin, 'position coin'));
          return market?.dex?.collateral?.name === PERP_QUOTE ? [state] : [];
        } catch (error) {
          this.warn(`venue account: margin on the perp DEX ${dex} left not known: ${messageOf(error)}`);
          return null;
        }
      }),
    );
    return read.flatMap((states) => states ?? []);
  }

  private async spotAndPerps(
    user: string,
  ): Promise<{ spot: UserVenueBalance[]; perps: UserVenueBalance[]; perp: { [key: string]: Json }; time: number | undefined }> {
    const [perp, spotState] = await Promise.all([
      this.info({ type: 'clearinghouseState', user }),
      this.info({ type: 'spotClearinghouseState', user }),
    ]);
    const p = obj(perp, 'clearinghouseState');
    const summary = obj(p.marginSummary, 'marginSummary');
    const accountValue = amt(summary.accountValue, 'accountValue');
    const withdrawable = amt(p.withdrawable, 'withdrawable');
    const spot: UserVenueBalance[] = [];
    for (const b of arr(obj(spotState, 'spotClearinghouseState').balances, 'spot balances')) {
      const bal = obj(b, 'spot balance');
      const total = amt(bal.total, 'spot total');
      const hold = amt(bal.hold, 'spot hold');
      spot.push({ asset: str(bal.coin, 'spot coin'), free: sub(total, hold), locked: hold, total });
    }
    spot.sort((a, b) => a.asset.localeCompare(b.asset));
    const perps: UserVenueBalance[] = [
      { asset: PERP_QUOTE, free: withdrawable, locked: sub(accountValue, withdrawable), total: accountValue },
    ];
    return { spot, perps, perp: p, time: typeof p.time === 'number' ? p.time : undefined };
  }

  /**
   * Strict read of every configured USDC-collateralized HIP-3 DEX's clearinghouse state for unified margin summation.
   * Identifies USDC DEXs from DEX collateral metadata (never `assetPositions[0]`) and refuses if any configured DEX's collateral is
   * unknown or any USDC DEX state read fails, so margin is never silently under-reported.
   */
  private async usdcDexStatesStrict(user: string): Promise<[dex: string, state: { [key: string]: Json }][]> {
    if (this.perpDexs.length === 0) return [];
    let { dexCollateral } = await this.loadMarkets();
    if (this.perpDexs.some((dex) => !dexCollateral.get(dex))) {
      ({ dexCollateral } = await this.loadMarkets(true));
    }
    const usdcDexs: string[] = [];
    for (const dex of this.perpDexs) {
      const asset = dexCollateral.get(dex);
      if (asset === undefined || asset === null) {
        throw refusal(
          this.venue.id,
          'venue_down',
          `venue account: collateral asset of perp DEX ${dex} is not known, so unified margin cannot be summed`,
        );
      }
      if (asset === PERP_QUOTE) usdcDexs.push(dex);
    }
    return Promise.all(
      usdcDexs.map(async (dex): Promise<[string, { [key: string]: Json }]> => [
        dex,
        obj(await this.info({ type: 'clearinghouseState', user, dex }), `clearinghouseState ${dex}`),
      ]),
    );
  }

  /** Standard accounts keep a signed balance on each DEX, even without a position. A partial set can't be used as a total. */
  private async separateMoney(user: string): Promise<SeparateMoney> {
    try {
      const listing = this.loadMarkets();
      const value = await Promise.all(
        this.perpDexs.map(async (dex) => {
          const [{ dexEquityAssets }, raw] = await Promise.all([listing, this.info({ type: 'clearinghouseState', user, dex })]);
          const asset = dexEquityAssets.get(dex);
          if (!asset) throw new Error(`unverified collateral on ${dex}`);
          const state = obj(raw, 'clearinghouseState');
          const summary = obj(state.marginSummary, 'marginSummary');
          const equity = amt(summary.accountValue, 'accountValue');
          const usedMargin = amt(summary.totalMarginUsed, 'totalMarginUsed');
          return { dex, asset, equity, usedMargin, free: amt(state.withdrawable, 'withdrawable'), state };
        }),
      );
      return {
        dexEquity: { known: true, value: value.map(({ dex, asset, equity, usedMargin }) => ({ dex, asset, equity, usedMargin })) },
        freeOn: value.map(({ dex, free }) => ({ dex, free })),
        states: value.map(({ dex, state }) => [dex, state]),
      };
    } catch (error) {
      this.warn(`venue account: separate futures equity left unknown: ${messageOf(error)}`);
      return { dexEquity: { known: false }, freeOn: [], states: [] };
    }
  }

  async accountSummary(account: UserVenueAccount): Promise<AsOf<UserVenueAccountSummary>> {
    const user = this.user(account);
    const [rawState, { mode, spot, extraStates, separate }] = await Promise.all([
      this.info({ type: 'clearinghouseState', user }),
      this.reportedMode(account).then(
        async (
          reported,
        ): Promise<{
          readonly mode: VenueAccountMode | null;
          readonly spot: { [key: string]: Json } | null;
          readonly extraStates: readonly (readonly [dex: string, state: { [key: string]: Json }])[];
          readonly separate?: SeparateMoney;
        }> => {
          if (reported === 'standard' && this.perpDexs.length > 0)
            return { mode: reported, spot: null, extraStates: [], separate: await this.separateMoney(user) };
          if (reported === 'portfolio_margin') return { mode: reported, spot: null, extraStates: await this.usdcDexStatesStrict(user) };
          if (reported !== 'unified') return { mode: reported, spot: null, extraStates: [] };
          const [rawSpot, states] = await Promise.all([
            this.info({ type: 'spotClearinghouseState', user }),
            this.usdcDexStatesStrict(user),
          ]);
          return { mode: reported, spot: obj(rawSpot, 'spotClearinghouseState'), extraStates: states };
        },
      ),
    ]);
    const p = obj(rawState, 'clearinghouseState');
    const summary = obj(p.marginSummary, 'marginSummary');
    const one = spot ? oneBalanceOf(spot, PERP_QUOTE) : null;
    const equity = one ? one.total : amt(summary.accountValue, 'accountValue');
    let usedMargin = amt(summary.totalMarginUsed, 'totalMarginUsed');
    let maintenance = amt(p.crossMaintenanceMarginUsed, 'crossMaintenanceMarginUsed');
    for (const [, state] of extraStates) {
      usedMargin = add(usedMargin, amt(obj(state.marginSummary, 'marginSummary').totalMarginUsed, 'totalMarginUsed'));
      maintenance = add(maintenance, amt(state.crossMaintenanceMarginUsed, 'crossMaintenanceMarginUsed'));
    }
    const wholeUnknown = mode !== 'standard' && one === null;
    const leaves = one ? one.leaves : amt(p.withdrawable, 'withdrawable');
    // An account whose coins stand behind its futures too: the futures state says nothing of what it may still use or take out.
    const orders = this.restingIn(user);
    const rests = async (list: string) => restingOf(await orders(list));
    const free = one
      ? await freeOfUnified({ state: p, others: extraStates, one, rests })
      : wholeUnknown
        ? { free: null }
        : await freeOfSeparate(p, rests);
    const { states = [], ...apart } = separate ?? {};
    const heldAt = wholeUnknown ? [] : await this.heldAt([[MAIN_LIST, p], ...extraStates, ...states], orders);
    return this.asOf(
      {
        asset: mode === 'unified' || mode === 'portfolio_margin' ? PERP_QUOTE : PERP_COLLATERAL_ASSET,
        equity,
        ...free,
        ...(heldAt.length === 0 ? {} : { heldAt }),
        ...(wholeUnknown ? {} : { withdrawable: leaves }),
        usedMargin,
        maintenanceMargin: maintenance,
        marginRatio:
          !wholeUnknown && compare(equity, ZERO) > 0 ? { known: true, value: div(maintenance, equity, 'ceil') } : { known: false },
        crossAvailable: this.crossAvailableOf(p, mode, spot),
        ...apart,
        ...(mode === 'standard' ? {} : { whole: one ? { known: true, value: one.total } : { known: false } }),
      },
      typeof p.time === 'number' ? p.time : undefined,
    );
  }

  /** The markets of these lists where a new order holds more, or less, than the account's own figures say. */
  private async heldAt(
    lists: readonly (readonly [list: string, state: { [key: string]: Json }])[],
    orders: OrdersIn,
  ): Promise<NonNullable<UserVenueAccountSummary['heldAt']>> {
    const found = await Promise.all(
      lists.map(async ([list, state]) => {
        const open = arr(state.assetPositions ?? [], 'assetPositions');
        return open.length === 0 ? [] : heldApart(list, state, await orders(list));
      }),
    );
    return Promise.all(
      found.flat().map(async ([coin, heldMore, side]) => ({
        symbol: (await this.marketOfCoin(coin))?.symbol ?? coin,
        heldMore,
        ...(side ? { side } : {}),
      })),
    );
  }

  /** What rests in one list, asked once and only where the account's own figures don't tell. Null: it couldn't be read. */
  private restingIn(user: string): OrdersIn {
    const asked = new Map<string, ReturnType<OrdersIn>>();
    const ask: OrdersIn = async (list) => {
      try {
        const of: Record<string, Json> = list === MAIN_LIST ? {} : { dex: list };
        return (await this.waitingOrders(user, of)).map((one) => obj(one, 'open order'));
      } catch (error) {
        this.warn(`venue account: free margin left not known: ${messageOf(error)}`);
        return null;
      }
    };
    return (list) => {
      const answer = asked.get(list) ?? ask(list);
      asked.set(list, answer);
      return answer;
    };
  }

  /**
   * External: the one USDC balance behind a unified account's coins and futures, open profit and margin included. The perpetuals state
   * holds only the part its positions use, so that state's own value and its `withdrawable` say nothing about the account. `hold` is what
   * the venue keeps back from a withdrawal: the margin in use, or a tenth of the positions' value when that is more, and what resting
   * orders need. Its test network took a withdrawal up to the rest and refused one above it (2026-12-24).
   */
  private async oneBalance(account: UserVenueAccount): Promise<OneBalance> {
    const spot = obj(await this.info({ type: 'spotClearinghouseState', user: this.user(account) }), 'spotClearinghouseState');
    return oneBalanceOf(spot, PERP_QUOTE);
  }

  protected async crossAvailable(account: UserVenueAccount, state: { [key: string]: Json }): Promise<MaybeKnown<Amount>> {
    try {
      const mode = await this.reportedMode(account);
      const spot =
        mode === 'unified'
          ? obj(await this.info({ type: 'spotClearinghouseState', user: this.user(account) }), 'spotClearinghouseState')
          : null;
      return this.crossAvailableOf(state, mode, spot);
    } catch (error) {
      this.warn(`venue account: cross margin left not known: ${messageOf(error)}`);
    }
    return { known: false };
  }

  private crossAvailableOf(
    state: { [key: string]: Json },
    mode: VenueAccountMode | null,
    spot: { [key: string]: Json } | null,
  ): MaybeKnown<Amount> {
    try {
      if (mode === 'standard' && state.crossMarginSummary !== undefined) {
        const value = amt(obj(state.crossMarginSummary, 'crossMarginSummary').accountValue, 'cross accountValue');
        return { known: true, value: sub(value, amt(state.crossMaintenanceMarginUsed, 'crossMaintenanceMarginUsed')) };
      }
      if (mode === 'unified' && spot !== null) {
        const rows = Array.isArray(spot.tokenToAvailableAfterMaintenance) ? spot.tokenToAvailableAfterMaintenance : [];
        const usdc = rows.find((row) => Array.isArray(row) && row[0] === 0);
        if (Array.isArray(usdc)) return { known: true, value: amt(usdc[1], 'USDC available after maintenance') };
      }
    } catch (error) {
      this.warn(`venue account: cross margin left not known: ${messageOf(error)}`);
    }
    return { known: false };
  }

  protected async liquidationAfter(
    account: UserVenueAccount,
    m: HlMarket,
    read: { intent: PlaceUserOrderIntent; state: { [key: string]: Json }; isolatedX: number | null; cost: Amount; fees: Amount },
  ): Promise<LiquidationPrice> {
    const { intent } = read;
    const held = heldPosition(read.state, m.coin);
    if (!m.marginTiers || !held) return { known: false };
    const available: MaybeKnown<Amount> = read.isolatedX === null ? await this.crossAvailable(account, read.state) : { known: false };
    if (read.isolatedX === null && !available.known) return { known: false };
    return liquidationAfterFill({
      tiers: m.marginTiers,
      held,
      order: { side: intent.side, amount: intent.amount, cost: read.cost, fees: read.fees, reduceOnly: intent.reduceOnly },
      margin: available.known ? { mode: 'cross', available: available.value } : { mode: 'isolated', leverageX: read.isolatedX ?? 1 },
      priceStep: unit(PERP_MAX_DECIMALS - m.szDecimals),
    });
  }

  async accountHistory(account: UserVenueAccount, range: UserVenueHistoryRange): Promise<AsOf<UserVenueAccountHistory>> {
    const answer = arr(await this.info({ type: 'portfolio', user: this.user(account) }), 'portfolio');
    const records = new Map(
      answer.map((row) => {
        const pair = arr(row, 'portfolio row');
        return [pair[0], pair[1]] as const;
      }),
    );
    const series = (field: string, key = PORTFOLIO_RANGE[range]): MaybeKnown<readonly UserVenueHistoryPoint[]> => {
      const record = records.get(key);
      const raw = record === undefined ? undefined : obj(record, `portfolio ${key}`)[field];
      if (raw === undefined) return { known: false };
      const points = arr(raw, `portfolio ${key} ${field}`).map((p): UserVenueHistoryPoint => {
        const [at, value] = arr(p, `portfolio ${key} ${field} point`);
        return { at: new Date(int(at, `portfolio ${key} ${field} time`)), value: amt(value, `portfolio ${key} ${field} value`) };
      });
      return { known: true, value: points.sort((a, b) => a.at.getTime() - b.at.getTime()) };
    };
    return this.asOf({
      range,
      asset: PERP_COLLATERAL_ASSET,
      accountValue: series('accountValueHistory'),
      pnl: series('pnlHistory'),
      whole: series('accountValueHistory', PORTFOLIO_WHOLE[range]),
    });
  }

  private async toOrder(
    account: UserVenueAccount,
    raw: { [key: string]: Json },
    status: VenueOrderStatus | null,
    leverageOf: (coin: string) => Promise<number | null>,
    venueStatus: string | null = null,
  ): Promise<UserVenueOrder> {
    const coin = str(raw.coin, 'order coin');
    const m = await this.marketOfCoin(coin);
    const price = amt(raw.limitPx, 'limitPx');
    const remaining = amt(raw.sz, 'sz');
    const original = raw.origSz !== undefined ? amt(raw.origSz, 'origSz') : remaining;
    const filled = sub(original, remaining);
    const side = raw.side === 'B' ? 'buy' : 'sell';
    const orderType = typeof raw.orderType === 'string' ? raw.orderType : 'Limit';
    const tif: VenueTimeInForce = raw.tif === 'Ioc' ? 'IOC' : raw.tif === 'Alo' ? 'ALO' : 'GTC';
    const resolved: VenueOrderStatus = status ?? (compare(filled, ZERO) > 0 ? 'partially_filled' : 'open');
    const live = resolved === 'open' || resolved === 'partially_filled';
    let locked = ZERO;
    let lockedAsset = m?.quote ?? PERP_QUOTE;
    // External: a prediction ("#965531") is no market of ours, and a buy of one keeps what it costs like a buy of a coin: 48.48795 for 27 of them beside
    // 1,599.96772 for a coin, 1,648.4557 held in all, 1 January 2027.
    if (!m && live && side === 'buy' && coin.startsWith('#')) locked = mul(price, remaining, 'ceil');
    if (m && live) {
      if (m.kind === 'spot') {
        if (side === 'buy') locked = mul(price, remaining, 'ceil');
        else {
          locked = remaining;
          lockedAsset = m.base;
        }
      } else {
        lockedAsset = PERP_COLLATERAL_ASSET;
        // External: an entry waiting for its trigger holds no margin; the venue checks it when the order is opened ("Margin checks happen on the opening of a new order", its order-book page).
        const holdsNone = raw.reduceOnly === true || (raw.isTrigger === true && venueStatus !== 'triggered');
        const lev = holdsNone ? null : await leverageOf(coin);
        // External: until it is filled whole or cancelled it keeps the margin of all of its size, also of what has filled. On its test network, 27 December
        // 2026: 345.95 held for 8,805 sent, of which the 783 left would need 30.76. An order for a coin keeps only what is left of it.
        if (lev !== null) locked = div(mul(price, original, 'ceil'), parseAmount(String(lev)), 'ceil');
      }
    }
    const origin =
      raw.isLiquidation === true || /liquidat/i.test(orderType)
        ? ('liquidation' as const)
        : (raw.isTrigger === true || raw.triggerCondition === FIRED) && (raw.reduceOnly === true || m?.kind === 'spot')
          ? TAKES.test(orderType)
            ? ('take_profit' as const)
            : ('stop' as const)
          : ('user' as const);
    return {
      ...triggerOf(raw, resolved, venueStatus),
      venueOrderId: raw.oid !== undefined ? String(int(raw.oid, 'oid')) : null,
      venueClientOrderId: typeof raw.cloid === 'string' ? raw.cloid.toLowerCase() : null,
      symbol: m?.symbol ?? coin,
      side,
      type: /market/i.test(orderType) ? 'market' : 'limit',
      timeInForce: tif,
      price,
      amount: original,
      filled,
      remaining: live ? remaining : ZERO,
      averagePrice: null,
      status: resolved,
      locked,
      lockedAsset,
      reduceOnly: raw.reduceOnly === true,
      origin,
      originRef: null,
    };
  }

  protected noteTraded(venueOrderId: string, traded: Traded, left: Amount = ZERO): void {
    const key = `${venueOrderId}:${left}`;
    if (!this.closedSizes.has(key) && this.closedSizes.size >= CLOSED_SIZES_KEPT) {
      let drop = CLOSED_SIZES_EVICT;
      for (const oldest of this.closedSizes.keys()) {
        this.closedSizes.delete(oldest);
        drop -= 1;
        if (drop <= 0) break;
      }
    }
    this.closedSizes.delete(key);
    this.closedSizes.set(key, traded);
    this.closedSizesVersion += 1;
  }

  /**
   * External: Hyperliquid makes an order that only closes smaller when the position is smaller than it, and goes on listing it with the size
   * it was sent with. A stop for 0.02 that closed the last 0.01 says 0.02, and a resting one that was cut without a trade looks partly filled
   * (its test network, 25 Dec 2026). What such an order traded is in its fills. They are read after the order, once for each new size, so
   * they hold every trade the order counts. Until then, mark the venue's size difference as unverified.
   */
  private async sized(account: UserVenueAccount, read: readonly SizedAsSent[]): Promise<UserVenueOrder[]> {
    const keyOf = (order: UserVenueOrder) => `${order.venueOrderId}:${sub(order.amount, order.filled)}`;
    const since = this.clock().getTime() - CLOSED_SIZES_SINCE_MS;
    const unsure = read.filter(
      ({ order, placedAtMs }) =>
        order.reduceOnly && order.filled !== ZERO && placedAtMs !== null && placedAtMs >= since && !this.closedSizes.has(keyOf(order)),
    );
    if (unsure.length > 0) {
      try {
        const first = Math.min(...unsure.flatMap(({ placedAtMs }) => placedAtMs ?? []));
        const traded = tradedByOrder(await this.fillsSince(account, new Date(first), { fresh: true }));
        for (const { order, endedAtMs } of unsure) {
          const found = traded.get(String(order.venueOrderId));
          // A filled order ended with its last trade. Without that one the list of fills is behind.
          if (order.status === 'filled' && !(found && endedAtMs !== undefined && found.lastMs >= endedAtMs)) continue;
          this.noteTraded(String(order.venueOrderId), found ?? { size: ZERO, price: null }, sub(order.amount, order.filled));
        }
      } catch (error) {
        this.warn(`venue orders that only close: what they traded left as listed: ${messageOf(error)}`);
      }
    }
    return read.map(({ order }) => {
      if (!order.reduceOnly || order.filled === ZERO) return order;
      const traded = this.closedSizes.get(keyOf(order));
      return traded ? withTraded(order, traded) : { ...order, fillUnverified: true };
    });
  }

  private leverageLookup(account: UserVenueAccount): (coin: string) => Promise<number | null> {
    const seen = new Map<string, Promise<number | null>>();
    return (coin) => {
      if (!seen.has(coin)) {
        seen.set(
          coin,
          this.info({ type: 'activeAssetData', user: this.user(account), coin }).then((d) => {
            const lev = obj(d, 'activeAssetData').leverage;
            return lev ? int(obj(lev, 'leverage').value, 'leverage value') : null;
          }),
        );
      }
      return seen.get(coin)!;
    };
  }

  protected perDex<T>(read: (dex: Record<string, Json>) => Promise<T>): Promise<T[]> {
    return Promise.all([read({}), ...this.perpDexs.map((dex) => read({ dex }))]);
  }

  /**
   * Every order that waits in one list of markets, each with its trigger, or a refusal: whoever decides from this never gets a part of it.
   * A list that may lack some is held against the plain one, and the few it lacks are asked for one by one.
   */
  protected async waitingOrders(user: string, dex: Record<string, Json>): Promise<Json[]> {
    const { answer, askedAt } = await this.infoAsked({ type: 'frontendOpenOrders', user, ...dex });
    const told = arr(answer, 'open orders');
    if (!ordersMayLack(told.length)) return told;
    const oidsOf = (rows: readonly Json[]) => rows.map((row) => int(obj(row, 'open order').oid, 'oid'));
    // Never one from before the other list: an order placed in between would be in neither.
    const withinMs = this.clock().getTime() - askedAt.getTime();
    const named = arr(await this.info({ type: 'openOrders', user, ...dex }, { withinMs }), 'every open order');
    const known = new Set(oidsOf(told));
    const lacking = oidsOf(named).filter((oid) => !known.has(oid));
    const unknown = (why: string) =>
      refusal(this.venue.id, 'venue_down', `${named.length} orders wait and the venue details ${told.length} of them: ${why}`);
    if (lacking.length > ORDERS_ASKED_SINGLY) throw unknown('which of the others are stops is not known');
    const found = await Promise.all(
      lacking.map(async (oid) => {
        const one = obj(await this.info({ type: 'orderStatus', user, oid }), 'orderStatus');
        if (one.status !== 'order') throw unknown(`it does not know order ${oid} yet`);
        const { order: said, status } = obj(one.order, 'orderStatus.order');
        if (mapOrderStatus(str(status, 'order status')) !== 'open') return [];
        const order = obj(said, 'orderStatus.order.order');
        // External: here the exits inside an entry carry the entry's own number, so nothing says which stops wait for it.
        if (Array.isArray(order.children) && order.children.length > 0) throw unknown(`which stops wait for order ${oid} is not known`);
        return [order];
      }),
    );
    return [...told, ...found.flat()];
  }

  async openOrders(account: UserVenueAccount): Promise<AsOf<readonly UserVenueOrder[]>> {
    const user = this.user(account);
    const now = this.clock();
    const raw = (await this.perDex((dex) => this.waitingOrders(user, dex))).flat();
    // The oldest of the lists says of when it all is.
    const trueAt = ['', ...this.perpDexs].map(
      (dex) => this.trueAt({ type: 'frontendOpenOrders', user, ...(dex === '' ? {} : { dex }) }) ?? now,
    );
    const lev = this.leverageLookup(account);
    const entryOf = entriesOfWaitingExits(raw);
    const list: SizedAsSent[] = [];
    for (const r of raw) {
      const open = obj(r, 'open order');
      const order = await this.toOrder(account, open, null, lev);
      const entry = entryOf.get(String(open.oid));
      list.push({
        order: entry ? { ...order, waitsForEntry: true, parentClientOrderId: entry.cloid } : order,
        placedAtMs: typeof open.timestamp === 'number' ? open.timestamp : null,
      });
    }
    return this.asAsked(await this.sized(account, list), new Date(Math.min(...trueAt.map((at) => at.getTime()))));
  }

  /**
   * External: `twapHistory` names every order over time with each state it came to, newest first, also those on coins and on lists of their own. The
   * size done in it is the one from the moment it came to that state, and one piece behind where it was ended early (seen on the test network, 1
   * January 2027), so what is done is the sum of its pieces.
   * It keeps only the newest pieces of an account (about 3,400 to 3,800 on 1 January 2027), so those of a long one don't come to what is done. Then
   * only the live connection says it, and without that it isn't known.
   */
  async ordersOverTime(account: UserVenueAccount): Promise<AsOf<readonly UserVenueOrderOverTime[]>> {
    const user = this.user(account);
    const unreadable = (why: string) => refusal(this.venue.id, 'venue_down', `an order over time can't be read: ${why}`);
    const newest = new Map<number, { readonly state: { [key: string]: Json }; readonly status: string }>();
    const ended = new Set<number>();
    for (const row of arr(await this.info({ type: 'twapHistory', user }), 'orders over time')) {
      const entry = obj(row, 'order over time');
      const status = str(obj(entry.status, 'order over time status').status, 'order over time status');
      // External: `stopped` is the end of one whose stop price was reached.
      const over = status === 'finished' || status === 'terminated' || status === 'error' || status === 'stopped';
      if (typeof entry.twapId !== 'number') {
        if (over) continue;
        // External: the ones from before October 2025 have no number, and the row of their start stays beside the one of their end. None runs past
        // its time. One that could still run can't be told from another, nor can its pieces.
        const state = obj(entry.state, 'order over time state');
        const started = int(state.timestamp, 'order over time start');
        const endsMs = started + int(state.minutes, 'order over time minutes') * 60_000;
        if (status === 'activated' && endsMs < this.clock().getTime()) continue;
        throw unreadable('it has no number');
      }
      if (over) ended.add(entry.twapId);
      else if (!newest.has(entry.twapId)) newest.set(entry.twapId, { state: obj(entry.state, 'order over time state'), status });
    }
    const open = [...newest].filter(([id]) => !ended.has(id));
    const begun = open.flatMap(([, { state, status }]) => (status === 'activated' ? [int(state.timestamp, 'order over time start')] : []));
    const { byOrder: pieces, oldestMs } =
      begun.length > 0
        ? await this.twapPiecesSince(account, new Date(Math.min(...begun)))
        : { byOrder: new Map<number, Amount>(), oldestMs: null };
    const allSince = (startedMs: number) => oldestMs === null || oldestMs <= startedMs + FIRST_PIECE_MS;
    const told = begun.every(allSince) ? new Map<number, Amount>() : await this.twapDoneLive(user);
    const list: UserVenueOrderOverTime[] = [];
    for (const [id, { state, status }] of open) {
      if (str(state.user, 'order over time user').toLowerCase() !== user) throw unreadable('it is another account’s');
      if (status !== 'activated' && status !== 'waitingForTrigger') throw unreadable(`its state is ${status}`);
      if (state.side !== 'B' && state.side !== 'A') throw unreadable('it names no side');
      const coin = str(state.coin, 'order over time coin');
      const market = await this.marketOfCoin(coin);
      const startedMs = status === 'activated' ? int(state.timestamp, 'order over time start') : null;
      const trigger = startedMs === null ? obj(state.trigger, 'order over time trigger') : null;
      const amount = amt(state.sz, 'order over time sz');
      const atLeast = max(pieces.get(id) ?? ZERO, amt(state.executedSz, 'order over time executedSz'));
      const live = told.get(id);
      const filled = live !== undefined ? max(live, atLeast) : startedMs === null || allSince(startedMs) ? atLeast : null;
      if (compare(filled ?? atLeast, amount) > 0) throw unreadable('its pieces come to more than it was sent for');
      list.push({
        venueOrderId: String(id),
        symbol: market?.symbol ?? coin,
        side: state.side === 'B' ? 'buy' : 'sell',
        amount,
        filled,
        reduceOnly: state.reduceOnly === true,
        startedAt: startedMs === null ? null : new Date(startedMs),
        endsAt: startedMs === null ? null : new Date(startedMs + int(state.minutes, 'order over time minutes') * 60_000),
        startsAt: trigger ? { price: amt(trigger.px, 'order over time trigger px'), above: trigger.above === true } : null,
      });
    }
    return this.asOf(list);
  }

  /** What the live connection says is done of each that runs. Empty where it says nothing. */
  private async twapDoneLive(user: string): Promise<Map<number, Amount>> {
    const rows = await this.pushed({ type: 'twapStates', user });
    return new Map(
      (rows === null ? [] : arr(rows, 'orders over time, live')).map((row) => {
        const [id, state] = arr(row, 'order over time, live');
        return [int(id, 'order over time twapId'), amt(obj(state, 'order over time state').executedSz, 'order over time executedSz')];
      }),
    );
  }

  /** What each traded in the pieces the venue still has, and when the oldest of those was. */
  private async twapPiecesSince(
    account: UserVenueAccount,
    since: Date,
  ): Promise<{ byOrder: Map<number, Amount>; oldestMs: number | null }> {
    const byOrder = new Map<number, Amount>();
    let oldestMs: number | null = null;
    const pieces = await this.pagedFillsSince(account, since, {
      ...TWAP_PIECES,
      unwrap: (entry) => ({ ...TWAP_PIECES.unwrap(entry), twapId: int(obj(entry, 'twap slice fill').twapId, 'twap slice fill twapId') }),
    });
    for (const piece of pieces.values()) {
      const id = int(piece.twapId, 'twap slice fill twapId');
      byOrder.set(id, add(byOrder.get(id) ?? ZERO, amt(piece.sz, 'twap slice fill sz')));
      oldestMs = Math.min(oldestMs ?? Number.POSITIVE_INFINITY, int(piece.time, 'twap slice fill time'));
    }
    return { byOrder, oldestMs };
  }

  /**
   * External: The account's order history (J-cex-spot-06 #1): Hyperliquid's `historicalOrders`, its 2000 most recent orders, each
   * the order as last reported with its status. The venue answers one entry per status change under the order's `oid`
   * (an `open` entry, then its final one), so each order is shown once, by its latest entry. An open entry's
   * part-filled state comes from its sizes; the time placed is the order's own `timestamp`. Newest placed first.
   */
  async orderHistory(account: UserVenueAccount, opts: { readonly fresh?: boolean } = {}): Promise<AsOf<readonly UserVenueOrderRecord[]>> {
    const user = this.user(account);
    const text = await this.infoText({ type: 'historicalOrders', user }, { fresh: opts.fresh === true });
    const lev = this.leverageLookup(account);
    const made = opts.fresh === true ? undefined : this.madeHistories.get(user);
    if (
      made &&
      made.text === text &&
      made.closedSizesVersion === this.closedSizesVersion &&
      (made.index === null || (await this.loadMarkets()) === made.index) &&
      (made.leverages.length === 0 ||
        (await Promise.all(made.leverages.map(async ([coin, before]) => (await lev(coin)) === before))).every((same) => same))
    ) {
      return this.asOf(made.list);
    }
    const raw = arr(parseJson(text), 'historical orders');
    const entryOf = entriesOfSignedExits(raw);
    const levCoins = new Set<string>();
    const trackLev = (coin: string) => {
      levCoins.add(coin);
      return lev(coin);
    };
    const read = await Promise.all(
      latestEntryPerOrder(raw).map(async (wrapped): Promise<SizedAsSent & { readonly placedAtMs: number }> => {
        const order = obj(wrapped.order, 'historical order.order');
        const venueStatus = str(wrapped.status, 'historical order status');
        const status = endOf(venueStatus, order);
        const one = withCancelReason(
          await this.toOrder(account, order, status === 'open' ? null : status, trackLev, venueStatus),
          venueStatus,
        );
        const entry = entryOf.get(String(order.oid));
        return {
          order: entry === undefined ? one : { ...one, parentClientOrderId: entry },
          placedAtMs: int(order.timestamp, 'order timestamp'),
          ...(status === 'open' ? {} : endedAt(wrapped)),
        };
      }),
    );
    const orders = await this.sized(account, read);
    const list = Object.freeze(
      orders
        .map((order, i): UserVenueOrderRecord => {
          const { placedAtMs = 0, endedAtMs } = read[i] ?? {};
          return { order, placedAt: new Date(placedAtMs), ...(endedAtMs === undefined ? {} : { endedAt: new Date(endedAtMs) }) };
        })
        .sort((a, b) => b.placedAt.getTime() - a.placedAt.getTime()),
    );
    const since = this.clock().getTime() - CLOSED_SIZES_SINCE_MS;
    const unresolved = read.some(
      ({ order, placedAtMs }) =>
        order.reduceOnly &&
        order.filled !== ZERO &&
        placedAtMs >= since &&
        !this.closedSizes.has(`${order.venueOrderId}:${sub(order.amount, order.filled)}`),
    );
    if (!unresolved) {
      const leverages = await Promise.all(
        [...levCoins].map(async (coin): Promise<readonly [string, number | null]> => [coin, await lev(coin)]),
      );
      const index = read.length === 0 ? null : await this.loadMarkets();
      this.keepOrderHistory(user, { list, text, index, closedSizesVersion: this.closedSizesVersion, leverages });
    }
    return this.asOf(list);
  }

  private keepOrderHistory(user: string, read: MadeOrderHistory): void {
    this.madeHistories.delete(user);
    const [oldest] = this.madeHistories.keys();
    if (oldest !== undefined && this.madeHistories.size >= ORDER_HISTORIES_KEPT) this.madeHistories.delete(oldest);
    this.madeHistories.set(user, read);
  }

  /**
   * External: The account's scheduled cancel (J-cex-spot-07). Hyperliquid publishes no read of the schedule it holds, so the time
   * is the one in the last scheduled cancel the venue accepted, from `signed`: svc-trade's own record of the ones signed
   * through its door, which outlives this process. Without that record, or while a signed change has no known
   * answer, the schedule is not known, and the read refuses in words rather than guess. Once a time has passed, the
   * venue's order history says what it cancelled then: the orders it lists as `scheduledCancel` from that time on (one
   * `historicalOrders` read per time that came, kept).
   */
  async scheduledCancel(account: UserVenueAccount, signed?: SignedScheduledCancels): Promise<AsOf<UserVenueScheduledCancel>> {
    this.checkAccount(account);
    if (!signed)
      throw refusal(
        this.venue.id,
        'venue_down',
        'the venue publishes no read of the schedule it holds, and no record of the scheduled cancels signed for this account was given: it is not known',
      );
    if (signed.unanswered)
      throw refusal(
        this.venue.id,
        'venue_down',
        "the venue's answer to the last scheduled cancel signed here is not known, and it publishes no read of the schedule: it is known again once one is answered",
      );
    const now = this.clock().getTime();
    const came = (at: Date) => now >= at.getTime() + SCHEDULED_CANCEL_SETTLE_MS;
    const accepted = signed.accepted;
    const last = accepted.at(-1)?.cancelsAt ?? null;
    const stoodWhenItCame = accepted.flatMap((c, i) => {
      const at = c.cancelsAt;
      const next = accepted[i + 1];
      return at !== null && came(at) && (!next || next.preparedAt.getTime() > at.getTime()) ? [at.getTime()] : [];
    });
    return this.asOf({
      cancelsAt: last !== null && !came(last) ? last : null,
      lastFired: await this.lastFiring(account, stoodWhenItCame),
    });
  }

  private async lastFiring(account: UserVenueAccount, due: readonly number[]): Promise<UserVenueScheduledCancel['lastFired']> {
    const latest = due.at(-1);
    if (latest === undefined) return null;
    const key = this.user(account);
    const kept = this.scheduledCancelFirings.get(key);
    if (kept && kept.due === latest) return kept.lastFired;
    const raw = arr(await this.info({ type: 'historicalOrders', user: key }), 'historical orders');
    const fired = latestEntryPerOrder(raw).flatMap((e) =>
      e.status === 'scheduledCancel' && typeof e.statusTimestamp === 'number' ? [e.statusTimestamp] : [],
    );
    const windows = due.map((from, i) => ({ from, until: due[i + 1] ?? Number.POSITIVE_INFINITY })).reverse();
    let lastFired: UserVenueScheduledCancel['lastFired'] = null;
    for (const { from, until } of windows) {
      const then = fired.filter((t) => t >= from && t < until);
      if (then.length === 0) continue;
      lastFired = { firedAt: new Date(Math.max(...then)), canceled: then.length };
      break;
    }
    this.scheduledCancelFirings.set(key, { due: latest, lastFired });
    return lastFired;
  }

  async trailingStopPlaced(
    account: UserVenueAccount,
    { symbol, side, amount, trail }: TrailingStopAsked,
    { since, until }: { readonly since: Date; readonly until: Date },
  ): Promise<AsOf<UserVenueOrder | null>> {
    const { coin } = await this.market(symbol);
    const raw = arr(await this.infoNow({ type: 'historicalOrders', user: this.user(account) }), 'historical orders');
    const last = new Map<number, { readonly waits: boolean; readonly saidAt: number }>();
    for (const row of raw) {
      const entry = obj(row, 'historical order');
      const o = obj(entry.order, 'historical order.order');
      const placedAt = int(o.timestamp, 'order time');
      if (o.coin !== coin || o.side !== (side === 'buy' ? 'B' : 'A') || !TRAILING.test(String(o.orderType))) continue;
      if (placedAt < since.getTime() || placedAt > until.getTime() || o.reduceOnly !== true) continue;
      const asked = trailOf(o.triggerCondition);
      if (asked?.by !== trail.by || asked.retracement !== trail.retracement || amt(o.origSz ?? o.sz, 'origSz') !== amount) continue;
      // Each step of an order is a row of its own, and the last one says how it stands.
      const [oid, saidAt] = [int(o.oid, 'oid'), int(entry.statusTimestamp, 'status time')];
      const before = last.get(oid);
      if (before && (before.saidAt > saidAt || (before.saidAt === saidAt && !before.waits))) continue;
      last.set(oid, { waits: entry.status === 'open', saidAt });
    }
    const found = [...last].sort(([a, x], [b, y]) => Number(y.waits) - Number(x.waits) || a - b)[0];
    return found ? await this.orderByClientId(account, String(found[0]), { fresh: true }) : this.asOf(null);
  }

  async orderByClientId(account: UserVenueAccount, cloid: string, opts: { fresh?: boolean } = {}): Promise<AsOf<UserVenueOrder | null>> {
    const answer = obj(await this.info(orderAsked(this.user(account), cloid), { fresh: opts.fresh === true }), 'orderStatus');
    if (answer.status === 'unknownOid') return this.asOf(null);
    const wrapped = obj(answer.order, 'orderStatus.order');
    const venueStatus = str(wrapped.status, 'order status');
    const said = obj(wrapped.order, 'orderStatus.order.order');
    const lostTrigger = said.isTrigger !== true && said.triggerCondition === FIRED;
    const raw = withTrigger(wrapped, lostTrigger ? await this.placedTrigger(account, String(int(said.oid, 'oid'))) : undefined);
    const status = endOf(venueStatus, raw);
    const asSent = withCancelReason(
      await this.toOrder(account, raw, status === 'open' ? null : status, this.leverageLookup(account), venueStatus),
      venueStatus,
    );
    const placedAtMs = typeof said.timestamp === 'number' ? said.timestamp : null;
    const [order = asSent] = await this.sized(account, [{ order: asSent, placedAtMs, ...endedAt(wrapped) }]);
    return this.asOf(order, typeof wrapped.statusTimestamp === 'number' ? wrapped.statusTimestamp : undefined);
  }

  private async placedTrigger(account: UserVenueAccount, oid: string): Promise<{ [key: string]: Json } | undefined> {
    try {
      const raw = arr(await this.info({ type: 'historicalOrders', user: this.user(account) }), 'historical orders');
      return placedTriggers(raw.map((entry) => obj(entry, 'historical order'))).get(oid);
    } catch (error) {
      this.warn(`venue order ${oid}: its trigger left not known: ${messageOf(error)}`);
      return undefined;
    }
  }

  async fills(
    account: UserVenueAccount,
    since: Date,
    ...rest: [past?: boolean, opts?: { readonly fresh?: boolean }]
  ): Promise<AsOf<readonly UserVenueFill[]>> {
    const user = this.user(account);
    const how = rest[1]?.fresh === true ? { fresh: true } : {};
    // External: Hyperliquid's `userFillsByTime` omits TWAP slice executions; merge `userTwapSliceFillsByTime` here
    // so fill history and daily-loss position chains stay complete without adding weight to fillsSince() callers.
    const [regular, twapSlices] = await Promise.all([this.fillsSince(account, since, how), this.twapSliceFillsSince(account, since, how)]);
    const seen = new Map(regular);
    for (const [fillId, f] of twapSlices) if (!seen.has(fillId)) seen.set(fillId, f);
    const list: (UserVenueFill & { readonly tid: string })[] = [];
    for (const [fillId, f] of seen) {
      const coin = str(f.coin, 'fill coin');
      const m = await this.marketOfCoin(coin);
      const totalFee = amt(f.fee, 'fill fee');
      const builderFee = f.builderFee != null ? amt(f.builderFee, 'fill builderFee') : ZERO;
      const dir = typeof f.dir === 'string' ? f.dir : '';
      const perp = m !== undefined ? m.kind === 'perpetual' : isUnlistedPerpFill(coin, dir);
      list.push({
        fillId,
        tid: String(int(f.tid, 'tid')),
        venueClientOrderId: typeof f.cloid === 'string' ? f.cloid.toLowerCase() : null,
        ...(typeof f.oid === 'number' ? { venueOrderId: String(f.oid) } : {}),
        symbol: m?.symbol ?? (perp ? `${coin}-PERP` : coin),
        side: f.side === 'B' ? 'buy' : 'sell',
        price: amt(f.px, 'fill px'),
        amount: amt(f.sz, 'fill sz'),
        role: f.crossed === true ? 'taker' : 'maker',
        venueFee: sub(totalFee, builderFee),
        builderFee,
        feeAsset: str(f.feeToken, 'feeToken'),
        realisedPnl: perp && !dir.startsWith('Open') ? amt(f.closedPnl, 'closedPnl') : null,
        filledAt: new Date(int(f.time, 'fill time')),
        ...(perp && typeof f.startPosition === 'string' ? { positionBefore: amt(f.startPosition, 'fill startPosition') } : {}),
        ...(liquidates(f, user) ? { origin: 'liquidation' as const } : {}),
      });
    }
    list.sort(
      (x, y) =>
        x.filledAt.getTime() - y.filledAt.getTime() || compareTid(x.tid, y.tid) || (x.symbol < y.symbol ? -1 : x.symbol > y.symbol ? 1 : 0),
    );
    return this.asOf(list.map(({ tid: _tid, ...fill }) => fill));
  }

  private async pagedFillsSince(
    account: UserVenueAccount,
    since: Date,
    query: {
      readonly request: (user: string, startTime: number) => Record<string, Json>;
      readonly unwrap: (entry: Json) => { [key: string]: Json };
      readonly what: string;
      readonly fresh?: boolean;
    },
  ): Promise<Map<string, { [key: string]: Json }>> {
    const seen = new Map<string, { [key: string]: Json }>();
    const paged = new Set<string>();
    const sinceMs = since.getTime();
    const user = this.user(account);
    const how = query.fresh === undefined ? {} : { fresh: query.fresh };
    let startTime = Math.floor(sinceMs / FILLS_GRID_MS) * FILLS_GRID_MS;
    for (;;) {
      const page = arr(await this.info(query.request(user, startTime), how), query.what);
      let added = 0;
      let lastTime = startTime;
      for (const entry of page) {
        const f = query.unwrap(entry);
        const id = fillIdOf(f);
        const time = int(f.time, 'fill time');
        lastTime = Math.max(lastTime, time);
        if (!paged.has(id)) {
          paged.add(id);
          added += 1;
          if (time >= sinceMs) seen.set(id, f);
        }
      }
      if (page.length < FILLS_PAGE_CAP || added === 0) break;
      if (lastTime === startTime) {
        throw refusal(this.venue.id, 'venue_rejected', `more than ${FILLS_PAGE_CAP} ${query.what} at ${startTime}: cannot page past them`);
      }
      startTime = lastTime;
    }
    return seen;
  }

  private fillsSince(
    account: UserVenueAccount,
    since: Date,
    how: { readonly fresh?: boolean } = {},
  ): Promise<Map<string, { [key: string]: Json }>> {
    return this.pagedFillsSince(account, since, {
      request: (user, startTime) => ({ type: 'userFillsByTime', user, startTime, aggregateByTime: false }),
      unwrap: (entry) => obj(entry, 'fill'),
      what: 'fills',
      ...how,
    });
  }

  private twapSliceFillsSince(
    account: UserVenueAccount,
    since: Date,
    how: { readonly fresh?: boolean } = {},
  ): Promise<Map<string, { [key: string]: Json }>> {
    return this.pagedFillsSince(account, since, { ...TWAP_PIECES, ...how });
  }

  async liquidations(account: UserVenueAccount, since: Date): Promise<AsOf<readonly UserVenueLiquidation[]>> {
    const user = this.user(account);
    const byOrder = new Map<string, { [key: string]: Json }[]>();
    for (const f of (await this.fillsSince(account, since)).values()) {
      if (!liquidates(f, user)) continue;
      const id = String(int(f.oid, 'liquidation oid'));
      byOrder.set(id, [...(byOrder.get(id) ?? []), f]);
    }
    const list: UserVenueLiquidation[] = [];
    for (const [liquidationId, fills] of byOrder) {
      const sorted = [...fills].sort(
        (x, y) => int(x.time, 'fill time') - int(y.time, 'fill time') || compareTid(String(int(x.tid, 'tid')), String(int(y.tid, 'tid'))),
      );
      const [first] = sorted;
      if (first === undefined) continue;
      const coin = str(first.coin, 'fill coin');
      const m = await this.marketOfCoin(coin);
      const before = typeof first.startPosition === 'string' ? amt(first.startPosition, 'fill startPosition') : null;
      const side: 'long' | 'short' =
        before !== null && compare(before, ZERO) !== 0
          ? compare(before, ZERO) > 0
            ? 'long'
            : 'short'
          : first.side === 'A'
            ? 'long'
            : 'short';
      list.push({
        liquidationId,
        symbol: perpSymbolOf(m, coin),
        side,
        state: 'done',
        parts: sorted.map((f) => ({
          partId: fillIdOf(f),
          size: amt(f.sz, 'fill sz'),
          price: amt(f.px, 'fill px'),
          fee: amt(f.fee, 'fill fee'),
          feeAsset: str(f.feeToken, 'feeToken'),
          liquidatedAt: new Date(int(f.time, 'fill time')),
        })),
        startedAt: new Date(int(first.time, 'fill time')),
      });
    }
    list.sort((x, y) => x.startedAt.getTime() - y.startedAt.getTime() || compareTid(x.liquidationId, y.liquidationId));
    return this.asOf(list);
  }

  async fundingPayments(account: UserVenueAccount, since: Date): Promise<AsOf<readonly UserVenueFundingPayment[]>> {
    const seen = new Map<string, { readonly time: number; readonly delta: { [key: string]: Json } }>();
    const sinceMs = since.getTime();
    let startTime = Math.floor(sinceMs / FILLS_GRID_MS) * FILLS_GRID_MS;
    for (;;) {
      const page = arr(await this.info({ type: 'userFunding', user: this.user(account), startTime }), 'funding');
      let added = 0;
      let lastTime = startTime;
      for (const entry of page) {
        const e = obj(entry, 'funding entry');
        const time = int(e.time, 'funding time');
        const delta = obj(e.delta, 'funding delta');
        if (delta.type !== 'funding') continue;
        const id = `${time}:${str(delta.coin, 'funding coin')}`;
        lastTime = Math.max(lastTime, time);
        if (!seen.has(id)) {
          added += 1;
          if (time >= sinceMs) seen.set(id, { time, delta });
        }
      }
      if (page.length < FUNDING_PAGE_CAP || added === 0) break;
      if (lastTime === startTime)
        throw refusal(
          this.venue.id,
          'venue_rejected',
          `more than ${FUNDING_PAGE_CAP} funding payments at ${startTime}: cannot page past them`,
        );
      startTime = lastTime;
    }
    const list: UserVenueFundingPayment[] = [];
    for (const [paymentId, { time, delta }] of seen) {
      const coin = str(delta.coin, 'funding coin');
      const m = await this.marketOfCoin(coin);
      const szi = amt(delta.szi, 'funding szi');
      // External: Hyperliquid aggregates funding older than ~11-12 days into one 00:00 UTC row with `delta.nSamples` (`1..24`). One hour's sum stands at
      // midnight too, whichever hour it was: an hourly row has none (165 of 165, and 0 of 45,893, 1 January 2027).
      const samples =
        typeof delta.nSamples === 'number' && Number.isInteger(delta.nSamples) && delta.nSamples > 0 ? delta.nSamples : undefined;
      list.push({
        paymentId,
        symbol: perpSymbolOf(m, coin),
        side: compare(szi, ZERO) < 0 ? 'short' : 'long',
        size: abs(szi),
        markPrice: null,
        rate: amt(delta.fundingRate, 'fundingRate'),
        amount: amt(delta.usdc, 'funding usdc'),
        asset: await this.settlesIn(coin),
        periodAt: new Date(time),
        ...(samples === undefined ? {} : { samples }),
      });
    }
    list.sort((x, y) => x.periodAt.getTime() - y.periodAt.getTime() || (x.symbol < y.symbol ? -1 : x.symbol > y.symbol ? 1 : 0));
    return this.asOf(list);
  }

  async positions(account: UserVenueAccount): Promise<AsOf<readonly UserVenuePosition[]>> {
    const user = this.user(account);
    const dexes = await this.perDex(async (dex) =>
      obj(await this.info({ type: 'clearinghouseState', user, ...dex }), 'clearinghouseState'),
    );
    const time = dexes[0]?.time;
    const list: UserVenuePosition[] = [];
    for (const dexState of dexes)
      for (const ap of arr(dexState.assetPositions, 'assetPositions')) {
        const p = obj(obj(ap, 'assetPosition').position, 'position');
        const coin = str(p.coin, 'position coin');
        const szi = amt(p.szi, 'szi');
        if (szi === ZERO) continue;
        const market = await this.marketOfCoin(coin);
        const leverage = obj(p.leverage, 'position leverage');
        const isolated = leverage.type === 'isolated';
        const positionValue = amt(p.positionValue, 'positionValue');
        const unrealisedPnl = amt(p.unrealizedPnl, 'unrealizedPnl');
        const marginUsed = amt(p.marginUsed, 'marginUsed');
        const tiers = market?.marginTiers;
        list.push({
          symbol: market?.symbol ?? coin,
          side: compare(szi, ZERO) > 0 ? 'long' : 'short',
          size: abs(szi),
          entryPrice: amt(p.entryPx, 'entryPx'),
          markPrice: markOfPosition(positionValue, abs(szi)),
          value: abs(positionValue),
          unrealisedPnl,
          marginMode: isolated ? 'isolated' : 'cross',
          margin: marginPosted(isolated, marginUsed, unrealisedPnl),
          leverageBps: int(leverage.value, 'leverage value') * BPS_PER_X,
          liquidationPrice: venueLiquidationPx(p.liquidationPx),
          maintenanceMargin:
            tiers && tiers.length > 0 ? { known: true, value: maintenanceMarginOf(tiers, abs(positionValue)) } : { known: false },
        });
      }
    list.sort((a, b) => a.symbol.localeCompare(b.symbol));
    return this.asOf(list, typeof time === 'number' ? time : undefined);
  }

  /**
   * External: the venue lists a withdrawal in `userNonFundingLedgerUpdates` only once its validators have seen the bridge pay it on Arbitrum,
   * four to five minutes after the wallet signed. That entry's `nonce` is the signed millisecond nonce times 1000, its `hash` the
   * bridge's payout transaction and its `usdc` what that transaction paid, its `fee` what the venue kept (10 asked: usdc 9.0, fee 1.0,
   * intafaced#15457). So the amount is what left the account, `usdc` plus `fee`, and the fee is the network fee `withdrawalTerms`
   * names, taken out of what arrives. Until then the venue reports nothing, so the read is null.
   *
   * External: a fast withdrawal is listed at once, as a `send` to the USDC system address under the signed nonce itself. That says it left
   * the account and no more: it is done only once the network it goes to shows the money in the wallet (`FastWithdrawals.arrival`).
   *
   * Either entry never changes once it is listed, so it is kept and not asked for again.
   */
  async withdrawal(account: UserVenueAccount, nonce: string): Promise<AsOf<UserVenueWithdrawal | null>> {
    if (!/^\d+$/.test(nonce)) throw refusal(this.venue.id, 'venue_rejected', `nonce ${nonce} is not a millisecond nonce`);
    const chainId = this.fastWithdrawalChains.get(nonce);
    // Asked first: it costs the venue nothing, and an arrival needs no more proof.
    const arrived = chainId === undefined ? null : await this.fastArrival(account, nonce, chainId);
    const listed = await this.listedWithdrawal(this.user(account), nonce);
    if (listed?.type === 'send') {
      const { time, delta } = listed;
      const leftAt = new Date(int(time, 'send time'));
      const fee: MaybeKnown<Amount> =
        typeof delta.fee === 'string' && (delta.feeToken === undefined || delta.feeToken === PERP_QUOTE)
          ? { known: true, value: amt(delta.fee, 'send fee') }
          : { known: false };
      const landed = arrived ?? (await this.fastArrival(account, nonce, chainId));
      return this.asOf(await this.fastWithdrawal({ nonce, chainId, amount: amt(delta.amount, 'send amount'), fee, leftAt, landed }));
    }
    if (listed?.type === 'withdraw') {
      const { time, delta } = listed;
      const txHash = str(listed.hash, 'withdraw hash').toLowerCase();
      if (!/^0x[0-9a-f]{64}$/.test(txHash)) throw new Error(`venue answer: withdraw hash ${txHash} is not a 32-byte hash`);
      const paid = amt(delta.usdc, 'withdraw usdc');
      const kept = typeof delta.fee === 'string' ? amt(delta.fee, 'withdraw fee') : null;
      return this.asOf(
        {
          nonce,
          asset: PERP_COLLATERAL_ASSET,
          amount: kept === null ? paid : add(paid, kept),
          destination: this.withdrawalDestinations.get(nonce) ?? null,
          status: 'done',
          // The entry says all that left the account, so beside what it kept nothing was taken. Without that line nobody can say.
          fee: kept === null ? { known: false } : { known: true, value: ZERO },
          networkFee: kept === null ? { known: false } : { known: true, value: kept },
          txHash,
          requestedAt: new Date(Number(nonce)),
          arrivesOn: this.network.bridgePays,
          arrivalSeconds: WITHDRAWAL_ARRIVAL_SECONDS,
        },
        typeof time === 'number' ? time : undefined,
      );
    }
    if (arrived !== null)
      return this.asOf(await this.fastWithdrawal({ nonce, chainId, amount: arrived.amount, fee: { known: false }, landed: arrived }));
    return this.asOf(null);
  }

  /**
   * Everything the venue lists for the account besides fills and funding, oldest first. A page that may be cut is followed by one from its
   * last millisecond on, which lists that millisecond again and whole: so its entries are taken from there, and two equal ones both stay.
   * A list that can't be read to its end is refused, never handed on as if it were whole.
   *
   * What is listed never changes, so a long list is kept up to its last page, and the next look asks for that one only: the account of
   * 24 Dec 2026 with 31,000 entries takes 25 reads, more than one account may spend in a minute, and goes on where it stopped.
   *
   * `askedAt`: when its newest page was asked for. What reads the list says so, or a list from before a move looks as if it knew that nothing moved.
   */
  private async ledgerUpdates(
    user: string,
    how: { readonly withinMs?: number } = {},
  ): Promise<{ readonly entries: readonly Json[]; readonly askedAt: Date }> {
    const timeOf = (entry: Json) => int(obj(entry, 'ledger update').time, 'ledger update time');
    let { before, startTime } = this.longLedgers.get(user) ?? { before: [], startTime: 0 };
    for (;;) {
      const { answer, askedAt } = await this.infoAsked({ type: 'userNonFundingLedgerUpdates', user, startTime }, how);
      const page = arr(answer, 'ledger updates');
      if (page.length < LEDGER_UPDATES_SURELY_WHOLE) return { entries: [...before, ...page], askedAt };
      const lastTime = page.reduce<number>((last, entry) => Math.max(last, timeOf(entry)), startTime);
      if (lastTime === startTime)
        throw refusal(this.venue.id, 'venue_rejected', `${page.length} ledger updates at ${startTime}: cannot page past them`);
      before = [...before, ...page.filter((entry) => timeOf(entry) < lastTime)];
      startTime = lastTime;
      if (startTime > (this.longLedgers.get(user)?.startTime ?? 0)) this.keepLongLedger(user, { before, startTime });
    }
  }

  /**
   * External: what an account lends out and owes is told in an answer of its own (`borrowLendUserState`), and neither it nor the balances say of which
   * moment they are. So the balances are asked between two answers about the loans. `basis` is a loan without its interest: it changes with every loan and
   * with nothing else, so the same one before and after means that these were the loans while the balances were read. Otherwise it is asked again.
   * `webData2` can't stand in for the balances: it leaves out what stands behind the trades of a unified account, and all that lies in a portfolio margin one.
   *
   * With portfolio margin `total` counts both already: what the trades of an account came to less what it owed was its `total` to the last digit. Seen on
   * public accounts of the test network on 1 January 2027. The debt that such a balance names lay between the two answers around it, 150 times in a row.
   *
   * The list of moves names every loan and is read anyway for what came and left, so whoever never had one costs no question more.
   */
  async lentAndOwed(account: UserVenueAccount): Promise<AsOf<readonly UserVenueLentCoin[] | null>> {
    const user = this.user(account);
    const { entries, askedAt } = await this.ledgerUpdates(user);
    if (!entries.some((entry) => obj(obj(entry, 'ledger update').delta, 'ledger delta').type === 'borrowLend'))
      return this.asAsked(null, askedAt);
    let before = this.lastLoans.get(user) ?? (await this.loansNow(user));
    for (let tries = 0; tries < LENDING_TRIES; tries += 1) {
      const readAt = this.clock();
      const spot = obj(await this.infoNow({ type: 'spotClearinghouseState', user }), 'spotClearinghouseState');
      if (spot.portfolioMarginEnabled === true) return this.asAsked(null, readAt);
      const after = await this.loansNow(user);
      this.lastLoans.delete(user);
      const [oldest] = this.lastLoans.keys();
      if (oldest !== undefined && this.lastLoans.size >= LONG_LEDGERS_KEPT) this.lastLoans.delete(oldest);
      this.lastLoans.set(user, after);
      if (sameLoans(before, after)) return this.asAsked(await this.lentCoins(spot, after), readAt);
      before = after;
    }
    throw refusal(this.venue.id, 'venue_down', 'the loans changed each time while the balances were read');
  }

  private async loansNow(user: string): Promise<ReadonlyMap<number, HlLoan>> {
    const state = obj(await this.infoNow({ type: 'borrowLendUserState', user }), 'borrowLendUserState');
    return new Map(
      arr(state.tokenToState, 'loans').map((row): [number, HlLoan] => {
        const [token, raw] = arr(row, 'a loan');
        const now = obj(raw, 'a loan');
        const side = (of: 'supply' | 'borrow') => {
          const one = obj(now[of], of);
          return { basis: amt(one.basis, `${of} basis`), value: amt(one.value, `${of} value`) };
        };
        return [int(token, 'the token of a loan'), { supply: side('supply'), borrow: side('borrow') }];
      }),
    );
  }

  private async lentCoins(spot: { [key: string]: Json }, loans: ReadonlyMap<number, HlLoan>): Promise<readonly UserVenueLentCoin[]> {
    const nothing = { total: ZERO, lentOut: ZERO, owed: ZERO, interest: ZERO };
    const coins = new Map<string, UserVenueLentCoin>();
    for (const raw of arr(spot.balances, 'spot balances')) {
      const row = obj(raw, 'spot balance');
      const asset = str(row.coin, 'spot coin');
      coins.set(asset, { ...nothing, asset, total: amt(row.total, 'spot total') });
    }
    const open = [...loans].filter(([, { supply, borrow }]) => supply.value !== ZERO || borrow.value !== ZERO);
    const { tokenNames } = open.length === 0 ? { tokenNames: new Map<number, string>() } : await this.loadMarkets();
    for (const [token, { supply, borrow }] of open) {
      const asset = tokenNames.get(token);
      if (asset === undefined) throw refusal(this.venue.id, 'venue_down', `a loan in the token ${token}, which the venue does not list`);
      const interest = sub(sub(supply.value, supply.basis), sub(borrow.value, borrow.basis));
      coins.set(asset, { ...(coins.get(asset) ?? { ...nothing, asset }), lentOut: supply.value, owed: borrow.value, interest });
    }
    return [...coins.values()].sort((a, b) => a.asset.localeCompare(b.asset));
  }

  private keepLongLedger(user: string, read: LongLedger): void {
    this.longLedgers.delete(user);
    const [oldest] = this.longLedgers.keys();
    if (oldest !== undefined && this.longLedgers.size >= LONG_LEDGERS_KEPT) this.longLedgers.delete(oldest);
    this.longLedgers.set(user, read);
  }

  /**
   * The account's own entry for the withdrawal signed with `nonce`, or null while the venue lists none. The whole list is read first: the
   * account's deposits and departures read the same one, so any number of withdrawals costs one read.
   *
   * External: the venue answers a range from its oldest entry on and leaves out the newest ones past its limit (500 by its docs, 2,000 as
   * the testnet answered on 24 Dec 2026). So a long list without the entry proves nothing, and the withdrawal's own time is asked for.
   */
  /** Whether the list is asked for once more, for a withdrawal that isn't in it: all that somebody waits for are looked for with one read. */
  private looksAgain(user: string, nonce: string): boolean {
    const now = this.clock().getTime();
    if (now - Number(nonce) >= WITHDRAWAL_LOOKED_FOR_MS) return false;
    const lastMs = Math.max(
      this.withdrawalsLookedMs.get(user) ?? 0,
      this.trueAt({ type: 'userNonFundingLedgerUpdates', user, startTime: 0 }, 'asked')?.getTime() ?? 0,
    );
    if (now - lastMs < laterWhenFull(this.fullness(), WITHDRAWAL_AGAIN_MS)) return false;
    for (const [one, atMs] of this.withdrawalsLookedMs) if (now - atMs >= HOUR_MS) this.withdrawalsLookedMs.delete(one);
    this.withdrawalsLookedMs.set(user, now);
    return true;
  }

  private async listedWithdrawal(user: string, nonce: string): Promise<ListedWithdrawal | null> {
    const key = `${user}:${nonce}`;
    const known = this.listedWithdrawals.get(key);
    if (known) return known;
    const from = async (startTime: number, fresh = false) =>
      arr(await this.info({ type: 'userNonFundingLedgerUpdates', user, startTime }, { fresh }), 'ledger updates');
    let all = await from(0);
    let listed = withdrawalIn(all, nonce);
    const again = listed === null && this.looksAgain(user, nonce);
    // It is listed minutes after the money left, and then nothing of the account's money moves that would tell of it.
    if (again) {
      all = await from(0, true);
      listed = withdrawalIn(all, nonce);
    }
    if (listed === null && all.length >= LEDGER_UPDATES_SURELY_WHOLE) {
      listed = withdrawalIn(await from(Math.max(0, Number(nonce) - 60_000), again), nonce);
    }
    if (listed === null) return null;
    if (this.listedWithdrawals.size >= LISTED_WITHDRAWALS_KEPT) {
      const [oldest] = this.listedWithdrawals.keys();
      if (oldest !== undefined) this.listedWithdrawals.delete(oldest);
    }
    this.listedWithdrawals.set(key, listed);
    return listed;
  }

  private async fastArrival(account: UserVenueAccount, nonce: string, chainId: number | undefined): Promise<FastWithdrawalArrival | null> {
    return (
      (await this.fastWithdrawals?.arrival({ from: this.user(account), nonce, ...(chainId === undefined ? {} : { chainId }) })) ?? null
    );
  }

  private async fastWithdrawal(of: {
    readonly nonce: string;
    readonly chainId: number | undefined;
    readonly amount: Amount;
    readonly fee: MaybeKnown<Amount>;
    readonly leftAt?: Date;
    readonly landed: FastWithdrawalArrival | null;
  }): Promise<UserVenueWithdrawal> {
    const { nonce, landed } = of;
    const to = landed?.chain ?? this.network.circle.chains.find((c) => c.chainId === of.chainId) ?? null;
    return {
      nonce,
      asset: PERP_COLLATERAL_ASSET,
      amount: of.amount,
      destination: landed?.recipient ?? this.withdrawalDestinations.get(nonce) ?? null,
      status: landed === null ? 'pending' : 'done',
      fee: of.fee,
      networkFee: landed === null ? { known: false } : { known: true, value: landed.networkFee },
      ...(landed === null ? {} : { txHash: landed.txHash, arrivedAt: landed.arrivedAt }),
      requestedAt: new Date(Number(nonce)),
      ...(of.leftAt === undefined ? {} : { leftAt: of.leftAt }),
      ...(to === null ? {} : { arrivesOn: { chainId: to.chainId, network: to.network, token: to.token, tokenDecimals: to.tokenDecimals } }),
      arrivalSeconds: this.fastWithdrawals?.usualSeconds(to?.chainId ?? null) ?? null,
    };
  }

  private async openingFeeOf(user: string): Promise<Amount> {
    if (this.opened.has(user)) return ZERO;
    const { entries } = await this.ledgerUpdates(user, { withinMs: OPENING_FEE_AGAIN_MS });
    if (owesOpeningFee(entries, user)) return OPENING_FEE;
    const [oldest] = this.opened;
    if (oldest !== undefined && this.opened.size >= OPENED_KEPT) this.opened.delete(oldest);
    this.opened.add(user);
    return ZERO;
  }

  /**
   * The fast ways out open to this account now. None while Circle has them paused, and null when any figure a person must see first can't be
   * read: either way the bridge's own withdrawal stays.
   */
  private async fastRoutes(ways: FastWithdrawals, account: UserVenueAccount): Promise<readonly UserVenueFastWithdrawal[] | null> {
    try {
      const user = this.user(account);
      const [open, openingFee, mids] = await Promise.all([ways.open(), this.openingFeeOf(user), this.info({ type: 'allMids' })]);
      if (open.length === 0) return [];
      const sendFee = await ways.sendCost(amt(obj(mids, 'allMids').HYPE, 'HYPE price'));
      return open.map(({ chain, networkFee, arrivalSeconds }) => ({
        chainId: chain.chainId,
        network: chain.network,
        token: chain.token,
        tokenDecimals: chain.tokenDecimals,
        networkFee,
        openingFee,
        sendFee,
        arrivalSeconds,
      }));
    } catch (error) {
      this.warn(`fast withdrawal: not offered now: ${messageOf(error)}`);
      return null;
    }
  }

  async withdrawalTerms(asset: string, account?: UserVenueAccount): Promise<AsOf<UserVenueWithdrawalTerms>> {
    if (asset !== PERP_QUOTE && asset !== PERP_COLLATERAL_ASSET)
      throw refusal(
        this.venue.id,
        'not_offered',
        "only the perpetual account's USDC can be withdrawn here; move spot funds to the perpetual account first",
      );
    return this.asOf({
      asset,
      fee: { known: false },
      networkFee: { known: true, value: WITHDRAWAL_FEE },
      arrivalSeconds: WITHDRAWAL_ARRIVAL_SECONDS,
      arrivesOn: this.network.bridgePays,
      ...(account && account.subAccount === null && this.fastWithdrawals
        ? { fast: await this.fastRoutes(this.fastWithdrawals, account) }
        : {}),
    });
  }

  async deposits(account: UserVenueAccount): Promise<AsOf<readonly UserVenueDeposit[]>> {
    const { credits, askedAt } = await this.credits(account);
    return this.asAsked(
      credits
        .filter((c) => c.kind === 'deposit')
        .map((c): UserVenueDeposit => ({
          depositRef: c.ref,
          txHash: c.txHash,
          asset: c.asset,
          amount: c.amount,
          status: 'credited',
          confirmations: 1,
          required: 1,
          reason: null,
          seenAt: c.at,
          explorerUrl: null,
        }))
        .reverse(),
      askedAt,
    );
  }

  async arrivals(account: UserVenueAccount): Promise<AsOf<readonly UserVenueArrival[]>> {
    const { credits, askedAt } = await this.credits(account);
    return this.asAsked(
      credits.map((c): UserVenueArrival => ({
        arrivalId: c.ref,
        kind: c.kind,
        asset: c.asset,
        amount: c.amount,
        arrivedAt: c.at,
        ...(c.fee === ZERO ? {} : { accountFee: c.fee }),
      })),
      askedAt,
    );
  }

  /**
   * External: the same list, for what left. A `send` or a `spotTransfer` takes its fee on top of its amount, an `internalTransfer` out of
   * it (a transfer of 888 with a fee of 1 took 888 and brought 887). `feeToken` is empty without a fee, and on older entries, whose fee is
   * USDC. `nativeTokenFee` is HYPE; the venue takes one or the other, never both. A `withdraw` is listed minutes after the money left,
   * without where it went, and its `nonce` is the signed one times 1000 (0 on the oldest). Shapes as the testnet answers them.
   */
  async departures(account: UserVenueAccount): Promise<AsOf<readonly UserVenueDeparture[]>> {
    const user = this.user(account);
    const { entries: raw, askedAt } = await this.ledgerUpdates(user);
    const seen = new Map<string, number>();
    const value: UserVenueDeparture[] = [];
    for (const entry of raw) {
      const e = obj(entry, 'ledger update');
      const delta = obj(e.delta, 'ledger delta');
      const kind = delta.type === 'withdraw' ? 'withdrawal' : 'transfer_out';
      if (kind === 'transfer_out') {
        if (delta.type !== 'internalTransfer' && delta.type !== 'spotTransfer' && delta.type !== 'send') continue;
        const from = str(delta.user, 'transfer user').toLowerCase();
        if (from !== user || str(delta.destination, 'transfer destination').toLowerCase() === user) continue;
      }
      const txHash = str(e.hash, `${kind} hash`).toLowerCase();
      if (!/^0x[0-9a-f]{64}$/.test(txHash)) throw new Error(`venue answer: ${kind} hash ${txHash} is not a 32-byte hash`);
      const base = `${kind === 'withdrawal' ? 'withdrawal' : 'transfer'}:${txHash}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      const listedMs = int(e.time, `${kind} time`);
      const inUsdc = delta.type === 'withdraw' || delta.type === 'internalTransfer';
      const token = inUsdc ? PERP_QUOTE : str(delta.token, 'transfer token');
      const fromPerps = inUsdc || (delta.type === 'send' && delta.sourceDex !== 'spot');
      const kept = typeof delta.fee === 'string' ? amt(delta.fee, `${kind} fee`) : ZERO;
      const gas = typeof delta.nativeTokenFee === 'string' ? amt(delta.nativeTokenFee, `${kind} native fee`) : ZERO;
      const fee = kept === ZERO ? { paid: gas, token: NATIVE_TOKEN } : { paid: kept, token: String(delta.feeToken || PERP_QUOTE) };
      const listed = inUsdc ? amt(delta.usdc, `${kind} usdc`) : amt(delta.amount, 'transfer amount');
      const nonce =
        kind === 'withdrawal' ? /^(\d+)000$/.exec(String(delta.nonce))?.[1] : delta.nonce == null ? undefined : String(delta.nonce);
      value.push({
        departureId: `${base}${n === 0 ? '' : `/${n}`}`,
        kind,
        asset: fromPerps && token === PERP_QUOTE ? PERP_COLLATERAL_ASSET : token,
        amount: delta.type === 'internalTransfer' ? sub(listed, kept) : listed,
        destination: kind === 'withdrawal' ? null : str(delta.destination, 'transfer destination').toLowerCase(),
        leftAt: new Date(kind === 'withdrawal' && nonce !== undefined ? Math.min(Number(nonce), listedMs) : listedMs),
        ...(fee.paid === ZERO ? {} : { accountFee: fee.paid, ...(fee.token === token ? {} : { accountFeeAsset: fee.token }) }),
        ...(nonce === undefined ? {} : { nonce }),
      });
    }
    return this.asAsked(
      value.sort((a, b) => a.leftAt.getTime() - b.leftAt.getTime()),
      askedAt,
    );
  }

  /**
   * External: the same list, for what went between the account and a sub-account or a vault, always in the USDC of the perpetual account, or
   * between its spot balance and its stake (`cStakingTransfer`, in the coin itself; one that is asked back is listed once it arrived). A
   * `vaultCreate` costs its `fee` on top of `usdc`. A `vaultWithdraw` brings `netWithdrawnUsd`: what was asked for less the leader's
   * part and the cost of closing. A `vaultDistribution` is what a vault that closes pays out, and can be zero. A `vaultLeaderCommission`
   * is left out: Hyperliquid counts it in the account's own result already. A vault lists the moves of its followers too, which aren't
   * this account's. Shapes and sums as the testnet answers them (24 Dec 2026).
   *
   * And what went between the account and the exchange, in the coin itself, on the side where coins lie. A claimed reward (`rewardsClaim`, dollars
   * without a `token`) raises the account's worth and not its own result, so it has to be told. What a new coin gives out (`spotGenesis`) comes
   * before its first trade: the exchange counts it for nothing then, and all it is worth later as result. It is below zero for who put dollars
   * into it, and zero for who got none. With `borrowLend` something is lent out and comes back with its interest in `amount`, or is borrowed and
   * paid back with it, and `interest` is what of it is: no balance here has what is lent, or takes off what is owed (`lentAndOwed`). `accountActivationGas` and the two auctions are costs.
   * Left out: `activateDexAbstraction`, which brings what lay in a separate futures account to the rest of the same account (worth and result
   * stay as they were), and `reserveRequestWeight`, which the account's own result counts already. Read on public accounts on 27 Dec 2026; of
   * the costs only the shapes are published, and none was seen there.
   */
  async ownMoves(account: UserVenueAccount): Promise<AsOf<readonly UserVenueOwnMove[]>> {
    const user = this.user(account);
    const { entries: raw, askedAt } = await this.ledgerUpdates(user);
    const seen = new Map<string, number>();
    const value: UserVenueOwnMove[] = [];
    for (const entry of raw) {
      const e = obj(entry, 'ledger update');
      const delta = obj(e.delta, 'ledger delta');
      let move: Pick<UserVenueOwnMove, 'with' | 'direction' | 'place' | 'amount' | 'interest'> & { readonly asset?: string };
      const does = AT_THE_EXCHANGE.get(delta.type);
      if (delta.type === 'subAccountTransfer') {
        const from = str(delta.user, 'subAccountTransfer user').toLowerCase();
        const to = str(delta.destination, 'subAccountTransfer destination').toLowerCase();
        if (from === to || (from !== user && to !== user)) continue;
        const out = from === user;
        move = {
          with: 'sub_account',
          direction: out ? 'out' : 'in',
          place: out ? to : from,
          amount: amt(delta.usdc, 'subAccountTransfer usdc'),
        };
      } else if (
        delta.type === 'vaultCreate' ||
        delta.type === 'vaultDeposit' ||
        delta.type === 'vaultWithdraw' ||
        delta.type === 'vaultDistribution'
      ) {
        const place = str(delta.vault, `${delta.type} vault`).toLowerCase();
        const taken = delta.type === 'vaultWithdraw';
        if (place === user || (taken && str(delta.user, 'vaultWithdraw user').toLowerCase() !== user)) continue;
        move = {
          with: 'vault',
          direction: taken || delta.type === 'vaultDistribution' ? 'in' : 'out',
          place,
          amount: taken ? amt(delta.netWithdrawnUsd, 'vaultWithdraw netWithdrawnUsd') : amt(delta.usdc, `${delta.type} usdc`),
        };
      } else if (delta.type === 'cStakingTransfer') {
        if (typeof delta.isDeposit !== 'boolean') throw new Error('venue answer: cStakingTransfer does not say which way it went');
        move = {
          with: 'staking',
          direction: delta.isDeposit ? 'out' : 'in',
          place: '',
          asset: str(delta.token, 'cStakingTransfer token'),
          amount: amt(delta.amount, 'cStakingTransfer amount'),
        };
      } else if (delta.type === 'borrowLend') {
        const lent = LENDS.get(delta.operation);
        if (!lent) throw new Error('venue answer: borrowLend does not say what it did');
        const interest =
          typeof delta.interestAmount === 'string' ? { interest: amt(delta.interestAmount, 'borrowLend interestAmount') } : {};
        move = {
          ...lent,
          place: '',
          asset: str(delta.token, 'borrowLend token'),
          amount: amt(delta.amount, 'borrowLend amount'),
          ...interest,
        };
      } else if (does !== undefined) {
        const listed = amt(delta.amount, `${String(delta.type)} amount`);
        const took = does === 'opening' || does === 'auction' || listed < ZERO;
        move = {
          with: does,
          direction: took ? 'out' : 'in',
          place: '',
          asset: delta.type === 'rewardsClaim' ? claimedIn(delta) : str(delta.token, `${String(delta.type)} token`),
          amount: listed < ZERO ? sub(ZERO, listed) : listed,
        };
      } else continue;
      const fee = delta.type === 'vaultCreate' && typeof delta.fee === 'string' ? amt(delta.fee, 'vaultCreate fee') : ZERO;
      if (move.amount === ZERO && fee === ZERO) continue;
      const base = `own-move:${str(e.hash, 'own move hash').toLowerCase()}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      value.push({
        moveId: `${base}${n === 0 ? '' : `/${n}`}`,
        asset: PERP_COLLATERAL_ASSET,
        ...move,
        movedAt: new Date(int(e.time, 'own move time')),
        ...(fee === ZERO ? {} : { accountFee: fee }),
      });
    }
    return this.asAsked(
      value.sort((a, b) => a.movedAt.getTime() - b.movedAt.getTime()),
      askedAt,
    );
  }

  /**
   * External: `userNonFundingLedgerUpdates` lists a bridge deposit as `deposit`, and money another account sent on the
   * venue as `internalTransfer` (usdSend, perps USDC), `spotTransfer` (spotSend) or `send` (sendAsset, whose
   * `destinationDex` is `spot` or a perps dex, `''` the first). Both sides of a send list it, so only one to this account
   * from another is a credit. An `internalTransfer` that opens the account brings its amount less the fee (1000 with a fee of 1 brought
   * 999); the sender pays the fee of the others. What came over Circle's CCTP is a `send` from its CoreDepositWallet, and a deposit too.
   * Shapes as the testnet answers them.
   */
  private async credits(account: UserVenueAccount): Promise<{ readonly credits: readonly AccountCredit[]; readonly askedAt: Date }> {
    const user = this.user(account);
    const { entries: raw, askedAt } = await this.ledgerUpdates(user);
    const seen = new Map<string, number>();
    const value: AccountCredit[] = [];
    for (const entry of raw) {
      const e = obj(entry, 'ledger update');
      const delta = obj(e.delta, 'ledger delta');
      const overCircle =
        (delta.type === 'send' || delta.type === 'spotTransfer') &&
        str(delta.user, 'transfer user').toLowerCase() === this.network.circle.coreDepositWallet;
      const kind = delta.type === 'deposit' || overCircle ? 'deposit' : 'transfer_in';
      if (delta.type !== 'deposit') {
        if (delta.type !== 'internalTransfer' && delta.type !== 'spotTransfer' && delta.type !== 'send') continue;
        const to = str(delta.destination, 'transfer destination').toLowerCase();
        if (to !== user || str(delta.user, 'transfer user').toLowerCase() === user) continue;
      }
      const txHash = str(e.hash, `${kind} hash`).toLowerCase();
      if (!/^0x[0-9a-f]{64}$/.test(txHash)) throw new Error(`venue answer: ${kind} hash ${txHash} is not a 32-byte hash`);
      const at = new Date(int(e.time, `${kind} time`));
      const base = kind === 'deposit' ? `${this.network.bridgePays.chainId}:${txHash}` : `transfer:${txHash}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      const inUsdc = delta.type === 'deposit' || delta.type === 'internalTransfer';
      const token = inUsdc ? PERP_QUOTE : str(delta.token, 'transfer token');
      const toPerps = inUsdc || (delta.type === 'send' && delta.destinationDex !== 'spot');
      const fee = delta.type === 'internalTransfer' && typeof delta.fee === 'string' ? amt(delta.fee, 'transfer fee') : ZERO;
      value.push({
        kind,
        ref: `${base}${n === 0 ? '' : `/${n}`}`,
        txHash,
        asset: toPerps && token === PERP_QUOTE ? PERP_COLLATERAL_ASSET : token,
        amount: inUsdc ? sub(amt(delta.usdc, `${kind} usdc`), fee) : amt(delta.amount, 'transfer amount'),
        fee,
        at,
      });
    }
    return { credits: value.sort((a, b) => a.at.getTime() - b.at.getTime()), askedAt };
  }

  /**
   * External: `UserVenue.feeStatus` from `userFees` (J-cex-spot-10 #2 #6): the published tiers are `feeSchedule`'s base rates (from
   * zero) and its `tiers.vip` rows by `ntlCutoff`, named by their place ("Tier 0" the base), as the venue names none; the
   * account's volume is the sum of its `dailyUserVlm` days (`userCross` + `userAdd`) and its rates are `accountFeeRates`, before a market's own `feeTerms`.
   * Hyperliquid reports no tier name and no time it last placed the account, so both are not known (`null`). With no
   * account, the schedule is read for the zero address, which every account shares.
   */
  async feeStatus(account: UserVenueAccount | null): Promise<AsOf<VenueFeeStatus>> {
    const user = account ? this.user(account) : NO_ACCOUNT;
    const fees = obj(await this.info({ type: 'userFees', user }), 'userFees');
    const rate = (o: { [key: string]: Json }, field: string): MaybeKnown<Amount> =>
      typeof o[field] === 'string' ? { known: true, value: rateToBps(o[field]) } : { known: false };
    const ratesOf = (o: { [key: string]: Json }, prefix: '' | 'spot') => ({
      makerFeeBps: rate(o, prefix ? 'spotAdd' : 'add'),
      takerFeeBps: rate(o, prefix ? 'spotCross' : 'cross'),
    });
    let tiers: VenueFeeTier[] | null = null;
    if (fees.feeSchedule !== undefined) {
      const schedule = obj(fees.feeSchedule, 'feeSchedule');
      const vip = schedule.tiers === undefined ? [] : arr(obj(schedule.tiers, 'feeSchedule.tiers').vip ?? [], 'feeSchedule.tiers.vip');
      tiers = [
        { name: 'Tier 0', fromVolume: ZERO, spot: ratesOf(schedule, 'spot'), perpetual: ratesOf(schedule, '') },
        ...vip.map((raw, i) => {
          const t = obj(raw, 'vip tier');
          return { name: `Tier ${i + 1}`, fromVolume: amt(t.ntlCutoff, 'ntlCutoff'), spot: ratesOf(t, 'spot'), perpetual: ratesOf(t, '') };
        }),
      ];
    }
    let volume: MaybeKnown<Amount> = { known: false };
    if (Array.isArray(fees.dailyUserVlm)) {
      let total = ZERO;
      for (const raw of fees.dailyUserVlm) {
        const day = obj(raw, 'dailyUserVlm day');
        total = add(add(total, amt(day.userCross, 'userCross')), amt(day.userAdd, 'userAdd'));
      }
      volume = { known: true, value: total };
    }
    return this.asOf({
      // External: Hyperliquid charges by the account's tier, times the market's own `feeTerms`; `markets()` with no account carries no rate.
      ratesByTier: true,
      schedule: { tiers, volumeAsset: PERP_QUOTE, volumeDays: 14 },
      account: account
        ? {
            tierName: null,
            volume,
            ...accountFeeRates(fees),
            tierUpdatedAt: null,
          }
        : null,
    });
  }

  /**
   * External: `UserVenue.depositRoutes` (J-wallet-24 #5 #6) from `spotMeta`: one row per token of a spot market the venue lists. A
   * token linked to a HyperEVM contract (`evmContract`), and HYPE, the HyperEVM's own coin, reach the account on the
   * venue by Hyperliquid's own route: sent on the HyperEVM to the token's system address, credited to the same address.
   * The venue names that route and publishes no words of its own for it, so `how` is null. Every other token has no
   * route the venue publishes (`network` null): not offered. Its USDC bridge is `UserVenueDepositRoute`, not this list.
   */
  async depositRoutes(): Promise<AsOf<readonly UserVenueAssetRoute[]>> {
    const meta = obj(await this.info({ type: 'spotMeta' }), 'spotMeta');
    const tokens = new Map<number, { name: string; linked: boolean }>();
    for (const t of arr(meta.tokens, 'spotMeta.tokens')) {
      const token = obj(t, 'token');
      tokens.set(int(token.index, 'token index'), { name: str(token.name, 'token name'), linked: token.evmContract != null });
    }
    const routes = new Map<string, UserVenueAssetRoute>();
    for (const m of arr(meta.universe, 'spotMeta.universe')) {
      for (const index of arr(obj(m, 'spot market').tokens, 'spot market tokens')) {
        const token = tokens.get(int(index, 'spot market token'));
        if (token === undefined) throw new Error(`venue answer: spot market token ${String(index)} is not in spotMeta`);
        const byEvm = token.linked || token.name === 'HYPE';
        routes.set(token.name, { asset: token.name, network: byEvm ? HYPEREVM_NETWORK : null, how: null });
      }
    }
    return this.asOf([...routes.values()].sort((x, y) => x.asset.localeCompare(y.asset)));
  }

  async builderFeeApproval(account: UserVenueAccount, builder: string): Promise<AsOf<Amount>> {
    const tenths = await this.info({ type: 'maxBuilderFee', user: account.owner.toLowerCase(), builder: builder.toLowerCase() });
    return this.asOf(tenthsToBps(int(tenths, 'maxBuilderFee')));
  }

  async referral(account: UserVenueAccount): Promise<AsOf<UserVenueReferral>> {
    // Who brought somebody is said once and never changes.
    const { referredBy } = obj(
      await this.info({ type: 'referral', user: this.user(account) }, { withinMs: READ_FRESH_MS.rare }),
      'referral',
    );
    const by = referredBy == null ? null : obj(referredBy, 'referredBy');
    return this.asOf({
      ...REFERRAL_TERMS,
      referredBy: by && { address: str(by.referrer, 'referrer').toLowerCase(), code: str(by.code, 'referral code') },
    });
  }

  async builderTotals(builder: string): Promise<AsOf<MaybeKnown<VenueBuilderTotals>>> {
    const b = builder.toLowerCase();
    const { tokens, alone } = await this.builderRewards(b);
    if (!alone) return this.asOf({ known: false });
    return this.asOf({
      known: true,
      value: {
        builder: b,
        assets: tokens
          .map(({ asset, builderRewards, unclaimed }) => ({ asset, earned: builderRewards, unclaimed }))
          .sort((x, y) => x.asset.localeCompare(y.asset)),
      },
    });
  }

  async builderClaims(builder: string): Promise<AsOf<readonly UserVenueBuilderClaim[]>> {
    const b = builder.toLowerCase();
    if (!(await this.builderRewards(b)).alone) {
      throw refusal(
        this.venue.id,
        'not_offered',
        `${this.venue.displayName} pays ${b}'s referral and builder rewards in one claim, so its builder claims cannot be told apart`,
      );
    }
    const { entries: raw, askedAt } = await this.ledgerUpdates(b);
    const seen = new Map<string, number>();
    const claims: UserVenueBuilderClaim[] = [];
    for (const entry of raw) {
      const e = obj(entry, 'ledger update');
      const delta = obj(e.delta, 'ledger delta');
      if (delta.type !== 'rewardsClaim') continue;
      const hash = str(e.hash, 'rewardsClaim hash').toLowerCase();
      const n = seen.get(hash) ?? 0;
      seen.set(hash, n + 1);
      claims.push({
        claimId: n === 0 ? hash : `${hash}/${n}`,
        builder: b,
        asset: claimedIn(delta),
        amount: amt(delta.amount, 'rewardsClaim amount'),
        claimedAt: new Date(int(e.time, 'rewardsClaim time')),
      });
    }
    return this.asAsked(
      claims.sort((x, y) => x.claimedAt.getTime() - y.claimedAt.getTime()),
      askedAt,
    );
  }

  private async builderRewards(
    builder: string,
  ): Promise<{ tokens: { asset: string; builderRewards: Amount; unclaimed: Amount }[]; alone: boolean }> {
    const [referral, spotMeta] = await Promise.all([this.info({ type: 'referral', user: builder }), this.info({ type: 'spotMeta' })]);
    const names = new Map<number, string>();
    for (const t of arr(obj(spotMeta, 'spotMeta').tokens, 'spotMeta.tokens')) {
      const token = obj(t, 'token');
      names.set(int(token.index, 'token index'), str(token.name, 'token name'));
    }
    const r = obj(referral, 'referral');
    const tokens: { asset: string; builderRewards: Amount; unclaimed: Amount }[] = [];
    let alone = true;
    for (const pair of arr(r.tokenToState ?? [], 'referral tokenToState')) {
      const [index, raw] = arr(pair, 'referral token state');
      const asset = names.get(int(index, 'referral token'));
      if (asset === undefined) throw new Error(`venue answer: referral token ${String(index)} is not in spotMeta`);
      const state = obj(raw, 'referral token state');
      const builderRewards = amt(state.builderRewards, 'builderRewards');
      const unclaimed = amt(state.unclaimedRewards, 'unclaimedRewards');
      if (compare(add(amt(state.claimedRewards, 'claimedRewards'), unclaimed), builderRewards) !== 0) alone = false;
      tokens.push({ asset, builderRewards, unclaimed });
    }
    return { tokens, alone };
  }

  async agents(account: UserVenueAccount, now = false): Promise<AsOf<readonly UserVenueAgent[]>> {
    const raw = arr(await this.info({ type: 'extraAgents', user: account.owner.toLowerCase() }, { fresh: now }), 'extraAgents');
    return this.asOf(
      raw.map((entry) => {
        const a = obj(entry, 'agent');
        return {
          address: str(a.address, 'agent address').toLowerCase(),
          name: typeof a.name === 'string' ? a.name : '',
          validUntil: typeof a.validUntil === 'number' ? new Date(a.validUntil) : null,
        };
      }),
    );
  }

  async subAccounts(account: UserVenueAccount, wanted?: string): Promise<AsOf<readonly UserVenueSubAccount[]>> {
    if (account.subAccount !== null)
      throw refusal(this.venue.id, 'venue_rejected', "sub-accounts are listed under the owner's main account, not under a sub-account");
    const read = async (how: { readonly withinMs?: number } = {}): Promise<UserVenueSubAccount[]> => {
      const listed = await this.info({ type: 'subAccounts', user: account.owner.toLowerCase() }, how);
      return (listed === null ? [] : arr(listed, 'subAccounts')).map((entry) => {
        const s = obj(entry, 'sub-account');
        const address = str(s.subAccountUser, 'subAccountUser').toLowerCase();
        if (!/^0x[0-9a-f]{40}$/.test(address)) throw new Error(`venue answer: ${address} is not a sub-account address`);
        return { subAccount: address, name: str(s.name, 'sub-account name') };
      });
    };
    const known = await read();
    const isKnown = known.some(({ subAccount, name }) => subAccount === wanted?.toLowerCase() || name === wanted);
    // Opened since the kept list was read, here or at the exchange itself.
    return this.asOf(wanted === undefined || isKnown ? known : await read({ withinMs: READ_FRESH_MS.heavy }));
  }

  async subAccountOpening(account: UserVenueAccount): Promise<AsOf<UserVenueSubAccountOpening>> {
    if (account.subAccount !== null)
      throw refusal(this.venue.id, 'venue_rejected', 'a sub-account is opened under the main account, not under a sub-account');
    const counted = obj(await this.info({ type: 'userRateLimit', user: this.user(account) }, { fresh: true }), 'userRateLimit');
    return this.asOf({ volumeRule: { neededVolume: SUB_ACCOUNT_VOLUME, tradedVolume: amt(counted.cumVlm, 'traded volume') } });
  }

  async transfer(account: UserVenueAccount, nonce: string): Promise<AsOf<UserVenueTransfer | null>> {
    if (account.subAccount !== null)
      throw refusal(this.venue.id, 'venue_rejected', "a sub-account move is read under the owner's main account, not under a sub-account");
    if (!/^\d+$/.test(nonce)) throw refusal(this.venue.id, 'venue_rejected', `nonce ${nonce} is not a millisecond nonce`);
    const sent = this.subAccountMoves.get(nonce);
    if (!sent) return this.asOf(null);
    const owner = this.user(account);
    const [from, to] = sent.direction === 'into_sub_account' ? [owner, sent.subAccount] : [sent.subAccount, owner];
    const startTime = Math.max(0, Number(nonce) - 60_000);
    const raw = arr(await this.info({ type: 'userNonFundingLedgerUpdates', user: owner, startTime }), 'ledger updates');
    let found: { hash: string; time: number; amount: Amount } | null = null;
    for (const entry of raw) {
      const e = obj(entry, 'ledger update');
      const delta = obj(e.delta, 'ledger delta');
      if (delta.type !== 'subAccountTransfer') continue;
      const hash = str(e.hash, 'ledger hash').toLowerCase();
      const time = int(e.time, 'ledger time');
      const amount = amt(delta.usdc, 'subAccountTransfer usdc');
      const matchedTo = this.subAccountMoveEntries.get(hash);
      if (matchedTo === nonce) {
        found = { hash, time, amount };
        break;
      }
      if (matchedTo !== undefined) continue;
      if (str(delta.user, 'subAccountTransfer user').toLowerCase() !== from) continue;
      if (str(delta.destination, 'subAccountTransfer destination').toLowerCase() !== to) continue;
      if (compare(amount, sent.amount) !== 0) continue;
      if (!found || time < found.time) found = { hash, time, amount };
    }
    if (!found) return this.asOf(null);
    this.subAccountMoveEntries.set(found.hash, nonce);
    return this.asOf(
      {
        nonce,
        subAccount: sent.subAccount,
        direction: sent.direction,
        asset: sent.asset,
        amount: found.amount,
        status: 'done',
        settledAt: new Date(found.time),
      },
      found.time,
    );
  }

  async leverage(
    account: UserVenueAccount,
    symbol: string,
    opts: { readonly fresh?: boolean } = {},
  ): Promise<AsOf<UserVenueLeverage | null>> {
    const m = await this.market(symbol);
    if (m.kind !== 'perpetual') return this.asOf(null);
    const user = this.user(account);
    // External: a position carries the leverage that is set for its market. Asked for that way it weighs 2, and by itself 20.
    const held = opts.fresh === true ? await this.heldLeverage(user, m) : null;
    const asked = { type: 'activeAssetData', user, coin: m.coin };
    const data = held === null ? obj(await this.info(asked, { fresh: opts.fresh === true }), 'activeAssetData') : { leverage: held };
    if (!data.leverage) return this.asOf(null);
    const lev = obj(data.leverage, 'leverage');
    return this.asOf({
      symbol,
      leverageBps: int(lev.value, 'leverage value') * BPS_PER_X,
      marginMode: lev.type === 'isolated' ? 'isolated' : 'cross',
    });
  }

  private async heldLeverage(user: string, m: HlMarket): Promise<Json | null> {
    const state = obj(
      await this.info({ type: 'clearinghouseState', user, ...(m.dex ? { dex: m.dex.name } : {}) }, { fresh: true }),
      'clearinghouseState',
    );
    const positions = arr(state.assetPositions ?? [], 'assetPositions').map((one) => obj(obj(one, 'assetPosition').position, 'position'));
    return positions.find(({ coin }) => coin === m.coin)?.leverage ?? null;
  }

  async marketMargin(account: UserVenueAccount, symbol: string): Promise<AsOf<UserVenueMarketMargin>> {
    if (account.subAccount !== null) throw refusal(this.venue.id, 'not_offered', 'a market margin account is read on the main account');
    const m = await this.market(symbol);
    const rule = marginAccountOf(m);
    if (!rule.known || m.dex === null)
      throw refusal(this.venue.id, 'not_offered', `${symbol} has no margin account of its own on this venue: it uses the main account`);
    const state = obj(await this.info({ type: 'clearinghouseState', user: this.user(account), dex: m.dex.name }), 'clearinghouseState');
    const total = amt(obj(state.marginSummary, 'marginSummary').accountValue, 'accountValue');
    const free = amt(state.withdrawable, 'withdrawable');
    return this.asOf(
      { symbol, ...rule.value, free, locked: sub(total, free), total },
      typeof state.time === 'number' ? state.time : undefined,
    );
  }

  async isolatedMargin(account: UserVenueAccount, symbol: string): Promise<AsOf<UserVenueIsolatedMargin>> {
    const m = await this.market(symbol);
    if (m.kind !== 'perpetual') throw refusal(this.venue.id, 'not_offered', `${symbol} is spot: it has no position margin`);
    const state = obj(
      await this.info({ type: 'clearinghouseState', user: this.user(account), ...(m.dex ? { dex: m.dex.name } : {}) }),
      'clearinghouseState',
    );
    for (const ap of arr(state.assetPositions, 'assetPositions')) {
      const p = obj(obj(ap, 'assetPosition').position, 'position');
      if (str(p.coin, 'position coin') !== m.coin) continue;
      const szi = amt(p.szi, 'szi');
      if (szi === ZERO) break;
      const lev = obj(p.leverage, 'position leverage');
      if (lev.type !== 'isolated')
        throw refusal(this.venue.id, 'venue_rejected', `the ${symbol} position is on cross margin: it has no margin of its own to change`);
      const leverageX = int(lev.value, 'leverage value');
      const margin = amt(p.marginUsed, 'marginUsed');
      const value = amt(p.positionValue, 'positionValue');
      const initial = div(value, parseAmount(String(leverageX)), 'ceil');
      const minimumMargin = toUsdInt(max(initial, mul(value, REMOVAL_FLOOR_SHARE, 'ceil')), 'ceil');
      const inUsdc = m.dex === null || m.dex.collateral?.name === PERP_QUOTE;
      const one = inUsdc && (await this.reportedMode(account)) === 'unified' ? await this.oneBalance(account) : null;
      return this.asOf(
        {
          symbol,
          side: compare(szi, ZERO) > 0 ? 'long' : 'short',
          size: abs(szi),
          margin,
          minimumMargin,
          removable: toUsdInt(max(ZERO, sub(margin, minimumMargin)), 'floor'),
          free: one ? one.leaves : amt(state.withdrawable, 'withdrawable'),
          asset: one ? PERP_QUOTE : PERP_COLLATERAL_ASSET,
          liquidationPrice: venueLiquidationPx(p.liquidationPx),
          rule: `margin may be taken out only while what stays is at least the larger of the position's initial margin (its value at the mark over its ${leverageX}x leverage) and 10% of its value`,
        },
        typeof state.time === 'number' ? state.time : undefined,
      );
    }
    throw refusal(this.venue.id, 'venue_rejected', `no isolated position is open on ${symbol}`);
  }

  async liquidationStatus(account: UserVenueAccount, symbol: string): Promise<AsOf<UserVenueLiquidationStatus>> {
    const m = await this.market(symbol);
    if (m.kind !== 'perpetual') throw refusal(this.venue.id, 'not_offered', `${symbol} is spot: it has no position to liquidate`);
    const all = await this.liquidations(account, new Date(0));
    const latest = all.value.filter((l) => l.symbol === symbol).at(-1) ?? null;
    return this.asOf({
      symbol,
      state: latest ? latest.state : 'none',
      liquidationId: latest ? latest.liquidationId : null,
      priceRule: HL_LIQUIDATION_PRICE_RULE,
      feeRule: HL_LIQUIDATION_FEE_RULE,
    });
  }

  /**
   * External: The venue's insurance fund: Hyperliquid publishes none. Its documents name no insurance fund; what backstops a
   * liquidation is the liquidator vault, "a component strategy of HLP" (Hyperliquid's liquidations page, read 7 Dec 2026).
   * So `known: false`, which the app reads as "not published by this venue", never a zero.
   */
  async insuranceFund(): Promise<AsOf<MaybeKnown<UserVenueInsuranceFund>>> {
    return this.asOf({ known: false });
  }

  async adlRules(): Promise<AsOf<UserVenueAdlRules | null>> {
    return this.asOf({ version: HL_ADL_RULES_VERSION, text: HL_ADL_RULES_TEXT });
  }
}

const HL_LIQUIDATIONS_PAGE = 'https://hyperliquid.gitbook.io/hyperliquid-docs/trading/liquidations';
const HL_ADL_PAGE = 'https://hyperliquid.gitbook.io/hyperliquid-docs/trading/auto-deleveraging';

/** External: Hyperliquid's price rule for a liquidation, quoted from its liquidations page (read 7 Dec 2026). */
const HL_LIQUIDATION_PRICE_RULE =
  `As Hyperliquid's liquidations page (${HL_LIQUIDATIONS_PAGE}) says: "Liquidations use the mark price, which combines ` +
  `external CEX prices with Hyperliquid's book state." A position is liquidated when "the account equity falls below the ` +
  `maintenance margin", and "the positions are first attempted to be entirely closed by sending market orders to the book".`;

/** External: Hyperliquid's fee rule for a liquidation, quoted from the same page: the fee on each part is its ordinary trading fee. */
const HL_LIQUIDATION_FEE_RULE =
  `As Hyperliquid's liquidations page (${HL_LIQUIDATIONS_PAGE}) says: "Unlike CEXs there is no clearance fee on liquidations." ` +
  `The fee on each part is the trading fee the venue charged on that fill.`;

/** External: Hyperliquid's auto-deleveraging rules, quoted from its auto-deleveraging page (read 7 Dec 2026). */
const HL_ADL_RULES_TEXT =
  `As Hyperliquid's auto-deleveraging page (${HL_ADL_PAGE}) says: "Auto-deleveraging strictly ensures that the platform ` +
  `stays solvent." "If a user's account value or isolated position value becomes negative, the users on the opposite side ` +
  `of the position" "are ranked by unrealized pnl and leverage used." The ranking is ` +
  `"(mark_price / entry_price) * (notional_position / account_value)". "Those traders' positions are closed at the ` +
  `previous mark price against the now underwater user". "Backstop liquidated positions have no special treatment in the ` +
  `ADL queue logic." "Auto-deleveraging is an important final safeguard on the solvency of the platform."`;

const HL_ADL_RULES_VERSION = `hyperliquid-adl-${keccak256(toHex(HL_ADL_RULES_TEXT)).slice(2, 14)}`;

function bookDigest(bids: readonly HlBookLevel[], asks: readonly HlBookLevel[]): string {
  const side = (levels: readonly HlBookLevel[]) => levels.map((l) => `${l.price.toString()}:${l.size.toString()}`).join(',');
  return `${side(bids)}|${side(asks)}`;
}

/**
 * External: A fill's id, unique everywhere: the fill's time, its coin and the venue's trade id, `<time>:<coin>:<tid>`. The venue's
 * `tid` alone is not unique: "For a globally unique trade id, use (block_time, coin, tid)" (Hyperliquid's websocket
 * subscriptions page, read 10 Nov 2026), so two trades on different coins can share it. The id is born here and becomes
 * the builder-fee ledger key, so it must never collapse two fills into one (owner decision D6, 10 Nov 2026). Time and
 * `tid` are whole numbers, so the coin is everything between the first and the last colon, even a coin with a colon.
 */
/** Older orders that only closed keep the size they were sent with: reading every trade of a busy account back would spend the venue's limit of requests. */
const CLOSED_SIZES_SINCE_MS = 30 * 24 * HOUR_MS;
const CLOSED_SIZES_KEPT = 20_000;
const CLOSED_SIZES_EVICT = 4_000;

/** An order as the venue lists it, with when it was placed and, once it has ended, when that was. */
interface SizedAsSent {
  readonly order: UserVenueOrder;
  readonly placedAtMs: number | null;
  readonly endedAtMs?: number;
}

const endedAt = ({ statusTimestamp }: { readonly [key: string]: Json }): { readonly endedAtMs?: number } =>
  typeof statusTimestamp === 'number' ? { endedAtMs: statusTimestamp } : {};

function tradedByOrder(fills: ReadonlyMap<string, { readonly [key: string]: Json }>): Map<string, Traded & { readonly lastMs: number }> {
  const sums = new Map<string, { size: Amount; worth: Amount; lastMs: number }>();
  for (const f of fills.values()) {
    const id = String(int(f.oid, 'fill oid'));
    const sum = sums.get(id) ?? { size: ZERO, worth: ZERO, lastMs: 0 };
    const size = amt(f.sz, 'fill sz');
    sums.set(id, {
      size: add(sum.size, size),
      worth: add(sum.worth, mul(size, amt(f.px, 'fill px'))),
      lastMs: Math.max(sum.lastMs, int(f.time, 'fill time')),
    });
  }
  return new Map([...sums].map(([id, { size, worth, lastMs }]) => [id, { size, price: div(worth, size), lastMs }]));
}

/** What is left of it stays, so what it is for is what it traded and what is left. The size it was sent with stays known beside it. */
function withTraded(order: UserVenueOrder, { size, price }: Traded): UserVenueOrder {
  const live = order.status === 'open' || order.status === 'partially_filled';
  const amount = add(size, sub(order.amount, order.filled));
  return {
    ...order,
    amount,
    ...(amount === order.amount ? {} : { sentAmount: order.amount }),
    filled: size,
    averagePrice: price,
    ...(live ? { status: size === ZERO ? 'open' : 'partially_filled' } : {}),
  };
}

function fillIdOf(f: { readonly [key: string]: Json }): string {
  return `${int(f.time, 'fill time')}:${str(f.coin, 'fill coin')}:${int(f.tid, 'tid')}`;
}

const SPOT_FILL_DIRS: ReadonlySet<string> = new Set(['Buy', 'Sell', 'Spot Dust Conversion']);

function isPerpCoin(coin: string): boolean {
  return coin !== '' && !NON_PERP_COIN.test(coin);
}

function isUnlistedPerpFill(coin: string, dir: string): boolean {
  return isPerpCoin(coin) && dir !== '' && !SPOT_FILL_DIRS.has(dir);
}

function perpSymbolOf(m: HlMarket | undefined, coin: string): string {
  return m?.symbol ?? (isPerpCoin(coin) ? `${coin}-PERP` : coin);
}

/** The other side of somebody's liquidation carries the same mark, with the name of who was liquidated. */
function liquidates(fill: { [key: string]: Json }, user: string): boolean {
  if (fill.liquidation === undefined || fill.liquidation === null) return false;
  const liquidated = obj(fill.liquidation, 'fill liquidation').liquidatedUser;
  return liquidated === undefined || str(liquidated, 'liquidatedUser').toLowerCase() === user;
}

function compareTid(x: string, y: string): number {
  return x.length - y.length || (x < y ? -1 : x > y ? 1 : 0);
}

/**
 * External: Hyperliquid's order statuses that say why an order ended (its order-status table, read 23 Dec 2026). Three ends are left
 * unsaid on purpose: `canceled` and `rejected` name no reason, and `vaultWithdrawalCanceled` happens only to a vault.
 * `siblingFilledCanceled` is not `linked`: a target that filled in part can leave the position open without its stop, and the
 * "your stop is gone" warning is silent for `linked`.
 */
const END_REASONS: ReadonlyMap<string, VenueEndReason> = new Map([
  ['marginCanceled', 'margin'],
  ['perpMarginRejected', 'margin'],
  ['selfTradeCanceled', 'self_trade'],
  ['scheduledCancel', 'scheduled_cancel'],
  ['reduceOnlyCanceled', 'reduce_only'],
  ['reduceOnlyRejected', 'reduce_only'],
  ['siblingFilledCanceled', 'sibling_filled'],
  ['liquidatedCanceled', 'liquidated'],
  ['delistedCanceled', 'delisted'],
  ['openInterestCapCanceled', 'open_interest_cap'],
  ['positionIncreaseAtOpenInterestCapRejected', 'open_interest_cap'],
  ['positionFlipAtOpenInterestCapRejected', 'open_interest_cap'],
  ['tooAggressiveAtOpenInterestCapRejected', 'open_interest_cap'],
  ['openInterestIncreaseRejected', 'open_interest_cap'],
  ['iocCancelRejected', 'no_liquidity'],
  ['marketOrderNoLiquidityRejected', 'no_liquidity'],
  ['badAloPxRejected', 'post_only'],
  ['tickRejected', 'price_step'],
  ['minTradeNtlRejected', 'below_minimum'],
  ['badTriggerPxRejected', 'trigger_price'],
  ['insufficientSpotBalanceRejected', 'spot_balance'],
  ['oracleRejected', 'far_from_oracle'],
  ['perpMaxPositionRejected', 'position_limit'],
]);

export function withCancelReason<T extends Pick<UserVenueOrder, 'cancelReason'>>(order: T, venueStatus: string): T {
  const cancelReason = END_REASONS.get(venueStatus);
  return cancelReason ? { ...order, cancelReason } : order;
}

const FIRED = 'Triggered';

const TRAILING = /^trailing stop\b/i;

/** External: Hyperliquid's order statuses that say why a triggered order found no fill, in plain words (its order-status table, read 22 Dec 2026). */
const TRIGGER_FAILURES: ReadonlyMap<string, string> = new Map([
  ['perpMarginRejected', 'the account did not have enough free margin when the trigger was reached'],
  ['marketOrderNoLiquidityRejected', 'the book held no order within the worst price when the trigger was reached'],
  ['iocCancelRejected', 'the book held no order within the worst price when the trigger was reached'],
  ['minTradeNtlRejected', 'it was for less than the smallest order the venue takes, so nothing was traded'],
  ['reduceOnlyRejected', 'there was no position for it to close when its trigger was reached'],
]);

/** External: "Activation immediate, retracement 1.5%, best 1614.2" (its test network, 1 Jan 2027). Without the sign it is a distance in the price. */
function trailOf(condition: Json | undefined): VenueTrail | null {
  const said = typeof condition === 'string' ? /retracement ([\d.]+)(%?)(?:, best ([\d.]+))?/.exec(condition) : null;
  if (!said?.[1]) return null;
  return {
    by: said[2] ? 'percent' : 'price',
    retracement: amt(said[1], 'retracement'),
    watermark: said[3] ? amt(said[3], 'best price') : null,
  };
}

function triggerOf(
  raw: { readonly [key: string]: Json },
  status: VenueOrderStatus,
  venueStatus: string | null,
): Pick<UserVenueOrder, 'trigger'> | Record<string, never> {
  if (raw.isTrigger !== true || typeof raw.triggerPx !== 'string') return {};
  const orderType = typeof raw.orderType === 'string' ? raw.orderType : '';
  const trail = TRAILING.test(orderType) ? trailOf(raw.triggerCondition) : null;
  const fired =
    venueStatus === 'triggered' || raw.triggered === true || (status !== 'open' && status !== 'canceled' && status !== 'rejected');
  return {
    trigger: {
      price: amt(raw.triggerPx, 'triggerPx'),
      source: 'mark',
      role: TAKES.test(orderType) ? 'take_profit' : 'stop_loss',
      ...(trail ? { trail } : {}),
      state: status === 'rejected' ? 'failed' : fired ? 'triggered' : 'waiting',
      triggeredAt: typeof raw.firedAt === 'number' ? new Date(int(raw.firedAt, 'fired time')) : null,
      failure: status === 'rejected' ? (TRIGGER_FAILURES.get(venueStatus ?? '') ?? 'the venue rejected the order its trigger sent') : null,
    },
  };
}

/**
 * External: `frontendOpenOrders` lists an exit of a resting entry twice: on its own, open and reduce-only like a live stop, and under
 * its entry's `children` with the same `oid`. Only the second says it waits for that entry to fill (public testnet accounts, 22 Dec 2026).
 */
function entriesOfWaitingExits(raw: readonly Json[]): ReadonlyMap<string, { readonly cloid: string | null }> {
  const entries = new Map<string, { readonly cloid: string | null }>();
  for (const r of raw) {
    const entry = obj(r, 'open order');
    if (entry.isTrigger === true || !Array.isArray(entry.children)) continue;
    const cloid = typeof entry.cloid === 'string' ? entry.cloid.toLowerCase() : null;
    for (const child of entry.children) entries.set(String(obj(child, 'open order child').oid), { cloid });
  }
  return entries;
}

/**
 * External: `historicalOrders` names an exit signed with its entry only in that entry's `children`, by `oid`. In the entry's first
 * row the child still carries the entry's own `oid` (public testnet accounts, 22 Dec 2026), which names no exit.
 */
function entriesOfSignedExits(raw: readonly Json[]): ReadonlyMap<string, string> {
  const entries = new Map<string, string>();
  for (const r of raw) {
    const entry = obj(obj(r, 'historical order').order, 'historical order.order');
    if (typeof entry.cloid !== 'string' || !Array.isArray(entry.children)) continue;
    for (const child of entry.children) {
      const { oid } = obj(child, 'historical order child');
      if (oid !== entry.oid) entries.set(String(oid), entry.cloid.toLowerCase());
    }
  }
  return entries;
}

export function mapOrderStatus(venueStatus: string): VenueOrderStatus {
  if (venueStatus === 'open' || venueStatus === 'triggered') return 'open';
  if (venueStatus === 'filled') return 'filled';
  if (venueStatus === 'rejected' || venueStatus.endsWith('Rejected')) return 'rejected';
  if (venueStatus === 'canceled' || venueStatus.endsWith('Canceled') || venueStatus === 'scheduledCancel') return 'canceled';
  throw new Error(`venue order status "${venueStatus}" is not one this adapter knows`);
}

/**
 * External: an order that trades at once or not at all is `filled` to the venue as soon as a part of it traded, with the rest still in
 * its `sz` (its test network, 25 Dec 2026: 1.07 of 1.61). That rest is gone, so the order says so. One that only closes isn't meant:
 * it trades no more than the position it closes.
 */
function endOf(venueStatus: string, order: { [key: string]: Json }): VenueOrderStatus {
  const status = mapOrderStatus(venueStatus);
  return status === 'filled' && order.tif === 'Ioc' && order.reduceOnly !== true && compare(amt(order.sz, 'sz'), ZERO) > 0
    ? 'canceled'
    : status;
}

/**
 * External: One entry per order from Hyperliquid's `historicalOrders`, which lists every status change of an order under its `oid`:
 * the entry with the latest `statusTimestamp`, and on equal times a final status over `open` (a filled IOC's
 * two entries share one time). An entry without an `oid` stands alone. The venue's order of entries is kept.
 */
function latestEntryPerOrder(raw: readonly Json[]): { [key: string]: Json }[] {
  const entries = raw.map((entry) => obj(entry, 'historical order'));
  const best = new Map<string, { [key: string]: Json }>();
  const triggers = placedTriggers(entries);
  const firedAt = new Map<string, number>();
  const at = (e: { [key: string]: Json }) => (typeof e.statusTimestamp === 'number' ? e.statusTimestamp : 0);
  const isOpen = (e: { [key: string]: Json }) => mapOrderStatus(str(e.status, 'historical order status')) === 'open';
  for (const e of entries) {
    const key = oidOf(e);
    if (key === null) continue;
    if (e.status === 'triggered' && at(e) > 0) firedAt.set(key, at(e));
    const kept = best.get(key);
    if (!kept || at(e) > at(kept) || (at(e) === at(kept) && isOpen(kept) && !isOpen(e))) best.set(key, e);
  }
  return entries.flatMap((e) => {
    const key = oidOf(e);
    if (key === null) return [e];
    if (best.get(key) !== e) return [];
    return [{ ...e, order: withTrigger(e, triggers.get(key), firedAt.get(key)) }];
  });
}

function oidOf(entry: { [key: string]: Json }): string | null {
  const oid = obj(entry.order, 'historical order.order').oid;
  return oid === undefined || oid === null ? null : String(int(oid, 'oid'));
}

/** Each order's earliest entry that still carries its trigger, by `oid`, in whatever order the venue lists them. */
function placedTriggers(entries: readonly { [key: string]: Json }[]): Map<string, { [key: string]: Json }> {
  const triggers = new Map<string, { [key: string]: Json }>();
  for (const e of entries) {
    const key = oidOf(e);
    const order = obj(e.order, 'historical order.order');
    if (key === null || order.isTrigger !== true) continue;
    const was = triggers.get(key);
    if (!was || int(order.timestamp, 'order timestamp') < int(was.timestamp, 'order timestamp')) triggers.set(key, order);
  }
  return triggers;
}

/**
 * External: The entry's order with its trigger and, as `firedAt`, the time that fired. Hyperliquid drops the trigger of an order
 * once it has fired: it writes `triggerCondition: "Triggered"`, `isTrigger: false`, `triggerPx: "0.0"` and the time it fired as
 * `timestamp`, in its history and in its answer for one order alike. The trigger and the time placed then come from `placed`, the
 * order's earlier entry. While its status is `triggered` the entry keeps them, and the time it fired is `statusTimestamp`, which the
 * history's `triggered` entry still says after the order has ended.
 */
function withTrigger(
  entry: { [key: string]: Json },
  placed: { [key: string]: Json } | undefined,
  firedAt = entry.status === 'triggered' && typeof entry.statusTimestamp === 'number' ? entry.statusTimestamp : undefined,
): { [key: string]: Json } {
  const order = obj(entry.order, 'order entry.order');
  if (order.isTrigger === true) return firedAt === undefined ? order : { ...order, firedAt };
  if (!placed) return order;
  const { triggerPx = null, timestamp = null } = placed;
  return { ...order, isTrigger: true, triggered: true, triggerPx, timestamp, firedAt: firedAt ?? order.timestamp ?? null };
}

/**
 * External: the venue keeps back the margin its positions use, or a tenth of their value when that is more:
 * "transfer_margin_required = max(initial_margin_required, 0.1 * total_position_value)", its margining page.
 */
const TRANSFER_MARGIN_DIVISOR = parseAmount('10');

function withPositionMargin(row: UserVenueBalance, states: readonly { [key: string]: Json }[]): UserVenueBalance {
  const positions: { symbol: string; side: 'long' | 'short'; margin: Amount }[] = [];
  let held = ZERO;
  for (const state of states) {
    let used = ZERO;
    let notional = ZERO;
    for (const ap of arr(state.assetPositions ?? [], 'assetPositions')) {
      const p = obj(obj(ap, 'assetPosition').position, 'position');
      const szi = amt(p.szi, 'szi');
      if (szi === ZERO) continue;
      const margin = max(amt(p.marginUsed, 'marginUsed'), ZERO);
      positions.push({ symbol: `${str(p.coin, 'position coin')}-PERP`, side: compare(szi, ZERO) > 0 ? 'long' : 'short', margin });
      used = add(used, margin);
      notional = add(notional, abs(amt(p.positionValue, 'positionValue')));
    }
    held = add(held, max(used, div(notional, TRANSFER_MARGIN_DIVISOR, 'floor')));
  }
  if (positions.length === 0 || compare(row.locked, ZERO) <= 0) return row;
  positions.sort((a, b) => a.symbol.localeCompare(b.symbol));
  return { ...row, marginFor: { amount: compare(held, row.locked) > 0 ? row.locked : held, positions } };
}

function marginPosted(isolated: boolean, marginUsed: Amount, unrealisedPnl: Amount): Amount {
  return isolated ? sub(marginUsed, unrealisedPnl) : marginUsed;
}

function printOf(symbol: string, raw: Json): VenuePrint {
  const t = obj(raw, 'recentTrades[]');
  const side = str(t.side, 'side');
  return {
    tradeId: typeof t.tid === 'number' && Number.isSafeInteger(t.tid) ? String(t.tid) : str(t.hash, 'hash'),
    symbol,
    price: amt(t.px, 'px'),
    amount: amt(t.sz, 'sz'),
    takerSide: side === 'B' ? 'buy' : side === 'A' ? 'sell' : null,
    tradedAt: new Date(int(t.time, 'time')),
  };
}
