import { coinName } from '@intafaced/contracts/coin-name';
import { dailyHourlyMarks, fillChainFrom, type FundingTradeWindow } from '@intafaced/venue-contracts';
import { add, dec, ratio, str, sub, times, ZERO, type Scaled } from '../../data/decimal';
import type { VenueFill, VenueFundingPayment } from '../../features/trade/venue-api';
import type { Trade } from '../plug';
import { isDollar } from './money/past';

const size = (value: Scaled) => (value < ZERO ? -value : value);

// One fill can end a trade and begin the next. Round the new share towards zero and leave the remainder with the close.
export const feeForNext = (fee: Scaled, over: Scaled, amount: Scaled): Scaled => (over > ZERO ? (fee * over) / amount : ZERO);

/** Whether a fill's fee can be counted in dollars. Absent `feeAsset` in test stubs counts as dollars; an explicit non-dollar asset with a non-zero fee does not. */
export const dollarFee = (fill: Pick<VenueFill, 'feeAsset'>, fee: Scaled): boolean =>
  fee === ZERO || fill.feeAsset === undefined || isDollar(coinName(fill.feeAsset.trim().toUpperCase()));

/**
 * A trade that ended and that `tradesOf` can't tell, because a part of it isn't in the fills we read, it paid a fee not in dollars, or nobody can say
 * what it paid in funding (`Unshared`). A sum over that time leaves it out.
 */
export interface Untold {
  market: string;
  at: number;
}
/** One fill of a trade. The rest of a fill that turned a long into a short is the first step of the next trade. */
export interface Step {
  readonly fill: VenueFill;
  readonly at: number;
  /** What this step added to the position or took from it, and what was held before it: both without a sign. */
  readonly amount: Scaled;
  readonly before: Scaled;
  readonly price: Scaled;
  readonly adds: boolean;
  /** This step's own part of the fill's fee. */
  readonly fee: Scaled;
  /** What it made by closing, before its fee. Null: it closed nothing, or the exchange doesn't say. */
  readonly made: Scaled | null;
}
/** A trade that is open: everything since it was flat. `closed` less `fees` plus `funding` is what it made so far, without what is still open. */
export interface Running {
  readonly market: string;
  readonly side: 'long' | 'short';
  readonly closed: Scaled;
  readonly fees: Scaled;
  /** Null: a part of it can't be told from what another trade paid that day. */
  readonly funding: Scaled | null;
  readonly steps: readonly Step[];
}
/** A trade with what its result is made of: `closed` less `fees` plus `funding` is `trade.result`. */
export interface Ended {
  readonly trade: Trade;
  readonly closed: Scaled;
  readonly fees: Scaled;
  readonly funding: Scaled;
  readonly steps: readonly Step[];
}
/**
 * A trade that ended, every fill of it known and what it paid in funding not: the exchange gives one sum for the whole day, and that is of another
 * trade too, or of more or fewer hours than this one was open. It has no result, and `Untold` counts it as well.
 */
export interface Unshared {
  readonly trade: Omit<Trade, 'result'>;
  readonly closed: Scaled;
  readonly fees: Scaled;
  readonly funding: null;
  readonly steps: readonly Step[];
}
interface Deal {
  readonly fill: VenueFill;
  readonly side: 'buy' | 'sell';
  readonly amount: Scaled;
  readonly price: Scaled;
  readonly venueFee: Scaled;
  readonly builderFee: Scaled;
  readonly positionBefore: Scaled;
  readonly after: Scaled;
  /** What it made by closing. Null: the exchange doesn't say. */
  readonly made: Scaled | null;
}
interface Open {
  readonly side: 'long' | 'short';
  readonly steps: Step[];
  peak: Scaled;
  closed: Scaled;
  fees: Scaled;
}

/** What the order was that ended it. The exchange itself closing one for other reasons than its loss has no word here. */
const ENDS: Record<NonNullable<VenueFill['origin']>, Trade['ended']> = {
  user: 'by hand',
  stop: 'stop',
  take_profit: 'target',
  liquidation: 'liquidation',
  adl: 'unknown',
};

