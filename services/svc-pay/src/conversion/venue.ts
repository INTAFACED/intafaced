import {
  createVenueMarketDataAdapter,
  createVenueTradeAdapter,
  type VenueMarketDataOptions,
  type VenueTradeAdapterOptions,
} from '@intafaced/venue-adapter';
import {
  VenueCredentialsMissingError,
  VenueUnavailableError,
  topOfBook,
  type ClosedOrderWindow,
  type PlaceOrderRequest,
  type TradeAdapter,
  type VenueCredentials,
  type VenueOrder,
  VENUE_ORDER_FINAL,
} from '@intafaced/venue-contracts';
import { mul, parseAmount, type Amount } from '@intafaced/ledger-client';

export interface ConversionSymbolFilters {
  readonly tickSize: Amount;
  readonly stepSize: Amount;
  readonly minNotional: Amount;
}
import { ConversionError } from './errors.js';

const CONVERSION_TESTNET_HOSTS = ['testnet.binance.vision', 'api-testnet.bybit.com'] as const;

export interface ConversionVenueQuote {
  readonly rateScaled: Amount;
  readonly targetAmount: Amount;
  readonly quotedAt: Date;
  readonly expiresAt: Date;
}

export interface ConversionVenue {
  readonly venueId: string;
  quote(input: { symbol: string; fromAmount: Amount; now: Date }): Promise<ConversionVenueQuote>;
  placeOrder(request: PlaceOrderRequest): Promise<VenueOrder>;
  fetchOrder(symbol: string, clientOrderId: string): Promise<VenueOrder | null>;
  fetchClosedOrder(symbol: string, clientOrderId: string, window?: ClosedOrderWindow): Promise<VenueOrder | null>;
  cancelOrder(symbol: string, clientOrderId: string): Promise<VenueOrder>;
  commissionRate(symbol: string): Promise<Amount | null>;
  symbolFilters(symbol: string): Promise<ConversionSymbolFilters | null>;
}

type Env = Record<string, string | undefined>;

export interface ConversionBootConfig {
  readonly mode: 'off' | 'sandbox';
  readonly venueId: string | null;
  readonly restBase: string | null;
  readonly credentials: VenueCredentials | null;
  readonly quoteTtlMs: number | null;
  readonly slippageBps: number | null;
  readonly placingMaxAgeMs: number | null;
}

function credentialsUnconfigured(): ConversionError {
  return new ConversionError('pay.conversion_credentials_unconfigured', 'PRECONDITION_FAILED');
}

export function unconfiguredConversionVenue(venueId = 'unconfigured'): ConversionVenue {
  const refuse = () => Promise.reject(credentialsUnconfigured());
  return {
    venueId,
    quote: refuse,
    placeOrder: refuse,
    fetchOrder: refuse,
    fetchClosedOrder: refuse,
    cancelOrder: refuse,
    commissionRate: refuse,
    symbolFilters: refuse,
  };
}

function isTestnetRestBase(raw: string): boolean {
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return (CONVERSION_TESTNET_HOSTS as readonly string[]).includes(host);
  } catch {
    return false;
  }
}

export function assertConversionBoot(env: Env): void {
  const config = readConversionConfig(env);
  if (config.mode === 'off' && config.credentials) {
    throw new Error('pay.conversion_live_refused: testnet credentials are set but PAY_CONVERSION_MODE is not sandbox');
  }
}

