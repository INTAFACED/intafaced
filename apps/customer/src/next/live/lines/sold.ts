/**
 * After a closed trade or a night (`sold`): what the person's own stop sold, and how much lower the price is now for exactly that size.
 *
 * It only compares two prices. What would have happened without the stop nobody knows, so it never says that the stop saved anything. The
 * newest stop alone counts: when the price stands higher than where that one sold, the app says nothing, and no older one speaks instead.
 *
 * Who asks what their stop saved them gets the same comparison (`createStopSold`), also after "OK" and when the price isn't lower.
 */
import type { VenueFill } from '../../../features/trade/plain';
import { dec, fractionDigits, ratio, roundScaled, str, sub, sumOf, times, ZERO } from '../../../data/decimal';
import { money, price } from '../../base/format.ts';
import { stopNoun } from '../../base/stop-words.ts';
import type { Dec, Known, Live, Market, MarketId, Quote, Time } from '../../plug.ts';
import type { Line, StopSoldNow } from '../../plug/lines.ts';
import { derive, has, type Answer, type Get } from '../store.ts';
import { groupRows } from '../trades-of';

/** Long enough for a night. After that it is history. */
export const TOLD_FOR_MS = 12 * 3_600_000;

export interface StopSold {
  readonly id: string;
  readonly market: MarketId;
  readonly at: Time;
  readonly size: Dec;
  /** What it brought, fees apart: every part at its own price. */
  readonly worth: Dec;
  readonly price: Dec;
  /** It sold at more than one price, and `price` is their average. */
  readonly average: boolean;
}

const isPerp = (market: MarketId): boolean => /-PERP$/i.test(market);

function soldBy(id: string, parts: readonly VenueFill[]): StopSold | null {
  const market = parts[0]!.symbol;
  if (parts.some((one) => one.side !== 'sell')) return null;
  const rows = parts.map((one) => ({ amount: dec(one.amount), price: dec(one.price), before: dec(one.positionBefore) }));
  if (rows.some((one) => one.amount === null || one.price === null)) return null;
  // A long's stop is over once nothing of the trade is left. A coin that is sold leaves no trade behind.
  if (isPerp(market)) {
    if (rows.some((one) => one.before === null || one.before < one.amount!)) return null;
    if (!rows.some((one) => one.before === one.amount)) return null;
  }
  const size = sumOf(rows.map((one) => one.amount!));
  const worth = sumOf(rows.map((one) => times(one.amount!, one.price!)));
  const average = ratio(worth, size);
  if (average === null) return null;
  return {
    id,
    market,
    at: Math.max(...parts.map((one) => Date.parse(one.filledAt))),
    size: str(size),
    worth: str(worth),
    price: str(average),
    average: rows.some((one) => one.price !== rows[0]!.price),
  };
}

/** The newest trade or coin that the person's own stop sold. Null: none in the last twelve hours. */
export function lastSold(fills: readonly VenueFill[], now: Time): StopSold | null {
  const stops = fills.filter((one) => one.origin === 'stop');
  let last: StopSold | null = null;
  for (const [id, parts] of groupRows(stops, (one) => one.venueClientOrderId ?? `fill:${one.fillId}`)) {
    const one = soldBy(id, parts);
    if (one && now - one.at < TOLD_FOR_MS && (last === null || one.at > last.at)) last = one;
  }
  return last;
}

/** To the last digit. Null: there is no price to compare with. */
function lessNow(sold: StopSold, mark: Dec | null) {
  const [now, size, worth] = [dec(mark), dec(sold.size), dec(sold.worth)];
  if (now === null || now <= ZERO || size === null || worth === null) return null;
  return sub(worth, times(size, now));
}

/** What the same size is worth less at the price now. Null: the price isn't lower, or by less than a cent. */
export function lowerNow(sold: StopSold, mark: Dec | null): Dec | null {
  const exact = lessNow(sold, mark);
  if (exact === null) return null;
  const less = roundScaled(exact, 2, 'down');
  return less > ZERO ? str(less) : null;
}

/** The figures as they are written, the same for Home and for the answer. */
const written = (sold: StopSold, market: Pick<Market, 'base' | 'priceStep'>) => ({
  price: price(sold.price, market.priceStep(sold.price)),
  size: `${money(sold.size, { places: fractionDigits(sold.size) ?? 0 })} ${market.base}`,
});

/** Only a long or a coin is sold, so the word for it is always the same. `size`: only where the next sentence doesn't name it. */
const soldAt = (at: string, average: boolean, size?: string): string =>
  `Your ${stopNoun('long')} sold${size ? ` ${size}` : ''} at $${at}${average ? ' on average' : ''}.`;

