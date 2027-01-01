/**
 * What is said of an order from somebody's own wallet: the same words on the phone and on the Mac, for a person who never used a wallet. What a wallet
 * calls an approval is a permission here, and it is said what it allows, until when, and how it ends. Nothing is called done before the network can't
 * take it back.
 */
import { noBetter, noLess } from '../../base/cents.ts';
import { cmp, mul, plain, round } from '../../base/dec.ts';
import { dateWords, timeWords } from '../../base/locale.ts';
import type { Dec } from '../../plug.ts';
import type { Permit, Sum, WalletAct, WalletAsk, WalletOrder, WalletReviewed, WalletState } from '../../plug/from-wallet.ts';
import type { WalletHas } from '../columns/can.ts';
import { exact } from '../columns/cents.ts';
import { many } from '../columns/kit.tsx';
import { EVERY, nameOf, priceWords, short, sum, what } from './name.ts';

export { EVERY, failsWords, nameOf, priceWords, short, sum, waitsWell } from './name.ts';
/** A promise, or a guess: never more than it is, and with no more digits than somebody reads. The rest of them would only be cut off. */
export function about(x: Sum): string {
  const zeros = /^0\.(0*)/.exec(x.amount)?.[1]?.length ?? -1;
  return sum({ ...x, amount: round(x.amount, x.asset === 'USDC' ? 2 : Math.min(18, zeros + 5), 'floor') });
}
/** What a network takes, rounded up: in dollars, because a tiny part of a coin says nothing to most people. `one`: dollars for one ETH. */
function feeIn(x: Sum, one: Dec | null): string {
  const price = x.asset === 'USDC' ? '1' : x.asset === 'ETH' ? one : null;
  if (price) {
    const dollars = noLess(mul(x.amount, price, 'ceil'));
    return cmp(dollars, '0.01') <= 0 ? 'about a cent' : `about ${exact(dollars)}`;
  }
  const zeros = /^0\.(0*)/.exec(x.amount)?.[1]?.length;
  return `about ${zeros === undefined ? many(x.amount, 6) : plain(round(x.amount, Math.min(18, zeros + 2), 'ceil'))} ${x.asset}`;
}
/** The same with the coin it is paid in. */
export const feeSum = (x: Sum, one: Dec | null): string => `${feeIn(x, one)}${one && x.asset === 'ETH' ? `, in ${x.asset}` : ''}`;
export const share = (x: Dec): string => `${plain(mul(x, '100', 'half-up'))} %`;
export const fullDay = (when: number): string => dateWords(when, { weekday: 'short', day: 'numeric', month: 'short' });
/** The last moment of an order: with its hour, and with its day unless that is today. */
export const moment = (when: number): string => {
  const hour = timeWords(when, { hour: '2-digit', minute: '2-digit' });
  return new Date(when).toDateString() === new Date().toDateString() ? `today, ${hour}` : `${fullDay(when)}, ${hour}`;
};

export function titleOf(a: WalletAsk): string {
  const does = what(a.side, a.coin, short({ asset: a.side === 'buy' ? 'USDC' : a.coin, amount: a.give }));
  if (a.do === 'now') return does;
  if (a.do === 'repeat') return `${does} ${EVERY[a.every]}`;
  return a.do === 'stop' ? `${does} if it falls to ${priceWords(a.price)}` : `${does} at ${priceWords(a.price)}`;
}
/** On the page of a coin, where nothing of it lies in trading. */
export const onlyThere = (amount: Dec, coin: string): string =>
  `You have ${many(amount, 6)} ${coin} in your own wallet and none in trading.`;
/**
 * The same where nothing of it is listed anywhere, for all that their own wallet can answer. `buys`: this coin can be bought here, and the way to show
 * whose wallet it is begins there. Null: there is none in it, or it couldn't be read, which `unreadHere` says with every other place.
 */
