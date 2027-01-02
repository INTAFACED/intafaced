/**
 * Whether what lies in a place and the list of what moved in it don't agree yet. The two are read at different times, so for some seconds one knows of a
 * move before the other. In between, $5 that was sent is missing from what they have and is on no list, so a past that is worked out backwards says
 * that they never had it: "It began with $9,996.46" where it was $10,001.54. The list can also be the first to tell, and then they had it twice.
 */
import { add, compare, sub, times, ZERO, type Scaled } from '../../../data/decimal';
import type { Time } from '../../plug';

/** After this long both were read again more than once. What still doesn't agree then, nobody waits for any more. */
export const WAIT_MS = 60_000;
/** Every list was read again by now, if it is read at all (`MOVES_MS`). What was known before a change is no news any more. */
export const SOON_MS = 30_000;
/** A page that opens asks for everything at once, and on a slow line an answer takes some seconds: so far apart two first answers are of one moment. */
const AT_ONCE_MS = 5_000;
/** So long after a list told of a move, what lies there was read again some times. */
const READ_AGAIN_MS = 10_000;
/** Whoever is asked for a balance may be so far behind the network. Only a move from longer before is in it for certain. */
const LAGS_MS = 3_000;

interface Coin {
  readonly asset: string;
  readonly amount: Scaled;
  /** What one of it is worth. Null: not known. */
  readonly each: Scaled | null;
}
/** An amount that a list says went into the place or out of it, when, and on which network. */
type Line = Omit<Coin, 'each'> & { readonly at: Time; readonly on?: string | undefined };
type Amounts = ReadonlyMap<string, Scaled>;
const NOTHING: Amounts = new Map();

const totals = (rows: readonly { readonly asset: string; readonly amount: Scaled }[]): Amounts => {
  const all = new Map<string, Scaled>();
  for (const { asset, amount } of rows) all.set(asset, add(all.get(asset) ?? ZERO, amount));
  return all;
};
const without = (all: Amounts, some: Amounts): Amounts => {
  const rest = new Map(all);
  for (const [asset, amount] of some) rest.set(asset, sub(rest.get(asset) ?? ZERO, amount));
  return rest;
};
const assetsOf = (a: Amounts, b: Amounts) => [...new Set([...a.keys(), ...b.keys()])];
/** Since when an answer tells the same, on this page's own clock: the exchange's may be another. */
function createSince() {
  let last: { readonly is: Amounts; readonly since: Time } | null = null;
  return (is: Amounts, now: Time): Time => {
    const was = last?.is;
    if (!last || !was || assetsOf(was, is).some((asset) => (was.get(asset) ?? ZERO) !== (is.get(asset) ?? ZERO))) last = { is, since: now };
    return last.since;
  };
}

/**
 * Remembers for one person at a time, and only while the page is open. `whose`: the person, and on the lines below which lists and networks answer for
 * them. `lies`: what lies in the place, or is on its way into it, read at `seenAt`, and a network that `seenOn` has at the time given there. `listed`:
 * every amount that a list says went into it or out of it, null while a list is still being read. `little`: less than this, in dollars, isn't waited for:
 * the network's own fee, which not every list tells.
 *
 * `readAt`: when the lists were read. With it no wait ends by itself: what lies there and no list explains counts only once the lists were read after it
 * came, also on the first look. Without it nobody says so, and the first look is believed.
 *
 * Even then a list can miss for one read what lies there already: the exchange may write it down later than it pays it out. So a past can come out wrong
 * until the next read. When a list then tells of the coin to the last one, there is nothing left to wait for, and that past goes at once.
 *
 * The first look can be wrong itself: the list told of a payment that this balance was too old for, or the balance had one that no list told of yet. The
 * time of the payment says which of the two it was. So nobody waits once both of them tell the same.
 *
 * What moved after the place was read can't be in what lies there, however long ago that was: while the place can't be read, no minute is enough. `isOld`:
 * the place, or whoever tells what is on its way there, doesn't answer now, and what lies there is what it said last. Then such a move is waited for on
 * the first look too. So it is when one more list or network answers for somebody who is here already: they begin anew, but not at a moment when
 * everything was asked at once.
 *
 * True: they don't agree yet. A time: a minute went by, and something moved until then that the list still doesn't show. So what lay there before isn't
 * known, and everything since is. What lay there before any list begins never changes, so a list that is whole brings the same figure back, and with it
 * the whole past. With `readAt` nobody is told a time: then the lists themselves say when they were read.
 */
