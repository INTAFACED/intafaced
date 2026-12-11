import { keccak256, toHex } from 'viem';
import { abs, add, compare, div, max, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  VenueRefusalError,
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
  type UserVenueFill,
  type UserVenueFundingPayment,
  type UserVenueLiquidation,
  type UserVenueIsolatedMargin,
  type UserVenueLeverage,
  type UserVenueSubAccount,
  type UserVenueTransfer,
  type UserVenueFunding,
  type UserVenueMarket,
  type UserVenueMarketMargin,
  type UserVenueOrder,
  type UserVenueOrderRecord,
  type UserVenuePosition,
  type UserVenueScheduledCancel,
  type UserVenueWithdrawal,
  type UserVenueWithdrawalTerms,
  type UserVenueArrival,
  type UserVenueDeposit,
  type UserVenueBuilderClaim,
  type UserVenueAssetRoute,
  type VenueBuilderTotals,
  type SignedScheduledCancels,
  VENUE_CANDLE_INTERVALS,
  type VenueBestPrices,
  type VenuePerpetualPrice,
  type VenueSpotDay,
  type VenueBook,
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
} from '@intafaced/venue-contracts';
import {
  BPS_PER_X,
  FILLS_GRID_MS,
  FILLS_PAGE_CAP,
  FUNDING_PAGE_CAP,
  HL_TESTNET_BRIDGE_CHAIN_ID,
  HyperliquidCore,
  PERP_COLLATERAL_ASSET,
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
  HOUR_MS,
  type HyperliquidTestnetOptions,
  type Json,
} from './core.js';
import { heldPosition, liquidationAfterFill } from './margin.js';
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

/** The share of an isolated position's value its margin never goes below by a removal: "0.1 * total_position_value". */
const REMOVAL_FLOOR_SHARE = parseAmount('0.1');

/**
 * How long after a scheduled cancel's time the venue's order history is read for what it cancelled: the venue fires in
 * its next block after the time, and its history follows its own answer by a moment.
 */
const SCHEDULED_CANCEL_SETTLE_MS = 5_000;

/** The venue's own name for the chain its linked spot tokens and HYPE reach the testnet account from (`depositRoutes`). */
const HYPEREVM_NETWORK = 'HyperEVM testnet';

/**
 * The venue publishes a perpetual's mark (`markPx`) and oracle (`oraclePx`) only as they are now, in its asset contexts,
 * and no history of either. The adapter keeps what it read, one sample a coin in each `PRICE_SAMPLE_GAP_MS` (the newest
 * read in it), the newest `PRICE_SAMPLES_KEPT` of them (4 hours: the chart's 240 one-minute bars), so a mark chart reaches back to when this adapter first read the
 * market, never further and never filled in.
 */
const PRICE_SAMPLE_GAP_MS = 60_000;
const PRICE_SAMPLES_KEPT = 240;

/** The venue's `userAbstraction` answers, as our account modes. */
/** The `portfolio` read's perp-account series for each range. */
const PORTFOLIO_RANGE: Record<UserVenueHistoryRange, string> = {
  day: 'perpDay',
  week: 'perpWeek',
  month: 'perpMonth',
  all: 'perpAllTime',
};

const ABSTRACTION_MODE: Readonly<Record<string, VenueAccountMode>> = {
  default: 'standard',
  disabled: 'standard',
  unifiedAccount: 'unified',
  portfolioMargin: 'portfolio_margin',
};

/**
 * The mode the venue requires of a builder address for it to accrue builder fees, as the venue publishes it in its
 * builder codes documentation: "Builder code addresses must be in standard mode to accrue builder fees". No `info` read
 * answers it, so it is the venue's published word, held here.
 */
const BUILDER_REQUIRED_MODE: VenueAccountMode = 'standard';

/** How many intervals one read of an older candle page covers at least. */
const OLDER_CANDLES_SPAN = 720;
/** The most reads one older page takes: together they span more than the 5,000 candles the venue keeps. */
const OLDER_CANDLES_READS = 8;
/** The candle intervals `candleSnapshot` takes among ours: it has no 6h. */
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

/**
 * A main-DEX perpetual's open interest in base units (`metaAndAssetCtxs` `openInterest`), with no cap named: the venue
 * publishes none for it. A HIP-3 market's deployer sets a cap this adapter does not read, so its open interest stays not
 * known rather than shown beside "no cap".
 */
function mainDexOpenInterest(m: HlMarket, openInterests: ReadonlyMap<string, Amount>): UserVenueMarket['openInterest'] {
  const size = m.kind === 'perpetual' && m.dex === null ? openInterests.get(m.coin) : undefined;
  return size === undefined ? { known: false } : { known: true, value: { size, capSize: null } };
}

/**
 * The margin account a HIP-3 market draws on: its DEX's own, apart from the main account, in the collateral its deployer
 * set, isolated where the market takes isolated margin only (`onlyIsolated`). Not known on the main DEX and spot, and on
 * a DEX whose collateral token the listing does not name.
 */
export function marginAccountOf(m: HlMarket): UserVenueMarket['marginAccount'] {
  if (m.kind !== 'perpetual' || m.dex === null || m.dex.collateral === null) return { known: false };
  return {
    known: true,
    value: { name: `${m.dex.fullName} margin`, collateralAsset: m.dex.collateral.name, marginMode: m.onlyIsolated ? 'isolated' : 'cross' },
  };
}

/**
 * A position's `liquidationPx` as the venue reports it: `null` is the venue saying the account's money covers the position
 * at this size, so none; a field it leaves out is not known.
 */
function venueLiquidationPx(px: Json | undefined): LiquidationPrice {
  if (typeof px === 'string') return { known: true, value: parseAmount(px) };
  return px === null ? { known: false, none: true } : { known: false };
}

function firstChargeAfter(nowMs: number, publishedMs: number, intervalMs: number): Date {
  const chargesSincePublished = Math.max(0, Math.floor((nowMs - publishedMs) / intervalMs) + 1);
  return new Date(publishedMs + chargesSincePublished * intervalMs);
}

/** The zero address: every account with no volume of its own shares its fee schedule. */
const NO_ACCOUNT = '0x0000000000000000000000000000000000000000';

/**
 * Every read the Hyperliquid testnet adapter answers from `POST /info`: the listing as `UserVenueMarket`s, the book and
 * mids, and the account's balances, orders, fills, positions, withdrawals, builder-fee approval, agents and leverage.
 * A new `UserVenue` read goes here, never in `venue.ts`.
 */
export abstract class HyperliquidReads extends HyperliquidCore {
  /** Each perpetual coin's mark and oracle as this adapter read them from the venue (`keepPrices`). */
  private readonly priceSamples = new Map<string, { mark: VenuePriceSample[]; index: VenuePriceSample[] }>();

  protected constructor(options: HyperliquidTestnetOptions) {
    super(options);
  }

