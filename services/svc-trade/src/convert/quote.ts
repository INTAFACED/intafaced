import { div, formatAmount, mul, mulBps, parseAmount, sub, type Amount } from '@intafaced/ledger-client';
import { TradeError, type OrderSide } from '../spot/types.js';

export type DepthLevel = readonly [price: string, size: string];

export interface ConvertQuoteInput {
  side: OrderSide;
  qty: Amount;
  levels: readonly DepthLevel[];
  convertSpreadBps: number | null | undefined;
  tickSize: Amount;
}

export interface ConvertQuoteResult {
  filledQty: Amount;
  bookNotional: Amount;
  userNotional: Amount;
  avgPrice: Amount;
  fullyFilled: boolean;
}

export interface ConvertSource {
  readonly kind: 'book';
  readonly symbol: string;
  readonly asOf: string;
}

export interface FirmConvertQuote {
  readonly quoteId: string;
  readonly userId: string;
  readonly symbol: string;
  readonly marketId: string;
  readonly side: OrderSide;
  readonly baseAsset: string;
  readonly quoteAsset: string;
  readonly inAsset: string;
  readonly outAsset: string;
  readonly inAmount: Amount;
  readonly outAmount: Amount;
  readonly requestedQty: Amount;
  readonly filledQty: Amount;
  readonly bookNotional: Amount;
  readonly userNotional: Amount;
  readonly avgPrice: Amount;
  readonly convertSpreadBps: number;
  readonly fullyFilled: boolean;
  readonly source: ConvertSource;
  readonly createdAt: string;
  readonly expiresAt: string;
}

export interface BoundConvertFill {
  readonly quote: FirmConvertQuote;
  readonly fillPrice: Amount;
  readonly fillNotional: Amount;
  readonly acceptedAt: string;
}

function parseLevel(level: DepthLevel): { price: Amount; size: Amount } {
  const price = parseAmount(level[0]);
  const size = parseAmount(level[1]);
  if (price <= 0n || size <= 0n) {
    throw new TradeError('depth level must have positive price and size', 'trade.convert_bad_depth');
  }
  return { price, size };
}

export function requireConvertSpreadBps(convertSpreadBps: number | null | undefined): number {
  if (convertSpreadBps == null || !Number.isInteger(convertSpreadBps)) {
    throw new TradeError(
      'TRADE_CONVERT_SPREAD_BPS is unset or not an integer — refuse rather than invent a convert spread',
      'trade.convert_spread_unset',
    );
  }
  if (convertSpreadBps < 0 || convertSpreadBps > 5000) {
    throw new TradeError('convert spread bps out of range', 'trade.convert_bad_spread');
  }
  return convertSpreadBps;
}

export function requireConvertQuoteTtlMs(convertQuoteTtlMs: number | null | undefined): number {
  if (convertQuoteTtlMs == null || !Number.isInteger(convertQuoteTtlMs) || convertQuoteTtlMs < 1) {
    throw new TradeError(
      'TRADE_CONVERT_QUOTE_TTL_MS is unset or not a positive integer — refuse rather than invent 15000',
      'trade.convert_quote_ttl_unset',
    );
  }
  return convertQuoteTtlMs;
}

function snapToTick(price: Amount, tickSize: Amount, side: OrderSide): Amount {
  if (tickSize <= 0n) return price;
  const rem = price % tickSize;
  if (rem === 0n) return price;
  if (side === 'buy') return price + (tickSize - rem);
  return price - rem;
}

function priceBook(
  side: OrderSide,
  qty: Amount,
  levels: readonly DepthLevel[],
  convertSpreadBps: number,
): { filledQty: Amount; remaining: Amount; bookNotional: Amount; userNotional: Amount } {
  let remaining = qty;
  let bookNotional = 0n;
  let filledQty = 0n;

  for (const level of levels) {
    if (remaining === 0n) break;
    const { price, size } = parseLevel(level);
    const take = size < remaining ? size : remaining;
    bookNotional += mul(price, take, 'floor');
    filledQty += take;
    remaining -= take;
  }

  const spread = mulBps(bookNotional, convertSpreadBps, 'ceil');
  const userNotional = side === 'buy' ? bookNotional + spread : bookNotional > spread ? sub(bookNotional, spread) : 0n;
  return { filledQty, remaining, bookNotional, userNotional };
}

function finishEstimate(
  side: OrderSide,
  tickSize: Amount,
  walked: { filledQty: Amount; remaining: Amount; bookNotional: Amount; userNotional: Amount },
): ConvertQuoteResult {
  const { filledQty, bookNotional, userNotional } = walked;
  if (userNotional <= 0n) {
    throw new TradeError('convert spread consumes the entire fill', 'trade.convert_spread_too_high');
  }

  const rawAvg = div(userNotional, filledQty, side === 'buy' ? 'ceil' : 'floor');
  const avgPrice = snapToTick(rawAvg, tickSize, side);

  return {
    filledQty,
    bookNotional,
    userNotional,
    avgPrice,
    fullyFilled: walked.remaining === 0n,
  };
}

