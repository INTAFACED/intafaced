import { abs, formatAmount, mul, ZERO, type Amount } from '../money.js';
import { sizeChange, type Event, type Funding } from './events.js';
import { onDay, type Proofs, type Want } from './evidence.js';
import { sure } from '@intafaced/feature-kit';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A payment is stamped within a moment after its hour. */
const STAMP_MS = 10_000;
/** The average position of a day comes with ten decimals, or with the seventeen digits of a binary fraction. */
const averageDigits = (average: Amount): Amount => 10n ** 8n + abs(average) / 10n ** 15n;
/** Trades within the second of a payment may count before or after it. Beyond this many ways to read a day we don't try. */
const MAX_WAYS = 4_096;

/** An amount comes with six decimals and a rate with ten. */
const AMOUNT_DIGIT: Amount = 10n ** 12n + 10n ** 10n;
const RATE_DIGIT: Amount = 10n ** 8n;

/** What one hour can have paid: the position times the rate times some price of that day. */
function between(size: Amount, rate: Amount, [low, high]: readonly [Amount, Amount]): readonly [Amount, Amount] {
  const [a, b] = [-mul(mul(size, low), rate), -mul(mul(size, high), rate)];
  const slack = mul(mul(abs(size), high), RATE_DIGIT) + AMOUNT_DIGIT;
  return [(a < b ? a : b) - slack, (a < b ? b : a) + slack];
}

export interface FundingProblem {
  readonly at: number;
  readonly coin: string;
  readonly expected: string;
  readonly found: string;
  readonly says: string;
}

/** A sum over some hours: how many of them were paid, and the positions added up. */
interface Way {
  readonly hours: number;
  readonly sum: Amount;
}

/**
 * The venue pays or charges funding every hour on every open position, and each row states the position it was paid on. Our trades say
 * what was held at each hour. So every row has to be there, on the right position, and none too many. That bears out the funding rows and
 * the times of the trades at once. The amount has to be that position times the rate times a price of that day. The rate, and the moment it
 * was paid, come from the venue's list for the whole market, never from the row itself.
 */
