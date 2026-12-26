import { abs, CENT, ZERO, type Amount } from '../money.js';
import type { Snapshot } from '../venue/snapshot.js';
import type { End } from './end.js';
import { agrees, Book } from './book.js';
import { notional, type Event, type Fill } from './events.js';
import { atTime, DAY, fail, isFill, iso, noEvidence, pass, show, usd, type Finding, type Proofs } from './evidence.js';
import type { Verdict } from './verdict.js';
import { sure } from '@intafaced/feature-kit';

type Label = (coin: string) => string;
/** What is left of a coin, sold by the venue: worth less than a dollar, just after midnight, for no fee. */
export const isDust = (e: Event): boolean =>
  isFill(e) &&
  e.dir === 'Spot Dust Conversion' &&
  e.market.kind === 'spot' &&
  !e.buy &&
  notional(e) < 100n * CENT &&
  e.venueFee + e.appFee === ZERO &&
  e.t % DAY < 60_000;
/** The venue does it once a day for each coin. */
export function compareDust(fills: readonly Fill[], label: Label): Finding | null {
  const days = new Set<string>();
  for (const f of fills) {
    if (!isDust(f)) continue;
    const key = `${f.coin} ${Math.floor(f.t / DAY)}`;
    if (days.has(key))
      return fail('Hyperliquid sells what is left of a coin once a day, and here it does so twice.', {
        at: iso(f.t),
        market: label(f.coin),
      });
    days.add(key);
  }
  return null;
}
/**
 * The price it states for such a sale is rounded, so the money can be off a little: by a cent at most for each, and never by more than was
 * sold.
 */
export const dustSlack = (events: readonly Event[]): Amount =>
  events.reduce((sum, e) => (isFill(e) && isDust(e) ? sum + (notional(e) < CENT ? notional(e) : CENT) : sum), ZERO);

/**
 * The venue states a result for each trade that closes something, worked out from its own entry price, which it rounds to the last digit
 * a price of that market can have. So its result can differ from ours by that digit for each piece closed, and no more. That bears out the
 * prices one by one.
 */
export function compareResults(
  events: readonly Event[],
  {
    start,
    now,
    end,
    label,
    unitOf,
  }: { start: Verdict['start']; now: Snapshot; end: End; label: Label; unitOf: (coin: string) => Amount | null },
): Finding {
  if (start === null) return noEvidence('Without a start we do not know what each position cost.');
  const book = new Book(start.cash);
  const compared: number[] = [];
  for (const e of events) {
    const before = isFill(e) ? abs(book.position(e.coin).size) : ZERO;
    const { result } = book.apply(e);
    if (!isFill(e) || e.market.kind !== 'perp') continue;
    if (result === null) {
      if (e.closed !== ZERO)
        return fail(`Hyperliquid states a result of ${show(e.closed)} for this trade, and it closes nothing.`, {
          at: iso(e.t),
          market: label(e.coin),
        });
      continue;
    }
    const unit = unitOf(e.coin);
    if (unit === null) return noEvidence(`We do not know how Hyperliquid rounds prices of ${label(e.coin)}.`);
    if (!agrees(result, { closed: e.closed, closes: before < e.sz ? before : e.sz, priceUnit: unit })) {
      const says = `Hyperliquid states a result of ${show(e.closed)} for this trade. By the trades before it, it is ${show(result)}.`;
      return fail(says, { at: iso(e.t), market: label(e.coin), expected: show(result), found: show(e.closed) });
    }
    compared.push(e.t);
  }
  for (const p of now.positions) {
    const { size, cost } = book.position(p.coin);
    const unit = unitOf(p.coin);
    if (unit === null) return noEvidence(`We do not know how Hyperliquid rounds prices of ${label(p.coin)}.`);
    if (size === p.size && !agrees(p.value - cost, { closed: p.open, closes: size, priceUnit: unit }))
      return fail(`Hyperliquid states a result of ${show(p.open)} for the open position. By its trades it is ${show(p.value - cost)}.`, {
        market: label(p.coin),
        expected: show(p.value - cost),
        found: show(p.open),
      });
  }
  if (end.positions.some((p) => p.price === undefined))
    return noEvidence('Not every last price has been looked up yet. Asking again goes on where this stopped.');
  const without = end.positions.filter((p) => p.price === null).map((p) => p.coin);
  if (without.length > 0) {
    const waiting = without.filter(end.isWaiting).map(label).join(', ');
    return noEvidence(
      waiting === ''
        ? `Hyperliquid has no last price for ${without.map(label).join(', ')}, so what the open position was worth is not known.`
        : `By Hyperliquid's answer nobody has traded ${waiting} since ${atTime(end.t)}, where this record ends. Until somebody does, its last price before that is not settled, and neither is what the open position was worth. Ask again in an hour or two; for a market that is rarely traded it can take longer.`,
      without.map((coin) => ({ kind: 'prices', coin })),
    );
  }
  return pass((isShown) => {
    const n = compared.filter(isShown).length;
    return n === 0
      ? 'No perp trade in this file closed anything, so there is no result to compare.'
      : n === 1
        ? "The 1 result of a closed perp trade in this file matches Hyperliquid's, apart from rounding."
        : `All ${n} results of closed perp trades in this file match Hyperliquid's, apart from rounding.`;
  });
}