export function readConversionConfig(env: Env): ConversionBootConfig {
  const modeRaw = env.PAY_CONVERSION_MODE?.trim() || 'off';
  if (modeRaw === 'live') {
    throw new Error('pay.conversion_live_refused: USD to USDT conversion is sandbox/testnet only and refuses to boot in live mode');
  }
  if (modeRaw !== 'off' && modeRaw !== 'sandbox') {
    throw new Error('pay.conversion_mode_invalid: PAY_CONVERSION_MODE must be off or sandbox');
  }
  const restBase = env.PAY_CONVERSION_REST_BASE?.trim() || null;
  if (restBase && !isTestnetRestBase(restBase)) {
    throw new Error('pay.conversion_live_refused: PAY_CONVERSION_REST_BASE is not a known venue testnet host');
  }
  const venueId = env.PAY_CONVERSION_VENUE_ID?.trim() || null;
  const apiKey = env.PAY_CONVERSION_API_KEY?.trim() || '';
  const apiSecret = env.PAY_CONVERSION_API_SECRET?.trim() || '';
  const passphrase = env.PAY_CONVERSION_API_PASSPHRASE?.trim() || undefined;
  const hasKey = apiKey.length > 0 || apiSecret.length > 0 || passphrase !== undefined;
  let credentials: VenueCredentials | null = null;
  if (hasKey) {
    if (!venueId || !apiKey || !apiSecret) {
      throw new Error('pay.conversion_credentials_incomplete: venue id, api key and api secret are all required together');
    }
    if (!restBase) {
      throw new Error('pay.conversion_live_refused: testnet credentials require PAY_CONVERSION_REST_BASE on a known testnet host');
    }
    credentials = { venueId, apiKey, apiSecret, ...(passphrase ? { passphrase } : {}), scopes: ['read', 'trade'] };
  }
  const ttlRaw = env.PAY_CONVERSION_QUOTE_TTL_MS?.trim() ?? '';
  let quoteTtlMs: number | null = null;
  if (ttlRaw.length > 0) {
    if (!/^[1-9][0-9]*$/.test(ttlRaw)) {
      throw new Error('pay.conversion_quote_ttl_invalid: PAY_CONVERSION_QUOTE_TTL_MS must be a positive integer of milliseconds');
    }
    quoteTtlMs = Number(ttlRaw);
  }
  const slippageBps = readNonNegativeInt(env.PAY_CONVERSION_SLIPPAGE_BPS, 'pay.conversion_slippage_invalid: PAY_CONVERSION_SLIPPAGE_BPS');
  const placingMaxAgeMs = readNonNegativeInt(
    env.PAY_CONVERSION_PLACING_MAX_AGE_MS,
    'pay.conversion_placing_max_age_invalid: PAY_CONVERSION_PLACING_MAX_AGE_MS',
  );
  return { mode: modeRaw, venueId, restBase, credentials, quoteTtlMs, slippageBps, placingMaxAgeMs };
}

function readNonNegativeInt(raw: string | undefined, name: string): number | null {
  const trimmed = raw?.trim() ?? '';
  if (trimmed.length === 0) return null;
  if (!/^(0|[1-9][0-9]*)$/.test(trimmed)) {
    throw new Error(`${name} must be a non-negative integer`);
  }
  return Number(trimmed);
}

/**
 * External: A confirmed miss, and nothing else.
 * Binance says "order does not exist". Bybit's realtime list comes back empty
 * for an id that is not open — that is not proof the order was never accepted.
 * A timeout is neither of these.
 */
function isBybitRealtimeMiss(error: unknown): boolean {
  return error instanceof VenueUnavailableError && error.reason === 'unreachable' && /realtime list is empty/i.test(error.message);
}

function isDefiniteOrderMiss(error: unknown): boolean {
  return (
    error instanceof VenueUnavailableError &&
    error.reason === 'unreachable' &&
    (/order does not exist/i.test(error.message) || isBybitRealtimeMiss(error))
  );
}

function conversionVenueFromTrade(trade: TradeAdapter, quote: ConversionVenue['quote']): ConversionVenue {
  return {
    venueId: trade.venue.id,
    quote,
    placeOrder: (request) => trade.placeOrder(request),
    async fetchOrder(symbol, clientOrderId) {
      try {
        return await trade.fetchOrder(symbol, clientOrderId);
      } catch (error) {
        if (isDefiniteOrderMiss(error)) return null;
        if (error instanceof VenueCredentialsMissingError) throw credentialsUnconfigured();
        throw new ConversionError('pay.conversion_venue_unknown', 'SERVICE_UNAVAILABLE');
      }
    },
    async fetchClosedOrder(symbol, clientOrderId, window) {
      const fetchClosed = trade.fetchClosedOrder?.bind(trade);
      if (!fetchClosed) throw new ConversionError('pay.conversion_venue_unknown', 'SERVICE_UNAVAILABLE');
      try {
        return await fetchClosed(symbol, clientOrderId, window);
      } catch (error) {
        if (error instanceof VenueCredentialsMissingError) throw credentialsUnconfigured();
        if (error instanceof ConversionError) throw error;
        throw new ConversionError('pay.conversion_venue_unknown', 'SERVICE_UNAVAILABLE');
      }
    },
    cancelOrder: (symbol, clientOrderId) => trade.cancelOrder(symbol, clientOrderId),
    async commissionRate(symbol) {
      const read = (trade as TradeAdapter & { commissionRate?(symbol: string): Promise<Amount | null> }).commissionRate?.bind(trade);
      if (!read) return null;
      return read(symbol);
    },
    async symbolFilters(symbol) {
      const read = (
        trade as TradeAdapter & { symbolFilters?(symbol: string): Promise<ConversionSymbolFilters | null> }
      ).symbolFilters?.bind(trade);
      if (!read) return null;
      return read(symbol);
    },
  };
}

