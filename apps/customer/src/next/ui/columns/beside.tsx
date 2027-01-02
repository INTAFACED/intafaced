/**
 * What is theirs and doesn't lie in the open wallet: while a copied account stands, the total is that account's alone, and else it has their other wallets
 * in it. This says how much that is and where, so that nobody looks for it.
 */
import type { JSX } from 'react';
import { add, isZero } from '../../base/dec.ts';
import { coinThere, elsewhereSays, walletName, type CoinThere } from '../../base/elsewhere.ts';
import { inCents } from '../../base/total.ts';
import { useLive, usePart } from '../../base/use-live.ts';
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
const NO_ROWS: readonly Elsewhere[] = [];
/** Their other wallets, for a list of where everything lies. One that stands on a copied account isn't in the total, and so in no such list. */
export const useElsewhere = (plug: Plug): readonly Elsewhere[] =>
  (known(useLive(plug.money?.elsewhere ?? NONE)) ?? NO_ROWS).filter((one) => !one.copy);
/** What of one coin lies there. */
export const useCoinThere = (asset: string | undefined): readonly CoinThere[] => coinThere(useElsewhere(usePlug()), asset);
/** The amounts of such a wallet, one line for each, in the cents that come to the total. Null: that one couldn't be read. */
export const linesElsewhere = (one: Elsewhere): readonly { readonly id: string; readonly name: string; readonly amount: Dec | null }[] => {
  const name = walletName(one),
    has = (amount: Dec | null | undefined): boolean => amount !== undefined && (amount === null || !isZero(amount));
  return [
    { id: `${one.address}-wallet`, name, amount: one.wallet },
    { id: `${one.address}-trading`, name: `Trading of your ${one.ours ? name : name.toLowerCase()}`, amount: one.trading },
    { id: `${one.address}-way`, name: 'On its way between your wallets', amount: one.onItsWay ?? '0' },
  ].filter((line) => has(line.amount));
};
/**
 * Beside a copy their own money, and else what of the total lies in a wallet of theirs that isn't open. `listed`: a list beside it has a line for each of
 * those already, so only the one that is in no total is named.
 */
export function useBeside(plug: Plug, listed = false): string | null {
  const own = known(usePart(plug.holdings, (h) => besideOf(h))),
    others = known(
      usePart(plug.money?.elsewhere ?? NONE, (all) =>
        all
          .filter((one) => !listed || one.copy)
          .map((one) => elsewhereSays(one, cash))
          .join('. '),
      ),
    );
  return own ?? (others || null);
}
export function Beside({ press, listed }: { press?: () => void; listed?: true }): JSX.Element | null {
  const words = useBeside(usePlug(), listed);
  if (!words) return null;
  return press ? (
    <button type="button" className="beside" onClick={press}>
      {words}
    </button>
  ) : (
    <p className="beside">{words}</p>
  );
}
