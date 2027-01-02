/**
 * After a closed trade or a night (`sold`): what the person's own stop sold, the price now, and how much less exactly that size is worth at it. A
 * short's stop bought back, so there it is how much more that size costs now. The dollars belong to the size, never to the price.
 *
 * It only compares two prices. What would have happened without the stop nobody knows, so it never says that the stop saved anything. The
 * newest stop alone counts, a long's or a short's: when the price hasn't gone on since that one, the app says nothing, and no older one speaks.
 *
 * Who asks what their stop saved them gets the same comparison (`createStopSold`), also after "OK" and when the price hasn't gone on.
 */
import type { VenueFill } from '../../../features/trade/plain';
import { dec, fractionDigits, ratio, str, sub, sumOf, times, ZERO } from '../../../data/decimal';
import { centsDown, usd } from '../../base/cents.ts';
import { money, price } from '../../base/format.ts';
import { stopNoun } from '../../base/stop-words.ts';
import type { Dec, Known, Live, Market, MarketId, Quote, Side, Time } from '../../plug.ts';
import type { Line, StopSoldNow } from '../../plug/lines.ts';
import { derive, has, type Answer, type Get } from '../store.ts';
import { groupRows } from '../trades-of';

/** Long enough for a night. After that it is history. */
export const TOLD_FOR_MS = 12 * 3_600_000;

export interface StopSold {
  readonly id: string;
  readonly market: MarketId;
  /** What it ended: a long or a coin was sold, a short was bought back. */
  readonly side: Side;
  readonly at: Time;
  readonly size: Dec;
  /** What it brought, or what buying back cost, fees apart: every part at its own price. */
  readonly worth: Dec;
  readonly price: Dec;
  /** It sold at more than one price, and `price` is their average. */
  readonly average: boolean;
}

const isPerp = (market: MarketId): boolean => /-PERP$/i.test(market);

function soldBy(id: string, parts: readonly VenueFill[]): StopSold | null {
  const market = parts[0]!.symbol;
  const side = parts[0]!.side === 'sell' ? 'long' : 'short';
  if (parts.some((one) => one.side !== parts[0]!.side) || (side === 'short' && !isPerp(market))) return null;
  const rows = parts.map((one) => {
    const before = dec(one.positionBefore);
    // What was open before it. The exchange writes a short's size below zero.
    return { amount: dec(one.amount), price: dec(one.price), before: before !== null && side === 'short' ? sub(ZERO, before) : before };
  });
  if (rows.some((one) => one.amount === null || one.price === null)) return null;
  // A trade's stop is over once nothing of the trade is left. A coin that is sold leaves no trade behind.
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
    side,
    at: Math.max(...parts.map((one) => Date.parse(one.filledAt))),
    size: str(size),
    worth: str(worth),
    price: str(average),
    average: rows.some((one) => one.price !== rows[0]!.price),
  };
}

/** The newest trade or coin that the person's own stop ended. Null: none in the last twelve hours. */
export function lastSold(fills: readonly VenueFill[], now: Time): StopSold | null {
  const stops = fills.filter((one) => one.origin === 'stop');
  let last: StopSold | null = null;
  for (const [id, parts] of groupRows(stops, (one) => one.venueClientOrderId ?? `fill:${one.fillId}`)) {
    const one = soldBy(id, parts);
    if (one && now - one.at < TOLD_FOR_MS && (last === null || one.at > last.at)) last = one;
  }
  return last;
}

/** By how much the price has gone on for that size since the stop, down for a long and up for a short, to the last digit. Null: there is no price. */
function goneOn(sold: StopSold, mark: Dec | null) {
  const [now, size, worth] = [dec(mark), dec(sold.size), dec(sold.worth)];
  if (now === null || now <= ZERO || size === null || worth === null) return null;
  const worthNow = times(size, now);
  return sold.side === 'short' ? sub(worthNow, worth) : sub(worth, worthNow);
}

