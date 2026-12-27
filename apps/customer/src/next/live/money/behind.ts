/**
 * Whether what lies in a place and the list of what moved in it don't agree yet. The two are read at different times, so for some seconds one knows of a
 * move before the other. In between, $5 that was sent is missing from what they have and is on no list, so a past that is worked out backwards says
 * that they never had it: "It began with $9,996.46" where it was $10,001.54. The list can also be the first to tell, and then they had it twice.
 */
import { add, compare, sub, times, ZERO, type Scaled } from '../../../data/decimal';
import type { Time } from '../../plug';
import { byPrices } from './past';

/** After this long both were read again more than once. What still doesn't agree then is news of the past, and counts, if a list could tell of it at all. */
export const WAIT_MS = 60_000;
/** Every list was read again by now, if it is read at all (`MOVES_MS`). What was known before a change is no news any more. */
export const SOON_MS = 30_000;
/** A page that opens asks for everything at once, and on a slow line an answer takes some seconds: so far apart two first answers are of one moment. */
export const AT_ONCE_MS = 5_000;
/** So long after a list told of a move, what lies there was read again some times. */
const READ_AGAIN_MS = 10_000;

interface Coin {
  readonly asset: string;
  readonly amount: Scaled;
  /** What one of it is worth. Null: not known. */
  readonly each: Scaled | null;
}
type Amounts = ReadonlyMap<string, Scaled>;
const NOTHING: Amounts = new Map();

const totals = (rows: readonly { readonly asset: string; readonly amount: Scaled }[]): Amounts => {
  const all = new Map<string, Scaled>();
  for (const { asset, amount } of rows) all.set(asset, add(all.get(asset) ?? ZERO, amount));
  return all;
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
 * Remembers for one person at a time, and only while the page is open. `whose`: the person, and which lists answer for them. `lies`: what lies in the
 * place, or is on its way into it. `listed`: every amount that a list says went into it or out of it, null while a list is still being read. `little`:
 * less than this, in dollars, isn't waited for: the network's own fee, which not every list tells.
 *
 * `readAt`: when the lists were read. With it no wait ends by itself: what lies there and no list explains counts only once the lists were read after it
 * came, also on the first look. Without it nobody says so, and the first look is believed.
 *
 * Even then a list can miss for one read what lies there already: the exchange may write it down later than it pays it out. So a past can come out wrong
 * until the next read. When a list then tells of the coin to the last one, there is nothing left to wait for, and that past goes at once.
 */
export function createBehind(
  little: Scaled,
): (whose: string, lies: readonly Coin[], listed: readonly Omit<Coin, 'each'>[] | null, readAt?: Time) => boolean {
  let person: string | null = null;
  /** What lay there before any list begins, as it came out lately. No move changes that, so while it comes out new, one of the two is behind. */
  let before: { readonly rest: Amounts; at: number }[] = [];
  let since: number | null = null;
  let [lay, told] = [createSince(), createSince()];
  const prices = new Map<string, Scaled>();

  const isSame = (a: Amounts, b: Amounts): boolean =>
    assetsOf(a, b).every((asset) => {
      const by = sub(a.get(asset) ?? ZERO, b.get(asset) ?? ZERO);
      if (by === ZERO) return true;
      const each = prices.get(asset);
      return each !== undefined && compare(times(by < ZERO ? -by : by, each), little) < 0;
    });

  return (whose, lies, listed, readAt) => {
    const now = Date.now();
    if (person !== whose) {
      [person, before, since] = [whose, [], null];
      [lay, told] = [createSince(), createSince()];
      prices.clear();
    }
    for (const { asset, each } of lies) if (each !== null) prices.set(asset, each);
    const [here, moved] = [totals(lies), listed && totals(listed)];
    const layAt = lay(here, now);
    if (moved === null) return true;
    const toldAt = told(moved, now);
    const rest = new Map(here);
    for (const [asset, amount] of moved) rest.set(asset, sub(rest.get(asset) ?? ZERO, amount));

    const known = before.find((one) => isSame(one.rest, rest));
    const first = before.length === 0;
    /** All that is new since then is that a list tells of coins that lay there already. */
    const explained = ({ rest: was }: { readonly rest: Amounts }) =>
      toldAt > layAt &&
      isSame(new Map([...rest].map(([asset, amount]) => [asset, amount === ZERO ? (was.get(asset) ?? ZERO) : amount])), was);
    if (!known && !(first && (readAt === undefined || isSame(rest, NOTHING))) && !before.some(explained)) {
      since ??= now;
      const waits =
        readAt === undefined
          ? now - since < WAIT_MS
          : readAt < layAt - (first ? AT_ONCE_MS : 0) || (!first && now - toldAt < READ_AGAIN_MS);
      if (waits) return true;
    }
    since = null;
    before = [{ rest, at: now }, ...before.filter((one) => one !== known && now - one.at < WAIT_MS)];
    return false;
  };
}

/**
 * Since when an answer beside the account has to be of now, for what lies in the account changed by more than a trade or a price can change it: money came or
 * went, and the other answer can't know. `$1,500` was $1,000 of their own and $500 borrowed a moment ago, beside a list of loans that was still empty.
 *
 * Remembers for one person at a time. `lies`: what lies in the account. `open`: what the open trades come to, whose result can be in its dollars. `named`:
 * how many such moves a list tells of, null while it isn't read. `first`: nothing changed yet, and `since` is when somebody first looked.
 */
export function createSteps(): (
  whose: string,
  lies: readonly Coin[],
  open: Scaled,
  named: number | null,
) => { readonly since: Time; readonly first: boolean } {
  let person: string | null = null;
  let last: { readonly here: Amounts; readonly open: Scaled; readonly named: number | null } | null = null;
  let is = { since: 0, first: true };
  return (whose, lies, open, named) => {
    if (person !== whose) [person, last, is] = [whose, null, { since: Date.now(), first: true }];
    const [here, each] = [totals(lies), new Map(lies.map((one) => [one.asset, one.each]))];
    if (last) {
      let [came, went, blind] = [ZERO, ZERO, false];
      for (const asset of assetsOf(last.here, here)) {
        const [by, price] = [sub(here.get(asset) ?? ZERO, last.here.get(asset) ?? ZERO), each.get(asset) ?? null];
        if (by === ZERO) continue;
        if (price === null) blind = true;
        else if (by > ZERO) came = add(came, times(by, price));
        else went = add(went, times(-by, price));
      }
      // one coin for another is a trade: its fee and the way of the price come out of what it was worth
      const [traded, rest] = compare(came, went) < 0 ? [came, sub(went, came)] : [went, sub(came, went)];
      const most = byPrices(add(compare(open, last.open) < 0 ? last.open : open, traded));
      if (blind || compare(rest, most) > 0 || (named !== null && last.named !== null && named > last.named))
        is = { since: Date.now(), first: false };
    }
    last = { here, open, named: named ?? last?.named ?? null };
    return is;
  };
}