export const walletSays = (own: WalletHas, coin: string, buys = false): string | null =>
  own.is === 'has'
    ? onlyThere(own.amount, coin)
    : own.is === 'reading'
      ? `Checking how much ${coin} your own wallet holds…`
      : own.is === 'unproven'
        ? `How much ${coin} your own wallet holds shows after you verify the wallet.${buys ? ' Press Buy, then “From my wallet”.' : ''}`
        : null;
/** What there is of it. Dollars in cents, rounded down: never more than there are. */
export const thereIs = (x: Sum): string => sum(x.asset === 'USDC' ? { ...x, amount: noBetter(x.amount) } : x);
/** Their money is there, only on a network where nothing can be ordered from the wallet: without this, "no dollars" reads as if it were gone. */
export const liesOn = (x: Sum & { on: readonly string[] }, network: string): string =>
  `${thereIs(x)} is on ${x.on.length > 2 ? `${x.on.length} other networks` : x.on.join(' and ')}. Orders from your wallet can only use ${network}.`;
/** Before something to try it with is offered. */
export const emptyWords = (network: string | null | undefined): string =>
  `${network ? `On ${network} this` : 'This'} wallet is still empty. The money here isn’t real.`;
/**
 * What lies in the wallet that trades it, and on which network. What pays the network is said apart: the total counts it, and no order can sell it.
 * Null: nothing lies there, or nobody could read it.
 */