/** Each key keeps the exchange's order, with at least one row. Sorting a group leaves the source list untouched. */
export function groupRows<T>(rows: readonly T[], of: (one: T) => string): Map<string, [T, ...T[]]> {
  const by = new Map<string, [T, ...T[]]>();
  for (const one of rows) {
    const key = of(one);
    const known = by.get(key);
    if (known) known.push(one);
    else by.set(key, [one]);
  }
  return by;
}
function dealOf(fill: VenueFill): Deal | null {
  const before = dec(fill.positionBefore);
  const amount = dec(fill.amount);
  const price = dec(fill.price);
  if (before === null || amount === null || price === null) return null;
  const after = fill.side === 'buy' ? add(before, amount) : sub(before, amount);
  return {
    fill,
    side: fill.side,
    amount,
    price,
    venueFee: dec(fill.venueFee) ?? ZERO,
    builderFee: dec(fill.builderFee) ?? ZERO,
    positionBefore: before,
    after,
    made: dec(fill.realisedPnl),
  };
}
const ends = (one: Deal) => one.positionBefore !== ZERO && (one.after === ZERO || one.positionBefore > ZERO !== one.after > ZERO);

/** One step of a trade made from a fill, or from the part of a fill that belongs to it. */
const stepOf = (one: Deal, at: number, amount: Scaled, before: Scaled, adds: boolean, fee: Scaled): Step => ({
  fill: one.fill,
  at,
  amount,
  before,
  price: one.price,
  adds,
  fee,
  made: adds ? null : one.made,
});
/** The trade that begins with this fill, or with the rest of it. */
const openOf = (one: Deal, at: number, amount: Scaled, fees: Scaled, closed: Scaled): Open => ({
  side: one.after > ZERO ? 'long' : 'short',
  steps: [stepOf(one, at, amount, ZERO, true, fees)],
  peak: amount,
  closed,
  fees,
});
const chainFrom = (held: Scaled, moment: readonly Deal[]): readonly Deal[] | null =>
  fillChainFrom(
    held,
    moment.map((one) => ({ ...one, filledAt: new Date(one.fill.filledAt) })),
  );

/** The fills of one moment in the order the exchange took them, which what was held before each of them proves. Null: something is missing. */
function inOrder(held: Scaled | null, moment: readonly Deal[]): readonly Deal[] | null {
  let at = held ?? moment[0]?.positionBefore ?? ZERO;
  const listed = moment.every((one) => {
    const fits = one.positionBefore === at;
    at = one.after;
    return fits;
  });
  if (listed) return moment;
  if (held !== null) return chainFrom(held, moment);
  // where nobody knows what was held, the chain begins at the one holding that no other fill of this moment led to
  const led = new Map<Scaled, number>();
  for (const one of moment) {
    led.set(one.positionBefore, (led.get(one.positionBefore) ?? 0) + 1);
    led.set(one.after, (led.get(one.after) ?? 0) - 1);
  }
  const starts = [...led].filter(([, more]) => more > 0);
  return starts.length === 1 ? chainFrom(starts[0]![0], moment) : null;
}

interface Window extends FundingTradeWindow {
  readonly id: string | null;
}

const DAY_MS = 86_400_000;

/**
 * What one market paid for each trade:
 * - Hourly rows (`(samples ?? 1) <= 1`): prefix-sum rule `openedAt < periodAt <= closedAt`.
 * - Daily-aggregated rows (`samples > 1` at `00:00:00 UTC`): attributed only when a single trade on that side
 *   crossed hourly marks on that UTC day and its hourly-mark count equals `samples`. Any other row leaves the funding of
 *   every trade that crossed one of its marks unknown (null): a sum without it would be wrong and look right.
 */
function fundingOf(payments: readonly VenueFundingPayment[], windows: readonly Window[]) {
  const rows = payments
    .filter((one) => (one.samples ?? 1) <= 1)
    .map((one) => ({ at: Date.parse(one.periodAt), amount: dec(one.amount) ?? ZERO }))
    .sort((a, b) => a.at - b.at);
  let sum = ZERO;
  const until = rows.map((one) => (sum = add(sum, one.amount)));
  const by = (at: number) => {
    let [low, high] = [0, rows.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (rows[middle]!.at <= at) low = middle + 1;
      else high = middle;
    }
    return low === 0 ? ZERO : until[low - 1]!;
  };
  const dailyById = new Map<string, Scaled>();
  const unclear = new Set<string>();
  for (const one of payments) {
    const samples = one.samples;
    if (samples === undefined || samples <= 1) continue;
    const amount = dec(one.amount) ?? ZERO;
    if (amount === ZERO) continue;
    const periodAtMs = Date.parse(one.periodAt);
    const day = periodAtMs - (periodAtMs % DAY_MS);
    const crossed = windows.flatMap((w) => {
      const marks = one.side !== undefined && w.side !== one.side ? 0 : dailyHourlyMarks(day, w.openedAt, w.closedAt);
      return marks === 0 ? [] : [{ id: w.id, marks }];
    });
    const only = crossed.length === 1 && crossed[0]!.marks === samples && day === periodAtMs ? crossed[0]!.id : null;
    if (only !== null) dailyById.set(only, add(dailyById.get(only) ?? ZERO, amount));
    else for (const { id } of crossed) if (id !== null) unclear.add(id);
  }
  // a payment of the very moment one trade ends and the next begins belongs to the one that was held for it
  return (id: string, from: number, to: number) => (unclear.has(id) ? null : add(sub(by(to), by(from)), dailyById.get(id) ?? ZERO));
}

