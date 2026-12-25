/** While a copied account stands, the total is that account's alone. This says that their own money is still there, how much, and where to find it. */
import type { JSX } from 'react';
import { add, isZero } from '../../base/dec.ts';
import { inCents } from '../../base/total.ts';
import { usePart } from '../../base/use-live.ts';
import type { Dec, Holding, Plug } from '../../plug.ts';
import { cash, usePlug } from './kit.tsx';
import { known } from './trail.ts';

const NAME: Record<Holding['where'], string> = { wallet: 'wallet', trading: 'money on its way', spending: 'spending money' };
/** Null: nothing of theirs lies beside a copy, or none stands. Without a price for all of it there is no figure. */
export function besideOf(all: readonly Holding[]): string | null {
  const own = all.filter((h) => h.aside && !isZero(h.amount));
  if (!own.length) return null;
  const names = [...new Set(own.map((h) => NAME[h.onItsWay ? 'trading' : h.where]))],
    worth = own.every((h) => h.value) ? own.map((h) => inCents(h)!).reduce<Dec>((a, b) => add(a, b), '0') : null,
    what = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]!;
  return `Your own ${what}${worth ? `, ${cash(worth)},` : ''} ${names.length > 1 ? 'aren’t' : 'isn’t'} counted here`;
}
/** Not `seen`: what lay there at the last visit is no news, and this line can wait for the answer. */
export function useBeside(plug: Plug): string | null {
  return known(usePart(plug.holdings, (h) => besideOf(h)));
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