export function holds(
  now: { wallet: string; network?: string | null; have: Readonly<Record<string, Dec>>; fuel?: Dec } | null | undefined,
): string | null {
  const all = now?.wallet === 'ready' ? Object.entries(now.have).filter(([, amount]) => cmp(amount, '0') > 0) : [];
  if (!all.length) return null;
  const has = all.map(([asset, amount]) => thereIs({ asset, amount })).join(' and ');
  const fuel =
    now?.fuel && cmp(now.fuel, '0.0001') >= 0
      ? `, and ${thereIs({ asset: 'ETH', amount: round(now.fuel, 4, 'floor') })} to pay the network`
      : '';
  return now?.network ? `On ${now.network}: ${has}${fuel}` : `${has}${fuel} in it`;
}
/** Somebody who looks into their wallet finds another name there, and the same coin beside it that pays the network. */
export const calledThere = (coin: string, now: { calls?: Readonly<Record<string, string>> } | null | undefined): string | null => {
  const name = now?.calls?.[coin];
  return name
    ? `Wallets show it as ${name}, the tradable form of ${coin}. The ${coin} for network fees is separate.`
    : null;
};
/** What they are about to agree to, in the words they could say themselves. */
export function agreesTo(r: WalletReviewed): string {
  const gives = short(r.gives),
    only = `${gives} from your wallet for at least ${about(r.least)}`;
  switch (r.ask.do) {
    case 'now':
      return `You approve one trade: ${only}.`;
    case 'at price':
      return `You approve one trade: ${only}. Until it fills, the money stays in your wallet.`;
    case 'repeat':
      return `You approve ${r.ask.times} trades, one ${EVERY[r.ask.every]}. Each can take up to ${short({ ...r.gives, amount: r.ask.give })} from your wallet.`;
    case 'stop':
      return `You approve one sale: ${gives} from your wallet once the price falls to ${priceWords(r.ask.price)}.`;
  }
}
/** What nobody promises. It stands right under what they agree to. */
export function warns(r: WalletReviewed): string | null {
  if (r.ask.do === 'stop')
    return `Not guaranteed. It fills in full or not at all. Nothing sells if the price drops too fast to get ${about(r.least)}, while the network has no fresh price, or while our service is down.`;
  if (r.ask.do === 'repeat' && r.each)
    return 'An order is skipped if nobody fills it that close to the market price, if your wallet holds too little, or if our service is down.';
  return null;
}
/** Its transactions are paid beside the trade. Whoever trades it pays the network too, and takes that out of what comes back. */
function networkTakes(r: WalletReviewed, fuelPrice: Dec | null): readonly (readonly [string, string])[] {
  const inside = r.network ? feeIn({ asset: r.least.asset, amount: r.network }, fuelPrice) : null;
  return r.transactions
    ? [
        ['Network fee', r.takes ? feeSum(r.takes, fuelPrice) : 'Unknown right now'],
        ['Network fee, from the trade', inside ?? 'Known at the fill'],
      ]
    : [['Network fee', inside ? `${inside}, included` : 'Deducted at the fill']];
}
/** The rows of a review: the same on the phone and on the Mac. */
export function factsOf(r: WalletReviewed, fuelPrice: Dec | null): readonly (readonly [string, string])[] {
  const each = r.each,
    last = each?.times.at(-1);
  return [
    ...(r.about ? ([['Est. received', about(r.about)]] as const) : []),
    ...(each
      ? ([
          ['Each time', `Market price, max slippage ${share(each.within)}`],
          ['First', each.times[0]! <= Date.now() + 60_000 ? 'Now' : moment(each.times[0]!)],
          ...(last ? ([['Last', fullDay(last)]] as const) : []),
          ['Total', short(r.gives)],
          // What they sign has a floor too. It stands last and says what it is for: on an ordinary day a time brings far more.
          ['Minimum if that price is wrong', `${about({ ...r.least, amount: each.least })} each`],
        ] as const)
      : ([['Minimum received', about(r.least)]] as const)),
    ...(r.price && r.ask.do !== 'stop' && !each ? ([[`Worst price for 1 ${r.ask.coin}`, priceWords(r.price)]] as const) : []),
    ['Our fee', cmp(r.fee, '0') === 0 ? 'None' : `${share(r.fee)}, included`],
    ...networkTakes(r, fuelPrice),
    ['Expires', moment(r.ends)],
  ];
}
/** What the wallet is about to ask, one line each, so that nobody meets a window they don't understand. */
function permission(p: Permit, gives: string): string {
  const coin = p.asset === 'USDC' ? 'dollars' : p.asset,
    fee = 'Costs a network fee.';
  // Not all of it is for orders from here then, so nobody promises that.
  if (p.before !== undefined)
    return `Your wallet already approves ${short({ asset: p.asset, amount: p.before })}, which another app may use too. ${
      cmp(p.most, p.before) > 0 ? 'This adds the rest for orders you confirmed here. ' : ''
    }${fee}`;
  const others = cmp(p.most, gives) > 0 ? 'Covers this order and your other open ones. ' : '';
  return `${others}Up to that much of your ${coin} can be used, only for orders you confirmed. ${fee}`;
}
export function asksOf(r: WalletReviewed): readonly (readonly [string, string])[] {
  const p = r.permits[0],
    signs = r.asks - r.transactions,
    others = r.transactions - (p ? 1 : 0),
    plan = r.ask.do === 'repeat' || r.ask.do === 'stop';
  return [
    ...(signs > 0 ? ([['Sign the order', 'Free. Covers exactly this trade.']] as const) : []),
    ...(p ? ([[`Approve ${short({ asset: p.asset, amount: p.most })}`, permission(p, r.gives.amount)]] as const) : []),
    ...(others > 0
      ? ([
          [
            plan ? 'Start the order' : 'One more step',
            `${others === 1 ? '' : `${others} transactions. `}Recorded on the network. Only you can end it. Costs a network fee.`,
          ],
        ] as const)
      : []),
  ];
}
export const endsHow = (r: Pick<WalletReviewed, 'ask' | 'permits'>): string =>
  `${
    r.ask.do === 'repeat' || r.ask.do === 'stop'
      ? 'Cancel any time for a network fee.'
      : r.ask.do === 'now'
        ? 'After that it can no longer trade.'
        : 'Cancel free until it fills.'
  }${r.permits.length ? ' Revoke the permission in Money, under “From your wallet”.' : ''}`;

