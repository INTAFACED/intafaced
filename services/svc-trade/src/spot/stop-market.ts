import { formatAmount, mulBps, parseAmount, type Amount } from '@intafaced/ledger-client';
import { TradeError, type Market, type OrderSide } from './types.js';

export type StopKind = 'stop_limit' | 'stop';

export const STOP_MARKET = 'stop' as const;

function requireCap(capBps: number | null | undefined): number {
  if (capBps == null || !Number.isInteger(capBps) || capBps < 1 || capBps > 5000) {
    throw new TradeError(
      'a stop-market needs the owner protection cap (TRADE_MARKET_SLIPPAGE_CAP_BPS); it is unset, so the stop is refused rather than left unbounded',
      'trade.protection_unset',
    );
  }
  return capBps;
}

export function stopMarketLimit(
  market: Pick<Market, 'symbol' | 'tickSize'>,
  side: OrderSide,
  stop: Amount,
  capBps: number | null | undefined,
): Amount {
  const cap = requireCap(capBps);
  if (stop <= 0n || market.tickSize <= 0n) {
    throw new TradeError('a stop-market requires a positive stopPrice', 'trade.missing_stop_price');
  }
  const slip = mulBps(stop, cap, 'floor');
  let limit: Amount;
  if (side === 'buy') {
    const capped = stop + slip;
    limit = capped - (capped % market.tickSize);
  } else {
    const floored = stop - slip;
    const remainder = floored % market.tickSize;
    limit = remainder === 0n ? floored : floored + (market.tickSize - remainder);
  }
  if (limit === stop || limit <= 0n) {
    throw new TradeError(
      `${market.symbol}: at this stop price the protection cap is less than one price step, so a stop-market would have no room to trade; place a stop-limit instead`,
      'trade.invalid_price',
    );
  }
  return limit;
}

function parsedStop(raw: unknown): Amount | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  try {
    const value = parseAmount(raw.trim());
    return value > 0n ? value : null;
  } catch {
    return null;
  }
}

export function stopMarketBody(
  body: unknown,
  market: Pick<Market, 'symbol' | 'tickSize'> | null,
  capBps: number | null | undefined,
): { body: unknown; kind: StopKind | null } {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return { body, kind: null };
  const rec = body as Record<string, unknown>;
  if (rec.type !== STOP_MARKET) return { body, kind: null };
  if (rec.price !== undefined) {
    throw new TradeError('a stop-market is priced by the market: send no price, only the stopPrice', 'trade.invalid_price');
  }
  if (rec.timeInForce !== undefined && rec.timeInForce !== 'GTC') {
    throw new TradeError('a stop-market rests until it fires: use good-till-cancelled', 'trade.invalid_tif');
  }
  if (rec.postOnly === true) {
    throw new TradeError('a stop-market takes liquidity when it fires; it cannot be post-only', 'trade.invalid_tif');
  }
  const stop = parsedStop(rec.stopPrice);
  if (stop === null) return { body, kind: STOP_MARKET };
  if (!market) throw new TradeError(`market ${String(rec.symbol)} not found`, 'trade.market_not_found');
  const side: OrderSide = rec.side === 'buy' ? 'buy' : 'sell';
  const limit = stopMarketLimit(market, side, stop, capBps);
  return { body: { ...rec, type: 'stop_limit', price: formatAmount(limit), timeInForce: 'GTC' }, kind: STOP_MARKET };
}
