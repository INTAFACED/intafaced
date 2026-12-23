import { add, div, mul, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { fillChainFrom } from './position-net.js';

/** One fill in the market of a trade, with what was held before it. */
export interface TradeDeal {
  readonly side: 'buy' | 'sell';
  readonly amount: Amount;
  readonly price: Amount;
  readonly venueFee: Amount;
  readonly builderFee: Amount;
  readonly feeAsset: string;
  readonly filledAt: Date;
  readonly positionBefore: Amount;
}

export interface TradeStep {
  readonly at: number;
  readonly goesIn: boolean;
  readonly size: Amount;
  readonly held: Amount;
  readonly cost: Amount;
}

/** One trade: from the fill that opened a position to the one that left none of it. */
export interface TradeRun {
  readonly side: 'long' | 'short';
  readonly openedAt: number;
  closedAt: number | null;
  /** A fill is missing after its opening, so nothing may be said about it. */
  torn: boolean;
  readonly steps: TradeStep[];
  held: Amount;
  cost: Amount;
  inSize: Amount;
  inCost: Amount;
  outSize: Amount;
  outCost: Amount;
  fees: Amount;
  readonly feeAssets: Set<string>;
}

const abs = (value: Amount): Amount => (value < ZERO ? -value : value);
const times = (a: Amount, b: Amount): Amount => mul(a, b, 'half-up');
const ratio = (a: Amount, b: Amount): Amount | null => (b === ZERO ? null : div(a, b, 'half-up'));

function chainOf(held: Amount | null, moment: readonly TradeDeal[]): TradeDeal[] | null {
  if (held !== null) return fillChainFrom(held, moment);
  const starts = new Set(moment.map((d) => d.positionBefore));
  const chains = [...starts].flatMap((start) => fillChainFrom(start, moment) ?? []);
  return chains.length === moment.length ? chains : null;
}

/** Whether this step ended the trade. */
function step(run: TradeRun, deal: TradeDeal, { size, goesIn }: { size: Amount; goesIn: boolean }): boolean {
  const cost = times(size, deal.price);
  if (goesIn) {
    run.held += size;
    run.cost += cost;
    run.inSize += size;
    run.inCost += cost;
  } else {
    run.cost -= size === run.held ? run.cost : (run.cost * size) / run.held;
    run.held -= size;
    run.outSize += size;
    run.outCost += cost;
  }
  const paid = deal.venueFee + deal.builderFee;
  run.fees += size === deal.amount ? paid : (paid * size) / deal.amount;
  run.feeAssets.add(deal.feeAsset);
  const at = deal.filledAt.getTime();
  run.steps.push({ at, goesIn, size, held: run.held, cost: run.cost });
  if (run.held === ZERO) run.closedAt = at;
  return run.closedAt !== null;
}

/**
 * Every trade whose opening is in these fills of one market, oldest first. The exchange says what was held before each
 * fill: that proves an opening, puts the fills of one moment in order, and shows a gap. A null deal is a fill that couldn't be read.
 */
export function tradeRunsOf(fills: readonly { readonly at: number; readonly deal: TradeDeal | null }[]): TradeRun[] {
  const runs: TradeRun[] = [];
  const moments = new Map<number, (TradeDeal | null)[]>();
  for (const { at, deal } of fills) {
    const same = moments.get(at);
    if (same) same.push(deal);
    else moments.set(at, [deal]);
  }
  let open: TradeRun | null = null;
  let held: Amount | null = null;
  const tear = () => {
    if (open) open.torn = true;
    open = null;
    held = null;
  };
  for (const [, deals] of [...moments].sort(([a], [b]) => a - b)) {
    const moment = deals.filter((d) => d !== null);
    if (moment.length < deals.length) {
      tear();
      continue;
    }
    let chain = chainOf(held, moment);
    if (chain === null) {
      tear();
      chain = chainOf(null, moment);
      if (chain === null) continue;
    }
    for (const deal of chain) {
      const before = deal.positionBefore;
      const buys = deal.side === 'buy';
      const closing: Amount = before !== ZERO && before > ZERO !== buys ? (deal.amount < abs(before) ? deal.amount : abs(before)) : ZERO;
      const opening = deal.amount - closing;
      if (open !== null && closing > ZERO) {
        if (step(open, deal, { size: closing, goesIn: false })) open = null;
      }
      if (opening > ZERO) {
        if (before === ZERO || closing > ZERO) {
          open = {
            side: buys ? 'long' : 'short',
            openedAt: deal.filledAt.getTime(),
            closedAt: null,
            torn: false,
            steps: [],
            held: ZERO,
            cost: ZERO,
            inSize: ZERO,
            inCost: ZERO,
            outSize: ZERO,
            outCost: ZERO,
            fees: ZERO,
            feeAssets: new Set(),
          };
          runs.push(open);
        }
        if (open !== null) step(open, deal, { size: opening, goesIn: true });
      }
      held = before + (buys ? deal.amount : -deal.amount);
    }
  }
  return runs;
}

export const averageOf = (cost: Amount, size: Amount): Amount => ratio(cost, size) ?? ZERO;
export const runEntry = (run: TradeRun): Amount =>
  run.closedAt === null ? averageOf(run.cost, run.held) : averageOf(run.inCost, run.inSize);
export const runExit = (run: TradeRun): Amount | null => (run.closedAt === null ? null : averageOf(run.outCost, run.outSize));

export interface TradeFigures {
  readonly side: 'long' | 'short';
  readonly openedAt: number;
  readonly closedAt: number | null;
  /** What is held now, or all of it once it is closed. */
  readonly size: Amount;
  readonly entry: Amount;
  readonly exit: Amount | null;
  /** What a closed trade made or lost of what it cost, after its fees when `afterFees`. Funding isn't in it. */
  readonly result: Amount | null;
  readonly afterFees: boolean;
  /** What happened to it after step `seen`. */
  readonly since: { readonly added: Amount | null; readonly closed: Amount | null; readonly at: number } | null;
}

/** What one trade is and became. `seen`: the last step that counts as before it was shared. */
export function tradeFiguresOf(run: TradeRun, seen: number): TradeFigures {
  const open = run.closedAt === null;
  const after = run.steps.slice(seen + 1);
  const sumOf = (goesIn: boolean) => {
    const total = after.reduce((all, one) => (one.goesIn === goesIn ? add(all, one.size) : all), ZERO);
    return total === ZERO ? null : total;
  };
  const afterFees = run.feeAssets.size === 1;
  const made = run.side === 'long' ? sub(run.outCost, run.inCost) : sub(run.inCost, run.outCost);
  const last = after.at(-1);
  return {
    side: run.side,
    openedAt: run.openedAt,
    closedAt: run.closedAt,
    size: open ? run.held : run.outSize,
    entry: runEntry(run),
    exit: runExit(run),
    result: open ? null : ratio(afterFees ? sub(made, run.fees) : made, run.inCost),
    afterFees,
    since: last === undefined ? null : { added: sumOf(true), closed: sumOf(false), at: last.at },
  };
}