/** What the same size costs less now than it was sold for, or more than it was bought back for. Null: it doesn't, or by less than a cent. */
export function furtherNow(sold: StopSold, mark: Dec | null): Dec | null {
  const exact = goneOn(sold, mark);
  if (exact === null) return null;
  const by = centsDown(exact);
  return by > ZERO ? str(by) : null;
}

/** The figures as they are written, the same for Home and for the answer. */
const written = (sold: StopSold, market: Pick<Market, 'base' | 'priceStep'>) => ({
  price: price(sold.price, market.priceStep(sold.price)),
  size: `${money(sold.size, { places: fractionDigits(sold.size) ?? 0 })} ${market.base}`,
});

const WAY = { long: 'lower', short: 'higher' } as const;
/** `size`: only where the next sentence doesn't name it. */
const soldAt = ({ side, average }: StopSold, at: string, size?: string): string =>
  `Your ${stopNoun(side)} ${side === 'short' ? 'bought back' : 'sold'}${size ? ` ${size}` : ''} at $${at}${average ? ' on average' : ''}.`;

export function soldLine(sold: StopSold, mark: Dec | null, market: Pick<Market, 'base' | 'priceStep'> | null): Line | null {
  const by = furtherNow(sold, mark);
  if (by === null || mark === null || market === null) return null;
  const { price: at, size } = written(sold, market);
  const less = sold.side === 'short' ? `costs ${usd(by)} more` : `is worth ${usd(by)} less`;
  return {
    id: `sold:${sold.id}`,
    moment: 'sold',
    words: `${soldAt(sold, at)} The price is now $${price(mark, market.priceStep(mark))}: ${size} ${less}.`,
    button: 'OK',
    press: { open: 'dismiss' },
    stake: by,
    until: sold.at + TOLD_FOR_MS,
    figures: [
      { name: sold.side === 'short' ? 'bought back at' : 'sold at', amount: sold.price, unit: 'price' },
      { name: 'price now', amount: mark, unit: 'price' },
      { name: 'size', amount: sold.size, unit: 'size' },
      { name: sold.side === 'short' ? 'costs more now' : 'worth less now', amount: by, unit: 'USDC' },
    ],
    market: sold.market,
    side: sold.side,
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

/** What went off in the last twelve hours where no stop ended all of a trade. Null: nobody can say. */
function otherStop(fills: readonly VenueFill[], now: Time): Extract<StopSoldNow, { is: 'part' | 'none' }> | null {
  let last: Extract<StopSoldNow, { is: 'part' }> | null = null;
  let unsure = false;
  for (const one of fills) {
    const until = Date.parse(one.filledAt) + TOLD_FOR_MS;
    // Without an origin the exchange no longer lists the order, so it can have been a stop.
    if (until <= now || (one.origin !== undefined && one.origin !== 'stop')) continue;
    const did = endedBy(one);
    if (did === null) continue;
    if (did === 'unsure' || one.origin === undefined) unsure = true;
    else if (last === null || until > last.until) last = { is: 'part', side: did === 'short' ? 'short' : 'long', until };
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
    const exact = goneOn(sold, mark);
    if (!market || exact === null) return UNREAD;
    const { price: at, size } = written(sold, market);
    const line = soldLine(sold, mark, market);
    const than = line ? 'further' : exact > ZERO ? 'under a cent' : 'not further';
    const way = WAY[sold.side];
    const words =
      line?.words ??
      `${soldAt(sold, at, size)} ${than === 'not further' ? `The price isn’t ${way} now.` : `The price is ${way} now, by less than a cent for that size.`}`;
    return {
      is: 'known',
      value: {
        is: 'sold',
        side: sold.side,
        words,
        price: at,
        average: sold.average,
        size,
        than,
        by: line?.stake ?? null,
        now: price(mark!, market.priceStep(mark!)),
        until: sold.at + TOLD_FOR_MS,
      },
      at: sold.at,
    };
  });
}