  async markets(account: UserVenueAccount | null): Promise<AsOf<readonly UserVenueMarket[]>> {
    const { bySymbol } = await this.loadMarkets();
    let fees: { [key: string]: Json } | null = null;
    if (account) fees = obj(await this.info({ type: 'userFees', user: this.user(account) }), 'userFees');
    const fee = (field: string): MaybeKnown<Amount> =>
      fees && typeof fees[field] === 'string' ? { known: true, value: rateToBps(fees[field]) } : { known: false };
    const { marks, fundings, openInterests } = await this.perpFigures();
    const known = <T>(value: T | undefined): MaybeKnown<T> => (value === undefined ? { known: false } : { known: true, value });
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
        // The finest price step a non-integer price may use, and the venue's cap on its significant figures (wire.ts).
        tickSize: unit((m.kind === 'spot' ? SPOT_MAX_DECIMALS : PERP_MAX_DECIMALS) - m.szDecimals),
        priceSignificantFigures: MAX_PRICE_SIG_FIGS,
        lotSize: unit(m.szDecimals),
        minOrderNotional: MIN_ORDER_NOTIONAL,
        maxOpenOrders: DEFAULT_MAX_OPEN_ORDERS,
        makerFeeBps: fee(m.kind === 'spot' ? 'userSpotAddRate' : 'userAddRate'),
        takerFeeBps: fee(m.kind === 'spot' ? 'userSpotCrossRate' : 'userCrossRate'),
        builderFeeCapBps: { known: true, value: BUILDER_FEE_CAP_BPS[m.kind] },
        // "Stop orders" and "take profit orders" are "triggered when the mark price reaches the trigger price", on
        // perpetuals (Hyperliquid's order-types page, read 27 Nov 2026); a spot market takes none here.
        triggerSources: m.kind === 'perpetual' ? ['mark'] : [],
        // The venue's own word on it: `meta` and `spotMeta` list the markets Hyperliquid trades and flag a delisted perp
        // (`isDelisted`, dropped by `loadMarkets`); it publishes no halt, limit-only or cancel-only state, so a listed
        // market is trading. Never null here, which a reader takes as not known (and the markets list as not open).
        status: 'trading',
        // The contract strip (J-derivatives-01 #4): the venue's own figures for a perpetual; spot has no contract.
        contractSize: m.kind === 'perpetual' ? { known: true, value: PERP_CONTRACT_SIZE } : { known: false },
        mark: known(m.kind === 'perpetual' ? marks.get(m.coin) : undefined),
        funding: known(m.kind === 'perpetual' ? fundings.get(m.coin) : undefined),
        openInterest: mainDexOpenInterest(m, openInterests),
        marginTiers: known(m.marginTiers ?? undefined),
      };
      // What this adapter does not read from the venue: `market-terms.ts`, never here. Who listed a HIP-3 market is read
      // with the listing: the DEX's own name for itself (`perpDexs` fullName); so is the DEX's own margin account.
      const listedBy: UserVenueMarket['listedBy'] = m.dex
        ? { known: true, value: { kind: 'hip3', name: m.dex.fullName } }
        : { known: false };
      return { ...read, ...unreadMarketTerms(), listedBy, marginAccount: marginAccountOf(m) };
    });
    return this.asOf(list);
  }

  /**
   * Each perpetual's mark now (`metaAndAssetCtxs` `markPx`, per perp DEX), its open interest (`openInterest`, in base
   * units, main DEX only) and its funding as the venue publishes it
   * (`predictedFundings`, the venue's own `HlPerp` entry: rate per interval, interval and next payment), by coin. A read
   * that fails, or a coin with no entry, is left out, so its figure reads not known, never guessed; the listing stays up.
   */
  private async perpFigures(): Promise<{
    marks: Map<string, Amount>;
    fundings: Map<string, UserVenueFunding>;
    openInterests: Map<string, Amount>;
  }> {
    const marks = new Map<string, Amount>();
    const openInterests = new Map<string, Amount>();
    const fundings = new Map<string, UserVenueFunding>();
    // A named DEX whose read fails is already warned of and left out by the listing; only the main one warns here.
    const [ctxs, predicted] = await Promise.all([
      this.perDex(async (dex) => {
        try {
          return arr(await this.info({ type: 'metaAndAssetCtxs', ...dex }), 'metaAndAssetCtxs');
        } catch (error) {
          if (dex.dex === undefined) this.warn(`venue listing: marks left not known: ${messageOf(error)}`);
          return null;
        }
      }),
      this.info({ type: 'predictedFundings' }).then(
        (answer) => answer,
        (error: unknown) => {
          this.warn(`venue listing: funding left not known: ${messageOf(error)}`);
          return null;
        },
      ),
    ]);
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
          this.keepPrices(u.name, mark, oracle);
        }
        if (dexIndex !== 0 || typeof ctx.openInterest !== 'string') return;
        const open = this.figure(() => amt(ctx.openInterest, 'openInterest'), `open interest for ${u.name}`);
        if (open !== undefined) openInterests.set(u.name, open);
      });
    });
    if (Array.isArray(predicted)) {
      for (const row of predicted) {
        if (!Array.isArray(row) || typeof row[0] !== 'string' || !Array.isArray(row[1])) continue;
        const own = row[1].find((v) => Array.isArray(v) && v[0] === 'HlPerp');
        const f = Array.isArray(own) && own[1] && typeof own[1] === 'object' && !Array.isArray(own[1]) ? own[1] : null;
        if (!f || typeof f.fundingRate !== 'string' || typeof f.nextFundingTime !== 'number' || typeof f.fundingIntervalHours !== 'number')
          continue;
        if (f.fundingIntervalHours <= 0) continue;
        const rate = this.figure(() => amt(f.fundingRate, 'fundingRate'), `funding for ${row[0]}`);
        if (rate === undefined) continue;
        const nextFundingAt = firstChargeAfter(this.clock().getTime(), f.nextFundingTime, f.fundingIntervalHours * HOUR_MS);
        fundings.set(row[0], { rate, intervalSeconds: f.fundingIntervalHours * 3600, nextFundingAt });
      }
    }
    return { marks, fundings, openInterests };
  }

  /** One coin's figure, or undefined with a warning when the venue's value is not a decimal: that figure reads not known. */
  private figure(read: () => Amount, what: string): Amount | undefined {
    try {
      return read();
    } catch (error) {
      this.warn(`venue listing: ${what} left not known: ${messageOf(error)}`);
      return undefined;
    }
  }

  /**
   * The venue's top-of-book levels for `symbol` (`l2Book`), best first: bids high to low, asks low to high.
   * A read for hand-run tools (the live conformance runner picks prices from it); not part of `UserVenue`.
   */
  async l2Book(symbol: string): Promise<AsOf<HlBook>> {
    const m = await this.market(symbol);
    const book = obj(await this.info({ type: 'l2Book', coin: m.coin }), 'l2Book');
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

  /**
   * `UserVenue.book`: the top `depth` levels of each side of the venue's own book for `symbol`, from `l2Book`, best
   * first, with a monotonic integer `sequence` derived from the venue's `time`. `unknown_market` for a symbol it does
   * not list, `venue_down` when the read fails or the venue's time regresses.
   */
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

  /**
   * `UserVenue.watchBook`: pushes `symbol`'s top `depth` levels from `HyperliquidMarketStream`'s `l2Book` subscription
   * with a monotonic integer sequence. A dropped or silent socket, a regressed time, or a malformed book refuses
   * `venue_down` rather than serving a stale book, and the watch resumes once the stream recovers.
   */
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

  /**
   * `UserVenue.watchTrades`: `symbol`'s public prints from `HyperliquidMarketStream`'s `trades` subscription, mapped as
   * `trades` maps them, oldest first: the ones it holds now (an empty list for a market with none), then each new one. A
   * dropped or silent socket, or a print that does not read, refuses `venue_down`; the watch resumes with the stream.
   */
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

  /** The venue's mid price of every listed market (`allMids`), by our symbol. A coin we do not list is left out. */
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

  /**
   * `UserVenue.bestPrices`: the best bid and ask of the venue's public book (`l2Book`), no account. A side with no
   * level is `null`. `unknown_market` for a symbol it does not list.
   */
  async bestPrices(symbol: string): Promise<AsOf<VenueBestPrices>> {
    const read = await this.l2Book(symbol);
    return {
      ...read,
      value: { symbol: read.value.symbol, bid: read.value.bids[0]?.price ?? null, ask: read.value.asks[0]?.price ?? null },
    };
  }

  /**
   * `UserVenue.perpetualPrices`: every listed perpetual's mark, oracle, previous-day price and 24h volumes from
   * `metaAndAssetCtxs`, one read per DEX. The contexts are indexed by that answer's own universe; a coin we do not list, or
   * a context with no mark, is left out.
   */
  async perpetualPrices(): Promise<AsOf<readonly VenuePerpetualPrice[]>> {
    const { byCoin } = await this.loadMarkets();
    const dexes = await this.perDex(async (dex) => arr(await this.info({ type: 'metaAndAssetCtxs', ...dex }), 'metaAndAssetCtxs'));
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

  /**
   * `UserVenue.priceHistory`: the perpetual's mark (`markPx`) or index (the venue's oracle, `oraclePx`) as the venue
   * published them since `since`, oldest first. The venue publishes no history of either, so the series is what this
   * adapter read from its asset contexts while running (`keepPrices`), read once more now; an oracle the venue does not
   * publish for the market answers `known: false` with that reason. `not_offered` for a spot market, `unknown_market`
   * for a symbol it does not list.
   */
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

  /** Keeps a perpetual's mark and oracle as read now: one sample a `PRICE_SAMPLE_GAP_MS`, the newest `PRICE_SAMPLES_KEPT`. */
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
      // One sample a minute, the newest read in it: the chart's last bar closes on the mark the desk shows now.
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

  /**
   * `UserVenue.spotDays`: every listed spot pair's price 24 hours ago (`prevDayPx`) and its 24h volumes in its base asset
   * (`dayBaseVlm`) and its quote asset (`dayNtlVlm`) from `spotMetaAndAssetCtxs`, the venue's own rolling day, in one read for every pair. Each context names
   * its own pair (`coin`); a pair we do not list is left out. The venue publishes no day's high or low, so none is sent
   * (`recentTrades` answers only the newest 10 trades, never a whole day).
   */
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

  /**
   * `UserVenue.trades`: the venue's newest public prints on `symbol` (`recentTrades`), newest first, at most `limit`.
   * The venue's `side` is the taker's: `B` a buy, `A` a sell. Its trade id is `tid`, or the trade's hash when the id is
   * past what a JSON number holds exactly. `unknown_market` for a symbol it does not list.
   */
  async trades(symbol: string, limit: number): Promise<AsOf<readonly VenuePrint[]>> {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError(`trades limit must be a whole number above 0, not ${limit}`);
    const m = await this.market(symbol);
    const rows = arr(await this.info({ type: 'recentTrades', coin: m.coin }), 'recentTrades').map((raw) => printOf(m.symbol, raw));
    rows.sort((x, y) => y.tradedAt.getTime() - x.tradedAt.getTime());
    return this.asOf(rows.slice(0, limit), rows[0]?.tradedAt.getTime());
  }

  /**
   * `UserVenue.fundingHistory`: the funding the venue published on the perpetual `symbol` at each settled interval since
   * `since` (`fundingHistory`), oldest first: `fundingRate` the period's signed rate, `premium` the period's premium as it
   * published it. One page: the venue answers at most `FUNDING_PAGE_CAP` rows from `since`, so a window wider than that
   * (some 20 days of hourly rows) ends early, never filled with rows of ours. `not_offered` for a spot market (it pays no funding),
   * `unknown_market` for a symbol it does not list.
   */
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

  /**
   * `UserVenue.candles`: the venue's own candles on `symbol` (`candleSnapshot`), oldest first, the newest `limit` of them
   * (from `since` when given, opening before `openBefore` when given). An older page
   * steps past intervals with no print until the venue holds nothing more. An interval the venue does not publish (6h) is refused `not_offered`; `unknown_market`
   * for a symbol it does not list.
   */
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
    // The window ends where the current candle ends, not at this millisecond, so every desk asking within one candle asks
    // the same read and shares it (`shareReads`); the venue answers only candles that have opened.
    const now = (Math.floor(this.clock().getTime() / stepMs) + 1) * stepMs;
    let end = Math.min(openBefore?.getTime() ?? now, now);
    const span = (openBefore ? Math.max(limit, OLDER_CANDLES_SPAN) : limit) * stepMs;
    let rows: VenueCandle[] = [];
    for (let reads = 0; reads < OLDER_CANDLES_READS; reads += 1) {
      const startTime = since ? since.getTime() : Math.max(0, end - span);
      const held = arr(
        await this.info({ type: 'candleSnapshot', req: { coin: m.coin, interval, startTime, endTime: end - 1 } }),
        'candleSnapshot',
      );
      rows = held.flatMap((raw) => {
        const c = obj(raw, 'candleSnapshot[]');
        // An interval with no print is not a candle (`VenueCandle`): the venue sends one with n 0, which the chart carries over.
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
    const [mode, { spot, perps, time }] = await Promise.all([this.reportedMode(account), this.spotAndPerps(user)]);
    const list: UserVenueBalance[] = [...spot];
    // In standard mode the perp account's USDC is a balance of its own beside spot USDC, named apart so the two never read
    // as one. A unified or portfolio-margin account holds one USDC balance, its spot one: the perp read is the same
    // dollars again (its margin in use is the spot hold), never listed beside it.
    if (mode !== 'unified' && mode !== 'portfolio_margin') for (const p of perps) list.push({ ...p, asset: PERP_COLLATERAL_ASSET });
    list.sort((a, b) => a.asset.localeCompare(b.asset));
    return this.asOf(list, time);
  }

  /**
   * The account's mode (J-derivatives-29 #1), as the venue's `userAbstraction` reports it: `default` and `disabled` keep
   * spot and perps apart (standard), `unifiedAccount` and `portfolioMargin` hold one balance for each. In standard mode
   * its spot balances and its perps USDC, each named `USDC` as the venue names it. The venue reports no daily action
   * count (its `userRateLimit` is a running request allowance, not a day's actions), so `actions` is null, never a guess.
   * A mode the venue names that we don't know is `null`: the app says "not known" and refuses a move.
   */
  async accountMode(account: UserVenueAccount): Promise<AsOf<UserVenueAccountMode>> {
    const user = this.user(account);
    const [mode, both] = await Promise.all([this.reportedMode(account), this.spotAndPerps(user)]);
    const standard = mode === 'standard';
    return this.asOf({ mode, spot: standard ? both.spot : null, perps: standard ? both.perps : null, actions: null }, both.time);
  }

  /**
   * The account's mode alone, as the venue's `userAbstraction` reports it; `null` for an answer we don't know. `fresh`
   * goes past a kept answer to the venue: a switch is read back this way before it is called done.
   */
  protected async reportedMode(account: UserVenueAccount, { fresh = false }: { fresh?: boolean } = {}): Promise<VenueAccountMode | null> {
    const reported = await this.info({ type: 'userAbstraction', user: this.user(account) }, { fresh });
    return typeof reported === 'string' ? (ABSTRACTION_MODE[reported] ?? null) : null;
  }

  /**
   * Our builder address's account mode as the venue's `userAbstraction` reports it, beside the mode the venue requires
   * for it to accrue builder fees (J-ops-console-28). Read fresh: the builder's mode moves only by the builder's own
   * switch, which this adapter never signs, so a kept answer could hide the move. A mode the venue names that we don't
   * know is not known, never standard.
   */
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

  /** The account's spot balances, and its perp account's USDC (named `USDC`; listed at zero while it holds nothing). */
  private async spotAndPerps(user: string): Promise<{ spot: UserVenueBalance[]; perps: UserVenueBalance[]; time: number | undefined }> {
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
    // The venue reports the perp account's value and what can be withdrawn; what is held is the difference. An empty
    // account is the venue's answer of zero, listed as one, so a ticket reading its margin never takes it for unread.
    const perps: UserVenueBalance[] = [
      { asset: PERP_QUOTE, free: withdrawable, locked: sub(accountValue, withdrawable), total: accountValue },
    ];
    return { spot, perps, time: typeof p.time === 'number' ? p.time : undefined };
  }

  /**
   * The perp account's margin summary as the venue reports it: its value (`marginSummary.accountValue`), the margin its
   * positions hold (`totalMarginUsed`), what can be withdrawn, and the cross maintenance requirement. The ratio is that
   * requirement over the value, rounded up; unknown with no value above zero. No cross figure is derived here.
   */
  async accountSummary(account: UserVenueAccount): Promise<AsOf<UserVenueAccountSummary>> {
    const p = obj(await this.info({ type: 'clearinghouseState', user: this.user(account) }), 'clearinghouseState');
    const summary = obj(p.marginSummary, 'marginSummary');
    const equity = amt(summary.accountValue, 'accountValue');
    const maintenance = amt(p.crossMaintenanceMarginUsed, 'crossMaintenanceMarginUsed');
    return this.asOf(
      {
        asset: PERP_COLLATERAL_ASSET,
        equity,
        free: amt(p.withdrawable, 'withdrawable'),
        // The venue's own `withdrawable`: what a withdrawal may ask for, its fee taken from the amount (J-derivatives-25 #10).
        withdrawable: amt(p.withdrawable, 'withdrawable'),
        usedMargin: amt(summary.totalMarginUsed, 'totalMarginUsed'),
        maintenanceMargin: maintenance,
        marginRatio: compare(equity, ZERO) > 0 ? { known: true, value: div(maintenance, equity, 'ceil') } : { known: false },
        crossAvailable: await this.crossAvailable(account, p),
      },
      typeof p.time === 'number' ? p.time : undefined,
    );
  }

  /**
   * What the account's cross positions can lose before the venue liquidates them, beside `state`, the `clearinghouseState`
   * they are in: their cross value less their maintenance requirement in standard mode; in a unified account, where spot
   * USDC backs them, the venue's own figure for it (`tokenToAvailableAfterMaintenance`, USDC is token 0). Not known in
   * portfolio margin, or when a read fails: it never holds up what it is shown beside.
   */
  protected async crossAvailable(account: UserVenueAccount, state: { [key: string]: Json }): Promise<MaybeKnown<Amount>> {
    try {
      const mode = await this.reportedMode(account);
      if (mode === 'standard' && state.crossMarginSummary !== undefined) {
        const value = amt(obj(state.crossMarginSummary, 'crossMarginSummary').accountValue, 'cross accountValue');
        return { known: true, value: sub(value, amt(state.crossMaintenanceMarginUsed, 'crossMaintenanceMarginUsed')) };
      }
      if (mode === 'unified') {
        const spot = obj(await this.info({ type: 'spotClearinghouseState', user: this.user(account) }), 'spotClearinghouseState');
        const rows = Array.isArray(spot.tokenToAvailableAfterMaintenance) ? spot.tokenToAvailableAfterMaintenance : [];
        const usdc = rows.find((row) => Array.isArray(row) && row[0] === 0);
        if (Array.isArray(usdc)) return { known: true, value: amt(usdc[1], 'USDC available after maintenance') };
      }
    } catch (error) {
      this.warn(`venue account: cross margin left not known: ${messageOf(error)}`);
    }
    return { known: false };
  }

  /** The liquidation price once the order has filled, or not known where the venue's answers lack a figure it rests on. */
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

  /**
   * The perp account's value and P&L over `range`, from the venue's `portfolio` read: its `perpDay`, `perpWeek`,
   * `perpMonth` and `perpAllTime` series, the same perp account `accountSummary` reads its equity from. A series the
   * answer leaves out is not published (`known: false`), never a zero.
   */
  async accountHistory(account: UserVenueAccount, range: UserVenueHistoryRange): Promise<AsOf<UserVenueAccountHistory>> {
    const answer = arr(await this.info({ type: 'portfolio', user: this.user(account) }), 'portfolio');
    const key = PORTFOLIO_RANGE[range];
    let found: { [key: string]: Json } | null = null;
    for (const row of answer) {
      const pair = arr(row, 'portfolio row');
      if (pair[0] === key) found = obj(pair[1], `portfolio ${key}`);
    }
    const series = (field: string): MaybeKnown<readonly UserVenueHistoryPoint[]> => {
      const raw = found?.[field];
      if (raw === undefined) return { known: false };
      const points = arr(raw, `portfolio ${key} ${field}`).map((p): UserVenueHistoryPoint => {
        const [at, value] = arr(p, `portfolio ${key} ${field} point`);
        return { at: new Date(int(at, `portfolio ${key} ${field} time`)), value: amt(value, `portfolio ${key} ${field} value`) };
      });
      return { known: true, value: points.sort((a, b) => a.at.getTime() - b.at.getTime()) };
    };
    return this.asOf({ range, asset: PERP_COLLATERAL_ASSET, accountValue: series('accountValueHistory'), pnl: series('pnlHistory') });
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
    if (m && live) {
      if (m.kind === 'spot') {
        // The venue holds the quote notional of a resting buy and the base of a resting sell.
        if (side === 'buy') locked = mul(price, remaining, 'ceil');
        else {
          locked = remaining;
          lockedAsset = m.base;
        }
      } else {
        lockedAsset = PERP_COLLATERAL_ASSET;
        const lev = raw.reduceOnly === true ? null : await leverageOf(coin);
        // Initial margin of the open part at the account's leverage: our reading of the venue's rule, not a figure it reports.
        if (lev !== null) locked = div(mul(price, remaining, 'ceil'), parseAmount(String(lev)), 'ceil');
      }
    }
    const origin =
      raw.isLiquidation === true || /liquidat/i.test(orderType)
        ? ('liquidation' as const)
        : raw.isTrigger === true
          ? /take\s*profit/i.test(orderType)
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

  /**
   * One read per perp DEX the listing names: the main one (its request unchanged, no `dex`), then each HIP-3 DEX with
   * `dex`. The venue keeps each DEX's positions, orders and marks apart.
   */
  protected perDex<T>(read: (dex: Record<string, Json>) => Promise<T>): Promise<T[]> {
    return Promise.all([read({}), ...this.perpDexs.map((dex) => read({ dex }))]);
  }

  async openOrders(account: UserVenueAccount): Promise<AsOf<readonly UserVenueOrder[]>> {
    const user = this.user(account);
    const raw = (
      await this.perDex(async (dex) => arr(await this.info({ type: 'frontendOpenOrders', user, ...dex }), 'open orders'))
    ).flat();
    const lev = this.leverageLookup(account);
    const list: UserVenueOrder[] = [];
    for (const r of raw) list.push(await this.toOrder(account, obj(r, 'open order'), null, lev));
    return this.asOf(list);
  }

  /**
   * The account's order history (J-cex-spot-06 #1): Hyperliquid's `historicalOrders`, its 2000 most recent orders, each
   * the order as last reported with its status. The venue answers one entry per status change under the order's `oid`
   * (an `open` entry, then its final one), so each order is shown once, by its latest entry. An open entry's
   * part-filled state comes from its sizes; the time placed is the order's own `timestamp`. Newest placed first.
   */
  async orderHistory(account: UserVenueAccount): Promise<AsOf<readonly UserVenueOrderRecord[]>> {
    const raw = arr(await this.info({ type: 'historicalOrders', user: this.user(account) }), 'historical orders');
    const lev = this.leverageLookup(account);
    const list: UserVenueOrderRecord[] = [];
    for (const wrapped of latestEntryPerOrder(raw)) {
      const order = obj(wrapped.order, 'historical order.order');
      const venueStatus = str(wrapped.status, 'historical order status');
      const status = mapOrderStatus(venueStatus);
      list.push({
        order: withCancelReason(await this.toOrder(account, order, status === 'open' ? null : status, lev, venueStatus), venueStatus),
        placedAt: new Date(int(order.timestamp, 'order timestamp')),
      });
    }
    list.sort((a, b) => b.placedAt.getTime() - a.placedAt.getTime());
    return this.asOf(list);
  }

  /**
   * The account's scheduled cancel (J-cex-spot-07). Hyperliquid publishes no read of the schedule it holds, so the time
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

  /**
   * The last firing among the times `due` (oldest first): the orders the venue's history lists as `scheduledCancel` from
   * the latest time it fired at to the next time; read once per latest time, none read when no time is due.
   */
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

  /** `fresh`: past a kept answer, to the venue (`info`). */
  async orderByClientId(account: UserVenueAccount, cloid: string, opts: { fresh?: boolean } = {}): Promise<AsOf<UserVenueOrder | null>> {
    const answer = obj(
      await this.info({ type: 'orderStatus', user: this.user(account), oid: cloid.toLowerCase() }, { fresh: opts.fresh === true }),
      'orderStatus',
    );
    if (answer.status === 'unknownOid') return this.asOf(null);
    const wrapped = obj(answer.order, 'orderStatus.order');
    const venueStatus = str(wrapped.status, 'order status');
    const raw = obj(wrapped.order, 'orderStatus.order.order');
    const status = mapOrderStatus(venueStatus);
    // An open order's part-filled state comes from its sizes.
    const order = withCancelReason(
      await this.toOrder(account, raw, status === 'open' ? null : status, this.leverageLookup(account), venueStatus),
      venueStatus,
    );
    return this.asOf(order, typeof wrapped.statusTimestamp === 'number' ? wrapped.statusTimestamp : undefined);
  }

  /**
   * Every fill since `since`. The venue caps one answer at `FILLS_PAGE_CAP`
   * fills (and keeps only the 10000 most recent), so this pages: each next
   * page starts at the last fill's millisecond, not after it, so fills that
   * share that millisecond are neither dropped nor counted twice (deduped by
   * the fill id, `fillIdOf`). It stops on a short page, or a page that adds nothing.
   * The docs' general pagination note says ranged answers return 500
   * elements; the per-endpoint 2000 is the one used, and the "adds nothing"
   * stop keeps a smaller cap from looping.
   */
  async fills(account: UserVenueAccount, since: Date): Promise<AsOf<readonly UserVenueFill[]>> {
    const seen = await this.fillsSince(account, since);
    const list: (UserVenueFill & { readonly tid: string })[] = [];
    for (const [fillId, f] of seen) {
      const coin = str(f.coin, 'fill coin');
      const m = await this.marketOfCoin(coin);
      const totalFee = amt(f.fee, 'fill fee');
      const builderFee = f.builderFee !== undefined ? amt(f.builderFee, 'fill builderFee') : ZERO;
      const dir = typeof f.dir === 'string' ? f.dir : '';
      const perp = m?.kind === 'perpetual';
      list.push({
        fillId,
        tid: String(int(f.tid, 'tid')),
        venueClientOrderId: typeof f.cloid === 'string' ? f.cloid.toLowerCase() : null,
        symbol: m?.symbol ?? coin,
        side: f.side === 'B' ? 'buy' : 'sell',
        price: amt(f.px, 'fill px'),
        amount: amt(f.sz, 'fill sz'),
        role: f.crossed === true ? 'taker' : 'maker',
        // The venue's `fee` includes the builder fee (our reading; checked on the live run): the venue's own line is the rest.
        venueFee: sub(totalFee, builderFee),
        builderFee,
        feeAsset: str(f.feeToken, 'feeToken'),
        realisedPnl: perp && !dir.startsWith('Open') ? amt(f.closedPnl, 'closedPnl') : null,
        filledAt: new Date(int(f.time, 'fill time')),
        ...(perp && typeof f.startPosition === 'string' ? { positionBefore: amt(f.startPosition, 'fill startPosition') } : {}),
      });
    }
    list.sort(
      (x, y) =>
        x.filledAt.getTime() - y.filledAt.getTime() || compareTid(x.tid, y.tid) || (x.symbol < y.symbol ? -1 : x.symbol > y.symbol ? 1 : 0),
    );
    return this.asOf(list.map(({ tid: _tid, ...fill }) => fill));
  }

  /** The venue's raw fills since `since` by fill id, paged as `fills` describes. */
  private async fillsSince(account: UserVenueAccount, since: Date): Promise<Map<string, { [key: string]: Json }>> {
    const seen = new Map<string, { [key: string]: Json }>();
    /** Every fill id a page answered, before `since` too: paging stops on a page that adds none. */
    const paged = new Set<string>();
    // Read from the hour `since` falls in (`FILLS_GRID_MS`), so asks a few seconds apart are one shared read; the
    // fills before `since` are left out below.
    const sinceMs = since.getTime();
    let startTime = Math.floor(sinceMs / FILLS_GRID_MS) * FILLS_GRID_MS;
    for (;;) {
      const page = arr(await this.info({ type: 'userFillsByTime', user: this.user(account), startTime, aggregateByTime: false }), 'fills');
      let added = 0;
      let lastTime = startTime;
      for (const entry of page) {
        const f = obj(entry, 'fill');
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
        // A full page all in one millisecond: the next page would be the same one. Refuse loudly rather than drop fills.
        throw refusal(this.venue.id, 'venue_rejected', `more than ${FILLS_PAGE_CAP} fills at ${startTime}: cannot page past them`);
      }
      startTime = lastTime;
    }
    return seen;
  }

  /**
   * The account's liquidations since `since`, oldest first, from its own fills (`userFillsByTime`): a fill the venue
   * marks `liquidation` whose `liquidatedUser` is this account (or names nobody) is one part. The venue names no
   * liquidation id, so a liquidation is the venue's liquidation order (`oid`) and each part is a fill (`fillIdOf`).
   * A counterparty's fill on someone else's liquidation names that other user and is left out. Each order the venue
   * reports has filled, so every liquidation is `done`; the fee is the fill's `fee` as the venue charged it.
   */
  async liquidations(account: UserVenueAccount, since: Date): Promise<AsOf<readonly UserVenueLiquidation[]>> {
    const user = this.user(account);
    const byOrder = new Map<string, { [key: string]: Json }[]>();
    for (const f of (await this.fillsSince(account, since)).values()) {
      if (f.liquidation === undefined || f.liquidation === null) continue;
      const liquidated = obj(f.liquidation, 'fill liquidation').liquidatedUser;
      if (liquidated !== undefined && str(liquidated, 'liquidatedUser').toLowerCase() !== user) continue;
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
      // The position before the first part, signed (above zero: long); a sell closes a long where the venue sends none.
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
        symbol: m?.symbol ?? coin,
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

  /**
   * Every funding payment the venue booked on the account's perpetual positions since `since` (`userFunding`):
   * each `delta` of type `funding` is one period on one coin: `szi` the signed position then (above zero: long), `usdc`
   * the signed amount as the venue booked it (below zero: paid), `fundingRate` the period's rate. The venue names no
   * mark price per payment, so `markPrice` is null, never derived. A payment is named by its time and coin: the venue
   * gives every funding entry the same empty hash. Pages as `fills` does, past the venue's cap of `FUNDING_PAGE_CAP`.
   */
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
      list.push({
        paymentId,
        symbol: m?.symbol ?? coin,
        side: compare(szi, ZERO) < 0 ? 'short' : 'long',
        size: abs(szi),
        markPrice: null,
        rate: amt(delta.fundingRate, 'fundingRate'),
        amount: amt(delta.usdc, 'funding usdc'),
        asset: PERP_COLLATERAL_ASSET,
        periodAt: new Date(time),
      });
    }
    list.sort((x, y) => x.periodAt.getTime() - y.periodAt.getTime() || (x.symbol < y.symbol ? -1 : x.symbol > y.symbol ? 1 : 0));
    return this.asOf(list);
  }

  /**
   * Every open perpetual position, each row from one `clearinghouseState` answer: its mark is the one its
   * `positionValue` and `unrealizedPnl` were worked out at (`markOfPosition`), so the result shown is the result at the
   * mark shown. A mark read apart (`metaAndAssetCtxs`) is of another moment.
   */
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
        const leverage = obj(p.leverage, 'position leverage');
        const isolated = leverage.type === 'isolated';
        const unrealisedPnl = amt(p.unrealizedPnl, 'unrealizedPnl');
        const marginUsed = amt(p.marginUsed, 'marginUsed');
        list.push({
          symbol: await this.symbolOfCoin(coin),
          side: compare(szi, ZERO) > 0 ? 'long' : 'short',
          size: abs(szi),
          entryPrice: amt(p.entryPx, 'entryPx'),
          markPrice: markOfPosition(amt(p.positionValue, 'positionValue'), abs(szi)),
          unrealisedPnl,
          marginMode: isolated ? 'isolated' : 'cross',
          margin: marginPosted(isolated, marginUsed, unrealisedPnl),
          leverageBps: int(leverage.value, 'leverage value') * BPS_PER_X,
          liquidationPrice: venueLiquidationPx(p.liquidationPx),
        });
      }
    list.sort((a, b) => a.symbol.localeCompare(b.symbol));
    return this.asOf(list, typeof time === 'number' ? time : undefined);
  }

  async withdrawal(account: UserVenueAccount, nonce: string): Promise<AsOf<UserVenueWithdrawal | null>> {
    if (!/^\d+$/.test(nonce)) throw refusal(this.venue.id, 'venue_rejected', `nonce ${nonce} is not a millisecond nonce`);
    // The ledger entry is stamped at or after the signed nonce; start a minute before it in case of clock skew.
    const startTime = Math.max(0, Number(nonce) - 60_000);
    const raw = arr(await this.info({ type: 'userNonFundingLedgerUpdates', user: this.user(account), startTime }), 'ledger updates');
    for (const entry of raw) {
      const e = obj(entry, 'ledger update');
      const delta = obj(e.delta, 'ledger delta');
      if (delta.type !== 'withdraw' || String(delta.nonce) !== nonce) continue;
      return this.asOf(
        {
          nonce,
          // The asset the intent named: withdraw3 draws on the perpetual account's USDC.
          asset: PERP_COLLATERAL_ASSET,
          amount: amt(delta.usdc, 'withdraw usdc'),
          // The venue's ledger entry names no destination: we know it only for withdrawals this instance signed and sent;
          // otherwise it is honestly unknown (null), never a made-up value.
          destination: this.withdrawalDestinations.get(nonce) ?? null,
          // The ledger shows the debit; it does not report when the bridge paid out.
          status: 'pending',
          fee: typeof delta.fee === 'string' ? { known: true, value: parseAmount(delta.fee) } : { known: false },
          // The ledger entry reports one fee and no separate network fee for the bridge's send: not known, never 0.
          networkFee: { known: false },
        },
        typeof e.time === 'number' ? e.time : undefined,
      );
    }
    return this.asOf(null);
  }

  /**
   * What taking USDC out to the person's own wallet costs, before anything is signed (J-cex-spot-10 #2, J-cex-spot-01
   * #12). `withdraw3` draws only on the perpetual account's USDC, asked for as `USDC` or `USDC-PERP`; any other asset is
   * refused as `prepare` refuses its withdrawal. The venue's info API publishes no withdrawal fee, no separate network
   * fee and no arrival time, so each is not known, never 0: the page says so, and each withdrawal's own ledger entry
   * (`withdrawal`) names the fee the venue took.
   */
  async withdrawalTerms(asset: string): Promise<AsOf<UserVenueWithdrawalTerms>> {
    if (asset !== PERP_QUOTE && asset !== PERP_COLLATERAL_ASSET)
      throw refusal(
        this.venue.id,
        'not_offered',
        `only ${PERP_COLLATERAL_ASSET} (the perpetual account's USDC) can be withdrawn here; move spot funds to the perpetual account first`,
      );
    return this.asOf({ asset, fee: { known: false }, networkFee: { known: false }, arrivalSeconds: null });
  }

  /**
   * The bridge deposits the venue credited to this account, newest first (J-wallet-24 #4, J-portfolio-06 #3): each
   * `deposit` entry of `userNonFundingLedgerUpdates`. The entry's `hash` is the person's Arbitrum Sepolia transfer to the
   * bridge (read on the live test network 6 Dec 2026: the ledger's hash and the transfer's are the same), so the app finds
   * its own send in this list. The venue lists a deposit only once it credited it: a transfer below its minimum is never
   * credited and never listed, and it publishes no confirmation count, so every row is `credited`, its count shown as the
   * one confirmation that credited it (a count is shown only on a confirming row). It names no log index: the id is the
   * chain and the hash, with the entry's place among others of the same hash after a `/` when one transfer credited more
   * than once. The venue links no explorer. The venue's own record: INTAFACED keeps no copy and the ledger posts nothing.
   */
  async deposits(account: UserVenueAccount): Promise<AsOf<readonly UserVenueDeposit[]>> {
    const credits = await this.depositCredits(account);
    return this.asOf(
      credits
        .map((c): UserVenueDeposit => ({
          depositRef: c.ref,
          txHash: c.txHash,
          asset: PERP_COLLATERAL_ASSET,
          amount: c.amount,
          status: 'credited',
          confirmations: 1,
          required: 1,
          reason: null,
          seenAt: c.at,
          explorerUrl: null,
        }))
        .reverse(),
    );
  }

  /**
   * The coins credited to this account from outside it, oldest first (J-portfolio-02 #6): each bridge deposit the venue
   * credited (`deposits`), by the same id. A transfer in from another address is not read here yet, so it stays unknown
   * in the lot book, as before.
   */
  async arrivals(account: UserVenueAccount): Promise<AsOf<readonly UserVenueArrival[]>> {
    const credits = await this.depositCredits(account);
    return this.asOf(
      credits.map((c): UserVenueArrival => ({
        arrivalId: c.ref,
        kind: 'deposit',
        asset: PERP_COLLATERAL_ASSET,
        amount: c.amount,
        arrivedAt: c.at,
      })),
    );
  }

  /** The account's `deposit` ledger entries, oldest first, each with its id (see `deposits`). */
  private async depositCredits(account: UserVenueAccount): Promise<readonly { ref: string; txHash: string; amount: Amount; at: Date }[]> {
    const raw = arr(await this.info({ type: 'userNonFundingLedgerUpdates', user: this.user(account), startTime: 0 }), 'ledger updates');
    const seen = new Map<string, number>();
    const value: { ref: string; txHash: string; amount: Amount; at: Date }[] = [];
    for (const entry of raw) {
      const e = obj(entry, 'ledger update');
      const delta = obj(e.delta, 'ledger delta');
      if (delta.type !== 'deposit') continue;
      const txHash = str(e.hash, 'deposit hash').toLowerCase();
      if (!/^0x[0-9a-f]{64}$/.test(txHash)) throw new Error(`venue answer: deposit hash ${txHash} is not a 32-byte hash`);
      const time = int(e.time, 'deposit time');
      const n = seen.get(txHash) ?? 0;
      seen.set(txHash, n + 1);
      value.push({
        ref: `${HL_TESTNET_BRIDGE_CHAIN_ID}:${txHash}${n === 0 ? '' : `/${n}`}`,
        txHash,
        amount: amt(delta.usdc, 'deposit usdc'),
        at: new Date(time),
      });
    }
    return value.sort((a, b) => a.at.getTime() - b.at.getTime());
  }

  /**
   * `UserVenue.feeStatus` from `userFees` (J-cex-spot-10 #2 #6): the published tiers are `feeSchedule`'s base rates (from
   * zero) and its `tiers.vip` rows by `ntlCutoff`, named by their place ("Tier 0" the base), as the venue names none; the
   * account's volume is the sum of its `dailyUserVlm` days (`userCross` + `userAdd`) and its rates are `user*Rate`.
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
    const own = (taker: string, maker: string) => ({ makerFeeBps: rate(fees, maker), takerFeeBps: rate(fees, taker) });
    return this.asOf({
      // Hyperliquid charges by the account's tier on every market; `markets()` with no account carries no rate.
      ratesByTier: true,
      schedule: { tiers, volumeAsset: PERP_QUOTE, volumeDays: 14 },
      account: account
        ? {
            tierName: null,
            volume,
            spot: own('userSpotCrossRate', 'userSpotAddRate'),
            perpetual: own('userCrossRate', 'userAddRate'),
            tierUpdatedAt: null,
          }
        : null,
    });
  }

  /**
   * `UserVenue.depositRoutes` (J-wallet-24 #5 #6) from `spotMeta`: one row per token of a spot market the venue lists. A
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

  /**
   * `UserVenue.builderTotals` from `referral` (J-derivatives-17 #1, J-ops-console-27 #8): per token of its `tokenToState`,
   * named by `spotMeta`, `builderRewards` is every builder fee the venue has credited `builder` since the start. Read on
   * the live venue 7 Dec 2026: one builder's `builderRewards` was 30451922.48 USDC beside 573366.49 unclaimed and
   * 32541943.91 claimed, so it is the earned total, not what is left. The venue reports `unclaimedRewards` for referral
   * and builder rewards together, so the builder's own unclaimed figure is known only where every reward on every token is
   * a builder reward (`builderRewardsAlone`); an address earning referral rewards too reads not known, never a guess.
   */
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

  /**
   * `UserVenue.builderClaims` (J-derivatives-17 #3): each `rewardsClaim` entry of `userNonFundingLedgerUpdates`, oldest
   * first, its id the entry's hash (with its place among others of the same hash after a `/`). The venue's claim pays
   * referral and builder rewards together, so a claim is ours as a builder only where every reward is a builder reward
   * (`builderRewardsAlone`); otherwise the read refuses `not_offered`, and nothing is collected as a builder payout.
   */
  async builderClaims(builder: string): Promise<AsOf<readonly UserVenueBuilderClaim[]>> {
    const b = builder.toLowerCase();
    if (!(await this.builderRewards(b)).alone) {
      throw refusal(
        this.venue.id,
        'not_offered',
        `${this.venue.displayName} pays ${b}'s referral and builder rewards in one claim, so its builder claims cannot be told apart`,
      );
    }
    const raw = arr(await this.info({ type: 'userNonFundingLedgerUpdates', user: b, startTime: 0 }), 'ledger updates');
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
        asset: str(delta.token, 'rewardsClaim token'),
        amount: amt(delta.amount, 'rewardsClaim amount'),
        claimedAt: new Date(int(e.time, 'rewardsClaim time')),
      });
    }
    return this.asOf(claims.sort((x, y) => x.claimedAt.getTime() - y.claimedAt.getTime()));
  }

  /**
   * `referral`'s rewards for `builder`, per token by its `spotMeta` name. `alone` when every reward the venue reports on
   * every token is a builder reward: `claimedRewards` + `unclaimedRewards` = `builderRewards`, so `unclaimedRewards` is
   * the builder's own.
   */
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

  async agents(account: UserVenueAccount): Promise<AsOf<readonly UserVenueAgent[]>> {
    const raw = arr(await this.info({ type: 'extraAgents', user: account.owner.toLowerCase() }), 'extraAgents');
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

  /**
   * The owner's sub-accounts, as the venue's `subAccounts` info request lists them under the main account (J-derivatives-05
   * #6): each by the address the venue gave it and its name. The venue answers `null` for an owner with none.
   */
  async subAccounts(account: UserVenueAccount): Promise<AsOf<readonly UserVenueSubAccount[]>> {
    if (account.subAccount !== null)
      throw refusal(this.venue.id, 'venue_rejected', "sub-accounts are listed under the owner's main account, not under a sub-account");
    const listed = await this.info({ type: 'subAccounts', user: account.owner.toLowerCase() });
    if (listed === null) return this.asOf([]);
    return this.asOf(
      arr(listed, 'subAccounts').map((entry) => {
        const s = obj(entry, 'sub-account');
        const address = str(s.subAccountUser, 'subAccountUser').toLowerCase();
        if (!/^0x[0-9a-f]{40}$/.test(address)) throw new Error(`venue answer: ${address} is not a sub-account address`);
        return { subAccount: address, name: str(s.name, 'sub-account name') };
      }),
    );
  }

  /**
   * One move between the main account and a sub-account, by the nonce it was signed under (J-agents-21 #3): the venue's
   * `subAccountTransfer` entry in the main account's `userNonFundingLedgerUpdates`. That entry names the amount, the
   * account it left and the one it reached, but no nonce, so it is matched to what this instance signed and sent under
   * the nonce: the earliest entry at or after the nonce (less a minute for clock skew) of the same amount between the same
   * two accounts in the same direction, not already matched to another nonce. A nonce this instance never sent reads
   * null, never a guessed match. The venue applies such a move at once or refuses it, so a matched one is done.
   */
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

  async leverage(account: UserVenueAccount, symbol: string): Promise<AsOf<UserVenueLeverage | null>> {
    const m = await this.market(symbol);
    if (m.kind !== 'perpetual') return this.asOf(null);
    const data = obj(await this.info({ type: 'activeAssetData', user: this.user(account), coin: m.coin }), 'activeAssetData');
    if (!data.leverage) return this.asOf(null);
    const lev = obj(data.leverage, 'leverage');
    return this.asOf({
      symbol,
      leverageBps: int(lev.value, 'leverage value') * BPS_PER_X,
      marginMode: lev.type === 'isolated' ? 'isolated' : 'cross',
    });
  }

  /**
   * The owner's balance in a HIP-3 market's own margin account (J-derivatives-27 #7): its DEX's `clearinghouseState`,
   * read on the main account, as `balances` reads the main one: its value is the total and what can be withdrawn is free.
   * A market on the main DEX, or spot, has none and refuses `not_offered`.
   */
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

  /**
   * The open isolated position's margin on `symbol` and how much of it may be taken out (J-derivatives-06 #2 #3), from
   * `clearinghouseState`: the position's `marginUsed` (its margin with its unrealised result: `rawUsd` plus its value),
   * its `positionValue` at the mark and its leverage, and the account's `withdrawable` as what an addition may draw on.
   * The venue's rule (its margining page, read 4 Dec 2026): a removal leaves at least
   * `max(initial_margin_required, 0.1 * total_position_value)`, the initial margin being `position_size * mark_price /
   * leverage`. The limit is rounded up and what may be taken out down, to the millionth the venue's `ntli` carries.
   * A strict-isolated market takes no removal at all; the venue refuses one there in its own words.
   */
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
      return this.asOf(
        {
          symbol,
          side: compare(szi, ZERO) > 0 ? 'long' : 'short',
          size: abs(szi),
          margin,
          minimumMargin,
          removable: toUsdInt(max(ZERO, sub(margin, minimumMargin)), 'floor'),
          free: amt(state.withdrawable, 'withdrawable'),
          asset: PERP_COLLATERAL_ASSET,
          liquidationPrice: venueLiquidationPx(p.liquidationPx),
          rule: `margin may be taken out only while what stays is at least the larger of the position's initial margin (its value at the mark over its ${leverageX}x leverage) and 10% of its value`,
        },
        typeof state.time === 'number' ? state.time : undefined,
      );
    }
    throw refusal(this.venue.id, 'venue_rejected', `no isolated position is open on ${symbol}`);
  }

  /**
   * The position's liquidation state on `symbol` and the venue's rules for it (J-derivatives-07 #1 #3): the venue's latest
   * liquidation there, read from the account's own fills as `liquidations` reads it, and its price and fee rules in its own
   * words (`HL_LIQUIDATION_PRICE_RULE`, `HL_LIQUIDATION_FEE_RULE`). The venue reports a liquidation only once it has
   * filled, so one it reports is done; none is `none`. A spot market has no position to liquidate and refuses.
   */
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
   * The venue's insurance fund: Hyperliquid publishes none. Its documents name no insurance fund; what backstops a
   * liquidation is the liquidator vault, "a component strategy of HLP" (Hyperliquid's liquidations page, read 7 Dec 2026).
   * So `known: false`, which the app reads as "not published by this venue", never a zero.
   */
  async insuranceFund(): Promise<AsOf<MaybeKnown<UserVenueInsuranceFund>>> {
    return this.asOf({ known: false });
  }

  /**
   * The venue's auto-deleveraging rules, in its own words (`HL_ADL_RULES_TEXT`), with a version a person acknowledges: the
   * venue numbers none, so the version is the words' own digest, and a change to the words is a new version.
   */
  async adlRules(): Promise<AsOf<UserVenueAdlRules | null>> {
    return this.asOf({ version: HL_ADL_RULES_VERSION, text: HL_ADL_RULES_TEXT });
  }
}

