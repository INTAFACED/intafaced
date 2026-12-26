import { abs, Balances, ZERO, type Amount } from '../money.js';
import { agrees, trade, type Held } from './book.js';
import { rawMoves, sizeChange, type Event, type Fill } from './events.js';
import { sure } from '@intafaced/feature-kit';

/** Steps to look for an order of trades that join up. More than that, and we say that we could not tell. */
const MAX_STEPS = 50_000;

export interface Gap {
  readonly t: number;
  readonly coin: string;
  readonly expected: Amount;
  readonly found: Amount;
}

export interface Arranged {
  /** The same events, those of one millisecond in an order that joins up. */
  readonly events: Event[];
  /** Places where trades are missing. */
  readonly gaps: Gap[];
  /** What was already held before the first trade: by perp market, and by `coin X`. Only what was not nothing. */
  readonly opening: Map<string, Amount>;
  /** Perp positions after the last trade. */
  readonly end: Map<string, Amount>;
  /** Milliseconds whose trades have too many possible orders. */
  readonly tangled: number[];
}

type Order = Fill[] | 'none' | 'too many';

/**
 * Trades of one millisecond come in the venue's order, but from two lists. If that order does not join up, tries the others: each trade
 * says what was held before it, so only a few can follow each other. More than one order can join up, and then the results the venue
 * states for them tell which it was. `cost`: what the position cost at the start, when that is known.
 */
function chain(
  group: readonly Fill[],
  { start, change, cost, unit }: { start: Amount; change: (fill: Fill) => Amount; cost: Amount | null; unit: Amount | null },
): Order {
  const used = group.map(() => false);
  const path: Fill[] = [];
  let steps = 0;
  const go = (at: Amount, paid: Amount | null): boolean => {
    if (path.length === group.length) return true;
    for (let i = 0; i < group.length; i++) {
      const fill = sure(group[i]);
      if (used[i] || fill.start !== at) continue;
      let next = paid;
      if (paid !== null && unit !== null) {
        const { held, result } = trade({ size: at, cost: paid }, fill);
        const closes = abs(at) < fill.sz ? at : fill.sz;
        if (result === null ? fill.closed !== ZERO : !agrees(result, { closed: fill.closed, closes, priceUnit: unit })) continue;
        next = held.cost;
      }
      if (++steps > MAX_STEPS) return false;
      used[i] = true;
      path.push(fill);
      if (go(at + change(fill), next)) return true;
      used[i] = false;
      path.pop();
    }
    return false;
  };
  if (go(start, cost)) return path;
  if (steps > MAX_STEPS) return 'too many';
  // It joins up only without the results. Which of them is wrong is for the check of the results to say.
  return cost === null ? 'none' : chain(group, { start, change, cost: null, unit: null });
}

/** What a trade does to its position, and a spot trade to the coin it is in, a fee taken in that coin included. */
export const coinChange = (fill: Fill): Amount =>
  fill.market.kind === 'perp' || fill.feeToken !== fill.market.base ? sizeChange(fill) : sizeChange(fill) - fill.venueFee - fill.appFee;

/**
 * Puts the events in the order they happened and finds where something is missing: each trade states what was held of its market before
 * it, and that has to be what was held after the one before.
 */
