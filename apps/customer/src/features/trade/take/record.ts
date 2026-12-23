import { fillChainFrom } from '@intafaced/venue-contracts';
import { ZERO, dec, ratio, str, times, type Scaled } from '../../../data/decimal';
import { VENUE_FILLS_KEPT, moneyUnit } from '../venue/venue-fill-result';
import type { AccountRecord, VenueFill } from '../venue-api';
import { restingExits } from '../screen/futures/exit-figures';
import { stopOf } from '../screen/futures/position-urgency';
import { shortPrice, type Claim } from './code';

interface Deal {
  readonly side: 'buy' | 'sell';
  readonly amount: Scaled;
  readonly price: Scaled;
  readonly venueFee: Scaled;
  readonly builderFee: Scaled;
  readonly feeAsset: string;
  readonly filledAt: Date;
  readonly positionBefore: Scaled;
}

interface Step {
  readonly at: number;
  readonly goesIn: boolean;
  readonly size: Scaled;
  readonly held: Scaled;
  readonly cost: Scaled;
}

/** One trade: from the fill that opened a position to the one that left none of it. */
export interface Run {
  readonly market: string;
  readonly side: 'long' | 'short';
  readonly openedAt: number;
  closedAt: number | null;
  /** A fill is missing after its opening, so nothing may be said about it. */
  torn: boolean;
  readonly steps: Step[];
  held: Scaled;
  cost: Scaled;
  inSize: Scaled;
  inCost: Scaled;
  outSize: Scaled;
  outCost: Scaled;
  fees: Scaled;
  readonly feeAssets: Set<string>;
}

const abs = (value: Scaled): Scaled => (value < ZERO ? -value : value);

function dealOf(fill: VenueFill): Deal | null {
  const amount = dec(fill.amount);
  const price = dec(fill.price);
  const venueFee = dec(fill.venueFee);
  const builderFee = dec(fill.builderFee);
  const positionBefore = dec(fill.positionBefore);
  if (amount === null || price === null || venueFee === null || builderFee === null || positionBefore === null) return null;
  const { side } = fill;
  return {
    side,
    amount,
    price,
    venueFee,
    builderFee,
    feeAsset: moneyUnit(fill.feeAsset),
    filledAt: new Date(fill.filledAt),
    positionBefore,
  };
}

function chainOf(held: Scaled | null, moment: readonly Deal[]): Deal[] | null {
  if (held !== null) return fillChainFrom(held, moment);
  const starts = new Set(moment.map((d) => d.positionBefore));
  const chains = [...starts].flatMap((start) => fillChainFrom(start, moment) ?? []);
  return chains.length === moment.length ? chains : null;
}

function add(run: Run, deal: Deal, size: Scaled, goesIn: boolean): void {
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
}

/**
 * Every trade in one market whose opening is in these fills, oldest first. The exchange says what was held before each
 * fill: that proves an opening, puts the fills of one moment in order, and shows a gap.
 */
export function runsOf(fills: readonly VenueFill[], market: string): Run[] {
  const runs: Run[] = [];
  const moments = new Map<number, (Deal | null)[]>();
  for (const fill of fills) {
    if (fill.symbol !== market) continue;
    const at = Date.parse(fill.filledAt);
    const same = moments.get(at);
    if (same) same.push(dealOf(fill));
    else moments.set(at, [dealOf(fill)]);
  }
  let open: Run | null = null;
  let held: Scaled | null = null;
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
      const closing: Scaled = before !== ZERO && before > ZERO !== buys ? (deal.amount < abs(before) ? deal.amount : abs(before)) : ZERO;
      const opening = deal.amount - closing;
      if (open !== null && closing > ZERO) {
        add(open, deal, closing, false);
        if ((open as Run).closedAt !== null) open = null;
      }
      if (opening > ZERO) {
        if (before === ZERO || closing > ZERO) {
          open = {
            market,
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
        if (open !== null) add(open, deal, opening, true);
      }
      held = before + (buys ? deal.amount : -deal.amount);
    }
  }
  return runs;
}

const average = (cost: Scaled, size: Scaled): Scaled => ratio(cost, size) ?? ZERO;
const entryOf = (run: Run): Scaled => (run.closedAt === null ? average(run.cost, run.held) : average(run.inCost, run.inSize));
const exitOf = (run: Run): Scaled | null => (run.closedAt === null ? null : average(run.outCost, run.outSize));