export function checkFunding(
  events: readonly Event[],
  { from, until, proofs, wants }: { from: number; until: number; proofs: Pick<Proofs, 'prices' | 'rates'>; wants: Want[] },
): {
  rows: number;
  problem: FundingProblem | null;
  open: { at: number; coin: string; says: string } | null;
  /** By how much each row could be off: the venue does not publish the prices behind it, only the lowest and highest of the day. */
  room: ReadonlyMap<Funding, Amount>;
} {
  const rows = new Map<string, Funding[]>();
  let count = 0;
  for (const e of events)
    if (e.kind === 'funding' && e.t >= from) {
      const key = `${e.coin} ${Math.floor(e.t / DAY)}`;
      (rows.get(key) ?? sure(rows.set(key, []).get(key))).push(e);
      count++;
    }
  const problems: FundingProblem[] = [];
  const room = new Map<Funding, Amount>();
  const note = (row: Funding, low: Amount, high: Amount): void =>
    void room.set(row, row.amount - low > high - row.amount ? row.amount - low : high - row.amount);
  const fail = (at: number, { coin, expected, found, says }: { coin: string; expected: string; found: string; says: string }): void =>
    void problems.push({ at, coin, expected, found, says });
  let open: { at: number; coin: string; says: string } | null = null;
  const missing = new Set<string>();
  /** The prices of the day an hour is in. At midnight the price can still be one of the day before. */
  const pricesAt = (coin: string, at: number): readonly [Amount, Amount] | null => {
    const day = Math.floor(at / DAY);
    const today = proofs.prices(coin, day);
    if (today === undefined && !missing.has(coin)) {
      missing.add(coin);
      wants.push({ kind: 'prices', coin });
    }
    if (!today) {
      open ??= { at, coin, says: today === undefined ? 'its prices have not been looked up yet.' : 'Hyperliquid gives no prices for it.' };
      return null;
    }
    const before = at % DAY < STAMP_MS ? proofs.prices(coin, day - 1) : null;
    const [low, high] = before ? [before[0] < today[0] ? before[0] : today[0], before[1] > today[1] ? before[1] : today[1]] : today;
    // Funding counts the price from outside, which can lie a little beside those traded: by 0.2 percent on small markets of the venue, by
    // 0.1 on markets of other deployers when theirs is closed. It is the only thing here that is not exact.
    return [low - low / 100n, high + high / 100n];
  };

  const without = new Set<string>();
  const ratesOn = (coin: string, day: number): ReadonlyMap<number, { readonly t: number; readonly rate: Amount }> | null => {
    const rates = proofs.rates(coin, day / DAY);
    if (rates) return rates;
    if (rates === undefined && !without.has(`${coin} ${day}`)) {
      without.add(`${coin} ${day}`);
      wants.push({ kind: 'rates', coin, day: day / DAY });
    }
    open ??= { at: day, coin, says: rates === undefined ? 'its rates have not been looked up yet.' : 'Hyperliquid gives no rates for it.' };
    return null;
  };

  // What was held at each hour. More than one answer when a trade falls into the second of the payment.
  const held = new Map<string, { hour: number; sizes: Amount[] }[]>();
  const byCoin = new Map<string, { t: number; size: Amount }[]>();
  for (const e of events)
    if (e.kind === 'fill' && e.market.kind === 'perp')
      (byCoin.get(e.coin) ?? sure(byCoin.set(e.coin, []).get(e.coin))).push({ t: e.t, size: e.start + sizeChange(e) });
  for (const [coin, points] of byCoin) {
    let size: Amount = ZERO;
    let next = 0;
    // Before the first trade in the period nothing was held: that is what the start of a record means.
    // The hour of the first trade as well: when that falls into the second of the payment, it can be paid already.
    for (let hour = Math.floor(Math.max(sure(points[0]).t, from) / HOUR) * HOUR; hour <= until; hour += HOUR) {
      for (; next < points.length && sure(points[next]).t < hour; next++) size = sure(points[next]).size;
      const sizes = [size];
      for (let i = next; i < points.length && sure(points[i]).t < hour + 1_000; i++)
        if (!sizes.includes(sure(points[i]).size)) sizes.push(sure(points[i]).size);
      if (sizes.some((s) => s !== ZERO)) {
        const key = `${coin} ${Math.floor(hour / DAY)}`;
        (held.get(key) ?? sure(held.set(key, []).get(key))).push({ hour, sizes });
      } else if (next >= points.length) break;
      else hour = Math.max(hour, Math.floor(sure(points[next]).t / HOUR) * HOUR - HOUR);
    }
  }

  for (const key of new Set([...rows.keys(), ...held.keys()])) {
    const coin = key.slice(0, key.lastIndexOf(' '));
    const day = Number(key.slice(key.lastIndexOf(' ') + 1)) * DAY;
    const paid = rows.get(key) ?? [];
    const hours = held.get(key) ?? [];
    const daily = paid.filter((row) => row.samples !== null);
    if (daily.length > 0) {
      const row = sure(daily[0]);
      if (paid.length > 1) {
        fail(day, {
          coin,
          expected: '1',
          found: String(paid.length),
          says: `Funding for this day is there both as one sum and by the hour.`,
        });
        continue;
      }
      if ((row.t + 1) % DAY !== 0) {
        fail(row.t, {
          coin,
          expected: '0',
          found: formatAmount(row.amount),
          says: 'The sum of a day is not stamped with the start of that day.',
        });
        continue;
      }
      let ways: Way[] = [{ hours: 0, sum: ZERO }];
      for (const { sizes } of hours) {
        const more = ways.flatMap((way) => sizes.map((s) => ({ hours: way.hours + (s === ZERO ? 0 : 1), sum: way.sum + s })));
        ways = sizes.length === 1 ? more : [...new Map(more.map((w) => [`${w.hours} ${w.sum}`, w])).values()];
        if (ways.length > MAX_WAYS) break;
      }
      const fits = ways.some(
        (w) => w.hours === row.samples && w.hours > 0 && abs(w.sum / BigInt(w.hours) - row.position) <= averageDigits(row.position),
      );
      if (!fits) {
        const way = sure(ways[0]);
        const average = way.hours === 0 ? ZERO : way.sum / BigInt(way.hours);
        fail(day, {
          coin,
          expected: formatAmount(average),
          found: formatAmount(row.position),
          says: `Hyperliquid paid funding for ${row.samples} hours of ${onDay(day)} on an average position of ${formatAmount(row.position)}. By the trades it was ${way.hours} hours on ${formatAmount(average)}.`,
        });
        continue;
      }
      const rates = ratesOn(coin, day);
      if (rates === null) continue;
      let least: Amount = ZERO;
      let most: Amount = ZERO;
      let known = true;
      for (const { hour, sizes } of hours) {
        const rate = rates.get(hour);
        const price = pricesAt(coin, hour);
        if (rate === undefined || price === null) {
          known = false;
          break;
        }
        const spans = sizes.map((size) => between(size, rate.rate, price));
        least += spans.reduce((min, [a]) => (a < min ? a : min), sure(spans[0])[0]);
        most += spans.reduce((max, [, b]) => (b > max ? b : max), sure(spans[0])[1]);
      }
      if (!known) open ??= { at: day, coin, says: 'Hyperliquid does not give every rate of that day.' };
      else if (row.amount < least || row.amount > most)
        fail(day, {
          coin,
          expected: formatAmount((least + most) / 2n),
          found: formatAmount(row.amount),
          says: `Hyperliquid lists ${formatAmount(row.amount)} of funding for ${onDay(day)}. By its rates and prices it was between ${formatAmount(least)} and ${formatAmount(most)}.`,
        });
      else note(row, least, most);
      continue;
    }
    const left = new Map(hours.map((h) => [h.hour, h.sizes]));
    for (const row of paid) {
      const hour = Math.floor(row.t / HOUR) * HOUR;
      const sizes = left.get(hour);
      left.delete(hour);
      if (row.t - hour > STAMP_MS || sizes === undefined || !sizes.includes(row.position))
        fail(row.t, {
          coin,
          expected: formatAmount(sizes?.[0] ?? ZERO),
          found: formatAmount(row.position),
          says: `Hyperliquid paid funding on a position of ${formatAmount(row.position)}. By the trades it was ${formatAmount(sizes?.[0] ?? ZERO)}, or no payment was due.`,
        });
      else {
        const prices = pricesAt(coin, row.t);
        const rates = ratesOn(coin, day);
        if (prices === null || rates === null) continue;
        const paidThen = rates.get(hour);
        if (paidThen === undefined) {
          open ??= { at: day, coin, says: 'Hyperliquid does not give every rate of that day.' };
          continue;
        }
        if (paidThen.t !== row.t || paidThen.rate !== row.rate) {
          fail(row.t, {
            coin,
            expected: formatAmount(paidThen.rate),
            found: formatAmount(row.rate),
            says: 'This funding payment has another rate or another time than the market had.',
          });
          continue;
        }
        const [low, high] = between(row.position, paidThen.rate, prices);
        if (row.amount < low || row.amount > high)
          fail(row.t, {
            coin,
            expected: formatAmount((low + high) / 2n),
            found: formatAmount(row.amount),
            says: 'This funding payment does not fit its position, its rate and the prices of that day.',
          });
        else note(row, low, high);
      }
    }
    for (const [hour, sizes] of left)
      if (!sizes.includes(ZERO))
        fail(hour, {
          coin,
          expected: formatAmount(sure(sizes[0])),
          found: '0',
          says: `At this hour ${formatAmount(sure(sizes[0]))} was held, and there is no funding for it.`,
        });
  }
  problems.sort((a, b) => a.at - b.at);
  return { rows: count, problem: problems[0] ?? null, open, room };
}
