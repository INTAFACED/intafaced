/**
 * Whether what lies in a place and the list of what moved in it don't agree yet. The two are read at different times, so for some seconds one knows of a
 * move before the other. In between, $5 that was sent is missing from what they have and is on no list, so a past that is worked out backwards says
 * that they never had it: "It began with $9,996.46" where it was $10,001.54. The list can also be the first to tell, and then they had it twice.
 */
import { add, compare, sub, times, ZERO, type Scaled } from '../../../data/decimal';
import type { Time } from '../../plug';
import { reached, type Get } from '../store';
import { isDollar } from './past';

/** After this long both were read again more than once. */
const WAIT_MS = 60_000;
/** Every list was read again by now, if it is read at all (`MOVES_MS`). What was known before a change is no news any more. */
const SOON_MS = 30_000;
/** A page that opens asks for everything at once, and on a slow line an answer takes some seconds: so far apart two first answers are of one moment. */
const AT_ONCE_MS = 5_000;
/** So long after a list told of a move, what lies there was read again some times. */
const READ_AGAIN_MS = 10_000;
/** The exchange may be so far behind when it is asked for a balance. Only a move from longer before is in it for certain. */
const LAGS_MS = 3_000;

interface Line {
  readonly asset: string;
  readonly amount: Scaled;
}
interface Coin extends Line {
  /** What one of it is worth. Null: not known. */
  readonly each: Scaled | null;
}
type Amounts = ReadonlyMap<string, Scaled>;
const NOTHING: Amounts = new Map();

const totals = (rows: readonly Line[]): Amounts => {
  const all = new Map<string, Scaled>();
  for (const { asset, amount } of rows) all.set(asset, add(all.get(asset) ?? ZERO, amount));
  return all;
};
const without = <T extends Line>(all: Amounts, listed: readonly T[], which: (one: T) => boolean = () => true): Amounts => {
  const rest = new Map(all);
  for (const [asset, amount] of totals(listed.filter(which))) rest.set(asset, sub(rest.get(asset) ?? ZERO, amount));
  return rest;
};
/** `but`: a difference that doesn't count. */
const isSame = (a: Amounts, b: Amounts, but: (asset: string, by: Scaled) => boolean = () => false): boolean =>
  [...new Set([...a.keys(), ...b.keys()])].every((asset) => {
    const by = sub(a.get(asset) ?? ZERO, b.get(asset) ?? ZERO);
    return by === ZERO || but(asset, by);
  });
/** Keeps the last price that was known of each coin, and says of an amount whether it is worth less than `little`. */
function createSmall(little: Scaled) {
  const prices = new Map<string, Scaled>();
  return (lies: readonly Coin[]) => {
    for (const { asset, each } of lies) if (each !== null) prices.set(asset, each);
    return (asset: string, by: Scaled): boolean =>
      prices.has(asset) && compare(times(by < ZERO ? -by : by, prices.get(asset)!), little) < 0;
  };
}

/** `waits`: the next read tells. `late`: it should have come by now. `over`: a minute went by and none came that can, so nobody knows it. */
export type Wait = false | 'waits' | 'late' | 'over';
/** How long one person has been waiting. */
export function createWait() {
  let began: { readonly whose: string; readonly at: Time } | null = null;
  return (get: Get, whose: string, waits: boolean): Wait => {
    if (!waits) began = null;
    else if (began?.whose !== whose) began = { whose, at: Date.now() };
    if (!began) return false;
    if (get(reached(began.at + WAIT_MS))) return 'over';
    return get(reached(began.at + SOON_MS)) ? 'late' : 'waits';
  };
}

/** One network of the wallet. `block`: the one its coins were read at, where that is one. `to`: the last one that its list says it knows. */
interface Reads {
  readonly on: string;
  readonly block: number | undefined;
  readonly to: number;
  /** The coins that list looks for, null for all, and since when. */
  readonly coins: readonly string[] | null;
  readonly from: Time | null;
}
/** What a list says of one coin. `block` left out: only the place it came from tells of it, and `flies`, that it is still on its way. */
interface Listed extends Line {
  readonly id: string;
  readonly at: Time;
  readonly on?: string | undefined;
  readonly block?: number | undefined;
  readonly flies?: boolean;
}
/** A balance, the block it was read at on each network, and the lines without a block of which it had the money. */
interface Balance {
  readonly here: Amounts;
  readonly at: ReadonlyMap<string | undefined, number>;
  readonly had: ReadonlySet<string>;
}
/**
 * Which of the two is behind: the wallet's coins, or its list, of money that went or that `came`. `wrong`: one of them is, and by now a list says that
 * what was told before that can't have been right. A time: none is, but something moved then that no list tells of.
 */