export function estimateConvert(input: ConvertQuoteInput): ConvertQuoteResult {
  if (input.qty <= 0n) {
    throw new TradeError('convert quantity must be strictly positive', 'trade.convert_invalid_qty');
  }
  const convertSpreadBps = requireConvertSpreadBps(input.convertSpreadBps);
  if (input.levels.length === 0) {
    throw new TradeError('no liquidity to quote against', 'trade.convert_no_liquidity');
  }

  const walked = priceBook(input.side, input.qty, input.levels, convertSpreadBps);
  if (walked.filledQty === 0n) {
    throw new TradeError('no liquidity to quote against', 'trade.convert_no_liquidity');
  }
  return finishEstimate(input.side, input.tickSize, walked);
}

export interface ConvertSpendInput {
  side: OrderSide;
  quoteQty: Amount;
  levels: readonly DepthLevel[];
  convertSpreadBps: number | null | undefined;
  tickSize: Amount;
  lotSize: Amount;
}

export interface ConvertSpendResult extends ConvertQuoteResult {
  qty: Amount;
}

export function estimateConvertForSpend(input: ConvertSpendInput): ConvertSpendResult {
  if (input.side !== 'buy') {
    throw new TradeError('quoteQty (a spend amount) is supported on buy only — sell by base amount', 'trade.convert_invalid_qty');
  }
  if (input.quoteQty <= 0n) {
    throw new TradeError('convert spend must be strictly positive', 'trade.convert_invalid_qty');
  }
  if (input.lotSize <= 0n) {
    throw new TradeError('market lot size must be strictly positive', 'trade.convert_invalid_qty');
  }
  const convertSpreadBps = requireConvertSpreadBps(input.convertSpreadBps);
  if (input.levels.length === 0) {
    throw new TradeError('no liquidity to quote against', 'trade.convert_no_liquidity');
  }

  let depth = 0n;
  for (const level of input.levels) depth += parseLevel(level).size;
  const depthLots = depth / input.lotSize;
  if (depthLots === 0n) {
    throw new TradeError('no liquidity to quote against', 'trade.convert_no_liquidity');
  }

  const costOf = (lots: bigint) => priceBook(input.side, lots * input.lotSize, input.levels, convertSpreadBps).userNotional;
  const wholeBook = costOf(depthLots);
  if (wholeBook < input.quoteQty) {
    throw new TradeError(
      `insufficient book depth to spend ${formatAmount(input.quoteQty)} — the whole visible book costs ${formatAmount(wholeBook)}`,
      'trade.convert_insufficient_depth',
    );
  }

  let lo = wholeBook === input.quoteQty ? depthLots : 0n;
  let hi = depthLots;
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n;
    if (costOf(mid) <= input.quoteQty) lo = mid;
    else hi = mid;
  }
  if (lo === 0n) {
    throw new TradeError(
      `spend ${formatAmount(input.quoteQty)} does not buy one ${formatAmount(input.lotSize)} lot — below the minimum`,
      'trade.below_min_notional',
    );
  }

  const qty = lo * input.lotSize;
  const estimate = finishEstimate(input.side, input.tickSize, priceBook(input.side, qty, input.levels, convertSpreadBps));
  return { ...estimate, qty };
}

export function legsForConvert(side: OrderSide, baseAsset: string, quoteAsset: string, filledQty: Amount, userNotional: Amount) {
  if (side === 'buy') {
    return { inAsset: quoteAsset, outAsset: baseAsset, inAmount: userNotional, outAmount: filledQty };
  }
  return { inAsset: baseAsset, outAsset: quoteAsset, inAmount: filledQty, outAmount: userNotional };
}

export function assertFirmConvertQuote(q: FirmConvertQuote): void {
  if (!q.quoteId.trim()) {
    throw new TradeError('convert quote id is required — refuse rather than invent', 'trade.convert_quote_missing');
  }
  if (!q.expiresAt.trim()) {
    throw new TradeError('convert quote expiry is required — refuse rather than invent', 'trade.convert_expiry_missing');
  }
  if (!q.source?.kind || q.source.kind !== 'book' || !q.source.asOf.trim() || !q.source.symbol.trim()) {
    throw new TradeError('convert quote source is required — refuse rather than invent a mid', 'trade.convert_source_missing');
  }
  if (q.inAmount <= 0n || q.outAmount <= 0n || q.filledQty <= 0n || q.userNotional <= 0n) {
    throw new TradeError('convert quote amounts are required — refuse rather than invent', 'trade.convert_amounts_missing');
  }
}

