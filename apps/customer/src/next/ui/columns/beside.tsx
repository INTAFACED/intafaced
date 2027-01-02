/**
 * What is theirs and not in the total: while a copied account stands, the total is that account's alone. This says how much that is, so that nobody
 * looks for it.
 */
import type { JSX } from 'react';
import { add, isZero } from '../../base/dec.ts';
import { elsewhereSays } from '../../base/elsewhere.ts';
import { inCents } from '../../base/total.ts';
import { usePart } from '../../base/use-live.ts';
import type { Dec, Holding, Live, Plug } from '../../plug.ts';
import type { Elsewhere } from '../../plug/money.ts';
import { usePlug } from './kit.tsx';
import { cash } from './figure.ts';
import { known } from './trail.ts';

const NAME: Record<Holding['where'], string> = {
  wallet: 'wallet',
  trading: 'money on its way',
  spending: 'spending money',
  savings: 'savings',
  protected: 'protected money',
  ideas: 'ideas and copies',
  orders: 'wallet for orders',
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
const NONE: Live<readonly Elsewhere[]> = { read: () => ({ is: 'loading' }), watch: () => () => undefined };
/** Beside a copy their own money, and else what lies in a wallet of theirs that isn't open. */
export function useBeside(plug: Plug): string | null {
  const own = known(usePart(plug.holdings, (h) => besideOf(h))),
    others = known(usePart(plug.money?.elsewhere ?? NONE, (all) => all.map((one) => elsewhereSays(one, cash)).join('. ')));
  return own ?? (others || null);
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
