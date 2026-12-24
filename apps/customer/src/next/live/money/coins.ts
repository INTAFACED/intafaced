/** What a coin did for the person who holds it: in the last 24 hours, and since they bought it at the exchange. */
import { add, compare, dec, ratio, roundScaled, str, sub, times, ZERO, type Scaled } from '../../../data/decimal';
import type { Holding, Time } from '../../plug';
import type { Moved } from './moved';
import { isDollar } from './past';

const DAY = 86_400_000;
const ONE = dec('1')!;
/** External: the last decimal Hyperliquid rounds an amount of a coin and its fee to. */
const ROUNDED = dec('0.00000001')!;
type Of = Pick<Holding, 'asset' | 'where' | 'amount' | 'price' | 'value' | 'change24h' | 'onItsWay'>;

interface Step {
  readonly at: Time;
  readonly many: Scaled;
  /** Null: it wasn't bought or sold for dollars. */
  readonly paid: Scaled | null;
  readonly bare: Scaled;
  readonly size: Scaled;
}
/** What each move did to each coin in each place, the oldest first: how many came or went, and the dollars that were paid or got for them, with the fee and without. */
function readSteps(moved: readonly Moved[]): Map<string, Step[]> {
  const all = new Map<string, Step[]>();
  for (const move of moved) {
    for (const key of new Set(move.legs.map(keyOf))) {
      const own = move.legs.find((leg) => keyOf(leg) === key)!;
      const here = move.legs.filter((leg) => leg.where === own.where);
      const many = here.reduce((sum, leg) => (leg.asset === own.asset ? add(sum, leg.amount) : sum), ZERO);
      if (many === ZERO) continue;
      const dollars = here.reduce((sum, leg) => (isDollar(leg.asset) ? add(sum, leg.amount) : sum), ZERO);
      // a coin that was sent, or exchanged for another coin, has no price here
      const traded = move.kind === 'spot' && dollars !== ZERO && here.every((leg) => leg.asset === own.asset || isDollar(leg.asset));
      const [inCoin, fee] = [move.fee?.asset === own.asset, move.fee?.amount ?? ZERO];
      const step: Step = traded
        ? { at: move.at, many, paid: -dollars, bare: inCoin ? -dollars : sub(-dollars, fee), size: inCoin ? add(many, fee) : many }
        : { at: move.at, many, paid: null, bare: ZERO, size: many };
      const steps = all.get(key);
      if (steps) steps.push(step);
      else all.set(key, [step]);
    }
  }
  for (const steps of all.values()) steps.sort((a, b) => a.at - b.at);
  return all;
}
const keyOf = (one: Pick<Holding, 'asset' | 'where'>) => `${one.where} ${one.asset}`;
/** Read once for each list: a price that moves doesn't go through years of trades again. */
const read = new WeakMap<readonly Moved[], Map<string, Step[]>>();
function stepsOf(one: Of, moved: readonly Moved[]): readonly Step[] {
  const known = read.get(moved) ?? readSteps(moved);
  read.set(moved, known);
  return known.get(keyOf(one)) ?? [];
}

/** What it made in 24 hours, with what was paid and got for it since. Null: some of it came or went another way, or a price is missing. */
export function dayOf(one: Of, moved: readonly Moved[], now: Time): string | null {
  if (one.onItsWay) return null;
  if (isDollar(one.asset)) return '0';
  const [value, price, change, amount] = [dec(one.value), dec(one.price), dec(one.change24h), dec(one.amount)];
  if (value === null || price === null || amount === null) return null;
  let [held, paid] = [amount, ZERO];
  for (const step of stepsOf(one, moved)) {
    if (step.at <= now - DAY) continue;
    if (step.paid === null) return null;
    held = sub(held, step.many);
    paid = add(paid, step.paid);
  }
  if (held === ZERO) return str(sub(value, paid));
  const was = change === null || change <= -ONE ? null : ratio(price, add(ONE, change));
  return was === null ? null : str(sub(sub(value, times(held, was)), paid));
}

interface Lot {
  readonly at: Time;
  readonly many: Scaled;
  readonly cost: Scaled;
  readonly bare: Scaled;
  readonly size: Scaled;
}
/** Since when it is held, at what average price, what it cost with its fees and what it gained. Null: some of it came another way. */
export function boughtOf(one: Of, moved: readonly Moved[]): NonNullable<Holding['bought']> | null {
  const [value, amount] = [dec(one.value), dec(one.amount)];
  if (one.where !== 'trading' || one.onItsWay || isDollar(one.asset) || value === null || amount === null || amount <= ZERO) return null;
  let lot: Lot | null = null;
  const steps = stepsOf(one, moved);
  for (const step of steps) {
    if (step.paid === null) return null;
    if (step.many > ZERO) {
      const was: Lot = lot ?? { at: step.at, many: ZERO, cost: ZERO, bare: ZERO, size: ZERO };
      lot = {
        at: was.at,
        many: add(was.many, step.many),
        cost: add(was.cost, step.paid),
        bare: add(was.bare, step.bare),
        size: add(was.size, step.size),
      };
      continue;
    }
    if (!lot || add(lot.many, step.many) < ZERO) return null;
    const left = add(lot.many, step.many);
    // what is sold takes its share of the cost along. Multiplied first and divided once, or every sale would shave a digit off the price
    const was: Lot = lot;
    const stays = (value: Scaled): Scaled => (value * left) / was.many;
    lot =
      compare(left, ROUNDED) <= 0 ? null : { at: was.at, many: left, cost: stays(was.cost), bare: stays(was.bare), size: stays(was.size) };
  }
  if (!lot) return null;
  const off = sub(lot.many, amount);
  // more or less than the trades explain: some came as a gift, or was lent out
  if ((off < ZERO ? -off : off) > ROUNDED * BigInt(steps.length)) return null;
  const price = ratio(lot.bare, lot.size);
  // what the division leaves behind the last digit of any price or fee says nothing
  const cost = roundScaled(lot.cost, 8);
  return price === null ? null : { at: lot.at, price: str(roundScaled(price, 10)), cost: str(cost), gain: str(sub(value, cost)) };
}