export type Behind = false | Time | 'wrong' | 'coins' | 'went' | 'came';

/**
 * For the wallet. A network counts its blocks, its coins are read in one of them, and its list says of every payment in which it is. So whether a balance
 * has a payment isn't guessed: two whole numbers say it, whichever of the two was read first, however many payments of one amount there are.
 *
 * What lay there before any list begins is a balance without all that was paid until its block. No payment changes it. So it is worked out from the first
 * balance, and every later one has to come to the same, and is the one to compare with from then on. While one doesn't, one of the two is behind, or the
 * list lacks a payment, also of a block that it says it knows: a node is many machines, and one that is behind may not say so. That is also why a list
 * that lacks what one told before proves nothing. What it still lacks after a minute it never tells, and nobody knows what lay there before that.
 * Until a list has reached the first balance, the first look is believed.
 *
 * Remembers for one person at a time. `lies`: the coins there; those on their way into it `fly`, and lie in no block. `little`: less than this, in
 * dollars, isn't waited for: the network's own fee, which not every list tells.
 */
export function createByBlock(little: Scaled) {
  let person: string | null = null;
  /** The last balance that came to the same, and what lay there before any list begins: as it looked at first, and once a list has reached a balance. */
  let [first, begun, start]: [Balance | null, Amounts | null, Amounts | null] = [null, null, null];
  /** What that balance had, as the lists told it, and by those that began then, what it came to when nobody was behind. */
  let told: { lines: readonly Listed[]; since: string; right: Amounts | null } = { lines: [], since: '', right: null };
  /** Since when they don't come to the same, and when they last didn't for good, with what lay there before that. */
  let [odd, jump]: [Time | null, { readonly at: Time; readonly was: Amounts | null } | null] = [null, null];
  const small = createSmall(little);
  return (
    whose: string,
    lies: readonly (Coin & { readonly flies?: boolean | undefined })[],
    listed: readonly Listed[],
    reads: readonly Reads[],
  ): Behind => {
    if (person !== whose)
      [person, first, begun, start, odd, jump, told] = [whose, null, null, null, null, null, { lines: [], since: '', right: null }];
    // no list looks into the wallet at all
    if (reads.length === 0) return false;
    const [isSmall, rest] = [small(lies), without(totals(lies), listed)];
    const now: Balance = {
      here: totals(lies.filter((one) => !one.flies)),
      at: new Map(reads.flatMap(({ on, block }) => (block === undefined ? [] : [[on, block]]))),
      had: new Set(listed.flatMap(({ id, block, flies }) => (block === undefined && !flies ? [id] : []))),
    };
    const isReached = ({ at }: Balance) => reads.every(({ on, to }) => to >= (at.get(on) ?? Infinity));
    const inside = ({ at, had }: Balance) =>
      listed.filter(({ id, on, block }) => (block === undefined ? had.has(id) : block <= (at.get(on) ?? 0)));
    const [since, from] = [reads.map((one) => one.from).join(), new Map(reads.map((one) => [one.on, one.from ?? 0]))];
    if (since !== told.since) told = { ...told, since, right: null };
    // by then it was said that nobody knows it, and a list that reaches this balance still doesn't explain it
    const isOver = odd !== null && Date.now() - odd > WAIT_MS + READ_AGAIN_MS && isReached(now);
    if (isOver) jump = { at: odd!, was: jump?.was ?? start ?? begun };
    // one of an earlier block checks as much and more, and is all there is once a test network has begun anew
    const earliest = reads.every(({ on }) => first?.at.has(on)) ? first?.at : undefined;
    if (isOver || reads.every(({ on, block = Infinity }) => block < (earliest?.get(on) ?? Infinity))) [first, told.lines] = [now, []];
    if (first) {
      const its = inside(first);
      const ids = new Set(its.map((one) => one.id));
      if (told.lines.every(({ id, on = '', block, at }) => block === undefined || at < (from.get(on) ?? 0) || ids.has(id))) {
        told.lines = its;
        if (isReached(first)) start = without(first.here, its);
      }
    }
    const was = start ?? (begun ??= rest);
    /** Nothing is said of a coin without a price, nor of one that a list doesn't look for. */
    const isNothing = (asset: string, by: Scaled) =>
      isSmall(asset, by) ||
      lies.some((one) => one.asset === asset && one.each === null) ||
      reads.some(({ coins }) => coins && !isDollar(asset) && !coins.includes(asset));
    const fits = isReached(now) && isSame(without(now.here, inside(now)), was, isNothing);
    if (isSame(rest, was, isNothing)) {
      [told.right, odd] = [was, null];
      if (fits) [first, told.lines] = [now, inside(now)];
      // a list told it after all
      if (jump?.was && isSame(jump.was, was, isNothing)) jump = null;
      return jump?.at ?? false;
    }
    odd = fits ? null : (odd ?? Date.now());
    if (told.right && !isSame(told.right, was, isNothing)) return 'wrong';
    if (fits) return 'coins';
    return isSame(rest, was, (asset, by) => by < ZERO || isNothing(asset, by)) ? 'went' : 'came';
  };
}