export function arrange(events: readonly Event[], unitOf: (coin: string) => Amount | null): Arranged {
  const out: Event[] = [];
  const gaps: Gap[] = [];
  const opening = new Map<string, Amount>();
  const end = new Map<string, Amount>();
  /** What each perp position cost. Not there: it was open before the first trade we have. */
  const costs = new Map<string, Amount>();
  const tangled: number[] = [];
  /** Coins, spot and yes/no shares. `seen`: a trade has told us the balance. */
  const coins = new Balances();
  const seen = new Set<string>();

  for (let from = 0; from < events.length;) {
    const { t } = sure(events[from]);
    let to = from;
    while (to < events.length && sure(events[to]).t === t) to++;
    const group = events.slice(from, to);
    from = to;
    const transfers = group.filter((e) => e.kind === 'transfer');
    const comesIn = (e: Event): boolean => rawMoves(e).some((move) => move.amount > ZERO);
    // Money has to be there before it is used.
    const first = transfers.filter(comesIn);
    const last = transfers.filter((e) => !comesIn(e));
    out.push(...first);
    const before = new Balances();
    before.addAll([...coins.by].map(([token, amount]) => ({ token, amount })));
    for (const e of first) coins.addAll(rawMoves(e));

    const byMarket = new Map<string, Fill[]>();
    for (const e of group)
      if (e.kind === 'fill') {
        const key = e.market.kind === 'perp' ? e.coin : `coin ${e.market.base}`;
        (byMarket.get(key) ?? sure(byMarket.set(key, []).get(key))).push(e);
      }
    for (const [key, fills] of byMarket) {
      const { market, coin } = sure(fills[0]);
      const perp = market.kind === 'perp';
      const change = perp ? sizeChange : coinChange;
      const known = perp ? end.get(coin) : coins.get(market.base);
      const isSeen = perp ? end.has(coin) : seen.has(key);
      const starts = new Set<Amount>([known ?? ZERO]);
      if (!perp) {
        // Transfers of the same moment may have come before, after or in between.
        starts.add(before.get(market.base));
        let held = coins.get(market.base);
        for (const e of last) starts.add((held += rawMoves(e).reduce((sum, m) => sum + (m.token === market.base ? m.amount : ZERO), ZERO)));
      }
      const expected = [...starts];
      if (!isSeen) for (const fill of fills) starts.add(fill.start);
      let found: Fill[] | null = null;
      let tooMany = false;
      let start: Amount = ZERO;
      for (start of starts) {
        const cost = !perp ? null : start === ZERO ? ZERO : isSeen ? (costs.get(coin) ?? null) : null;
        const order = chain(fills, { start, change, cost, unit: unitOf(coin) });
        if (order === 'too many') tooMany = true;
        else if (order !== 'none') {
          found = order;
          break;
        }
      }
      if (found === null) {
        if (tooMany) tangled.push(t);
        else {
          let at = known ?? sure(fills[0]).start;
          const broken = fills.find((fill) => fill.start !== at || ((at += change(fill)), false)) ?? sure(fills[0]);
          gaps.push({ t, coin: broken.coin, expected: at, found: broken.start });
        }
        found = fills;
        const final = sure(fills.at(-1));
        costs.delete(coin);
        if (perp) end.set(coin, final.start + change(final));
        else coins.add(market.base, final.start + change(final) - coins.get(market.base));
      } else {
        const total = found.reduce((sum, fill) => sum + change(fill), ZERO);
        if (perp) {
          let held: Held | null =
            start === ZERO ? { size: ZERO, cost: ZERO } : costs.has(coin) ? { size: start, cost: sure(costs.get(coin)) } : null;
          // From the moment nothing is held, the cost is known again.
          for (const fill of found)
            held = held !== null ? trade(held, fill).held : fill.start + change(fill) === ZERO ? { size: ZERO, cost: ZERO } : null;
          if (held === null) costs.delete(coin);
          else costs.set(coin, held.cost);
        }
        if (perp) end.set(coin, start + total);
        else if (!expected.includes(start)) coins.add(market.base, start + total - coins.get(market.base));
        else coins.add(market.base, total);
        if (!isSeen && !expected.includes(start)) opening.set(key, perp ? start : start - (expected[0] ?? ZERO));
      }
      seen.add(key);
      out.push(...found);
    }
    // The other side of a trade: a coin that others are quoted in.
    for (const e of group)
      if (e.kind === 'fill') {
        if (e.market.kind !== 'perp' && e.market.token !== 'USDC') coins.addAll(rawMoves(e).filter((m) => m.token === e.market.token));
      } else if (e.kind === 'funding') out.push(e);
    for (const e of last) coins.addAll(rawMoves(e));
    out.push(...last);
  }
  return { events: out, gaps, opening, end, tangled };
}