export function openConversionVenue(
  env: Env,
  ports?: { trade?: VenueTradeAdapterOptions; market?: VenueMarketDataOptions },
): ConversionVenue {
  const config = readConversionConfig(env);
  if (config.mode !== 'sandbox' || !config.credentials || !config.restBase || !config.venueId) {
    return unconfiguredConversionVenue(config.venueId ?? 'unconfigured');
  }
  const trade = createVenueTradeAdapter(config.venueId, config.credentials, { ...ports?.trade, restBase: config.restBase });
  if (!trade) throw new Error(`pay.conversion_venue_unknown: ${config.venueId} is not a venue-adapter trade venue`);
  const market = createVenueMarketDataAdapter(config.venueId, { ...ports?.market, restBase: config.restBase });
  return conversionVenueFromTrade(trade, async (input) => {
    if (config.quoteTtlMs === null) {
      throw new ConversionError('pay.conversion_quote_ttl_unconfigured', 'PRECONDITION_FAILED');
    }
    if (!market) throw new ConversionError('pay.conversion_quote_unconfigured', 'PRECONDITION_FAILED');
    const snapshot = await market.snapshotBook(input.symbol);
    const bid = topOfBook(snapshot.bids, snapshot.asks).bestBid;
    if (bid === null || bid <= 0n) throw new ConversionError('pay.conversion_quote_unconfigured', 'PRECONDITION_FAILED');
    const targetAmount = mul(input.fromAmount, bid);
    if (targetAmount <= 0n) throw new ConversionError('pay.conversion_quote_unconfigured', 'PRECONDITION_FAILED');
    return {
      rateScaled: bid,
      targetAmount,
      quotedAt: input.now,
      expiresAt: new Date(input.now.getTime() + config.quoteTtlMs),
    };
  });
}

export interface MemoryConversionVenue extends ConversionVenue {
  readonly placeCount: () => number;
  readonly orders: Map<string, VenueOrder>;
  readonly lastPlace: () => PlaceOrderRequest | null;
  readonly closedWindows: () => ReadonlyArray<ClosedOrderWindow | undefined>;
  armLag(misses: number): void;
  refuseNext(error: Error): void;
}

export interface MemoryFill {
  readonly status: VenueOrder['status'];
  readonly filled: Amount;
  readonly averagePrice: Amount | null;
  readonly feePaid?: Amount | null;
  readonly feeAsset?: string | null;
}

