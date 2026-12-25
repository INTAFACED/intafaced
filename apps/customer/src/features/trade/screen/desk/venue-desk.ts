import { venueBound } from '@intafaced/contracts/venue-price';
import { formatAmount, parseAmount } from '../../../../shared/money';
import type { VenueBestPrices, VenueMarket } from '../../venue-api';

export type VenueSide = 'buy' | 'sell';

export function slippageLimit(side: VenueSide, best: VenueBestPrices | null, bps: string, tick: string): string | null {
  const reference = side === 'buy' ? best?.ask : best?.bid;
  if (!reference) return null;
  const price = parseAmount(reference);
  const step = parseAmount(tick);
  const ratio = parseAmount(bps);
  const one = parseAmount('10000');
  if (price <= 0n || step <= 0n || ratio < 0n) return null;
  const moved = side === 'buy' ? (price * (one + ratio)) / one : (price * (one - ratio)) / one;
  if (moved <= 0n) return null;
  const limit = venueBound(side, { moved: formatAmount(moved), reference: formatAmount(price), tick });
  return parseAmount(limit) > 0n ? limit : null;
}

export function amountForValue(value: string, price: string | null, lot: string): string | null {
  if (!price || !isDecimal(value) || !isDecimal(price) || !isDecimal(lot)) return null;
  const v = parseAmount(value.trim());
  const p = parseAmount(price.trim());
  const step = parseAmount(lot.trim());
  if (v <= 0n || p <= 0n || step <= 0n) return null;
  const one = parseAmount('1');
  const raw = (v * one) / p;
  const lots = raw / step;
  return lots > 0n ? formatAmount(lots * step) : null;
}

export function valueOf(amount: string, price: string | null): string | null {
  if (!price || !isDecimal(amount) || !isDecimal(price)) return null;
  const a = parseAmount(amount.trim());
  const p = parseAmount(price.trim());
  if (a <= 0n || p <= 0n) return null;
  return formatAmount((a * p) / parseAmount('1'));
}

export type NewOrdersStopped = 'delisted_here' | 'routing_stopped' | 'close_only' | 'delisted' | 'halted';
export function newOrdersStopped(market: Pick<VenueMarket, 'status' | 'listing'>): NewOrdersStopped | null {
  if (market.listing?.routing === 'stop') return 'routing_stopped';
  if (market.listing?.delisted) return 'delisted_here';
  if (market.listing?.routing === 'close_only') return 'close_only';
  if (market.status === 'delisted') return 'delisted';
  if (market.status === 'halted') return 'halted';
  return null;
}

export function valuedAt(side: VenueSide, price: string | null, ask: string | null): string | null {
  if (side !== 'buy' || price === null || ask === null) return price;
  try {
    const at = parseAmount(price.trim());
    const best = parseAmount(ask.trim());
    return best > 0n && best < at ? ask : price;
  } catch {
    return price;
  }
}

function isDecimal(value: string): boolean {
  try {
    parseAmount(value.trim());
    return true;
  } catch {
    return false;
  }
}
