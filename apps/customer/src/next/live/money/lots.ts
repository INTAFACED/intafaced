/**
 * Which coins every sale took: when they were bought, what they cost and what buying them cost. Only the tax file asks for it. What the sale of a coin made
 * in the app is `soldOf`, and at average cost this is the same figure.
 */
import { add, compare, sub, ZERO, type Scaled } from '../../../data/decimal';
import type { Holding, Time } from '../../plug';
import { everyStep, ROUNDED, soldOf, type Step } from './coins';
import type { Moved } from './moved';

/** What some dollars of a moment were in the currency of the report. Null: nobody knows, or there is no other currency. */
export type Worth = (at: Time, dollars: Scaled) => Scaled | null;
export interface Taken {
  readonly many: Scaled;
  /**
   * `bought`: for dollars, here. `moved in`: it came from somewhere else. `exchanged`: for another coin. `not listed`: it was there before the lists begin.
   * `mixed`: at average cost, some of the coins they were counted together with weren't bought here.
   */
  readonly came: 'bought' | 'moved in' | 'exchanged' | 'not listed' | 'mixed';
  /** When they came. Null: nobody knows. */
  readonly at: Time | null;
  /** At average cost: the last purchase that is in it. */
  readonly until: Time | null;
  /** Without fees. Null: not known. `fee`: what buying them cost. */
  readonly cost: Scaled | null;
  readonly fee: Scaled | null;
  /** The same two at the rate of the day of each purchase. */
  readonly own: { readonly cost: Scaled; readonly fee: Scaled } | null;
}
export interface Sale {
  readonly id: string;
  readonly at: Time;
  readonly asset: string;
  readonly where: Holding['where'];
  /** With a fee that was taken in the coin itself. */
  readonly many: Scaled;
  /** Before fees. Null: it was sold for another coin, and nobody says what that was worth. */
  readonly proceeds: Scaled | null;
  readonly fee: Scaled | null;
  readonly took: readonly Taken[];
}

/** As fine as the exchange's own amounts. A share is rounded up to it, so that no gain is told larger than it is, and the last part takes what is left. */
const FINE = 10n ** 10n;
function shareOf(value: Scaled, part: Scaled, of: Scaled): Scaled {
  const [over, under] = [value * part, of * FINE];
  const up = (over > ZERO ? (over + under - 1n) / under : over / under) * FINE;
  return value > ZERO && up > value ? value : up;
}
const costOf = (step: Step): { cost: Scaled; fee: Scaled } | null =>
  step.paid === null ? null : { cost: sub(step.bare, step.fee), fee: add(step.fee, sub(step.paid, step.bare)) };
const cameBy = (step: Step): Taken['came'] =>
  step.paid !== null ? 'bought' : step.kind === 'swap' || step.kind === 'spot' ? 'exchanged' : 'moved in';
/** Of a step that took coins away: what it is as a sale. */
function saleOf(step: Step, key: string, took: readonly Taken[]): Sale {
  const cut = key.indexOf(' ');
  return {
    id: step.id,
    at: step.at,
    asset: key.slice(cut + 1),
    where: key.slice(0, cut) as Holding['where'],
    many: -step.many,
    proceeds: step.paid === null ? null : sub(step.fee, step.bare),
    fee: step.paid === null ? null : add(step.fee, sub(step.paid, step.bare)),
    took,
  };
}

