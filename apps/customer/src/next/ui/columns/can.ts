/**
 * What can really be done from here. The screens ask this file before they offer something, so a choice that would be refused is left out in one place,
 * and where a person looks for it, the same sentence says why. The play engine of the private pages takes everything the screens can draw.
 */
import { cmp } from '../../base/dec.ts';
import { mayHold, unreadOf } from '../../base/total.ts';
import type { Account, Dec, Holding, Plug } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import type { Gap, Way, Where } from '../../plug/money.ts';
import { known, type Page } from './trail.ts';

/** Only the play engine can let money arrive by itself. What the exchange calls play money is another thing: there the services are real. */
const plays = (plug: Plug): boolean => !!plug.money?.pretend;
export const waysOf = (plug: Plug): readonly Way[] => known(plug.money?.ways.read()) ?? [];

/** Out of trading into the wallet is a withdrawal, on every screen and in every word. Everything else between two places is a move. */
export const isOut = (d: { readonly from: Where; readonly to: Where | string }): boolean => d.from === 'trading' && d.to === 'wallet';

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

/** An address in a list: its two ends, which are what a person compares. The page behind it and every review show it whole. */
export const ends = (address: string): string => (address.length > 16 ? `${address.slice(0, 8)}…${address.slice(-6)}` : address);

/** Names that stand for an address. */
export const looksUpNames = plays;
export const PASTE = 'A name can’t be looked up here. Paste the address, it begins with 0x.';

/** The places money goes between, as the engine lists its ways: where none leads there, the place isn't offered. */
export const placesOf = (plug: Plug): readonly Where[] => {
  const ways = waysOf(plug);
  return (['trading', 'wallet', 'spending'] as const).filter(
    (x) => x !== 'spending' || ways.some((w) => w.from === x || (w.to === x && w.from !== 'outside')),
  );
};
export const SPENDING_STAYS = 'Money you pay with. It can’t be filled or emptied from here.';
/** The coins that can go to somebody, dollars first. */
export const sendable = (plug: Plug): readonly string[] =>
  [
    ...new Set(
      waysOf(plug)
        .filter((w) => w.to === 'somebody')
        .map((w) => w.asset),
    ),
  ].sort((a, b) => Number(b === 'USDC') - Number(a === 'USDC'));
/** What lies in the wallet and can't go to somebody. Null: all of it can, or the ways aren't read yet. */
export function staysHome(plug: Plug): string | null {
  const go = sendable(plug),
    stay = (known(plug.holdings.read()) ?? []).filter(
      // another coin with a dollar's name has a sentence of its own, where dollars are sent
      (h) => h.where === 'wallet' && !['USDC', 'Other USDC'].includes(h.asset) && !go.includes(h.asset) && cmp(h.amount, '0') > 0,
    );
  return go.length && stay.length
    ? `Only ${go.map((x) => (x === 'USDC' ? 'dollars' : x)).join(' and ')} can be sent from here. ${stay.length > 3 ? 'Your other coins stay' : `${stay.map((h) => h.name ?? h.asset).join(' and ')} ${stay.length > 1 ? 'stay' : 'stays'}`} in your wallet.`
    : null;
}

/**
 * Whether nobody knows how much of a coin lies in a place, because it, a network or that coin wasn't read. Asked where nothing of it is
 * listed: then it is no zero.
 */
export const isUnread = (plug: Plug, where: Where, asset: string): boolean =>
  (known(plug.money?.gaps.read()) ?? []).some(
    (g) => g.where === where && g.amount === null && /^(trading|spending)$|^wallet-/.test(g.id) && mayHold(g, asset),
  );
/** The same of every place at once, for whoever says how much of a coin somebody has, or that they have none. */
export function unreadHere(plug: Plug, asset?: string): readonly Gap[] {
  const gaps = plug.money?.gaps?.read();
  if (!gaps) return [];
  return 'value' in gaps
    ? unreadOf(gaps.value, asset)
    : [{ id: 'gaps', where: null, words: 'Some balances couldn’t be read', asset: null, amount: null, since: Date.now() }];
}

/** Whether some of this coin can be sold from here: what lies in trading, and what lies in the wallet only where the engine sells from there. */
export const sells = (plug: Plug, a: Pick<Asset, 'symbol' | 'own'>, all: readonly Holding[]): boolean =>
  all.some(
    (h) => h.asset === a.symbol && cmp(h.amount, '0') > 0 && (h.where === 'trading' ? !!a.own : h.where === 'wallet' && !!plug.money?.sale),
  );
export const inWallet = (coin: string): string =>
  `Your ${coin} lies in your own wallet. It can’t be sold from here: only a coin that you bought here can.`;

/** What can buy a coin. Where the exchange keeps the dollars for coins apart from those behind futures, only they can. */
export const buysWith = (a: Account | null | undefined): Dec | null => (a ? (a.forCoins?.free ?? a.free) : null);