function endedOf(
  market: string,
  open: Open,
  last: VenueFill,
  closedAt: number,
  fundingIn: (from: number, to: number) => Scaled | null,
): Ended | Unshared | null {
  // what went in and what came out, each with what it came to at its prices
  let into = ZERO;
  let paid = ZERO;
  let out = ZERO;
  let got = ZERO;
  for (const one of open.steps) {
    const worth = times(one.amount, one.price);
    if (one.adds) {
      into += one.amount;
      paid += worth;
    } else {
      out += one.amount;
      got += worth;
    }
  }
  const first = open.steps[0];
  const entry = into > ZERO ? ratio(paid, into) : null;
  const exit = out > ZERO ? ratio(got, out) : null;
  if (!first || entry === null || exit === null) return null;
  const funding = fundingIn(first.at, closedAt);
  const trade = {
    id: `${market}:${first.fill.fillId}`,
    market,
    side: open.side,
    size: str(open.peak),
    ...(into > open.peak ? { traded: str(into) } : {}),
    entry: str(entry),
    exit: str(exit),
    openedAt: first.at,
    closedAt,
    closingFillId: last.fillId,
    ended: last.origin ? ENDS[last.origin] : ('unknown' as const),
  };
  const { closed, fees, steps } = open;
  return funding === null
    ? { trade, closed, fees, funding, steps }
    : { trade: { ...trade, result: str(add(sub(closed, fees), funding)) }, closed, fees, funding, steps };
}

/**
 * One trade is everything between flat and flat. Only one whose every fill is here, from flat on, is told: what began before the
 * fills we read has an entry nobody here knows, and where the exchange held something else than the fill before left, one is missing.
 * What a trade earned counts its fees and the funding of its own time.
 */