const HL_LIQUIDATIONS_PAGE = 'https://hyperliquid.gitbook.io/hyperliquid-docs/trading/liquidations';
const HL_ADL_PAGE = 'https://hyperliquid.gitbook.io/hyperliquid-docs/trading/auto-deleveraging';

/** Hyperliquid's price rule for a liquidation, quoted from its liquidations page (read 7 Dec 2026). */
const HL_LIQUIDATION_PRICE_RULE =
  `As Hyperliquid's liquidations page (${HL_LIQUIDATIONS_PAGE}) says: "Liquidations use the mark price, which combines ` +
  `external CEX prices with Hyperliquid's book state." A position is liquidated when "the account equity falls below the ` +
  `maintenance margin", and "the positions are first attempted to be entirely closed by sending market orders to the book".`;

/** Hyperliquid's fee rule for a liquidation, quoted from the same page: the fee on each part is its ordinary trading fee. */
const HL_LIQUIDATION_FEE_RULE =
  `As Hyperliquid's liquidations page (${HL_LIQUIDATIONS_PAGE}) says: "Unlike CEXs there is no clearance fee on liquidations." ` +
  `The fee on each part is the trading fee the venue charged on that fill.`;

/** Hyperliquid's auto-deleveraging rules, quoted from its auto-deleveraging page (read 7 Dec 2026). */
const HL_ADL_RULES_TEXT =
  `As Hyperliquid's auto-deleveraging page (${HL_ADL_PAGE}) says: "Auto-deleveraging strictly ensures that the platform ` +
  `stays solvent." "If a user's account value or isolated position value becomes negative, the users on the opposite side ` +
  `of the position" "are ranked by unrealized pnl and leverage used." The ranking is ` +
  `"(mark_price / entry_price) * (notional_position / account_value)". "Those traders' positions are closed at the ` +
  `previous mark price against the now underwater user". "Backstop liquidated positions have no special treatment in the ` +
  `ADL queue logic." "Auto-deleveraging is an important final safeguard on the solvency of the platform."`;