/** `good`: over and well. `wait`: something is still to come. `doubt`: nobody can be sure, or it needs them. `over`: over, and nothing came of it. */
export type Tone = 'good' | 'wait' | 'doubt' | 'over';
const STATE: Record<WalletState, readonly [string, Tone]> = {
  'getting ready': ['Getting ready', 'wait'],
  'half way': ['Not finished', 'doubt'],
  waits: ['Open', 'wait'],
  runs: ['Active', 'wait'],
  traded: ['Filled', 'good'],
  stopping: ['Cancelled, could still fill', 'doubt'],
  stopped: ['Cancelled', 'over'],
  ended: ['Expired', 'over'],
  refused: ['Rejected', 'over'],
  unsure: ['Unconfirmed', 'doubt'],
  'not there': ['Not received yet', 'doubt'],
};
export const stateOf = (x: WalletOrder): readonly [string, Tone] =>
  x.stuck
    ? [
        x.stuck.is === 'money'
          ? `Not enough ${coins(x)} for it`
          : x.stuck.is === 'permission'
            ? 'Permission missing'
            : 'Can’t fill right now',
        'doubt',
      ]
    : x.turnedDown
      ? ['Rejected, could still fill', 'doubt']
      : x.state === 'stopping' && !x.may.includes('rule out')
        ? ['Cancelled, not final yet', 'wait']
        : x.state === 'traded' && !x.final
          ? ['Filled, not final yet', 'wait']
          : x.state === 'runs' && x.times
            ? [`${x.times.done} of ${x.times.all} done`, 'wait']
            : x.state === 'waits' && x.do === 'now'
              ? ['Finding the best price', 'wait']
              : x.state === 'ended' && x.times
                ? [`${x.times.done} of ${x.times.all} filled`, x.times.done ? 'good' : 'over']
                : STATE[x.state];
const coins = (x: WalletOrder): string => (x.gives.asset === 'USDC' ? 'dollars' : x.gives.asset);
/** What keeps one that waits from trading, and what helps. Nobody may count on it without having read this. */
function stuckSays(x: WalletOrder): string | null {
  if (!x.stuck || x.stuck.is === 'other') return null;
  const [has, needs] = [x.stuck.has, x.stuck.needs].map((amount) => short({ ...x.gives, amount })),
    none = cmp(x.stuck.has, '0') === 0;
  if (x.stuck.is === 'permission')
    return `${none ? 'Your wallet no longer approves this order' : `Your wallet approves only ${has}`}. It needs ${needs}. It can’t fill until you approve it again.`;
  // What is left over from selling all of it is no amount that anybody reads.
  const left =
    none || cmp(mul(x.stuck.has, '10000', 'ceil'), x.stuck.needs) < 0
      ? `There ${coins(x) === 'dollars' ? 'are no dollars' : `is no ${coins(x)}`} left in your wallet`
      : `Your wallet holds only ${has}`;
  if (x.do === 'stop')
    return left.startsWith('There')
      ? `${left}, so this stop sells nothing. Add ${needs} or cancel it.`
      : `${left}, and this stop needs ${needs}. It sells nothing now. Add the rest, or cancel it and set a smaller one.`;
  if (x.times) return `${left}. Each order needs ${needs}. The next one is skipped unless you add enough before then.`;
  return `${left}. This order needs ${needs}. It can fill once you add that.`;
}
export function meansOf(x: WalletOrder): string | null {
  const stuck = stuckSays(x);
  if (stuck) return x.words ? `${x.words} ${stuck}` : stuck;
  if (x.words) return x.words;
  const gives = short(x.gives);
  switch (x.state) {
    case 'getting ready':
      return 'Waiting for the network to confirm. You can leave this page.';
    case 'half way':
      return 'Not placed yet. Nothing filled and your money is still in your wallet. Continue or discard it.';
    case 'waits':
      return x.do === 'stop'
        ? `Sells in full or not at all once ${x.coin} is at ${x.price ? priceWords(x.price) : 'that price'} or lower. Until then it stays in your wallet. Our service must be running then, and the network needs a fresh price.`
        : `${gives} stays in your wallet until it fills. Keep it there, or it can’t fill.${x.do === 'at price' ? ' The order stays open even if our service is down.' : ''}`;
    case 'runs':
      return 'Each order is paid from your wallet. If it holds too little, that order is skipped.';
    case 'traded':
      return x.final ? null : 'The network can still reverse this for about 15 minutes.';
    case 'stopping':
      return null;
    case 'stopped':
      return 'It can no longer fill.';
    case 'ended':
      return x.got ? null : 'Not filled. Your money never left your wallet.';
    case 'refused':
      return 'Not filled. Your money never left your wallet.';
    case 'unsure':
      return 'We can’t confirm yet whether it arrived. Don’t place it again. This page keeps checking.';
    case 'not there':
      return `Not received so far. The first attempt may still arrive until ${moment(x.ends)}. Retrying sends the same order, so it can’t fill twice.`;
  }
}
/** What still comes, for a line in a list. */
export function underOf(x: WalletOrder): string {
  const [state] = stateOf(x);
  if (x.stuck) return state;
  if (x.state === 'runs' && x.times) return x.times.next ? `${state}, next ${moment(x.times.next)}` : state;
  if (x.state === 'waits') return x.do === 'now' ? state : `Open until ${fullDay(x.ends)}`;
  return state;
}
export const isOver = (x: WalletOrder): boolean => x.final || ['stopped', 'ended', 'refused'].includes(x.state);
export const DOES: Record<Exclude<WalletAct, 'go on'>, string> = {
  stop: 'Cancel order',
  drop: 'Discard',
  'rule out': 'Cancel it on the network',
};
export const costsOf = (x: WalletOrder): string | null =>
  x.may.includes('stop')
    ? x.stopping === 'signature'
      ? 'Cancelling takes one signature and is free.'
      : 'Cancelling takes one or two transactions. The second revokes its permission. Each costs a network fee.'
    : x.may.includes('rule out')
      ? 'This takes one transaction and a network fee. After that it can’t fill.'
      : null;
