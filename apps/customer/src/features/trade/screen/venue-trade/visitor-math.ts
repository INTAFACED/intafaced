import { dec, decOrNull, ratio, str, times } from '../../../../data/decimal';

export type BookLevel = { price: string; amount: string };
export type Walk = { kind: 'priced'; units: string; average: string; gap: string | null } | { kind: 'thin' } | { kind: 'unknown' };

export function walkBook(levels: readonly BookLevel[], spend: string): Walk {
  const want = dec(spend);
  const best = dec(levels[0]?.price);
  if (want === null || want <= 0n || best === null || best <= 0n) return { kind: 'unknown' };
  let left = want;
  let units = 0n;
  let past = false;
  for (const level of levels) {
    const price = dec(level.price),
      amount = dec(level.amount);
    if (price === null || amount === null || price <= 0n || amount <= 0n) return { kind: 'unknown' };
    const value = times(price, amount);
    if (value >= left) {
      const part = ratio(left, price);
      if (part === null) return { kind: 'unknown' };
      units += part;
      left = 0n;
      break;
    }
    units += amount;
    left -= value;
    past = true;
  }
  if (left > 0n) return { kind: 'thin' };
  const average = ratio(want, units);
  if (average === null) return { kind: 'unknown' };
  return {
    kind: 'priced',
    units: str(units),
    average: str(average),
    gap: past ? decOrNull(ratio(average > best ? average - best : best - average, best)) : '0',
  };
}

export function depthShares(levels: readonly BookLevel[]): { total: string; permille: bigint }[] {
  let running = 0n;
  const totals = levels.map((level) => {
    const price = dec(level.price),
      amount = dec(level.amount);
    running += price === null || amount === null ? 0n : times(price, amount);
    return running;
  });
  const whole = totals.at(-1) ?? 0n;
  return totals.map((total) => ({ total: str(total), permille: whole > 0n ? (total * 1000n) / whole : 0n }));
}

export function spreadShare(bid: string | null | undefined, ask: string | null | undefined): string | null {
  const b = dec(bid),
    a = dec(ask);
  if (b === null || a === null || a <= 0n || a < b) return null;
  return decOrNull(ratio(a - b, a));
}

export function moveShare(open: string | null | undefined, close: string | null | undefined): string | null {
  const o = dec(open),
    c = dec(close);
  if (o === null || c === null || o <= 0n) return null;
  return decOrNull(ratio(c - o, o));
}

export function busiest<T extends { symbol: string }>(
  markets: readonly T[],
  volume: (symbol: string) => string | null | undefined,
): T | null {
  let best: T | null = null;
  let most = 0n;
  for (const market of markets) {
    const value = dec(volume(market.symbol));
    if (value !== null && value > most) {
      most = value;
      best = market;
    }
  }
  return best;
}
