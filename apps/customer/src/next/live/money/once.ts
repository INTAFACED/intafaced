/**
 * Money on its way between two of the person's own places, counted once. Trading is read every two seconds, the wallet every ten, and the lists that
 * say "on its way" every fifteen. So the money often lies in its new place already, or still in its old one, while its list says that it is between
 * them. What a place shows comes first: the money has left when its old place falls by it, and it is there when its new place rises by it.
 * Only while a list says that it flies does it count without that, once its old place was surely read again.
 */
import { add, compare, dec, sub, times, ZERO, type Scaled } from '../../../data/decimal';
import type { Dec } from '../../plug';
import type { Where } from '../../plug/money';
import { has, type Answer } from '../store';
import type { Between } from './have';

export interface Way extends Between {
  readonly from: Where;
  /** What its old place loses. What arrives (`amount`) can be less, by the fee. */
  readonly takes: Dec;
  /** Its list says that it is there. */
  readonly there?: true;
  /** No list tells it yet: this browser sent it. */
  readonly unsaid?: true;
}
/** What lies in one place now. The wallet is one for each network, because one can be silent while the other answers. */
export interface Lying {
  readonly id: string;
  readonly where: Where;
  /** Null: it didn't answer, and what it said before proves nothing now. */
  readonly coins: readonly { readonly asset: string; readonly amount: Dec }[] | null;
  readonly unread?: readonly string[];
}

/** After this long a place was surely read again. */
const AGAIN_MS: Readonly<Record<Where, number>> = { trading: 5_000, wallet: 13_000, spending: 13_000 };
/** The lists are read at least this often, so money can have moved this long before its list was seen to say so. */
const LIST_MS = 20_000;
const KEEP_MS = 60 * 60_000;

interface Step {
  readonly where: Where;
  readonly asset: string;
  readonly up: boolean;
  readonly at: number;
  /** As much of it as no move has explained yet. */
  rest: Scaled;
}
interface Known {
  way: Way;
  readonly first: number;
  /** When its list first said that it is on its way. */
  toldAt: number | null;
  left: boolean;
  landed: boolean;
  thereAt: number | null;
}

const FIFTY = dec('50')!;
/** Trades change the dollars in the trading account all the time, so there only the amount itself proves a move. */
const isBy = (where: Where, step: Scaled, amount: Scaled): boolean => {
  if (where !== 'trading') return compare(add(step, step), amount) >= 0;
  const off = compare(step, amount) < 0 ? sub(amount, step) : sub(step, amount);
  return compare(times(off, FIFTY), amount) <= 0;
};

/** Remembers for one person at a time, and only while the page is open. */
export function createOnce(): (whose: string, places: readonly Lying[], ways: Answer<readonly Way[]>) => Answer<readonly Between[]> {
  let person: string | null = null;
  let lay = new Map<string, Map<string, Scaled>>();
  let steps: Step[] = [];
  let known: Map<string, Known> | null = null;

  function look(places: readonly Lying[], now: number): void {
    for (const { id, where, coins, unread = [] } of places) {
      if (coins === null) continue;
      const [was, is] = [lay.get(id), new Map<string, Scaled>()];
      for (const { asset, amount } of coins) is.set(asset, add(is.get(asset) ?? ZERO, dec(amount) ?? ZERO));
      for (const asset of unread) if (!is.has(asset) && was?.has(asset)) is.set(asset, was.get(asset)!);
      lay.set(id, is);
      if (!was) continue;
      for (const asset of new Set([...was.keys(), ...is.keys()])) {
        const by = sub(is.get(asset) ?? ZERO, was.get(asset) ?? ZERO);
        if (by !== ZERO) steps.push({ where, asset, up: by > ZERO, at: now, rest: by > ZERO ? by : -by });
      }
    }
    steps = steps.filter((one) => now - one.at < KEEP_MS);
  }
  /** Whether a place changed by this move. What explains one move explains no other. */
  function moved(one: Known, where: Where, up: boolean, amount: Scaled): boolean {
    const step = steps.find(
      (each) =>
        each.where === where &&
        each.asset === one.way.asset &&
        each.up === up &&
        each.at >= one.first - LIST_MS &&
        each.rest > ZERO &&
        isBy(where, each.rest, amount),
    );
    if (!step) return false;
    step.rest = compare(step.rest, amount) > 0 ? sub(step.rest, amount) : ZERO;
    return true;
  }

  return (whose, places, ways) => {
    const now = Date.now();
    if (person !== whose) [person, lay, steps, known] = [whose, new Map(), [], null];
    look(places, now);
    if (!has(ways)) return ways;
    const opened = known === null;
    const before = known ?? new Map<string, Known>();
    known = new Map();
    for (const way of ways.value) {
      const had = before.get(way.id);
      // what had arrived before anybody looked lies in its place
      if (!had && way.there && opened) continue;
      const one = had ?? { way, first: now, toldAt: null, left: opened && !way.unsaid, landed: false, thereAt: null };
      known.set(way.id, one);
      one.way = way;
      if (!way.there && !way.unsaid) one.toldAt ??= now;
      one.thereAt = way.there ? (one.thereAt ?? now) : null;
    }
    const counted = [...known.values()].filter((one) => {
      const { from, to, takes, amount } = one.way;
      const answers = places.some((place) => place.where === from && place.coins !== null);
      const over = one.thereAt !== null && now - one.thereAt >= AGAIN_MS[to];
      one.left ||= !over && moved(one, from, false, dec(takes) ?? ZERO);
      one.left ||= answers && one.toldAt !== null && now - one.toldAt >= AGAIN_MS[from];
      // the exchange can also put it back, before its list says that it didn't go
      const back = () => from === 'trading' && moved(one, from, true, dec(takes) ?? ZERO);
      one.landed ||= one.left && (moved(one, to, true, dec(amount) ?? ZERO) || back());
      return one.left && !one.landed && !over;
    });
    return { ...ways, value: counted.map(({ way: { id, to, asset, amount } }) => ({ id, to, asset, amount })) };
  };
}