export const allows = (p: Permit): readonly [string, string] => [
  `Up to ${short({ asset: p.asset, amount: p.most })}`,
  `${p.for === 'orders' ? 'For orders you signed' : 'For repeat orders and stops'}${
    p.needed === null
      ? !p.others
        ? ''
        : p.others.cut === null
          ? '. Another app may use it too'
          : cmp(p.others.cut, '0') === 0
            ? '. No order here needs it, but another app might'
            : `. Orders here need ${short({ asset: p.asset, amount: p.others.cut })} of it. Another app may use the rest`
      : cmp(p.needed, '0') === 0
        ? '. Not needed right now'
        : cmp(p.needed, p.most) > 0
          ? `. Orders need ${short({ asset: p.asset, amount: p.needed })}, so not all of them can fill`
          : `. Orders need ${short({ asset: p.asset, amount: p.needed })} of it`
  }`,
];
/** The press that lets more be taken again, and what they read beside it: the whole figure, also of what else waits. */
export const raises = (x: WalletOrder): { press: string; says: string } | null => {
  if (!x.raise) return null;
  const [now, to] = [x.raise.now, x.raise.to].map((amount) => short({ ...x.gives, amount }));
  return {
    press: `Approve ${to}`,
    says: `Raises the approval from ${now} to ${to}, exactly what your ${x.times || x.do === 'stop' ? 'repeat orders and stops' : 'open orders'} still need in ${coins(x)}. Costs a network fee.`,
  };
};
/** The press that takes back what no order here needs. Whether another app does is known only to whoever uses it. */
export const cuts = (all: readonly Permit[]) => ({
  each: all.flatMap((p) => {
    const to = p.others?.cut;
    if (to == null) return [];
    const [now, only] = [p.most, to].map((amount) => short({ asset: p.asset, amount }));
    return [{ p, to, press: cmp(to, '0') === 0 ? `Revoke ${now}` : `Lower ${now} to ${only}` }];
  }),
  says: 'Lowers the approval to what your orders here need. If another app still needs the rest, its orders can no longer fill.',
});
/** After a press that ends something, until the list has it. */
export const WENT = 'Sent. Waiting for the network to confirm. This page updates in a moment. Don’t press again.';
/** Under the ways to take permissions away. */
export const TAKES_AWAY =
  'Each costs a network fee. With every permission revoked, no open order can fill. Signed orders can fill again once you approve them. Repeat orders and stops must be set again.';