type Lot = Pick<Taken, 'many' | 'came' | 'at' | 'cost' | 'fee'>;
const less = (value: Scaled | null, part: Scaled | null): Scaled | null => (value === null || part === null ? null : sub(value, part));
/** How many more went than ever came: so many lay there before the first line of the lists, and they go first. */
function before(steps: readonly Step[]): Scaled {
  let [held, unseen] = [ZERO, ZERO];
  for (const step of steps) {
    held = add(held, step.many);
    if (held < -ROUNDED) unseen = sub(unseen, held);
    if (held <= ROUNDED) held = ZERO;
  }
  return unseen;
}
function firstInFirstOut(key: string, listed: readonly Step[], worth: Worth, out: Sale[]): void {
  // What came in the same moment came first, or a sale of it would seem to have had it before.
  const steps = [...listed].sort((a, b) => a.at - b.at || compare(b.many, a.many));
  const unseen = before(steps);
  let lots: Lot[] = unseen > ZERO ? [{ many: unseen, came: 'not listed', at: null, cost: null, fee: null }] : [];
  let held = unseen;
  const ownOf = (at: Time | null, cost: Scaled | null, fee: Scaled | null): Taken['own'] => {
    if (at === null || cost === null || fee === null) return null;
    const [ownCost, ownFee] = [worth(at, cost), worth(at, fee)];
    return ownCost === null || ownFee === null ? null : { cost: ownCost, fee: ownFee };
  };
  for (const step of steps) {
    if (step.many > ZERO) {
      lots.push({ many: step.many, came: cameBy(step), at: step.at, cost: null, fee: null, ...costOf(step) });
      held = add(held, step.many);
      continue;
    }
    const took: Taken[] = [];
    let wants = -step.many;
    held = sub(held, wants);
    // Less than the exchange rounds to is none: it goes with the last that are sold.
    const all = held <= ROUNDED;
    // Of a rest nobody can sell only its cost is left, and that goes along too.
    for (let end = lots.at(-1); all && end && lots.length > 1 && end.many <= ROUNDED; end = lots.at(-1)) {
      lots.pop();
      const to = lots.pop()!;
      const both = (a: Scaled | null, b: Scaled | null) => (a === null ? null : add(a, b ?? ZERO));
      lots.push({ ...to, many: add(to.many, end.many), cost: both(to.cost, end.cost), fee: both(to.fee, end.fee) });
    }
    while (wants > ZERO) {
      const lot = lots[0];
      if (!lot) break;
      const whole = lot.many <= wants || all;
      const many = all && lots.length === 1 ? wants : lot.many < wants ? lot.many : wants;
      const part = (value: Scaled | null) => (value === null || whole ? value : shareOf(value, many, lot.many));
      const [cost, fee] = [part(lot.cost), part(lot.fee)];
      took.push({ many, came: lot.came, at: lot.at, until: null, cost, fee, own: ownOf(lot.at, cost, fee) });
      wants = sub(wants, many);
      if (whole) lots.shift();
      else lots[0] = { ...lot, many: sub(lot.many, many), cost: less(lot.cost, cost), fee: less(lot.fee, fee) };
    }
    if (all) [lots, held] = [[], ZERO];
    if (step.traded) out.push(saleOf(step, key, took));
  }
}

type Sums = { readonly fee: Scaled; readonly own: Taken['own'] };
const NONE: Sums = { fee: ZERO, own: { cost: ZERO, fee: ZERO } };
/** Goes the way of `soldOf`, step by step. What the coins cost is taken from there: the file can't say another gain than the app. */
function atAverage(key: string, steps: readonly Step[], worth: Worth, gains: ReadonlyMap<string, Scaled | null>, out: Sale[]): void {
  let held: Scaled = ZERO;
  /** Null from the moment something came in whose cost nobody knows, until all of it is gone. */
  let sums: Sums | null = NONE;
  let [from, until]: [Time | null, Time | null] = [null, null];
  /** More went than ever came: from then on nobody can say when none is left. */
  let lost = false;
  for (const step of steps) {
    if (step.many > ZERO) {
      const paid = costOf(step);
      held = add(held, step.many);
      [from, until] = [from ?? step.at, step.at];
      if (!paid || !sums) {
        sums = null;
        continue;
      }
      const [cost, fee] = [worth(step.at, paid.cost), worth(step.at, paid.fee)];
      sums = {
        fee: add(sums.fee, paid.fee),
        own: sums.own && cost !== null && fee !== null ? { cost: add(sums.own.cost, cost), fee: add(sums.own.fee, fee) } : null,
      };
      continue;
    }
    const left = add(held, step.many);
    if (left < -ROUNDED) lost = true;
    const last = left <= ROUNDED;
    const was = held;
    const part = (value: Scaled): Scaled => (last ? value : shareOf(value, -step.many, was));
    const gone: Sums | null =
      lost || !sums ? null : { fee: part(sums.fee), own: sums.own && { cost: part(sums.own.cost), fee: part(sums.own.fee) } };
    if (step.traded) {
      const sale = saleOf(step, key, []);
      const gain = gains.get(step.id) ?? null;
      const cost = gain === null || sale.proceeds === null ? null : sub(sale.proceeds, gain);
      const known = gone && cost !== null;
      out.push({
        ...sale,
        took: [
          {
            many: sale.many,
            came: gone ? 'bought' : 'mixed',
            at: gone && from,
            until: gone && until,
            cost,
            fee: known ? gone.fee : null,
            own: known ? gone.own : null,
          },
        ],
      });
    }
    if (last && !lost) [held, sums, from, until] = [ZERO, NONE, null, null];
    else {
      held = left;
      sums = sums &&
        gone && {
          fee: sub(sums.fee, gone.fee),
          own: sums.own && gone.own && { cost: sub(sums.own.cost, gone.own.cost), fee: sub(sums.own.fee, gone.own.fee) },
        };
    }
  }
}

export type Method = 'fifo' | 'average';
/** Every sale there ever was, the oldest first. A place counts by itself: what was moved from one to another came from somewhere else, as in the app. */
export function salesOf(moved: readonly Moved[], method: Method, worth: Worth = () => null): Sale[] {
  const out: Sale[] = [];
  const gains = method === 'average' ? soldOf(moved) : null;
  for (const [key, steps] of everyStep(moved)) {
    if (!steps.some((step) => step.traded && step.many < ZERO)) continue;
    if (gains) atAverage(key, steps, worth, gains, out);
    else firstInFirstOut(key, steps, worth, out);
  }
  return out.sort((a, b) => a.at - b.at);
}