/**
 * The version of `HL_ADL_RULES_TEXT`: the venue numbers none, so its words' digest; new words are a new version. viem's
 * keccak256, never `node:crypto`: this file reaches the customer app's browser bundle through `./wallet-reads`.
 */
const HL_ADL_RULES_VERSION = `hyperliquid-adl-${keccak256(toHex(HL_ADL_RULES_TEXT)).slice(2, 14)}`;

/** Exact digest of a book's full resting levels, so same-ms reads at different depths share one sequence. */
function bookDigest(bids: readonly HlBookLevel[], asks: readonly HlBookLevel[]): string {
  const side = (levels: readonly HlBookLevel[]) => levels.map((l) => `${l.price.toString()}:${l.size.toString()}`).join(',');
  return `${side(bids)}|${side(asks)}`;
}

/**
 * A fill's id, unique everywhere: the fill's time, its coin and the venue's trade id, `<time>:<coin>:<tid>`. The venue's
 * `tid` alone is not unique: "For a globally unique trade id, use (block_time, coin, tid)" (Hyperliquid's websocket
 * subscriptions page, read 10 Nov 2026), so two trades on different coins can share it. The id is born here and becomes
 * the builder-fee ledger key, so it must never collapse two fills into one (owner decision D6, 10 Nov 2026). Time and
 * `tid` are whole numbers, so the coin is everything between the first and the last colon, even a coin with a colon.
 */
