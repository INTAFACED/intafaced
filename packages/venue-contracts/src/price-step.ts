import { compare, parseAmount } from '@intafaced/ledger-client/money';

export const isPrice = (raw: string): boolean => /^\d+(?:\.\d+)?$/.test(raw.trim()) && /[1-9]/.test(raw.trim());
/** Finer than any market's step: an amount has no more decimals. */
const FINEST = 18;

export function stepAt(tick: string, significantFigures: number | null | undefined, price: string | null): string | null {
  if (!significantFigures) return tick;
  if (price === null || !isPrice(price) || !isPrice(tick)) return null;
  const [, whole = '', zeros = ''] = /^0*(\d*)(?:\.(0*))?/.exec(price.trim()) ?? [];
  const places = whole.length > 0 ? significantFigures - whole.length : zeros.length + significantFigures;
  if (places > FINEST) return tick;
  const capped = places <= 0 ? '1' : `0.${'0'.repeat(places - 1)}1`;
  return compare(parseAmount(capped), parseAmount(tick.trim())) > 0 ? capped : tick;
}

/**
 * The step of this market's prices there. The app draws a price by it, and a message on the phone says one by it. External: Hyperliquid refuses a
 * fractional price past its significant figures.
 */
export function priceStepOf(market: { tickSize: string; priceSignificantFigures?: number | null }, price: string | null): string {
  return stepAt(market.tickSize, market.priceSignificantFigures, price?.trim() ? price : null) ?? market.tickSize;
}