export function claimOf(run: Run, whose: Pick<Claim, 'venue' | 'owner'>): Claim {
  const exit = exitOf(run);
  return {
    venue: whose.venue,
    owner: whose.owner.toLowerCase(),
    market: run.market,
    side: run.side,
    openedAt: run.openedAt,
    size: str(run.closedAt === null ? run.held : run.outSize),
    entry: shortPrice(entryOf(run)),
    exit: exit === null ? null : shortPrice(exit),
  };
}

export interface SharedTrade {
  readonly market: string;
  readonly side: 'long' | 'short';
  readonly openedAt: string;
  readonly closedAt: string | null;
  /** What is held now, or all of it once it is closed. */
  readonly size: string;
  readonly entry: string;
  readonly exit: string | null;
  /** What a closed trade made or lost of what it cost, after its fees when `afterFees`. Funding isn't in it. */
  readonly result: string | null;
  readonly afterFees: boolean;
  /** What the sender did after sharing it, while it was open. */
  readonly since: { readonly added: string | null; readonly closed: string | null; readonly at: string } | null;
  /** `late`: the exchange would close the position by force before it reaches this price. */
  readonly stop: {
    readonly price: string;
    readonly part: { readonly covers: string; readonly of: string } | null;
    readonly late: boolean;
  } | null;
  readonly target: string | null;
}

export type Looked = { is: 'trade'; trade: SharedTrade } | { is: 'not_on_record' } | { is: 'too_far_back' } | { is: 'unread' };

/** After which step the trade stood as the link says; -1 when it never did. */
function momentOf(run: Run, claim: Claim): number {
  if (claim.exit !== null) {
    const was = claimOf(run, claim);
    return was.exit === claim.exit && was.entry === claim.entry && was.size === claim.size ? run.steps.length - 1 : -1;
  }
  return run.steps.findLastIndex(
    ({ held, cost }) => held > ZERO && str(held) === claim.size && shortPrice(average(cost, held)) === claim.entry,
  );
}

/** The only way from a link to figures. `record` holds everything from the claimed opening on: each figure comes from the exchange's record, and the link only says which trade. */
export function lookUp(claim: Claim, record: AccountRecord): Looked {
  const run = runsOf(record.fills, claim.market).find((one) => one.openedAt === claim.openedAt && one.side === claim.side);
  if (!run) return { is: record.fills.length >= VENUE_FILLS_KEPT ? 'too_far_back' : 'not_on_record' };
  const position = record.positions.find((one) => one.symbol === run.market && dec(one.size) !== ZERO) ?? null;
  const open = run.closedAt === null;
  const at = momentOf(run, claim);
  if (run.torn) return { is: 'unread' };
  if (at < 0) return { is: 'not_on_record' };
  if (open && (position === null || position.side !== run.side || dec(position.size) !== run.held)) return { is: 'unread' };
  const after = claim.exit === null ? run.steps.slice(at + 1) : [];
  const sum = (goesIn: boolean) => {
    const total = after.reduce((all, step) => (step.goesIn === goesIn ? all + step.size : all), ZERO);
    return total === ZERO ? null : str(total);
  };
  const afterFees = run.feeAssets.size === 1;
  const made = run.side === 'long' ? run.outCost - run.inCost : run.inCost - run.outCost;
  const result = open ? null : ratio(afterFees ? made - run.fees : made, run.inCost);
  const exit = exitOf(run);
  const held = open ? position : null;
  const stop = held && stopOf(held, { protections: [], fills: null, resting: record.openOrders });
  const targets = held ? restingExits(held, record.openOrders, 'take_profit').flatMap((o) => dec(o.trigger?.price) ?? []) : [];
  const nearest = targets.sort((a, b) => (a < b === (run.side === 'long') ? -1 : 1))[0];
  return {
    is: 'trade',
    trade: {
      market: run.market,
      side: run.side,
      openedAt: new Date(run.openedAt).toISOString(),
      closedAt: run.closedAt === null ? null : new Date(run.closedAt).toISOString(),
      size: str(open ? run.held : run.outSize),
      entry: str(entryOf(run)),
      exit: exit === null ? null : str(exit),
      result: result === null ? null : str(result),
      afterFees,
      since: after.length === 0 ? null : { added: sum(true), closed: sum(false), at: new Date(after.at(-1)!.at).toISOString() },
      stop: stop?.kind === 'set' ? { price: stop.price, part: stop.part, late: stop.late !== null } : null,
      target: nearest === undefined ? null : str(nearest),
    },
  };
}
