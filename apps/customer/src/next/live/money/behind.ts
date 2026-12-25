/**
 * Whether the wallet has changed and no list says yet by what. Its coins are read every ten seconds and the list of what moved in it every twenty, some
 * seconds after the network. In between, $5 that was sent is missing from what they have and is on no list, so a past that is worked out backwards
 * says that they never had it: "It began with $9,996.46" where it was $10,001.54.
 */
import { add, compare, sub, times, ZERO, type Scaled } from '../../../data/decimal';

/** After this long the list was read again more than once. What it doesn't explain then, it won't. */
const WAIT_MS = 60_000;

interface Coin {
  readonly asset: string;
  readonly amount: Scaled;
  /** What one of it is worth. Null: not known. */
  readonly each: Scaled | null;
}
type Amounts = ReadonlyMap<string, Scaled>;

const totals = (rows: readonly { readonly asset: string; readonly amount: Scaled }[]): Amounts => {
  const all = new Map<string, Scaled>();
  for (const { asset, amount } of rows) all.set(asset, add(all.get(asset) ?? ZERO, amount));
  return all;
};

/**
 * Remembers for one person at a time, and only while the page is open. `lies`: what lies in the wallet, or is on its way into it. `listed`: every
 * amount that a list says went into it or out of it. `little`: what the network's own fee takes at most, in dollars, which not every list tells.
 */
export function createBehind(little: Scaled): (whose: string, lies: readonly Coin[], listed: readonly Omit<Coin, 'each'>[]) => boolean {
  let person: string | null = null;
  let lay: Amounts = new Map();
  /** What lay there before any list begins, as it came out lately. The list can also be the first to tell, and the wallet comes to it afterwards. */
  let before: { readonly rest: Amounts; at: number }[] = [];
  let since: number | null = null;
  const prices = new Map<string, Scaled>();

  const isSame = (a: Amounts, b: Amounts): boolean =>
    [...new Set([...a.keys(), ...b.keys()])].every((asset) => {
      const by = sub(a.get(asset) ?? ZERO, b.get(asset) ?? ZERO);
      if (by === ZERO) return true;
      const each = prices.get(asset);
      return each !== undefined && compare(times(by < ZERO ? -by : by, each), little) < 0;
    });

  return (whose, lies, listed) => {
    const now = Date.now();
    if (person !== whose) {
      [person, lay, before, since] = [whose, new Map(), [], null];
      prices.clear();
    }
    for (const { asset, each } of lies) if (each !== null) prices.set(asset, each);
    const is = totals(lies);
    const rest = new Map(is);
    for (const [asset, amount] of totals(listed)) rest.set(asset, sub(rest.get(asset) ?? ZERO, amount));

    const changed = before.length > 0 && !isSame(lay, is);
    lay = is;
    const known = before.find((one) => isSame(one.rest, rest));
    if (!known && (changed || since !== null)) {
      since ??= now;
      if (now - since < WAIT_MS) return true;
    }
    since = null;
    before = [{ rest, at: now }, ...before.filter((one) => one !== known && now - one.at < WAIT_MS)];
    return false;
  };
}
