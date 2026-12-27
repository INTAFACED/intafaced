/**
 * After a closed trade or a night (`sold`): what the person's own stop sold, and how much lower the price is now for exactly that size.
 *
 * It only compares two prices. What would have happened without the stop nobody knows, so it never says that the stop saved anything. The
 * newest stop alone counts: when the price stands higher than where that one sold, the app says nothing, and no older one speaks instead.
 */
import type { VenueFill } from '../../../features/trade/plain';
import { dec, fractionDigits, ratio, roundScaled, str, sub, sumOf, times, ZERO } from '../../../data/decimal';
import { money, price } from '../../base/format.ts';
import { stopNoun } from '../../base/stop-words.ts';
import type { Dec, Known, Live, Market, MarketId, Quote, Time } from '../../plug.ts';
import type { Line } from '../../plug/lines.ts';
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

/** What the same size is worth less at the price now. Null: the price isn't lower, or by less than a cent. */
export function lowerNow(sold: StopSold, mark: Dec | null): Dec | null {
  const [now, size, worth] = [dec(mark), dec(sold.size), dec(sold.worth)];
  if (now === null || now <= ZERO || size === null || worth === null) return null;
  const less = roundScaled(sub(worth, times(size, now)), 2, 'down');
  return less > ZERO ? str(less) : null;
}

export function soldLine(sold: StopSold, mark: Dec | null, market: Pick<Market, 'base' | 'priceStep'> | null): Line | null {
  const less = lowerNow(sold, mark);
  if (less === null || mark === null || market === null) return null;
  const at = `$${price(sold.price, market.priceStep(sold.price))}${sold.average ? ' on average' : ''}`;
  const size = `${money(sold.size, { places: fractionDigits(sold.size) ?? 0 })} ${market.base}`;
  const noun = stopNoun(isPerp(sold.market) ? 'long' : 'coin');
  return {
    id: `sold:${sold.id}`,
    moment: 'sold',
    words: `Your ${noun} sold at ${at}. The price is now $${money(less)} lower for your ${size}.`,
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
