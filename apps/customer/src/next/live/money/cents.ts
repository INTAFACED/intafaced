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
const exact = (of: Dec | null | undefined): Scaled => dec(of) ?? ZERO;

/**
 * Each part to its nearest cent, and what they then miss of the whole goes, a cent at a time, where the rounding was closest. Never to a part that
 * is nothing, and none is taken from one that is written as nothing.
 */
export function shared(parts: readonly Part[], whole: Scaled): Scaled[] {
  const out = parts.map(({ of }) => cents(of));
  for (let left = sub(whole, sumOf(out)); left !== ZERO;) {
    const step = left > ZERO ? CENT : -CENT;
    let best: { at: number; last: number; off: Scaled } | null = null;
    for (const [at, { of, last }] of parts.entries()) {
      const next = add(out[at]!, step);
      if (of === ZERO || (of > ZERO ? next < ZERO : next > ZERO)) continue;
      const off = step > ZERO ? sub(of, out[at]!) : sub(out[at]!, of);
      if (best === null || last < best.last || (last === best.last && off > best.off)) best = { at, last, off };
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

type Written = Pick<Have, 'holdings' | 'places'> & Partial<Pick<Have, 'loans'>>;
const isPar = (one: Holding): boolean => one.price === '1';

function writtenOf({ holdings, places, loans = [] }: Written): Written {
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
    // the dollars keep their own rounding beside the coins, as on the desk
    const coins = inCoins
      ? shared(
          [
            { of: exact(inCoins.amount), last: 0 },
            { of: sub(exact(place.value), exact(inCoins.amount)), last: 1 },
          ],
          whole,
        )[0]!
      : ZERO;
    if (trading)
      tell(
        rows.filter((one) => !isPar(one)),
        coins,
        () => 0,
      );
    else tell(rows, whole, (one) => (isPar(one) ? 1 : 0));

    // ---- what can leave, and what is held and by what. The dollars that can leave trading are in the form too, so they are touched last
    const held = place.stuck.filter((one) => one !== inCoins);
    const [may, ...kept] = shared(
      [
        { of: exact(place.mayLeave), last: trading ? 2 : 0 },
        ...held.map((one) => ({ of: exact(one.amount), last: one.why === 'other' ? 0 : 1 })),
      ],
      sub(whole, coins),
    );
    const stuck = place.stuck.map((one): Stuck => {
      const amount = one === inCoins ? coins : kept[held.indexOf(one)]!;
      if (!one.parts) return { ...one, amount: str(amount) };
      const own = (id: string) => rows.find((row) => !isPar(row) && row.asset === id);
      const each =
        one === inCoins
          ? one.parts.map(({ id }) => says.get(own(id)!) ?? ZERO)
          : shared(
              one.parts.map((part) => ({ of: exact(part.amount), last: 0 })),
              amount,
            );
      return { ...one, amount: str(amount), parts: one.parts.map((part, i) => ({ ...part, amount: str(each[i]!) })) };
    });
    if (trading) {
      // a loan has the cents of its line above, and the dollars at hand the rest
      const lines = new Map(
        stuck.flatMap((one) => (one.why === 'lent' || one.why === 'owed' ? (one.parts ?? []) : [])).map((one) => [one.id, one]),
      );
      const told = loans.map((one) => exact(lines.get(`${exact(one.amount) < ZERO ? 'owed' : 'lent'}-${one.asset}`)?.amount));
      loans.forEach((one, i) => void says.set(one, told[i]!));
      tell(rows.filter(isPar), sub(sub(whole, coins), sumOf(told)), () => 0);
    }
    return { ...place, value: str(whole), mayLeave: str(may!), stuck };
  });
  const said = (one: Holding): Holding => (one.value === null ? one : { ...one, cents: str(says.get(one) ?? cents(exact(one.value))) });
  return {
    places: written,
    holdings: holdings.map(said),
    loans: loans.map(said),
  };
}

const done = new WeakMap<object, Written>();
/** What is there with its loans in it, coin by coin: the rows that come to everything. */
export function withLoans({ holdings, loans = [] }: Written): readonly Holding[] {
  const rows = [...holdings];
  for (const one of loans) {
    const at = rows.findIndex((row) => row.where === one.where && row.asset === one.asset && !row.onItsWay && !row.aside);
    const loan = { amount: one.amount, value: one.value, ...(one.cents === undefined ? {} : { cents: one.cents }) };
    const row = rows[at];
    if (!row) rows.push({ ...one, loan });
    else {
      const both = (a: Dec | null | undefined, b: Dec | null | undefined) => (a == null || b == null ? null : str(add(exact(a), exact(b))));
      const was = row.loan ?? { amount: '0', value: '0', cents: '0' };
      const [inCents, ofLoans] = [both(row.cents, one.cents), both(was.cents, one.cents)];
      rows[at] = {
        ...row,
        amount: both(row.amount, one.amount)!,
        value: both(row.value, one.value),
        ...(inCents === null ? {} : { cents: inCents }),
        loan: {
          amount: both(was.amount, one.amount)!,
          value: both(was.value, one.value),
          ...(ofLoans === null ? {} : { cents: ofLoans }),
        },
      };
    }
  }
  return rows;
}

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
