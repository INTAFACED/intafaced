/** What a coin did for the person who holds it: in the last 24 hours, since they bought it at the exchange, and when they sold it there. */
import { add, compare, dec, ratio, roundScaled, str, sub, times, ZERO, type Scaled } from '../../../data/decimal';
import type { Holding, Time } from '../../plug';
import type { Moved } from './moved';
import { isDollar } from './past';

const DAY = 86_400_000;
const ONE = dec('1')!;
/** External: the last decimal Hyperliquid rounds an amount of a coin and its fee to. */
export const ROUNDED = dec('0.00000001')!;
type Of = Pick<Holding, 'asset' | 'where' | 'amount' | 'price' | 'value' | 'change24h' | 'onItsWay'>;

export interface Step {
  /** The move it is a part of. */
  readonly id: string;
  readonly kind: Moved['kind'];
  readonly at: Time;
  readonly many: Scaled;
  /** Null: it wasn't bought or sold for dollars. */
  readonly paid: Scaled | null;
  readonly bare: Scaled;
  readonly size: Scaled;
  /** What a fee that was taken in this very coin came to in dollars. */
  readonly fee: Scaled;
  /** It was traded, for dollars or for another coin. */
  readonly traded: boolean;
}
const unordered = new WeakSet<readonly Step[]>();
/** What each move did to each coin in each place, the oldest first: how many came or went, and the dollars that were paid or got for them, with the fee and without. */
function readSteps(moved: readonly Moved[]): Map<string, Step[]> {
  const all = new Map<string, Step[]>();
  for (const move of moved) {
    // what the network took is a cost of the move, counted with the fees. The coin it was paid in did nothing
    const legs = move.legs.filter((leg) => !leg.gas);
    // Dollars help price the other legs, but none of the coin histories needs a dollar step of its own.
    const seen = new Set<string>();
    for (const own of legs) {
      if (isDollar(own.asset)) continue;
      const key = keyOf(own);
      if (seen.has(key)) continue;
      seen.add(key);
      const here = legs.filter((leg) => leg.where === own.where);
      const many = here.reduce((sum, leg) => (leg.asset === own.asset ? add(sum, leg.amount) : sum), ZERO);
      if (many === ZERO) continue;
      const dollars = here.reduce((sum, leg) => (isDollar(leg.asset) ? add(sum, leg.amount) : sum), ZERO);
      // a coin that was sent, or exchanged for another coin, has no price here
      const traded = move.kind === 'spot' && dollars !== ZERO && here.every((leg) => leg.asset === own.asset || isDollar(leg.asset));
      const [inCoin, fee] = [move.fee?.asset === own.asset, move.fee?.amount ?? ZERO];
      const base = { id: move.id, kind: move.kind, at: move.at, many, traded: move.kind === 'spot' };
      const step: Step = traded
        ? {
            ...base,
            paid: -dollars,
            bare: inCoin ? -dollars : sub(-dollars, fee),
            size: inCoin ? add(many, fee) : many,
            fee: inCoin ? times(fee, move.each?.price ?? ZERO) : ZERO,
          }
        : { ...base, paid: null, bare: ZERO, size: many, fee: ZERO };
      const steps = all.get(key);
      if (steps) steps.push(step);
      else all.set(key, [step]);
    }
  }
  for (const steps of all.values()) {
    steps.sort((a, b) => a.at - b.at);
    if (steps.some((step) => !Number.isFinite(step.at))) unordered.add(steps);
  }
  return all;
}
const keyOf = (one: Pick<Holding, 'asset' | 'where'>) => `${one.where} ${one.asset}`;
/** Read once for each list: a price that moves doesn't go through years of trades again. */
const read = new WeakMap<readonly Moved[], Map<string, Step[]>>();
export function everyStep(moved: readonly Moved[]): ReadonlyMap<string, readonly Step[]> {
  const known = read.get(moved) ?? readSteps(moved);
  read.set(moved, known);
  return known;
}
const stepsOf = (one: Of, moved: readonly Moved[]): readonly Step[] => everyStep(moved).get(keyOf(one)) ?? [];

