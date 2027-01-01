/** External: Hyperliquid accepts a price that is a whole number, or has at most 5 significant figures and is no finer than the market's tick. */
export const VENUE_PRICE_SIG_FIGS = 5;

const DECIMAL = /^\d+(\.\d+)?$/;

function parse(value: string, field: string): { digits: bigint; places: number } {
  if (!DECIMAL.test(value)) throw new RangeError(`${field} must be a decimal string, got ${JSON.stringify(value)}`);
  const [whole = '0', fraction = ''] = value.split('.');
  return { digits: BigInt(whole + fraction), places: fraction.length };
}

function format(digits: bigint, places: number): string {
  const s = digits.toString().padStart(places + 1, '0');
  const whole = s.slice(0, s.length - places);
  const fraction = s.slice(s.length - places).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

function tickPlaces(tick: string): number {
  const { digits, places } = parse(tick, 'tick');
  if (digits === 0n) return Number.POSITIVE_INFINITY;
  const tickDp = places - (digits.toString().length - 1);
  if (digits <= 0n || !/^10*$/.test(digits.toString()) || tickDp < 0)
    throw new RangeError(`tick must be a power of ten no larger than 1, got ${tick}`);
  return tickDp;
}

export function onVenuePriceRule(price: string, tick: string, toward: 'up' | 'down'): string {
  const { digits, places } = parse(price, 'price');
  const maxPlaces = tickPlaces(tick);
  if (digits === 0n) return '0';
  const all = digits.toString();
  const intDigits = all.length - places;
  const keep = Math.min(maxPlaces, intDigits > 0 ? Math.max(0, VENUE_PRICE_SIG_FIGS - intDigits) : VENUE_PRICE_SIG_FIGS - intDigits);
  if (places <= keep) return format(digits, places);
  const step = 10n ** BigInt(places - keep);
  const floor = digits / step;
  const rounded = toward === 'up' && floor * step !== digits ? floor + 1n : floor;
  return format(rounded, keep);
}

function compareDecimal(a: string, b: string): number {
  const x = parse(a, 'price');
  const y = parse(b, 'price');
  const places = Math.max(x.places, y.places);
  const l = x.digits * 10n ** BigInt(places - x.places);
  const r = y.digits * 10n ** BigInt(places - y.places);
  return l === r ? 0 : l > r ? 1 : -1;
}

export function venueBound(side: 'buy' | 'sell', { moved, reference, tick }: { moved: string; reference: string; tick: string }): string {
  const toward = onVenuePriceRule(moved, tick, side === 'buy' ? 'down' : 'up');
  const past = (p: string) => compareDecimal(p, reference) * (side === 'buy' ? 1 : -1) > 0;
  return past(moved) && !past(toward) ? onVenuePriceRule(moved, tick, side === 'buy' ? 'up' : 'down') : toward;
}

export function movedLimitPrice(
  side: 'buy' | 'sell',
  { limit, from, to, tick }: { limit: string; from: string; to: string; tick: string },
): string {
  const [l, f, t] = [parse(limit, 'limit'), parse(from, 'from'), parse(to, 'to')];
  const places = Math.max(l.places, f.places, t.places);
  const at = (x: { digits: bigint; places: number }) => x.digits * 10n ** BigInt(places - x.places);
  const moved = at(l) + at(t) - at(f);
  return moved <= 0n ? '0' : venueBound(side, { moved: format(moved, places), reference: to, tick });
}

export const isPrice = (raw: string): boolean => /^\d+(?:\.\d+)?$/.test(raw.trim()) && /[1-9]/.test(raw.trim());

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

/** The step of this market's prices there. The app draws a price by it, and a message on the phone says one by it. External: Hyperliquid refuses a fractional price past its significant figures. */
export function priceStepOf(market: { tickSize: string; priceSignificantFigures?: number | null }, price: string | null): string {
  return stepAt(market.tickSize, market.priceSignificantFigures, price?.trim() ? price : null) ?? market.tickSize;
}