/** What the venue calls a trade follows from what was held before it. */
function labelOf({ market, start, sz, buy }: Fill): string {
  if (market.kind !== 'perp') return buy ? 'Buy' : 'Sell';
  if (buy) return start >= ZERO ? 'Open Long' : sz <= -start ? 'Close Short' : 'Short > Long';
  return start <= ZERO ? 'Open Short' : sz <= start ? 'Close Long' : 'Long > Short';
}

/** A trade is called what it was. A name we don't know is a kind of trade we don't know. */
export function compareLabels(fills: readonly Fill[], label: Label): Finding | null {
  const other = fills.find((f) => !isDust(f) && f.dir !== labelOf(f));
  return other === undefined
    ? null
    : noEvidence(`On ${atTime(other.t)} in ${label(other.coin)} there is a trade of a kind we do not know: ${other.dir}.`);
}

/** The pieces of a TWAP order come in a list of their own, which the venue cuts short. It states each order with its times, its size and its value. */
export function compareTwaps(
  fills: readonly Fill[],
  { start, until, label, proofs: { twaps } }: { start: number | null; until: number; label: Label; proofs: Proofs },
): Finding | null {
  const sums = new Map<string, { size: Amount; value: Amount }>();
  for (const f of fills) {
    if (f.twapId === null) continue;
    const order = twaps.get(f.twapId);
    if (order === undefined) return noEvidence(`On ${atTime(f.t)} there is a piece of a TWAP order that Hyperliquid no longer lists.`);
    if (order.coin !== f.coin || order.buy !== f.buy || f.t < order.start - 1_000 || f.t > (order.end ?? until) + 1_000)
      return fail('This trade does not fit the TWAP order it belongs to.', { at: iso(f.t), market: label(f.coin) });
    const sum = sums.get(f.twapId) ?? sure(sums.set(f.twapId, { size: ZERO, value: ZERO }).get(f.twapId));
    sum.size += f.sz;
    sum.value += notional(f);
  }
  for (const [id, order] of twaps) {
    if (order.end === null || order.end > until - 5_000 || (start ?? 0) >= order.start) continue;
    const { size, value } = sums.get(id) ?? { size: ZERO, value: ZERO };
    if (size !== order.size || abs(value - order.value) > CENT / 100n)
      return fail(
        `Hyperliquid states ${show(order.size)} for a TWAP order that ended here, worth ${usd(order.value)}. Its pieces add up to ${show(size)}, worth ${usd(value)}.`,
        {
          at: iso(order.end),
          market: label(order.coin),
          expected: show(order.size),
          found: show(size),
        },
      );
  }
  return null;
}