export function createBehind(
  little: Scaled,
): (
  whose: string,
  lies: readonly Coin[],
  listed: readonly Line[] | null,
  readAt?: Time,
  seenAt?: Time,
  isOld?: boolean,
  seenOn?: ReadonlyMap<string, Time>,
) => boolean | Time {
  let person: string | null = null;
  let isLater = false;
  /** What lay there before any list begins, as it came out lately. No move changes that, so while it comes out new, one of the two is behind. */
  let before: { readonly rest: Amounts; at: number }[] = [];
  /** The first balance, or the one that was believed after a wait. What moved until `from` is in it for certain, and what moved after `until` isn't. */
  let start: { readonly here: Amounts; readonly from: Time; readonly until: Time } | null = null;
  let since: number | null = null;
  /** Until when something moved that no list shows, since when they didn't agree, and what had lain there before any list begins. Null: not comparable any more. */
  let hole: { readonly at: Time; readonly since: Time; readonly was: Amounts | null } | null = null;
  let [lay, told] = [createSince(), createSince()];
  const prices = new Map<string, Scaled>();

  const isSame = (a: Amounts, b: Amounts): boolean =>
    assetsOf(a, b).every((asset) => {
      const by = sub(a.get(asset) ?? ZERO, b.get(asset) ?? ZERO);
      if (by === ZERO) return true;
      const each = prices.get(asset);
      return each !== undefined && compare(times(by < ZERO ? -by : by, each), little) < 0;
    });
  /** The same for a coin with a price. Nothing is said of one without: many a list tells of coins that nobody looks for in the wallet. */
  const isSamePriced = (a: Amounts, b: Amounts): boolean => {
    const priced = (all: Amounts) => new Map([...all].filter(([asset]) => prices.has(asset)));
    return isSame(priced(a), priced(b));
  };

  return (whose, lies, listed, readAt, seenAt = Date.now(), isOld = false, seenOn) => {
    const now = Date.now();
    if (person !== whose) {
      isLater = person?.split('\n')[0] === whose.split('\n')[0];
      hole = isLater && hole ? { ...hole, was: null } : null;
      [person, before, since, start] = [whose, [], null, null];
      [lay, told] = [createSince(), createSince()];
      prices.clear();
    }
    for (const { asset, each } of lies) if (each !== null) prices.set(asset, each);
    const [here, moved] = [totals(lies), listed && totals(listed)];
    const layAt = lay(here, now);
    if (listed === null || moved === null) return true;
    const toldAt = told(moved, now);
    const rest = without(here, moved);

    const known = before.find((one) => isSame(one.rest, rest));
    const first = before.length === 0;
    const isMissed = readAt === undefined && listed.some(({ at, on = '' }) => at > (seenOn?.get(on) ?? seenAt) - LAGS_MS);
    if (first && (isOld || isLater) && isMissed) return true;
    const begins = () => ({ here, from: seenAt - LAGS_MS, until: listed.reduce((last, { at }) => Math.max(last, at), seenAt) });
    if (first) start = begins();
    /** That balance without the moves that were in it, as the lists tell them now, comes to the same. In between it had the older ones and not the newer. */
    const agrees = ({ here: was, from, until }: NonNullable<typeof start>) =>
      [from, ...listed.flatMap(({ at }) => (at > from && at <= until ? [at] : []))].some((last) =>
        isSame(without(was, totals(listed.filter(({ at }) => at <= last))), rest),
      );
    /** All that is new since then is that a list tells of coins that lay there already. */
    const explained = ({ rest: was }: { readonly rest: Amounts }) =>
      toldAt > layAt &&
      isSame(new Map([...rest].map(([asset, amount]) => [asset, amount === ZERO ? (was.get(asset) ?? ZERO) : amount])), was);
    const believed = () => (first ? readAt === undefined || isSame(rest, NOTHING) : start !== null && agrees(start));
    // the one that was behind has to have told something since then: two moves that no list shows can also cancel each other out
    const isWhole = !!hole?.was && toldAt >= hole.since && isSamePriced(hole.was, rest);
    if (isWhole) hole = null;
    if (!known && !isWhole && !believed() && !before.some(explained)) {
      since ??= now;
      const waits =
        readAt === undefined
          ? isOld || isMissed || now - since < WAIT_MS
          : readAt < layAt - (first ? AT_ONCE_MS : 0) || (!first && now - toldAt < READ_AGAIN_MS);
      if (waits) return true;
      const was = before[0]?.rest;
      if (readAt === undefined && was && !isSamePriced(was, rest)) hole = { at: Math.max(layAt, since), since, was: hole ? hole.was : was };
      start = begins();
    }
    since = null;
    before = [{ rest, at: now }, ...before.filter((one) => one !== known && now - one.at < WAIT_MS)];
    return hole?.at ?? false;
  };
}
