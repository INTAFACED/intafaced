/**
 * What a person has as it is written: in whole cents, shared out once from the top down, so that everywhere the parts come to the sum above them
 * and one thing has one amount in every room. Rounded each for itself, three parts of $10,039.68 come to $10,039.69.
 *
 * The figures themselves stay exact in `have`, and so does `Holding.value`. No amount of money is made here, and none is sent by it.
 */
import { add, dec, str, sub, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import { centsDown, centsNear, centsUp, sharedCents, type Part } from '../../base/cents.ts';
import type { Dec, Holding } from '../../plug';
import type { Place, Stuck } from '../../plug/money';
import type { Have, Kept } from './have';

const exact = (of: Dec | null | undefined): Scaled => dec(of) ?? ZERO;

/** The open profit of each trade in the cents that come to the open profit of all of them, which the account writes above. `of`: that profit in dollars. */
export function tradesInCents<T extends { readonly profit: Dec }>(
  rows: readonly T[],
  of: (row: T) => Dec = ({ profit }) => profit,
): (T & { cents: Dec })[] {
  const parts = rows.map((row) => ({ of: exact(of(row)), last: 0 }));
  const says = sharedCents(parts, centsNear(sumOf(parts.map((one) => one.of))));
  return rows.map((row, i) => ({ ...row, cents: str(says[i]!) }));
}

type Written = Pick<Have, 'holdings' | 'places'>;
const isPar = (one: Holding): boolean => one.price === '1';

function writtenOf({ holdings, places }: Written): Written {
  const says = new Map<Holding, Scaled>();
  const tell = (rows: readonly Holding[], whole: Scaled, last: (one: Holding) => number) =>
    sharedCents(
      rows.map((one) => ({ of: exact(one.value), last: last(one) })),
      whole,
    ).forEach((amount, i) => void says.set(rows[i]!, amount));
  const lying = (where: Place['where']) => holdings.filter((one) => one.where === where && !one.onItsWay && one.value !== null);

  // ---- the places and what is on its way between them come to the total. A transfer reads as its own line and its receipt do, so a place takes the cent,
  // and trading only after the others: the desk shows it alone. Where no place can take it, all of it is under way, and a transfer does
  const [counted, ways] = [places.filter((one) => !one.aside), holdings.filter((one) => one.onItsWay && !one.aside && one.value !== null)];
  const lie: Part[] = counted.map(({ where, value }) => ({
    of: exact(value),
    last: where === 'trading' ? 2 : lying(where).some((one) => !isPar(one)) ? 0 : 1,
  }));
  const go: Part[] = ways.map((one) => ({ of: exact(one.value), last: 0 }));
  const total = centsNear(sumOf([...lie, ...go].map((one) => one.of)));
  // Of savings nobody can take out more than the whole cents, so that is what stands here, on their own page and in "You can spend". Another place takes the
  // cent they leave only where it has a part of one itself. Otherwise it is in the sum alone: $100.00 in the wallet never reads as $100.01.
  const savings = counted.map(({ where, value }) => (where === 'savings' ? centsDown(exact(value)) : null));
  const others = lie.map((one, i) => (savings[i] === null ? one : { ...one, of: ZERO }));
  const saved = savings.some((one) => one !== null);
  const upTo = (parts: readonly Part[], rest: Scaled): Scaled => {
    const room = sumOf(parts.map(({ of }) => centsUp(of)));
    return saved && rest > room ? room : rest;
  };
  const rest = sub(sub(total, sumOf(go.map((one) => centsNear(one.of)))), sumOf(savings.map((one) => one ?? ZERO)));
  const top = sharedCents(others, upTo(others, rest)).map((one, i) => savings[i] ?? one);
  const under = sharedCents(go, upTo(go, sub(total, sumOf(top))));
  ways.forEach((one, i) => void says.set(one, under[i]!));

  const written = places.map((place): Place => {
    const at = counted.indexOf(place);
    const whole = at >= 0 ? top[at]! : place.where === 'savings' ? centsDown(exact(place.value)) : centsNear(exact(place.value));
    const rows = lying(place.where);
    const trading = place.where === 'trading';
    const inCoins = trading ? place.stuck.find((one) => one.why === 'coins') : undefined;
    // the dollars keep their own rounding beside the coins, as on the desk: the coins are the rest of it there too, and never below zero
    const rest = inCoins ? sub(whole, centsNear(sub(exact(place.value), exact(inCoins.amount)))) : ZERO;
    const coins = rest > ZERO ? rest : ZERO;
    if (trading) {
      const [par, other] = [rows.filter(isPar), rows.filter((one) => !isPar(one))];
      // a coin that is owed is none of the coins that lie there, and stands below zero in a line of its own
      const owes = other.filter((one) => exact(one.value) < ZERO);
      for (const one of owes) says.set(one, centsNear(exact(one.value)));
      tell(par, sub(sub(whole, coins), sumOf(owes.map((one) => says.get(one)!))), () => 0);
      tell(
        other.filter((one) => !owes.includes(one)),
        coins,
        () => 0,
      );
    } else tell(rows, whole, (one) => (isPar(one) ? 1 : 0));

    // ---- what can leave, rounded down as in the form: a cent that isn't there is never promised. The rest is what is held, and by what
    const held = place.stuck.filter((one) => one !== inCoins);
    const leaves = exact(place.mayLeave);
    const down = leaves > ZERO ? centsDown(leaves) : ZERO;
    const around = sub(whole, coins);
    // beside something that can leave, what reads as $0.00 gets no cent: it would come and go as money that is held
    const takes = held.map((one) => leaves === ZERO || centsNear(exact(one.amount)) !== ZERO);
    // a bill, a payment by card and a loan have an amount that somebody agreed to: another line takes the cent, or none does. What is owed stands below zero,
    // and never reads as less than it is, nor as nothing
    const own = held.map((one) =>
      one.why === 'loan' ? centsDown(exact(one.amount)) : one.why === 'bills' || one.why === 'card' ? centsNear(exact(one.amount)) : null,
    );
    // The exchange's own sentence beside it names what it keeps back, to the nearest cent. So that figure stays, and what stands behind the trades takes the cent.
    const named = place.because?.length ? 2 : 0;
    const others = sharedCents(
      held.map((one, i) => ({
        of: takes[i] && own[i] === null ? exact(one.amount) : ZERO,
        last: centsNear(exact(one.amount)) === ZERO ? 3 : one.why === 'other' ? named : 1,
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
          : sharedCents(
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
    holdings: holdings.map((one) => (one.value === null ? one : { ...one, cents: str(says.get(one) ?? centsNear(exact(one.value))) })),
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