function fillIdOf(f: { readonly [key: string]: Json }): string {
  return `${int(f.time, 'fill time')}:${str(f.coin, 'fill coin')}:${int(f.tid, 'tid')}`;
}

/** Venue trade ids are whole numbers as decimal strings: order them as numbers, without a `number`. */
function compareTid(x: string, y: string): number {
  return x.length - y.length || (x < y ? -1 : x > y ? 1 : 0);
}

/**
 * The venue's own word for why it cancelled an order, where it is one we name (J-derivatives-04 #7): `selfTradeCanceled`,
 * cancelled by its self-trade rule because the account's own new order would have traded with it. Other words leave it
 * unsaid.
 */
export function withCancelReason<T extends Pick<UserVenueOrder, 'cancelReason'>>(order: T, venueStatus: string): T {
  return venueStatus === 'selfTradeCanceled' ? { ...order, cancelReason: 'self_trade' } : order;
}

/**
 * A trigger order's trigger as the venue reports it: `isTrigger` with its `triggerPx`, judged on the mark price;
 * a take profit by its `orderType` ("Take Profit Market", "Take Profit Limit"), else a stop loss. It is `waiting` while the
 * order is open and was not triggered, `triggered` once the venue's own status word says so (an order whose trigger fired
 * rests as a limit order, which our status reads as open), its record says `triggered`, or its status is past open;
 * `failed` when the venue rejected it. An ordinary order, or a trigger the venue reports without its price, carries none.
 */