export function buildFirmConvertQuote(input: {
  quoteId: string;
  userId: string;
  symbol: string;
  marketId: string;
  side: OrderSide;
  baseAsset: string;
  quoteAsset: string;
  requestedQty: Amount;
  estimate: ConvertQuoteResult;
  convertSpreadBps: number;
  source: ConvertSource;
  now: Date;
  quoteTtlMs: number | null | undefined;
}): FirmConvertQuote {
  const quoteTtlMs = requireConvertQuoteTtlMs(input.quoteTtlMs);
  const legs = legsForConvert(input.side, input.baseAsset, input.quoteAsset, input.estimate.filledQty, input.estimate.userNotional);
  const quote: FirmConvertQuote = {
    quoteId: input.quoteId,
    userId: input.userId,
    symbol: input.symbol,
    marketId: input.marketId,
    side: input.side,
    baseAsset: input.baseAsset,
    quoteAsset: input.quoteAsset,
    ...legs,
    requestedQty: input.requestedQty,
    filledQty: input.estimate.filledQty,
    bookNotional: input.estimate.bookNotional,
    userNotional: input.estimate.userNotional,
    avgPrice: input.estimate.avgPrice,
    convertSpreadBps: input.convertSpreadBps,
    fullyFilled: input.estimate.fullyFilled,
    source: input.source,
    createdAt: input.now.toISOString(),
    expiresAt: new Date(input.now.getTime() + quoteTtlMs).toISOString(),
  };
  assertFirmConvertQuote(quote);
  return quote;
}

export function acceptConvertQuote(input: {
  quote: FirmConvertQuote;
  now: Date;
  assertedPrice?: Amount | null;
}): BoundConvertFill {
  assertFirmConvertQuote(input.quote);
  const expiresAt = Date.parse(input.quote.expiresAt);
  if (!Number.isFinite(expiresAt)) {
    throw new TradeError('convert quote expiry is required — refuse rather than invent', 'trade.convert_expiry_missing');
  }
  if (input.now.getTime() > expiresAt) {
    throw new TradeError('convert quote expired — refuse rather than requote', 'trade.convert_quote_expired');
  }
  if (input.assertedPrice != null && input.assertedPrice !== input.quote.avgPrice) {
    throw new TradeError(
      `convert price ${formatAmount(input.quote.avgPrice)} is not the amount you accepted ${formatAmount(input.assertedPrice)}`,
      'trade.convert_price_moved',
    );
  }
  return {
    quote: input.quote,
    fillPrice: input.quote.avgPrice,
    fillNotional: input.quote.userNotional,
    acceptedAt: input.now.toISOString(),
  };
}

export function presentConvertQuote(q: FirmConvertQuote) {
  assertFirmConvertQuote(q);
  return {
    quoteId: q.quoteId,
    symbol: q.symbol,
    side: q.side,
    requestedQty: formatAmount(q.requestedQty),
    filledQty: formatAmount(q.filledQty),
    bookNotional: formatAmount(q.bookNotional),
    userNotional: formatAmount(q.userNotional),
    avgPrice: formatAmount(q.avgPrice),
    fullyFilled: q.fullyFilled,
    convertSpreadBps: q.convertSpreadBps,
    expiresAt: q.expiresAt,
    source: { kind: q.source.kind, symbol: q.source.symbol, asOf: q.source.asOf },
    inAsset: q.inAsset,
    outAsset: q.outAsset,
    inAmount: formatAmount(q.inAmount),
    outAmount: formatAmount(q.outAmount),
  };
}

export function presentBoundConvertFill(
  bound: BoundConvertFill,
  extra: { fillId: string; takerOrderId: string; makerOrderId: string; settledAt: string },
) {
  const q = bound.quote;
  return {
    quoteId: q.quoteId,
    fillId: extra.fillId,
    takerOrderId: extra.takerOrderId,
    makerOrderId: extra.makerOrderId,
    symbol: q.symbol,
    side: q.side,
    inAsset: q.inAsset,
    outAsset: q.outAsset,
    inAmount: formatAmount(q.inAmount),
    outAmount: formatAmount(q.outAmount),
    fillPrice: formatAmount(bound.fillPrice),
    fillNotional: formatAmount(bound.fillNotional),
    convertSpreadBps: q.convertSpreadBps,
    source: { kind: q.source.kind, symbol: q.source.symbol, asOf: q.source.asOf },
    expiresAt: q.expiresAt,
    acceptedAt: bound.acceptedAt,
    settledAt: extra.settledAt,
  };
}

export type ConvertTradeWire = ReturnType<typeof presentBoundConvertFill>;
