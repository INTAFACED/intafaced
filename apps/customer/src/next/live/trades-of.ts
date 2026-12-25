import { coinName } from '@intafaced/contracts/coin-name';
import { dailyHourlyMarks, fillChainFrom, type FundingTradeWindow } from '@intafaced/venue-contracts';
import { add, compare, dec, ratio, str, sub, times, ZERO, type Scaled } from '../../data/decimal';
import type { VenueFill, VenueFundingPayment } from '../../features/trade/venue-api';
import type { Trade } from '../plug';
import { isDollar } from './money/past';

const size = (value: Scaled) => (value < ZERO ? -value : value);

// One fill can end a trade and begin the next. Round the new share towards zero and leave the remainder with the close.
export const feeForNext = (fee: Scaled, over: Scaled, amount: Scaled): Scaled => (over > ZERO ? (fee * over) / amount : ZERO);

/** Whether a fill's fee can be counted in dollars. Absent `feeAsset` in test stubs counts as dollars; an explicit non-dollar asset with a non-zero fee does not. */
export const dollarFee = (fill: Pick<VenueFill, 'feeAsset'>, fee: Scaled): boolean =>
  fee === ZERO || fill.feeAsset === undefined || isDollar(coinName(fill.feeAsset.trim().toUpperCase()));

/** A trade that ended and that `tradesOf` can't tell, because a part of it isn't in the fills we read or paid a fee not in dollars. A sum over that time leaves it out. */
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
  readonly funding: Scaled;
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
interface Deal {
  readonly fill: VenueFill;
  readonly side: 'buy' | 'sell';
  readonly amount: Scaled;
  readonly price: Scaled;
  readonly venueFee: Scaled;
  readonly builderFee: Scaled;
  readonly filledAt: Date;
  readonly positionBefore: Scaled;
  readonly after: Scaled;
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
  const [positionBefore, amount, price] = [fill.positionBefore, fill.amount, fill.price].map((one) =>
    one === undefined ? null : dec(one),
  );
  if (positionBefore == null || amount == null || price == null) return null;
  const after = fill.side === 'buy' ? add(positionBefore, amount) : sub(positionBefore, amount);
  const [venueFee, builderFee] = [dec(fill.venueFee) ?? ZERO, dec(fill.builderFee) ?? ZERO];
  return { fill, side: fill.side, amount, price, venueFee, builderFee, filledAt: new Date(fill.filledAt), positionBefore, after };
}
const ends = (one: Deal) => one.positionBefore !== ZERO && (one.after === ZERO || one.positionBefore > ZERO !== one.after > ZERO);

/** The fills of one moment in the order the exchange took them, which what was held before each of them proves. Null: something is missing. */
function inOrder(held: Scaled | null, moment: readonly Deal[]): readonly Deal[] | null {
  let at = held ?? moment[0]?.positionBefore ?? ZERO;
  const listed = moment.every((one) => {
    const fits = one.positionBefore === at;
    at = one.after;
    return fits;
  });
  if (listed) return moment;
  if (held !== null) return fillChainFrom(held, moment);
  // where nobody knows what was held, the chain begins at the one holding that no other fill of this moment led to
  const led = new Map<Scaled, number>();
  for (const one of moment) {
    led.set(one.positionBefore, (led.get(one.positionBefore) ?? 0) + 1);
    led.set(one.after, (led.get(one.after) ?? 0) - 1);
  }
  const starts = [...led].filter(([, more]) => more > 0);
  return starts.length === 1 ? fillChainFrom(starts[0]![0], moment) : null;
}

interface Window extends FundingTradeWindow {
  readonly id: string | null;
}

const DAY_MS = 86_400_000;