function triggerOf(
  raw: { readonly [key: string]: Json },
  status: VenueOrderStatus,
  venueStatus: string | null,
): Pick<UserVenueOrder, 'trigger'> | Record<string, never> {
  if (raw.isTrigger !== true || typeof raw.triggerPx !== 'string') return {};
  const orderType = typeof raw.orderType === 'string' ? raw.orderType : '';
  const fired =
    venueStatus === 'triggered' || raw.triggered === true || (status !== 'open' && status !== 'canceled' && status !== 'rejected');
  return {
    trigger: {
      price: amt(raw.triggerPx, 'triggerPx'),
      source: 'mark',
      role: /take\s*profit/i.test(orderType) ? 'take_profit' : 'stop_loss',
      state: status === 'rejected' ? 'failed' : fired ? 'triggered' : 'waiting',
      triggeredAt: null,
      failure: status === 'rejected' ? 'the venue rejected the order its trigger sent' : null,
    },
  };
}

/** The venue's order status words to ours. An unknown word is loud, never guessed. */
export function mapOrderStatus(venueStatus: string): VenueOrderStatus {
  if (venueStatus === 'open' || venueStatus === 'triggered') return 'open';
  if (venueStatus === 'filled') return 'filled';
  if (venueStatus === 'rejected' || venueStatus.endsWith('Rejected')) return 'rejected';
  if (venueStatus === 'canceled' || venueStatus.endsWith('Canceled') || venueStatus === 'scheduledCancel') return 'canceled';
  throw new Error(`venue order status "${venueStatus}" is not one this adapter knows`);
}