export function createMemoryConversionVenue(opts: {
  venueId?: string;
  bid: Amount;
  ask: Amount;
  expiresAt: (now: Date) => Date;
  fill?: (request: PlaceOrderRequest) => MemoryFill;
  commission?: Amount;
  commissionRate?: Amount | null;
  filters?: ConversionSymbolFilters | null;
  now?: () => Date;
}): MemoryConversionVenue {
  const venueId = opts.venueId ?? 'binance-spot';
  const commission = opts.commission ?? parseAmount('0.0001');
  const commissionRate = opts.commissionRate === undefined ? 0n : opts.commissionRate;
  const filters =
    opts.filters === undefined
      ? { tickSize: parseAmount('0.00000001'), stepSize: parseAmount('0.00000001'), minNotional: 0n }
      : opts.filters;
  let refuseNext: Error | null = null;
  const orders = new Map<string, VenueOrder>();
  const open = new Map<string, VenueOrder>();
  const history = new Map<string, VenueOrder>();
  let places = 0;
  let seq = 0;
  let lagRemaining = 0;
  let lagAfterTimeout = 0;
  let timeoutNext = false;
  let last: PlaceOrderRequest | null = null;
  const closedLookups: Array<ClosedOrderWindow | undefined> = [];
  const clock = opts.now ?? (() => new Date());

  function hidden(): boolean {
    if (lagRemaining <= 0) return false;
    lagRemaining -= 1;
    return true;
  }

  function remember(order: VenueOrder): void {
    orders.set(order.clientOrderId, order);
    if (VENUE_ORDER_FINAL[order.status]) {
      open.delete(order.clientOrderId);
      history.set(order.clientOrderId, order);
    } else {
      history.delete(order.clientOrderId);
      open.set(order.clientOrderId, order);
    }
  }

  function match(request: PlaceOrderRequest): MemoryFill {
    if (opts.fill) return opts.fill(request);
    const sell = request.side === 'sell';
    const touch = sell ? opts.bid : opts.ask;
    const price = request.price ?? null;
    const marketable = request.type === 'market' || (price !== null && (sell ? price <= touch : price >= touch));
    if (!marketable) return { status: 'expired', filled: 0n, averagePrice: null, feePaid: 0n };
    return { status: 'filled', filled: request.amount, averagePrice: touch };
  }

  function toOrder(request: PlaceOrderRequest, fill: MemoryFill): VenueOrder {
    const remaining = request.amount - fill.filled;
    const touch = request.side === 'sell' ? opts.bid : opts.ask;
    const averagePrice = fill.filled > 0n ? (fill.averagePrice ?? touch) : fill.averagePrice;
    let feePaid: Amount | null;
    let feeAsset: string | null;
    if (fill.feePaid === null) {
      feePaid = null;
      feeAsset = null;
    } else if (fill.feePaid !== undefined) {
      feePaid = fill.feePaid;
      feeAsset = fill.feeAsset ?? (fill.feePaid > 0n ? 'USDT' : null);
    } else if (fill.filled > 0n) {
      feePaid = commission;
      feeAsset = commission > 0n ? 'USDT' : null;
    } else {
      feePaid = 0n;
      feeAsset = null;
    }
    seq += 1;
    return {
      venueId,
      venueOrderId: `mem-${seq}`,
      clientOrderId: request.clientOrderId,
      symbol: request.symbol,
      side: request.side,
      type: request.type,
      price: request.price ?? null,
      amount: request.amount,
      filled: fill.filled,
      remaining: remaining < 0n ? 0n : remaining,
      averagePrice,
      status: fill.status,
      feePaid,
      feeAsset,
      createdAt: clock(),
      observedAt: clock(),
    };
  }

  return {
    venueId,
    orders,
    placeCount: () => places,
    lastPlace: () => last,
    closedWindows: () => closedLookups,
    armLag(misses: number) {
      lagAfterTimeout = misses;
      timeoutNext = true;
    },
    refuseNext(error: Error) {
      refuseNext = error;
    },
    async quote(input) {
      const targetAmount = mul(input.fromAmount, opts.bid);
      return {
        rateScaled: opts.bid,
        targetAmount,
        quotedAt: input.now,
        expiresAt: opts.expiresAt(input.now),
      };
    },
    async placeOrder(request) {
      places += 1;
      last = request;
      if (refuseNext) {
        const error = refuseNext;
        refuseNext = null;
        throw error;
      }
      if (request.clientOrderId.length > 36) {
        throw new VenueUnavailableError(venueId, 'malformed', 'clientOrderId exceeds 36 characters', false);
      }
      const live = open.get(request.clientOrderId);
      if (live) return live;
      const order = toOrder(request, match(request));
      remember(order);
      if (timeoutNext) {
        timeoutNext = false;
        lagRemaining = lagAfterTimeout;
        throw new Error('venue timeout');
      }
      return order;
    },
    async fetchOrder(_symbol, clientOrderId) {
      if (hidden()) return null;
      return open.get(clientOrderId) ?? null;
    },
    async fetchClosedOrder(_symbol, clientOrderId, window) {
      closedLookups.push(window);
      if (hidden()) return null;
      return history.get(clientOrderId) ?? null;
    },
    async commissionRate() {
      return commissionRate;
    },
    async symbolFilters() {
      return filters;
    },
    async cancelOrder(_symbol, clientOrderId) {
      const order = orders.get(clientOrderId);
      if (!order) throw new ConversionError('pay.conversion_venue_unknown', 'SERVICE_UNAVAILABLE');
      const canceled: VenueOrder = { ...order, status: 'canceled', remaining: 0n, observedAt: clock() };
      remember(canceled);
      return canceled;
    },
  };
}