/**
 * What one market paid for each trade:
 * - Hourly rows (`(samples ?? 1) <= 1`): prefix-sum rule `openedAt < periodAt <= closedAt`.
 * - Daily-aggregated rows (`samples > 1` at `00:00:00 UTC`): attributed only when a single trade on that side
 *   crossed hourly marks on that UTC day and its hourly-mark count equals `samples`.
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
  for (const one of payments) {
    const samples = one.samples;
    if (samples === undefined || samples <= 1 || !Number.isInteger(samples)) continue;
    const periodAtMs = Date.parse(one.periodAt);
    if (periodAtMs % DAY_MS !== 0) continue;
    const amount = dec(one.amount) ?? ZERO;
    let winner: Window | null = null;
    let winnerMarks = 0;
    let ambiguous = false;
    for (const w of windows) {
      if (one.side !== undefined && w.side !== one.side) continue;
      const marks = dailyHourlyMarks(periodAtMs, w.openedAt, w.closedAt);
      if (marks === 0) continue;
      if (winner !== null) {
        ambiguous = true;
        break;
      }
      winner = w;
      winnerMarks = marks;
    }
    if (!ambiguous && winner !== null && winner.id !== null && winnerMarks === samples) {
      dailyById.set(winner.id, add(dailyById.get(winner.id) ?? ZERO, amount));
    }
  }
  // a payment of the very moment one trade ends and the next begins belongs to the one that was held for it
  return (id: string, from: number, to: number) => add(sub(by(to), by(from)), dailyById.get(id) ?? ZERO);
}

function endedOf(market: string, open: Open, last: VenueFill, fundingIn: (from: number, to: number) => Scaled): Ended | null {
  const [part, whole] = [true, false].map((adds) => {
    const steps = open.steps.filter((one) => one.adds === adds);
    const amount = steps.reduce((sum, one) => add(sum, one.amount), ZERO);
    return {
      amount,
      price:
        amount > ZERO
          ? ratio(
              steps.reduce((sum, one) => add(sum, times(one.amount, one.price)), ZERO),
              amount,
            )
          : null,
    };
  }) as [{ amount: Scaled; price: Scaled | null }, { amount: Scaled; price: Scaled | null }];
  const first = open.steps[0];
  if (!first || part.price === null || whole.price === null) return null;
  const closedAt = Date.parse(last.filledAt);
  const funding = fundingIn(first.at, closedAt);
  return {
    trade: {
      id: `${market}:${first.fill.fillId}`,
      market,
      side: open.side,
      size: str(open.peak),
      ...(part.amount > open.peak ? { traded: str(part.amount) } : {}),
      entry: str(part.price),
      exit: str(whole.price),
      openedAt: first.at,
      closedAt,
      closingFillId: last.fillId,
      result: str(add(sub(open.closed, open.fees), funding)),
      ended: last.origin ? ENDS[last.origin] : 'unknown',
    },
    closed: open.closed,
    fees: open.fees,
    funding,
    steps: open.steps,
  };
}

/**
 * One trade is everything between flat and flat. Only one whose every fill is here, from flat on, is told: what began before the
 * fills we read has an entry nobody here knows, and where the exchange held something else than the fill before left, one is missing.
 * What a trade earned counts its fees and the funding of its own time.
 */
export function walked(
  fills: readonly VenueFill[],
  payments: readonly VenueFundingPayment[],
): { readonly ended: readonly Ended[]; readonly running: readonly Running[]; readonly untold: readonly Untold[] } {
  const paid = groupRows(payments, (one) => one.symbol);
  const ended: Ended[] = [];
  const running: Running[] = [];
  const untold: Untold[] = [];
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
    for (const [at, moment] of [...groupRows(rows, (one) => one.filledAt)]
      .map(([key, of]) => [Date.parse(key), of] as const)
      .sort(([a], [b]) => a - b)) {
      const deals = moment.map(dealOf);
      const readable = deals.filter((one) => one !== null);
      let chain: readonly Deal[] | null = readable.length === deals.length ? inOrder(held, readable) : null;
      if (chain === null) {
        const before = held;
        if (open) extraWindows.push({ id: null, side: open.side, openedAt: open.steps[0]!.at, closedAt: at });
        else if (unknownOpen) extraWindows.push({ id: null, side: unknownOpen.side, openedAt: unknownOpen.from, closedAt: at });
        open = null;
        unknownOpen = null;
        held = null;
        chain = readable.length === deals.length ? inOrder(null, readable) : null;
        const start = chain?.[0]?.positionBefore;
        // what was held is gone or turned, so it ended in between; and one that can't be read may have ended it
        const gone = before !== null && before !== ZERO && start !== undefined && (start === ZERO || start > ZERO !== before > ZERO);
        if (gone || (!chain && (readable.length < deals.length || readable.some(ends)))) missed(at);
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
        const realised = dec(one.fill.realisedPnl);
        const step = (amount: Scaled, was: Scaled, adds: boolean, cost: Scaled): Step => ({
          fill: one.fill,
          at,
          amount,
          before: was,
          price: one.price,
          adds,
          fee: cost,
          made: adds ? null : realised,
        });
        const begin = (amount: Scaled, fees: Scaled): Open => ({
          side: one.after > ZERO ? 'long' : 'short',
          steps: [step(amount, ZERO, true, fees)],
          peak: amount,
          closed: realised ?? ZERO,
          fees,
        });
        held = one.after;
        if (before === ZERO) {
          unknownOpen = null;
          lastFlatAt = at;
          if (one.after === ZERO) {
            open = null;
          } else if (priced) {
            open = begin(one.amount, fee);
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
          open.steps.push(step(sub(one.amount, over), size(before), adds, sub(fee, next)));
          if (adds && size(one.after) > open.peak) open.peak = size(one.after);
          open.closed = add(open.closed, realised ?? ZERO);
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
          open = { ...begin(over, next), closed: ZERO };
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
      const now = endedOf(market, item.open, item.last, (from, to) => fundingIn(id, from, to));
      if (now) ended.push(now);
      else missed(item.closedAt);
    }
    if (open) {
      const { side, closed, fees, steps } = open;
      running.push({ market, side, closed, fees, steps, funding: fundingIn('running', steps[0]!.at, Infinity) });
    }
  }
  return { ended: ended.sort((a, b) => compare(BigInt(b.trade.closedAt), BigInt(a.trade.closedAt))), running, untold };
}
export const tradesOf = (fills: readonly VenueFill[], payments: readonly VenueFundingPayment[]): Trade[] =>
  walked(fills, payments).ended.map((one) => one.trade);
export const untoldOf = (fills: readonly VenueFill[]): readonly Untold[] => walked(fills, []).untold;
