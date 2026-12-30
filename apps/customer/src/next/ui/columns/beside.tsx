/**
 * What is theirs and not in the total. While a copied account stands, the total is that account's alone. And what somebody gave to an idea that trades
 * by itself lies in an account of its own. This says how much that is, so that nobody looks for it.
 */
import type { JSX } from 'react';
import { add, isZero, round } from '../../base/dec.ts';
import { NOT_YET } from '../../base/known.ts';
import { inCents } from '../../base/total.ts';
import { useLive, usePart } from '../../base/use-live.ts';
import type { Dec, Holding, Plug } from '../../plug.ts';
import { cash, usePlug } from './kit.tsx';
import { known } from './trail.ts';

const NAME: Record<Holding['where'], string> = {
  wallet: 'wallet',
  trading: 'money on its way',
  spending: 'spending money',
  protected: 'protected money',
};
/** Null: nothing of theirs lies beside a copy, or none stands. Without a price for all of it there is no figure. */
export function besideOf(all: readonly Holding[]): string | null {
  const own = all.filter((h) => h.aside && !isZero(h.amount));
  if (!own.length) return null;
  const names = [...new Set(own.map((h) => NAME[h.onItsWay ? 'trading' : h.where]))],
    worth = own.every((h) => h.value) ? own.map((h) => inCents(h)!).reduce<Dec>((a, b) => add(a, b), '0') : null,
    what = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]!;
  return `Your own ${what}${worth ? `, ${cash(worth)},` : ''} ${names.length > 1 ? 'aren’t' : 'isn’t'} counted here`;
}
/** Null: no idea of theirs has any money. */
export function ideasOf(money: { readonly worth: Dec | null; readonly trades: boolean } | null): string | null {
  if (!money) return null;
  if (money.worth === null) return 'What your ideas trade with can’t be read right now, and isn’t counted here';
  const worth = round(money.worth, 2, 'floor');
  if (isZero(worth)) return null;
  return money.trades
    ? `Not counted here: ${cash(worth)} with ideas that trade by themselves`
    : `Not counted here: ${cash(worth)} from ideas that are over. Bring it back in Test an idea`;
}
const UNHEARD = 'Whether ideas of yours hold money can’t be read right now, so none of it is counted here';
/** Not `seen`: what lay there at the last visit is no news, and this line can wait for the answer. */
export function useBeside(plug: Plug): string | null {
  const copied = known(usePart(plug.holdings, (h) => besideOf(h))),
    money = useLive(plug.alone?.money ?? NOT_YET),
    // Without any answer nobody can say that an idea has nothing, so the total beside it says what may be missing.
    ideas = money.is === 'unknown' ? UNHEARD : ideasOf(known(money));
  return copied && ideas ? `${copied}. ${ideas}` : (copied ?? ideas);
}
export function Beside({ press }: { press?: () => void }): JSX.Element | null {
  const words = useBeside(usePlug());
  if (!words) return null;
  return press ? (
    <button type="button" className="beside" onClick={press}>
      {words}
    </button>
  ) : (
    <p className="beside">{words}</p>
  );
}
