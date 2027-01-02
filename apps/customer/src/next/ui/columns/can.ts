/**
 * What can really be done from here. The screens ask this file before they offer something, so a choice that would be refused is left out in one place,
 * and where a person looks for it, the same sentence says why. The play engine of the private pages takes everything the screens can draw.
 */
import { someRead } from '../../base/known.ts';
import { add, cmp, isDec, sub } from '../../base/dec.ts';
import { mayHold, unreadOf } from '../../base/total.ts';
import type { Account, Dec, Holding, Live, Plug } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import type { Gap, MoneyDraft, Way, Where } from '../../plug/money.ts';
import { exact, gets } from './cents.ts';
import { known, type Page } from './trail.ts';

/** Only the play engine can let money arrive by itself. What the exchange calls play money is another thing: there the services are real. */
const plays = (plug: Plug): boolean => !!plug.money?.pretend;
export const waysOf = (plug: Plug): readonly Way[] => known(plug.money?.ways.read()) ?? [];

/** Out of trading into the wallet is a withdrawal, on every screen and in every word. Everything else between two places is a move. */
export const isOut = (d: { readonly from: Where; readonly to: Where | string }): boolean => d.from === 'trading' && d.to === 'wallet';

/** Whether what leaves trading can go straight to an address as well: then whoever takes it out is asked where it goes. */
export const outToAddress = (plug: Plug, from: Where): boolean =>
  from === 'trading' && waysOf(plug).some((w) => w.from === 'trading' && w.to === 'somebody' && !w.off?.closed);
/** The coin in the wallet that its network takes its fees in. It can lie there without anybody having bought it, so a page says what it is for. */
export const isFeeCoin = (plug: Plug, asset: string): boolean =>
  waysOf(plug).some((w) => w.from === 'wallet' && w.to === 'somebody' && w.asset === asset && w.fee === null && !w.weSend);
/** What that coin is for, and who put it there where that is known. `other`: what a screen says of one that came another way. */
export function feeCoinWords(plug: Plug, asset: string, other: string): string {
  const from = known(plug.money?.feeCoinFrom?.read());
  return from === 'us'
    ? `${asset} for network fees, from INTAFACED`
    : from === 'unknown'
      ? `${asset} for network fees, origin unknown right now`
      : other;
}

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
export const PASTE = 'Names can’t be looked up here. Paste an address starting with 0x.';

/** The places money goes between, as the engine lists its ways: where none leads there, the place isn't offered. */
export const placesOf = (plug: Plug): readonly Where[] => {
  const ways = waysOf(plug);
  return (['trading', 'wallet', 'spending'] as const).filter(
    (x) => x !== 'spending' || ways.some((w) => w.from === x || (w.to === x && w.from !== 'outside')),
  );
};
export const SPENDING_STAYS = 'Money for payments. You can’t deposit or withdraw it here.';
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
  someRead(plug.money?.gaps.read()).some(
    (g) => g.where === where && g.amount === null && /^(trading|spending)$|^wallet-/.test(g.id) && mayHold(g, asset),
  );

/** The places that hold some of a coin and lead to somebody, the wallet before trading. */
export const payers = (plug: Plug, asset: string): Where[] => {
  const pays = waysOf(plug).filter((w) => w.to === 'somebody' && w.asset === asset && !!w.most && isDec(w.most) && cmp(w.most, '0') > 0);
  // One place can have more than one way to somebody, and it is still one place.
  return [...new Set(pays.map((w) => w.from as Where))].sort((a) => (a === 'wallet' ? -1 : 1));
};
/** Where it leaves from: as the person chose, where that place can pay. */
export const payFrom = (plug: Plug, asset: string, wish: Where = 'wallet'): Where => {
  const all = payers(plug, asset);
  return all.includes(wish) ? wish : (all[0] ?? 'wallet');
};
/** Whether nobody knows how many dollars can go from there to an address: then a form says so, and never that there are none. */
export const sendUnread = (plug: Plug, from: Where): boolean =>
  !known(plug.money?.ways.read()) ||
  waysOf(plug).some((w) => w.from === from && w.to === 'somebody' && w.asset === 'USDC' && w.most === null) ||
  isUnread(plug, from, 'USDC');
/** Why nothing of trading can go to an address now. A withdrawal that began there never takes the money from somewhere else instead. */
export const shutOut = (plug: Plug): string | undefined =>
  waysOf(plug).find((w) => w.from === 'trading' && w.to === 'somebody' && w.asset === 'USDC')?.off?.words;
/**
 * What comes first where money can't go to somebody because the wallet holds too little of it. `move`: out of trading, to the last digit, with
 * what that costs on top. It is offered only where it is all that is missing, and never while money is on its way there already: then `words`
 * say what is. Savings come before trading, where they have all of it: that costs nothing and takes seconds. Null: something else holds it up, or nobody
 * knows what lies in the wallet.
 */
