/**
 * What a person has as it is written: in whole cents, shared out once from the top down, so that everywhere the parts come to the sum above them
 * and one thing has one amount in every room. Rounded each for itself, three parts of $10,039.68 come to $10,039.69.
 *
 * The figures themselves stay exact in `have`, and so does `Holding.value`. No amount of money is made here, and none is sent by it.
 */
import { add, dec, roundScaled, str, sub, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import type { Dec, Holding } from '../../plug';
import type { Place, Stuck } from '../../plug/money';
import type { Have, Kept } from './have';

const CENT = dec('0.01')!;
/** `last`: the higher it is, the later the part is touched. A figure that stands somewhere by itself keeps its own rounding as long as another can take the cent. */
interface Part {
  readonly of: Scaled;
  readonly last: number;
}
const cents = (of: Scaled): Scaled => roundScaled(of, 2);
/** A debt never reads as less than it is, nor as nothing. */
const owedCents = (of: Scaled): Scaled => {
  const down = roundScaled(of, 2, 'down');
  return down === of ? of : sub(down, CENT);
};
const exact = (of: Dec | null | undefined): Scaled => dec(of) ?? ZERO;

/**
 * Each part to its nearest cent, and what they then miss of the whole goes, a cent at a time, where the rounding was closest. Never to a part that
 * is nothing, and none is taken from one that is written as nothing. A part that reads as $0.00 gets a cent, and one of a single cent loses it, only
 * where no other part can take it: a millionth would stand there as money.
 */
export function shared(parts: readonly Part[], whole: Scaled): Scaled[] {
  const out = parts.map(({ of }) => cents(of));
  for (let left = sub(whole, sumOf(out)); left !== ZERO;) {
    const step = left > ZERO ? CENT : -CENT;
    let best: { at: number; turns: boolean; last: number; off: Scaled } | null = null;
    for (const [at, { of, last }] of parts.entries()) {
      const next = add(out[at]!, step);
      if (of === ZERO || (of > ZERO ? next < ZERO : next > ZERO)) continue;
      const off = step > ZERO ? sub(of, out[at]!) : sub(out[at]!, of);
      const turns = cents(of) === ZERO || next === ZERO;
      const before = best === null || (turns !== best.turns ? best.turns : last !== best.last ? last < best.last : off > best.off);
      if (before) best = { at, turns, last, off };
    }
    if (best === null) break;
    out[best.at] = add(out[best.at]!, step);
    left = sub(left, step);
  }
  return out;
}

/** The open profit of each trade in the cents that come to the open profit of all of them, which the account writes above. */
export function tradesInCents<T extends { readonly profit: Dec }>(rows: readonly T[]): (T & { cents: Dec })[] {
  const parts = rows.map(({ profit }) => ({ of: exact(profit), last: 0 }));
  const says = shared(parts, cents(sumOf(parts.map((one) => one.of))));
  return rows.map((row, i) => ({ ...row, cents: str(says[i]!) }));
}

type Written = Pick<Have, 'holdings' | 'places'>;
const isPar = (one: Holding): boolean => one.price === '1';

function writtenOf({ holdings, places }: Written): Written {
  const says = new Map<Holding, Scaled>();
  const tell = (rows: readonly Holding[], whole: Scaled, last: (one: Holding) => number) =>
    shared(
      rows.map((one) => ({ of: exact(one.value), last: last(one) })),
      whole,
    ).forEach((amount, i) => void says.set(rows[i]!, amount));
  const lying = (where: Place['where']) => holdings.filter((one) => one.where === where && !one.onItsWay && one.value !== null);

  // ---- the places and what is on its way between them come to the total. Trading keeps its own rounding: the desk shows it alone
  const [counted, ways] = [places.filter((one) => !one.aside), holdings.filter((one) => one.onItsWay && !one.aside && one.value !== null)];
  const all: Part[] = [
    ...counted.map(({ where, value }) => ({
      of: exact(value),
      last: where === 'trading' ? 3 : lying(where).some((one) => !isPar(one)) ? 0 : 1,
    })),
    ...ways.map((one) => ({ of: exact(one.value), last: 2 })),
  ];
  const top = shared(all, cents(sumOf(all.map((one) => one.of))));
  ways.forEach((one, i) => void says.set(one, top[counted.length + i]!));

  const written = places.map((place): Place => {
    const at = counted.indexOf(place);
    const whole = at < 0 ? cents(exact(place.value)) : top[at]!;
    const rows = lying(place.where);
    const trading = place.where === 'trading';
    const inCoins = trading ? place.stuck.find((one) => one.why === 'coins') : undefined;
    // the dollars keep their own rounding beside the coins, as on the desk: the coins are the rest of it there too, and never below zero
    const rest = inCoins ? sub(whole, cents(sub(exact(place.value), exact(inCoins.amount)))) : ZERO;
    const coins = rest > ZERO ? rest : ZERO;
    if (trading) {
      const [par, other] = [rows.filter(isPar), rows.filter((one) => !isPar(one))];
      tell(par, sub(whole, coins), () => 0);
      tell(other, coins, () => 0);
    } else tell(rows, whole, (one) => (isPar(one) ? 1 : 0));

    // ---- what can leave, rounded down as in the form: a cent that isn't there is never promised. The rest is what is held, and by what
    const held = place.stuck.filter((one) => one !== inCoins);
    const leaves = exact(place.mayLeave);
    const down = roundScaled(leaves, 2, 'down');
    const around = sub(whole, coins);
    // beside something that can leave, what reads as $0.00 gets no cent: it would come and go as money that is held
    const takes = held.map((one) => leaves === ZERO || cents(exact(one.amount)) !== ZERO);
    // a bill, a payment by card and a loan have an amount that somebody agreed to: another line takes the cent, or none does
    const own = held.map((one) =>
      one.why === 'loan' ? owedCents(exact(one.amount)) : one.why === 'bills' || one.why === 'card' ? cents(exact(one.amount)) : null,
    );
    // The exchange's own sentence beside it names what it keeps back, to the nearest cent. So that figure stays, and what stands behind the trades takes the cent.
    const named = place.because?.length ? 2 : 0;
    const others = shared(
      held.map((one, i) => ({
        of: takes[i] && own[i] === null ? exact(one.amount) : ZERO,
        last: cents(exact(one.amount)) === ZERO ? 3 : one.why === 'other' ? named : 1,
      })),
      sub(sub(around, down), sumOf(own.map((one) => one ?? ZERO))),
    );
    const kept = others.map((one, i) => own[i] ?? one);
    // Nothing here could give the cent that the place itself was rounded by. Where nothing could take one, it is in the sum alone.
    const over = sub(add(down, sumOf(kept)), around);
    const may = over > ZERO && down > ZERO ? (over < down ? sub(down, over) : ZERO) : down;
    // Keep the first priced row for each coin, in the same order as the holdings on this reading.
    const byAsset = new Map<string, Holding>();
    if (inCoins?.parts) for (const row of rows) if (!isPar(row) && !byAsset.has(row.asset)) byAsset.set(row.asset, row);
    const stuck = place.stuck.map((one): Stuck => {
      const amount = one === inCoins ? coins : kept[held.indexOf(one)]!;
      if (!one.parts) return { ...one, amount: str(amount) };
      const each =
        one === inCoins
          ? one.parts.map(({ id }) => says.get(byAsset.get(id)!) ?? ZERO)
          : shared(
              one.parts.map((part) => ({ of: exact(part.amount), last: 0 })),
              amount,
            );
      return { ...one, amount: str(amount), parts: one.parts.map((part, i) => ({ ...part, amount: str(each[i]!) })) };
    });
    // $0.00 kept back is nothing kept back. A trade, an order or a coin is there all the same, and so is what nobody said
    const said = stuck.filter((one) => one.why !== 'other' || exact(one.amount) !== ZERO);
    return { ...place, value: str(whole), mayLeave: str(may), stuck: said };
  });
  return {
    places: written,
    holdings: holdings.map((one) => (one.value === null ? one : { ...one, cents: str(says.get(one) ?? cents(exact(one.value))) })),
  };
}

const done = new WeakMap<object, Written>();
/** Shared out once for each time it was read, so that every screen has the very same figures. */
export function written(have: Written): Written {
  const was = done.get(have);
  if (was) return was;
  const now = writtenOf(have);
  done.set(have, now);
  return now;
}

/**
 * What stands behind each trade in those cents, by market. Only where all of its margin stands there: once an account has lost so much that its
 * dollars no longer cover every margin, a part is what is left for that trade, and nobody may read it as the margin.
 */
export function behindOf(have: Have, trades: readonly Kept[]): Readonly<Record<string, Dec>> {
  const partsIn = ({ places }: Written) =>
    places.find((one) => one.where === 'trading')?.stuck.find((one) => one.why === 'positions')?.parts ?? [];
  const whole = new Map(partsIn(have).map((one) => [one.id, one.amount]));
  const says = new Map(partsIn(written(have)).map((one) => [one.id, one.amount]));
  return Object.fromEntries(
    trades.flatMap(({ id, market, amount }) => {
      const [is, cents] = [whole.get(id), says.get(id)];
      return is !== undefined && cents !== undefined && dec(is) === dec(amount) ? [[market, cents]] : [];
    }),
  );
}