/** The file for the day we are gone. */
export const GONE =
  'Your orders are on the network, not with us. This file lists every step to end them and recover your money without us. Save it again after each new order.';
/** Money that lies apart. It need not be from an order: anybody can send some there. */
export const liesApart = (all: readonly Sum[]): string =>
  `${all.map(sum).join(' and ')} in your order account, not needed by any open order. Only you can withdraw it, with one transaction and a network fee.`;
/** What goes with it. Nobody may find out afterwards that their weekly buy is over. */
export const endsToo = (all: readonly { ends?: readonly string[] }[], items: readonly WalletOrder[]) => {
  const ids = [...new Set(all.flatMap((x) => x.ends ?? []))],
    shown = items.filter((x) => ids.includes(x.id)),
    lost = ids.length - shown.length;
  return ids.length
    ? {
        words: `Withdrawing it also cancels ${ids.length === 1 ? 'this order' : `these ${ids.length} orders`} for good.${
          lost ? ` ${lost === 1 ? 'One' : lost} of them can’t be shown here.` : ''
        }`,
        shown,
      }
    : null;
};
/** Of an order that was put away, or never was. What was allowed for it may still be there, and this is where somebody looks for it. */
export const GONE_NOW = 'This order is no longer here. If your wallet still has a permission for it, revoke it below.';

/** The rows of the page of one order. */
export function orderFacts(x: WalletOrder): readonly (readonly [string, string])[] {
  const traded = x.state === 'traded',
    // Called off for good, but for the quarter of an hour in which the network could take that back.
    over = isOver(x) || traded || (x.state === 'stopping' && !x.may.includes('rule out')),
    nothing = over && !x.got && !traded,
    // Of one that repeats and is over, only what went: the rest never left.
    went = x.times && over ? { ...x.gives, amount: mul(x.times.gives, String(x.times.done), 'floor') } : null;
  return [
    ...(x.got ? ([['Received', sum(x.got)]] as const) : []),
    went
      ? ['Paid', `${short(went)}, ${x.times!.done} of ${x.times!.all} times`]
      : [x.times ? 'Total' : nothing ? 'Order size' : traded ? 'Paid' : 'Up to', short(x.gives)],
    ...(x.times?.next && !over ? ([['Next', moment(x.times.next)]] as const) : []),
    ...(x.least && !over && !x.got ? ([['Minimum received', about(x.least)]] as const) : []),
    ...(x.at ? ([[x.state === 'half way' ? 'Started' : 'Placed', moment(x.at)]] as const) : []),
    ...(over ? [] : ([['Expires', moment(x.ends)]] as const)),
  ];
}
const PART = {
  comes: ['Scheduled', 'wait'],
  open: ['Now', 'wait'],
  traded: ['Filled', 'good'],
  missed: ['Skipped', 'over'],
  stopped: ['Stopped', 'over'],
} as const satisfies Record<string, readonly [string, Tone]>;
export const eachWords = (e: NonNullable<WalletOrder['each']>[number], asset: string): readonly [string, Tone] => [
  e.got ? sum({ asset, amount: e.got }) : PART[e.state][0],
  PART[e.state][1],
];
/** What is still open of the same order from before. It stands before the press. */
export const openSays = (x: WalletOrder): string =>
  x.state === 'unsure'
    ? `“${nameOf(x)}” from ${moment(x.at ?? x.ends)} is unconfirmed. It may still fill until ${moment(x.ends)}.`
    : x.state === 'half way'
      ? `“${nameOf(x)}” from ${moment(x.at ?? x.ends)} isn’t finished. You can continue it.`
      : x.state === 'runs' || x.state === 'waits'
        ? `“${nameOf(x)}” is already open. This would be a second one.`
        : `“${nameOf(x)}” from ${moment(x.at ?? x.ends)} is still open.`;