export function firstFor(
  plug: Plug,
  d: MoneyDraft | null,
): { move: Extract<Page, { k: 'shift' }>; amount: Dec } | { move: null; words: string; need?: Dec } | null {
  const money = plug.money;
  if (!money || d?.do !== 'send' || d.amount === 'all' || isUnread(plug, 'wallet', d.asset)) return null;
  const stops = money.preview(d).problems.filter((p) => p.weight === 'stops');
  if (!stops.length || stops.some((p) => p.field === 'to')) return null;
  const ways = waysOf(plug),
    out = ways.find((w) => w.from === 'trading' && w.to === 'wallet' && w.asset === d.asset),
    lies = ways.find((w) => w.from === 'wallet' && w.to === 'somebody' && w.asset === d.asset && w.network === out?.network),
    lacks = sub(d.amount, lies?.most ?? '0');
  if (!out || cmp(lacks, '0') <= 0) return null;
  if (known(money.moves.read())?.some((m) => !m.endedAt && m.to.where === 'wallet' && m.asset === d.asset))
    return { move: null, words: 'A transfer to your wallet is pending. You can send it once it arrives.' };
  // Savings come back on a network of their own, which needn't be the one the exchange pays out on. Only what the wallet lacks there can come from them.
  const saved = known(plug.spend?.now.read())?.parts.find((p) => p.pocket === 'savings')?.amount,
    home = plug.spend?.savesOn?.() ?? null,
    there = ways.find((w) => w.from === 'wallet' && w.to === 'somebody' && w.asset === d.asset && w.chainId === home),
    short = sub(d.amount, there?.most ?? '0');
  if (
    plug.more &&
    d.asset === 'USDC' &&
    home !== null &&
    (!d.network || d.network === there?.network) &&
    saved &&
    cmp(short, '0') > 0 &&
    cmp(short, saved) <= 0
  )
    return { move: null, words: 'Your savings have the rest.', need: d.amount };
  if (out.dry === undefined) return null;
  if (out.dry)
    return {
      move: null,
      words: `Your wallet needs ${exact(lacks)}${lies ? ' more' : ''} and a little ${out.dry}${out.network ? ` on ${out.network}` : ''} first. The network fee is paid in ${out.dry}.`,
    };
  if (out.off || out.fee === null) return null;
  const amount = add(lacks, out.fee);
  return money.preview({ do: 'move', asset: d.asset, amount, from: 'trading', to: 'wallet' }).problems.some((p) => p.weight === 'stops')
    ? null
    : { move: { k: 'shift', from: 'trading', to: 'wallet', amount }, amount };
}
/** The same of every place at once, for whoever says how much of a coin somebody has, or that they have none. */
export function unreadHere(plug: Plug, asset?: string, of: Live<readonly Gap[]> | undefined = plug.money?.gaps): readonly Gap[] {
  const gaps = of?.read();
  const own: readonly Gap[] =
    asset !== undefined && walletHas(plug, asset).is === 'unread'
      ? [
          {
            id: 'own-wallet',
            where: 'wallet',
            words: 'Your own wallet balance couldn’t be read',
            asset,
            amount: null,
            since: Date.now(),
          },
        ]
      : [];
  if (!gaps) return own;
  return 'value' in gaps
    ? [...unreadOf(gaps.value, asset), ...own]
    : [{ id: 'gaps', where: null, words: 'Some balances couldn’t be read', asset: null, amount: null, since: Date.now() }];
}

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
const placesWith = (all: readonly Holding[], coin: string): ReadonlySet<Where> =>
  new Set(all.filter((h) => h.asset === coin && !h.aside && cmp(h.amount, '0') > 0).map((h) => h.where));
/**
 * Of a coin that lies in several places: which of it can't be sold from here, and which can. Null: none of it lies in their own wallet, or that one can
 * be sold there too.
 */
export function staysInWallet(plug: Plug, a: Pick<Asset, 'symbol' | 'own'>, all: readonly Holding[]): string | null {
  const coin = a.symbol,
    places = placesWith(all, coin);
  if (!places.has('wallet') || plug.money?.sale || (walletSells(plug, coin) && !places.has('orders'))) return null;
  const now = plug.fromWallet && known(plug.fromWallet.here.read()) ? known(plug.fromWallet.now.read()) : null,
    on = known(plug.money?.places.read())?.find((p) => p.where === 'wallet')?.on ?? [],
    can = [...(a.own ? ['in trading'] : []), ...(now?.network && now.coins.includes(coin) ? [`on ${now.network}`] : [])];
  return `Your ${coin} ${on.length === 1 ? `on ${on[0]}` : 'in your own wallet'} can’t be sold from here.${can.length ? ` ${coin} ${can.join(' or ')} can.` : ''}`;
}

/** What a new trade may use, in a line of its own, rounded down: a cent that is offered here is never refused. An account that is still being read isn't one whose exchange says too little. */
export const youCanUse = (a: Account | null | undefined, free: Dec | null | undefined): string =>
  a && free === null ? 'Available balance unknown right now' : `You can use ${gets(free)}`;