/** Steps are oldest first. A sale at exactly the cutoff belongs to yesterday. */
function today(steps: readonly Step[], now: Time): readonly Step[] {
  if (unordered.has(steps) || !Number.isFinite(now)) return steps.filter((step) => step.at > now - DAY);
  let start = 0;
  let end = steps.length;
  while (start < end) {
    const middle = (start + end) >>> 1;
    if (steps[middle]!.at <= now - DAY) start = middle + 1;
    else end = middle;
  }
  return start === 0 ? steps : steps.slice(start);
}

/**
 * Of each coin in a place, what no move explains: it was there before the first of them, or somebody sent it who stands in no list. Since when it lies
 * there nobody knows, so what its price did can't be told as something they made. Below zero: less lies there than came.
 */
export function unexplained(
  place: Holding['where'],
  holdings: readonly Pick<Holding, 'where' | 'asset' | 'amount' | 'value' | 'onItsWay'>[],
  moved: readonly Moved[],
): ReadonlyMap<string, Scaled> {
  const left = new Map<string, Scaled>();
  const put = (asset: string, amount: Scaled) => void left.set(asset, add(left.get(asset) ?? ZERO, amount));
  for (const one of holdings) if (one.where === place && !one.onItsWay && one.value !== null) put(one.asset, dec(one.amount) ?? ZERO);
  if (left.size === 0) return left;
  for (const { legs } of moved) for (const leg of legs) if (leg.where === place) put(leg.asset, -leg.amount);
  return left;
}
/** The places whose own lists don't reach back to their beginning. What they don't explain counts as it is now, and never with a day's move. */
export const AS_NOW: ReadonlySet<Holding['where']> = new Set(['orders', 'protected', 'savings']);

/** What a network's list says it covers: since when, and which coins. */
type Covers = { readonly from: Time | null; readonly coins: readonly string[] | null };
/**
 * Coins in the wallet that lists of everything that ever moved there never saw come: nobody knows since when they lie there. A list that begins at some
 * moment says that what it doesn't explain lay there before. Up to a dollar is what the network took and told a little off.
 */
export function cameUnseen(
  { where, asset, price }: Pick<Holding, 'where' | 'asset' | 'price'>,
  left: Scaled,
  covers: readonly Covers[],
): boolean {
  if (where !== 'wallet' || isDollar(asset) || left <= ZERO || covers.length === 0) return false;
  return covers.every(({ from, coins }) => from === 0 && (!coins || coins.includes(asset))) && times(left, dec(price) ?? ZERO) > ONE;
}

/**
 * What went out of the wallet and that no list saw come: it lay there at the latest then, so it counts as come in at that moment, and its price made
 * nobody anything before. Only where the lists hold everything that ever moved there.
 */
export function cameBefore(moved: readonly Moved[], covers: readonly Covers[]): readonly Moved[] {
  if (covers.length === 0 || covers.some(({ from }) => from !== 0)) return moved;
  const lies = new Map<string, Scaled>();
  const came: Moved[] = [];
  const steps = moved.flatMap(({ id, at, legs }) => {
    const of = new Map<string, Scaled>();
    for (const { where, asset, amount } of legs)
      if (where === 'wallet' && !isDollar(asset) && covers.every(({ coins }) => !coins || coins.includes(asset)))
        of.set(asset, add(of.get(asset) ?? ZERO, amount));
    return [...of].map(([asset, many]) => ({ id, at, asset, many }));
  });
  // what came in the same second came first, or a swap of it would seem to have had it before
  for (const { id, at, asset, many } of steps.sort((a, b) => a.at - b.at || compare(b.many, a.many))) {
    const now = add(lies.get(asset) ?? ZERO, many);
    lies.set(asset, now < ZERO ? ZERO : now);
    if (now >= ZERO) continue;
    came.push({
      id: `before:${id}:${asset}`,
      at,
      kind: 'in',
      what: 'transfer',
      state: 'done',
      words: '',
      more: null,
      market: null,
      asset,
      amount: str(-now),
      where: 'wallet',
      to: null,
      other: null,
      legs: [{ where: 'wallet', asset, amount: -now }],
      fee: null,
      closed: ZERO,
      funding: ZERO,
    });
  }
  return came.length === 0 ? moved : [...moved, ...came];
}