/** Since when an answer tells the same, on this page's own clock: the exchange's may be another. */
function createSince() {
  let last: { readonly is: Amounts; readonly since: Time } | null = null;
  return (is: Amounts, now: Time): Time => {
    if (!last || !isSame(last.is, is)) last = { is, since: now };
    return last.since;
  };
}
/**
 * For the coins in trading, where no answer says its block: only the times are left to compare. Remembers for one person at a time, and only while the
 * page is open. `whose`: the person, and which lists answer for them. `lies`: what lies there, read at `seenAt`. `listed`: every amount that a list says
 * came or went, and when; null while a list is still being read. `readAt`: when the lists were read. `little`: less than this, in dollars, is no
 * difference.
 *
 * What lies there and no list explains counts only once the lists were read after it came, also on the first look. Even then a list can miss for one read
 * what lies there already: the exchange may write it down later than it pays it out. So a past can come out wrong until the next read.
 *
 * The first look can be wrong itself: the list told of a payment that this balance was too old for, or the balance had one that no list told of yet. The
 * time of the payment says which of the two it was. So nobody waits once both of them tell the same.
 */
export function createBehind(little: Scaled) {
  let person: string | null = null;
  /** What lay there before any list begins, as it came out lately. No move changes that, so while it comes out new, one of the two is behind. */
  let before: { readonly rest: Amounts; at: number }[] = [];
  /** The first balance, or the one that was believed after a wait. What moved until `from` is in it for certain, and what moved after `until` isn't. */
  let start: { readonly here: Amounts; readonly from: Time; readonly until: Time } = { here: NOTHING, from: 0, until: 0 };
  let [lay, told] = [createSince(), createSince()];
  const small = createSmall(little);
  return (
    whose: string,
    lies: readonly Coin[],
    listed: readonly (Line & { readonly at: Time })[] | null,
    readAt: Time,
    seenAt: Time,
  ): boolean => {
    const now = Date.now();
    if (person !== whose) [person, before, lay, told] = [whose, [], createSince(), createSince()];
    const [isSmall, here] = [small(lies), totals(lies)];
    const layAt = lay(here, now);
    if (listed === null) return true;
    const toldAt = told(totals(listed), now);
    const rest = without(here, listed);

    const known = before.find((one) => isSame(one.rest, rest, isSmall));
    const first = before.length === 0;
    const begins = () => ({ here, from: seenAt - LAGS_MS, until: listed.reduce((last, { at }) => Math.max(last, at), seenAt) });
    if (first) start = begins();
    const { here: was, from, until } = start;
    /** That balance without the moves that were in it, as the lists tell them now, comes to the same. In between it had the older ones and not the newer. */
    const agrees = () =>
      [from, ...listed.flatMap(({ at }) => (at > from && at <= until ? [at] : []))]
        .map((last) => without(was, listed, ({ at }) => at <= last))
        .some((then) => isSame(then, rest, isSmall));
    if (!known && !(first ? isSame(rest, NOTHING, isSmall) : agrees())) {
      if (readAt < layAt - (first ? AT_ONCE_MS : 0) || (!first && now - toldAt < READ_AGAIN_MS)) return true;
      start = begins();
    }
    before = [{ rest, at: now }, ...before.filter((one) => one !== known && now - one.at < WAIT_MS)];
    return false;
  };
}