export function soldLine(sold: StopSold, mark: Dec | null, market: Pick<Market, 'base' | 'priceStep'> | null): Line | null {
  const less = lowerNow(sold, mark);
  if (less === null || mark === null || market === null) return null;
  const { price: at, size } = written(sold, market);
  return {
    id: `sold:${sold.id}`,
    moment: 'sold',
    words: `${soldAt(at, sold.average)} The price is now $${money(less)} lower for your ${size}.`,
    button: 'OK',
    press: { open: 'dismiss' },
    stake: less,
    until: sold.at + TOLD_FOR_MS,
    figures: [
      { name: 'sold at', amount: sold.price, unit: 'price' },
      { name: 'price now', amount: mark, unit: 'price' },
      { name: 'size', amount: sold.size, unit: 'size' },
      { name: 'lower now', amount: less, unit: 'USDC' },
    ],
    market: sold.market,
  };
}

export interface SoldDeps {
  readonly fills: (get: Get) => Answer<readonly VenueFill[]>;
  readonly quote: (market: MarketId) => Live<Quote>;
  readonly markets: Live<readonly Market[]>;
  readonly now?: () => Time;
}

/** It asks for a price only while there is something to tell, and only for that one market. A price that isn't fresh says nothing. */
export function createSoldLine({ fills, quote, markets, now = Date.now }: SoldDeps): Live<Line | null> {
  return derive((get): Known<Line | null> => {
    const read = fills(get);
    const sold = has(read) ? lastSold(read.value, now()) : null;
    if (!sold) return { is: 'known', value: null, at: 0 };
    const [one, listed] = [get(quote(sold.market)), get(markets)];
    const market = 'value' in listed ? (listed.value.find((row) => row.id === sold.market) ?? null) : null;
    return { is: 'known', value: soldLine(sold, one.is === 'known' ? one.value.mark : null, market), at: sold.at };
  });
}

/** What this fill of a stop did. Null: it opened something. `unsure`: the exchange doesn't say what was open before it. */
function endedBy(fill: VenueFill): 'sale' | 'short' | 'unsure' | null {
  if (!isPerp(fill.symbol)) return fill.side === 'sell' ? 'sale' : null;
  const before = dec(fill.positionBefore);
  if (before === null) return 'unsure';
  if (fill.side === 'sell') return before > ZERO ? 'sale' : null;
  return before < ZERO ? 'short' : null;
}

/** What went off in the last twelve hours where no stop sold all of a trade. Null: nobody can say. */
function otherStop(fills: readonly VenueFill[], now: Time): Extract<StopSoldNow, { is: 'part' | 'short' | 'none' }> | null {
  let last: { is: 'part' | 'short'; until: Time } | null = null;
  let unsure = false;
  for (const one of fills) {
    const until = Date.parse(one.filledAt) + TOLD_FOR_MS;
    // Without an origin the exchange no longer lists the order, so it can have been a stop.
    if (until <= now || (one.origin !== undefined && one.origin !== 'stop')) continue;
    const did = endedBy(one);
    if (did === null) continue;
    if (did === 'unsure' || one.origin === undefined) unsure = true;
    else if (last === null || until > last.until) last = { is: did === 'short' ? 'short' : 'part', until };
  }
  return last ?? (unsure ? null : { is: 'none' });
}

const UNREAD = { is: 'unknown', why: 'This can’t be read right now.' } as const;
/** The answer to "What did my stop save me?". It reads the fills, and one market's price, only while somebody asks. */
export function createStopSold({ fills, quote, markets, now = Date.now }: SoldDeps): Live<StopSoldNow> {
  return derive((get): Known<StopSoldNow> => {
    const read = fills(get);
    if (!has(read)) return read.missing === 'loading' ? { is: 'loading' } : UNREAD;
    const sold = lastSold(read.value, now());
    if (!sold) {
      const other = otherStop(read.value, now());
      // In a list that couldn't be read anew the newest is missing, so that there was none can't be told from it.
      return other === null || (other.is === 'none' && read.late) ? UNREAD : { is: 'known', value: other, at: read.at };
    }
    const [one, listed] = [get(quote(sold.market)), get(markets)];
    if (one.is === 'loading' || listed.is === 'loading') return { is: 'loading' };
    const market = 'value' in listed ? listed.value.find((row) => row.id === sold.market) : undefined;
    const mark = one.is === 'known' ? one.value.mark : null;
    const exact = lessNow(sold, mark);
    if (!market || exact === null) return UNREAD;
    const { price: at, size } = written(sold, market);
    const line = soldLine(sold, mark, market);
    const than = line ? 'lower' : exact > ZERO ? 'under a cent' : 'not lower';
    const words =
      line?.words ??
      `${soldAt(at, sold.average, size)} ${than === 'not lower' ? 'The price isn’t lower now.' : 'The price is now less than a cent lower for that size.'}`;
    return {
      is: 'known',
      value: { is: 'sold', words, price: at, average: sold.average, size, than, less: line?.stake ?? null, until: sold.at + TOLD_FOR_MS },
      at: sold.at,
    };
  });
}