type Unlisted = () => ReturnType<typeof unexplained>;
/** How many of them lie there since a moment nobody knows: what their price did can't be told as something they made. */
export function sinceNobodyKnows(one: Of, unlisted: Unlisted, covers: readonly Covers[]): Scaled {
  const { where, asset } = one;
  if (isDollar(asset) || one.onItsWay || !(AS_NOW.has(where) || where === 'wallet')) return ZERO;
  const left = unlisted().get(asset) ?? ZERO;
  return left > ZERO && (AS_NOW.has(where) || cameUnseen(one, left, covers)) ? left : ZERO;
}

/** Coins that no move explains: how many, and what they are worth now. */
export interface Unseen {
  readonly asset: string;
  readonly many: Scaled;
  readonly value: Scaled;
}
function unseenOf(one: Of, worth: Scaled, unlisted: Unlisted, covers: readonly Covers[]): Unseen | null {
  const [{ asset }, amount] = [one, dec(one.amount) ?? ZERO];
  const old = sinceNobodyKnows(one, unlisted, covers);
  if (old <= ZERO) return null;
  return old >= amount ? { asset, many: amount, value: worth } : { asset, many: old, value: (worth * old) / amount };
}
/** All of them, each coin once. */
export function unseenIn(holdings: readonly Of[], unlisted: (of: Of) => ReturnType<Unlisted>, covers: readonly Covers[]): Unseen[] {
  const all = new Map<string, Unseen>();
  for (const one of holdings) {
    const worth = dec(one.value);
    const is = worth === null ? null : unseenOf(one, worth, () => unlisted(one), covers);
    const was = is && all.get(is.asset);
    if (is) all.set(is.asset, was ? { ...is, many: add(was.many, is.many), value: add(was.value, is.value) } : is);
  }
  return [...all.values()];
}

/** Whose lists can miss something that came. The exchange explains its own, and savings say themselves what they made. */
const CAN_MISS: ReadonlySet<Holding['where']> = new Set(['wallet', 'orders', 'protected']);
/** Everything there that no list explains, dollars as well, each asset once: for a month that is told again, to see what of it came after it was kept. */
export function unlistedIn(holdings: readonly Of[], unlisted: (of: Of) => ReturnType<Unlisted>): Unseen[] {
  const all = new Map<string, Unseen>();
  for (const one of holdings) {
    const [amount, worth] = [dec(one.amount), dec(one.value)];
    if (!CAN_MISS.has(one.where) || one.onItsWay || amount === null || worth === null || amount <= ZERO) continue;
    const many = unlisted(one).get(one.asset) ?? ZERO;
    if (many <= ZERO) continue;
    const was = all.get(one.asset) ?? { many: ZERO, value: ZERO };
    const value = isDollar(one.asset) ? many : (worth * many) / amount;
    all.set(one.asset, { asset: one.asset, many: add(was.many, many), value: add(was.value, value) });
  }
  return [...all.values()];
}

type Counts = Pick<Holding, 'where'> & { readonly asset: string; readonly amount: Scaled; readonly value: Scaled };
/** What a coin counts as in the past of the total. What no move explains stands as the dollars it is worth now, for nobody knows that its price made them anything. */
export function countsAs(one: Of, worth: Scaled, unlisted: Unlisted, covers: readonly Covers[]): Counts[] {
  const [{ where, asset }, amount] = [one, dec(one.amount) ?? ZERO];
  const left = unseenOf(one, worth, unlisted, covers);
  if (left === null) return [{ where, asset, amount, value: worth }];
  const [old, still] = [left.many, left.value];
  const known: Counts[] = old >= amount ? [] : [{ where, asset, amount: sub(amount, old), value: sub(worth, still) }];
  return [...known, { where, asset: 'USDC', amount: still, value: still }];
}

/** Some of it was sold in the last 24 hours. */
export const soldInADay = (one: Of, moved: readonly Moved[], now: Time): boolean =>
  !isDollar(one.asset) && today(stepsOf(one, moved), now).some((step) => step.traded && step.many < ZERO);
/**
 * What the coins that are there made in 24 hours, and those that were bought since then from what was paid for them. A coin that was sold meanwhile took its
 * share of that along: what the sale made isn't in here, or a few cents that are left of it would seem to have done it. Null: some of it came or
 * went another way, or a price is missing.
 */