interface Walked {
  readonly ended: readonly Ended[];
  readonly running: readonly Running[];
  readonly untold: readonly Untold[];
  readonly unshared: readonly Unshared[];
}
/** The last answer about each list of fills: several ask about the same one, and nobody changes a list or what came out. */
const lastWalk = new WeakMap<readonly VenueFill[], { readonly payments: readonly VenueFundingPayment[]; readonly is: Walked }>();
export function walked(fills: readonly VenueFill[], payments: readonly VenueFundingPayment[]): Walked {
  const last = lastWalk.get(fills);
  if (last?.payments === payments) return last.is;
  const is = walk(fills, payments);
  lastWalk.set(fills, { payments, is });
  return is;
}
function walk(fills: readonly VenueFill[], payments: readonly VenueFundingPayment[]): Walked {
  const paid = groupRows(payments, (one) => one.symbol);
  const ended: Ended[] = [];
  const running: Running[] = [];
  const untold: Untold[] = [];
  const unshared: Unshared[] = [];
  // Buying and selling a coin opens and closes nothing. The exchange says a position before a fill only for futures.
  const futures = fills.filter((one) => one.positionBefore !== undefined || /-PERP$/i.test(one.symbol));
  for (const [market, rows] of groupRows(futures, (one) => one.symbol)) {
    const missed = (at: number) => void untold.push({ market, at });
    const closedTrips: { readonly open: Open; readonly last: VenueFill; readonly closedAt: number }[] = [];
    const extraWindows: Window[] = [];
    let open: Open | null = null;
    let unknownOpen: { readonly side: 'long' | 'short'; readonly from: number } | null = null;
    let lastFlatAt: number | null = null;
    let held: Scaled | null = null;
    const moments: { readonly at: number; readonly moment: readonly VenueFill[] }[] = [];
    groupRows(rows, (one) => one.filledAt).forEach((moment, key) => void moments.push({ at: Date.parse(key), moment }));
    for (const { at, moment } of moments.sort((a, b) => a.at - b.at)) {
      const readable: Deal[] = [];
      for (const fill of moment) {
        const deal = dealOf(fill);
        if (deal) readable.push(deal);
      }
      let chain: readonly Deal[] | null = readable.length === moment.length ? inOrder(held, readable) : null;
      if (chain === null) {
        const before = held;
        if (open) extraWindows.push({ id: null, side: open.side, openedAt: open.steps[0]!.at, closedAt: at });
        else if (unknownOpen) extraWindows.push({ id: null, side: unknownOpen.side, openedAt: unknownOpen.from, closedAt: at });
        open = null;
        unknownOpen = null;
        held = null;
        chain = readable.length === moment.length ? inOrder(null, readable) : null;
        const start = chain?.[0]?.positionBefore;
        // what was held is gone or turned, so it ended in between; and one that can't be read may have ended it
        const gone = before !== null && before !== ZERO && start !== undefined && (start === ZERO || start > ZERO !== before > ZERO);
        if (gone || (!chain && (readable.length < moment.length || readable.some(ends)))) missed(at);
        if (!chain) {
          const from = lastFlatAt ?? Number.NEGATIVE_INFINITY;
          extraWindows.push({ id: null, side: 'long', openedAt: from, closedAt: at });
          extraWindows.push({ id: null, side: 'short', openedAt: from, closedAt: at });
        }
      }
      for (const one of chain ?? []) {
        const before = one.positionBefore;
        const over = ends(one) ? size(one.after) : ZERO;
        const fee = add(one.venueFee, one.builderFee);
        const priced = dollarFee(one.fill, fee);
        const next = feeForNext(fee, over, one.amount);
        held = one.after;
        if (before === ZERO) {
          unknownOpen = null;
          lastFlatAt = at;
          if (one.after === ZERO) {
            open = null;
          } else if (priced) {
            open = openOf(one, at, one.amount, fee, one.made ?? ZERO);
          } else {
            open = null;
            unknownOpen = { side: one.after > ZERO ? 'long' : 'short', from: at };
          }
          continue;
        }
        if (!priced && open) {
          unknownOpen = { side: open.side, from: open.steps[0]!.at };
          open = null;
        }
        if (open) {
          const adds = size(one.after) > size(before) && over === ZERO;
          open.steps.push(stepOf(one, at, sub(one.amount, over), size(before), adds, sub(fee, next)));
          if (adds && size(one.after) > open.peak) open.peak = size(one.after);
          open.closed = add(open.closed, one.made ?? ZERO);
          open.fees = add(open.fees, sub(fee, next));
        } else if (!unknownOpen) {
          unknownOpen = { side: before > ZERO ? 'long' : 'short', from: lastFlatAt ?? Number.NEGATIVE_INFINITY };
        }
        if (!ends(one)) continue;
        if (open) {
          closedTrips.push({ open, last: one.fill, closedAt: at });
        } else {
          if (unknownOpen) {
            extraWindows.push({ id: null, side: unknownOpen.side, openedAt: unknownOpen.from, closedAt: at });
            unknownOpen = null;
          }
          missed(at);
        }
        if (over === ZERO) {
          lastFlatAt = at;
          open = null;
        } else if (priced) {
          open = openOf(one, at, over, next, ZERO);
        } else {
          open = null;
          unknownOpen = { side: one.after > ZERO ? 'long' : 'short', from: at };
        }
      }
    }
    if (!open && unknownOpen) {
      extraWindows.push({ id: null, side: unknownOpen.side, openedAt: unknownOpen.from, closedAt: Number.POSITIVE_INFINITY });
    }
    const endedWindows: Window[] = closedTrips.map((item, i) => ({
      id: `e:${i}`,
      side: item.open.side,
      openedAt: item.open.steps[0]!.at,
      closedAt: item.closedAt,
    }));
    const runningWindow: Window | null = open
      ? { id: 'running', side: open.side, openedAt: open.steps[0]!.at, closedAt: Number.POSITIVE_INFINITY }
      : null;
    const allWindows: Window[] = [...endedWindows, ...(runningWindow ? [runningWindow] : []), ...extraWindows];
    const fundingIn = fundingOf(paid.get(market) ?? [], allWindows);
    for (const [i, item] of closedTrips.entries()) {
      const id = endedWindows[i]!.id!;
      const now = endedOf(market, item.open, item.last, item.closedAt, (from, to) => fundingIn(id, from, to));
      if (now?.funding != null) ended.push(now);
      else {
        missed(item.closedAt);
        if (now) unshared.push(now);
      }
    }
    if (open) {
      const { side, closed, fees, steps } = open;
      running.push({ market, side, closed, fees, steps, funding: fundingIn('running', steps[0]!.at, Infinity) });
    }
  }
  return { ended: ended.sort((a, b) => b.trade.closedAt - a.trade.closedAt), running, untold, unshared };
}
export const tradesOf = (fills: readonly VenueFill[], payments: readonly VenueFundingPayment[]): Trade[] =>
  walked(fills, payments).ended.map((one) => one.trade);
export const untoldOf = (fills: readonly VenueFill[], payments: readonly VenueFundingPayment[]): readonly Untold[] =>
  walked(fills, payments).untold;