/**
 * One entry per order from Hyperliquid's `historicalOrders`, which lists every status change of an order under its `oid`:
 * the entry with the latest `statusTimestamp`, and on equal times a final status over `open` (a filled IOC's
 * two entries share one time). An entry without an `oid` stands alone. The venue's order of entries is kept.
 *
 * A stop that fired loses its trigger on its last entry: the venue writes `isTrigger: false`, `triggerPx: "0.0"` and the
 * time it fired as `timestamp`. Its trigger and the time it was placed are taken
 * from its earliest entry that still carries the trigger, in whatever order the venue lists them, so it still reads as the stop the person placed.
 */
function latestEntryPerOrder(raw: readonly Json[]): { [key: string]: Json }[] {
  const entries = raw.map((entry) => obj(entry, 'historical order'));
  const best = new Map<string, { [key: string]: Json }>();
  const triggers = new Map<string, { [key: string]: Json }>();
  const keyOf = (e: { [key: string]: Json }) => {
    const oid = obj(e.order, 'historical order.order').oid;
    return oid === undefined || oid === null ? null : String(int(oid, 'oid'));
  };
  const at = (e: { [key: string]: Json }) => (typeof e.statusTimestamp === 'number' ? e.statusTimestamp : 0);
  const isOpen = (e: { [key: string]: Json }) => mapOrderStatus(str(e.status, 'historical order status')) === 'open';
  for (const e of entries) {
    const key = keyOf(e);
    if (key === null) continue;
    const order = obj(e.order, 'historical order.order');
    const was = triggers.get(key);
    if (order.isTrigger === true && (!was || int(order.timestamp, 'order timestamp') < int(was.timestamp, 'order timestamp')))
      triggers.set(key, order);
    const kept = best.get(key);
    if (!kept || at(e) > at(kept) || (at(e) === at(kept) && isOpen(kept) && !isOpen(e))) best.set(key, e);
  }
  return entries.flatMap((e) => {
    const key = keyOf(e);
    if (key === null) return [e];
    if (best.get(key) !== e) return [];
    const order = obj(e.order, 'historical order.order');
    const placed = triggers.get(key);
    if (!placed || order.isTrigger === true) return [e];
    const { triggerPx = null, timestamp = null } = placed;
    return [{ ...e, order: { ...order, isTrigger: true, triggered: true, triggerPx, timestamp } }];
  });
}

/**
 * A position's margin posted, without its result (`UserVenuePosition.margin`: the margin ratio is maintenance over the
 * margin and its result). An isolated position's `marginUsed` already holds its unrealised result (`rawUsd` plus its
 * signed value), so the result is taken back out; a cross position's `marginUsed` is its value over its leverage, with
 * no result in it.
 */
function marginPosted(isolated: boolean, marginUsed: Amount, unrealisedPnl: Amount): Amount {
  return isolated ? sub(marginUsed, unrealisedPnl) : marginUsed;
}

/** One of the venue's trades (a `recentTrades` row, or a `trades` push) as our print: the taker's side, `B` a buy and `A` a sell. */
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