export function dayOf(one: Of, moved: readonly Moved[], now: Time): string | null {
  if (one.onItsWay) return null;
  if (isDollar(one.asset)) return '0';
  const [value, price, change, amount] = [dec(one.value), dec(one.price), dec(one.change24h), dec(one.amount)];
  if (value === null || price === null || amount === null) return null;
  const steps = today(stepsOf(one, moved), now);
  let held = steps.reduce<Scaled>((sum, step) => sub(sum, step.many), amount);
  const was = change === null || change <= -ONE ? null : ratio(price, add(ONE, change));
  if (held !== ZERO && was === null) return null;
  let cost: Scaled = was === null ? ZERO : times(held, was);
  for (const { many, paid } of steps) {
    if (paid === null) return null;
    const left = add(held, many);
    // multiplied first and divided once, or every sale would shave a digit off it
    cost = many > ZERO ? add(cost, paid) : left <= ROUNDED || held <= ZERO ? ZERO : (cost * left) / held;
    held = left;
  }
  return str(sub(value, cost));
}

interface Lot {
  readonly at: Time;
  readonly many: Scaled;
  readonly cost: Scaled;
  readonly bare: Scaled;
  readonly size: Scaled;
}
/** What a sale made before any fee, and what buying the coins that were sold had cost in fees. */
export interface Sold {
  readonly made: Scaled;
  readonly buying: Scaled;
}
/**
 * What every sale of a coin for dollars made, by the id of its move: what came back less what those coins had cost on average, both without their
 * fees, because a fee is counted on the day it was paid. Null: some of these coins didn't come from a purchase here, so nobody knows their cost.
 * What the sales take away together is to the last digit what the purchases brought in, so together with the fees they come to the dollars that moved.
 * `buying` is their share of the fees of those purchases. The rest of them belongs to the coins that are still there, whose gain has it inside.
 */
export function soldOf(moved: readonly Moved[]): ReadonlyMap<string, Sold | null> {
  const made = new Map<string, Sold | null>();
  for (const steps of everyStep(moved).values()) {
    /** How many are there, and what they cost without fees. Null: not known. */
    let held: Scaled = ZERO;
    let cost: Scaled | null = ZERO;
    /** What buying them took in fees. It means something only while `cost` is known. */
    let fees: Scaled = ZERO;
    /** More went than ever came: the lists begin after the first of them, so nobody can say either when none is left. */
    let lost = false;
    for (const step of steps) {
      if (step.many > ZERO) {
        held = add(held, step.many);
        const bare = sub(step.bare, step.fee);
        cost = cost === null || step.paid === null ? null : add(cost, bare);
        if (step.paid !== null) fees = add(fees, sub(step.paid, bare));
        continue;
      }
      const left = add(held, step.many);
      if (left < -ROUNDED) lost = true;
      const last = left <= ROUNDED;
      // a part takes its share along, rounded up so that no gain is told larger than it is, and the last ones take all that is left
      const shareOf = (all: Scaled): Scaled => (last ? all : (all * -step.many + held - 1n) / held);
      const share = lost || cost === null ? null : shareOf(cost);
      const buying = share === null ? ZERO : shareOf(fees);
      if (step.traded)
        made.set(step.id, share === null || step.paid === null ? null : { made: sub(sub(step.fee, step.bare), share), buying });
      // what is bought once they are gone has nothing to do with those
      [held, cost] = last && !lost ? [ZERO, ZERO] : [left, share === null || cost === null ? null : sub(cost, share)];
      fees = last && !lost ? ZERO : sub(fees, buying);
    }
  }
  return made;
}

// A quote changes the gain, never the purchase history. A new reading has its own array of steps.
const lots = new WeakMap<readonly Step[], Lot | null>();
function lotOf(steps: readonly Step[]): Lot | null {
  let lot: Lot | null = null;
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
  return lot;
}

/** Since when it is held, at what average price, what it cost with its fees and what it gained. Null: some of it came another way. */
export function boughtOf(one: Of, moved: readonly Moved[]): NonNullable<Holding['bought']> | null {
  const [value, amount] = [dec(one.value), dec(one.amount)];
  if (one.where !== 'trading' || one.onItsWay || isDollar(one.asset) || value === null || amount === null || amount <= ZERO) return null;
  const steps = stepsOf(one, moved);
  if (!steps.length) return null;
  let lot = lots.get(steps);
  if (lot === undefined) {
    lot = lotOf(steps);
    lots.set(steps, lot);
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
