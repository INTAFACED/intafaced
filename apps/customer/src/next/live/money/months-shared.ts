// A chart needs the prices and amounts that were kept, even before anyone asks for a statement.
import type { KeptMonths } from '@intafaced/contracts/trade-kept-months-procedures';
import { dec, sub, type Scaled } from '../../../data/decimal';
import type { Time } from '../../plug';
import { perObject } from '../store';
import type { Made } from './past';

/** Said while the bank can't tell what lay in Spending: then it stays a place outside. */
export const WITHOUT_SPENDING = 'Spending isn’t in here. What you moved there is still yours, though it counts as gone out on this page.';

/** What the figures of the moments that are kept were counted with. */
export interface Pins {
  /** What trading had made until then, on the exchange's own scale. */
  readonly made: ReadonlyMap<Time, Scaled>;
  readonly price: (asset: string, at: Time) => Scaled | null;
  /** When the last of them is, and which coins that no list saw come counted in it, each with its price. Null: none is kept. */
  readonly last: { readonly at: Time; readonly unseen: ReadonlyMap<string, { readonly amount: Scaled; readonly price: Scaled }> } | null;
}
export const NO_PINS: Pins = { made: new Map(), price: () => null, last: null };
export const pinsOf = perObject(({ opening, months }: KeptMonths): Pins => {
  const [made, prices] = [new Map<Time, Scaled>(), new Map<string, Scaled>()];
  for (const one of [...(opening ? [{ ...opening, to: opening.at }] : []), ...months]) {
    const at = Date.parse(one.to);
    made.set(at, dec(one.made)!);
    for (const { asset, price } of one.prices) prices.set(`${at} ${asset}`, dec(price)!);
  }
  const end = months.at(-1) ?? opening;
  const last = end && {
    at: Date.parse('to' in end ? end.to : end.at),
    unseen: new Map((end.unseen ?? []).map(({ asset, amount, price }) => [asset, { amount: dec(amount)!, price: dec(price)! }])),
  };
  return { made, price: (asset, at) => prices.get(`${at} ${asset}`) ?? null, last };
});
/** The moments that months begin and end with are there for good, also when the exchange's own record has none near them any more. */
export const pinnedIn = (made: readonly Made[], { made: pinned }: Pins, end: Scaled): readonly Made[] =>
  pinned.size === 0
    ? made
    : [...made.filter((one) => !pinned.has(one.at)), ...[...pinned].map(([at, was]) => ({ at, until: sub(end, was) }))].sort(
        (a, b) => a.at - b.at,
      );
