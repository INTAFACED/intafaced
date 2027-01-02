/**
 * What can really be done from here. The screens ask this file before they offer something, so a choice that would be refused is left out in one place,
 * and where a person looks for it, the same sentence says why. The play engine of the private pages takes everything the screens can draw.
 */
import { cmp } from '../../base/dec.ts';
import type { Dec, Holding, Plug } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import type { Way } from '../../plug/money.ts';
import { known, type Page } from './trail.ts';

/** Only the play engine can let money arrive by itself. What the exchange calls play money is another thing: there the services are real. */
export const plays = (plug: Plug): boolean => !!plug.money?.pretend;
export const waysOf = (plug: Plug): readonly Way[] => known(plug.money?.ways.read()) ?? [];

/**
 * Whether a press under the total leads somewhere for this person. An empty wallet sends nothing, and out of trading money goes to somebody
 * only once the person is verified: then the press isn't there. While the ways are still being read all of them stand, so that nothing jumps for who has money.
 */
export function leads(plug: Plug, to: Page): boolean {
  const all = known(plug.money?.ways.read());
  if (!all || plays(plug)) return true;
  const ways = all.filter((w) => !w.off?.closed);
  // it stays there whether something lies in the wallet or not: a press that comes and goes with that looks broken
  if (to.k === 'add') return ways.some((w) => w.to === 'trading' || w.from === 'outside');
  if (to.k === 'people') return ways.some((w) => w.to === 'somebody');
  return to.k !== 'shift' || ways.some((w) => w.from === to.from && w.to !== 'somebody');
}
/** The coins that can go to somebody, dollars first. */
export const sendable = (plug: Plug): readonly string[] =>
  [
    ...new Set(
      waysOf(plug)
        .filter((w) => w.to === 'somebody')
        .map((w) => w.asset),
    ),
  ].sort((a, b) => Number(b === 'USDC') - Number(a === 'USDC'));

/** `none` only where that was read just now, or where no wallet of theirs trades this coin. `unproven`: it says nothing before they show that it is theirs. */
export type WalletHas = { is: 'has'; amount: Dec } | { is: 'none' | 'reading' | 'unread' | 'unproven' };
/** What of a coin lies in the wallet that trades it itself. */
export function walletHas(plug: Plug, coin: string): WalletHas {
  const it = plug.fromWallet;
  if (!it || !known(it.here.read())) return { is: 'none' };
  const now = it.now.read();
  if (!('value' in now)) return { is: now.is === 'loading' ? 'reading' : 'unread' };
  const { coins, wallet, have, reading } = now.value,
    amount = have[coin];
  if (!coins.includes(coin) || wallet === 'none') return { is: 'none' };
  if (wallet === 'unproven') return { is: 'unproven' };
  if (amount === undefined) return { is: reading ? 'reading' : 'unread' };
  if (cmp(amount, '0') > 0) return { is: 'has', amount };
  return { is: now.is === 'old' ? 'reading' : 'none' };
}
/** Whether their own wallet can sell some of this coin itself. While nobody could read how much it holds, it still can, and the form says what is missing. */
export const walletSells = (plug: Plug, coin: string): boolean => {
  const { is } = walletHas(plug, coin);
  return is === 'has' || (is === 'unread' && !!known(plug.fromWallet?.now.read())?.coins.includes(coin));
};
/** Whether some of this coin can be sold from here: what lies in trading, and what lies in the wallet only where the engine sells from there. */
export const sells = (plug: Plug, a: Pick<Asset, 'symbol' | 'own'>, all: readonly Holding[]): boolean =>
  walletSells(plug, a.symbol) ||
  all.some(
    (h) => h.asset === a.symbol && cmp(h.amount, '0') > 0 && (h.where === 'trading' ? !!a.own : h.where === 'wallet' && !!plug.money?.sale),
  );
