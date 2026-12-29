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

/**
 * What an amount of money buys in a market, and the highest price that order may pay. The usual highest price lies a little above the best one, and what
 * fits there leaves more than half a percent of the amount unspent once it is rounded down to the market's steps. Then it takes the steps that are
 * missing, at a highest price that is as much lower. It never costs more than the amount.
 */
export function buysWithin(ask: { spend: string; best: string; worst: string; lot: string; tick: string }): {
  size: string;
  worst: string;
} {
  const at = {
      spend: parse(ask.spend, 'spend'),
      best: parse(ask.best, 'best'),
      worst: parse(ask.worst, 'worst'),
      lot: parse(ask.lot, 'lot'),
    },
    places = Math.max(...Object.values(at).map((v) => v.places)),
    of = (v: { digits: bigint; places: number }): bigint => v.digits * 10n ** BigInt(places - v.places),
    [spend, best, worst, lot] = [of(at.spend), of(at.best), of(at.worst), of(at.lot)],
    one = 10n ** BigInt(places);
  if (best <= 0n || worst <= 0n || lot <= 0n) throw new RangeError('a price and a step above zero are needed');
  const lots = (spend * one) / (worst * lot),
    usual = { size: format(lots * lot, places), worst: ask.worst },
    // What is left of the amount if they are bought at the best price.
    left = spend * one - lots * lot * best;
  // An amount that was made of a size and the usual price is that size.
  const whole = spend * one - lots * lot * worst < (spend * one) / 1_000_000n;
  if (lots === 0n || whole || left * 200n <= spend * one) return usual;
  const near = (spend * one * 199n) / (200n * best * lot) + 1n,
    // Closer to the best price than three hundredths of a percent it would often not be filled.
    most = (spend * one * 10_000n) / (10_003n * best * lot),
    more = near < most ? near : most;
  if (more <= lots) return usual;
  // Twelve places more than the figures have, and down: then nothing but the market's own steps rounds this price.
  const price = onVenuePriceRule(format((spend * one * 1_000_000_000_000n) / (more * lot), places + 12), ask.tick, 'down');
  return compareDecimal(price, ask.best) > 0 && compareDecimal(price, ask.worst) < 0
    ? { size: format(more * lot, places), worst: price }
    : usual;
}
