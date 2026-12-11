export const isPrice = (raw: string): boolean => /^\d+(?:\.\d+)?$/.test(raw.trim()) && /[1-9]/.test(raw.trim());

export function stepPrice(raw: string, tick: string, dir: 1 | -1): string {
  const value = raw.trim();
  if (!isPrice(value) || !isPrice(tick)) return raw;
  const places = Math.max(fractionOf(value).length, fractionOf(tick).length);
  const next = scaled(value, places) + BigInt(dir) * scaled(tick, places);
  if (next <= 0n) return raw;
  const digits = next.toString().padStart(places + 1, '0');
  return places === 0 ? digits : `${digits.slice(0, -places)}.${digits.slice(-places)}`;
}

export function midPrice(a: string, b: string): string | null {
  if (!isPrice(a) || !isPrice(b)) return null;
  const places = Math.max(fractionOf(a.trim()).length, fractionOf(b.trim()).length) + 1;
  const sum = scaled(a.trim(), places) + scaled(b.trim(), places);
  const digits = (sum / 2n).toString().padStart(places + 1, '0');
  return `${digits.slice(0, -places)}.${digits.slice(-places)}`.replace(/\.?0+$/, '');
}

const fractionOf = (value: string) => value.split('.')[1] ?? '';
const scaled = (value: string, places: number) => {
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole + fraction.padEnd(places, '0'));
};

export function stepAt(tick: string, significantFigures: number | null | undefined, price: string | null): string | null {
  if (!significantFigures) return tick;
  if (price === null || !isPrice(price) || !isPrice(tick)) return null;
  const [whole = '0', fraction = ''] = price.trim().split('.');
  const wholeDigits = whole.replace(/^0+/, '').length;
  const places = wholeDigits > 0 ? significantFigures - wholeDigits : (fraction.match(/^0*/)?.[0].length ?? 0) + significantFigures;
  const capped = places <= 0 ? '1' : `0.${'0'.repeat(places - 1)}1`;
  const common = Math.max(fractionOf(capped).length, fractionOf(tick).length);
  return scaled(capped, common) > scaled(tick, common) ? capped : tick;
}

/**
 * External: The step a ticket's price must sit on at `price`, and the step its stepper moves by: `stepAt` for this market, or its
 * tick while no price is typed. Hyperliquid refuses a fractional price past its significant figures.
 */
export function priceStepOf(market: { tickSize: string; priceSignificantFigures?: number | null }, price: string | null): string {
  return stepAt(market.tickSize, market.priceSignificantFigures, price?.trim() ? price : null) ?? market.tickSize;
}
