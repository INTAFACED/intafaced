/**
 * What is said of an order from somebody's own wallet: the same words on the phone and on the Mac, for a person who never used a wallet. What a wallet
 * calls an approval is a permission here, and it is said what it allows, until when, and how it ends. Nothing is called done before the network can't
 * take it back.
 */
import { cmp, mul, plain, round } from '../../base/dec.ts';
import { dateWords, timeWords } from '../../base/locale.ts';
import type { Dec } from '../../plug.ts';
import type { Every, Permit, Sum, WalletAct, WalletAsk, WalletOrder, WalletReviewed, WalletState } from '../../plug/from-wallet.ts';
import type { WalletHas } from '../columns/can.ts';
import { exact } from '../columns/cents.ts';
import { many } from '../columns/kit.tsx';

export const EVERY: Record<Every, string> = { day: 'every day', week: 'every week', month: 'every 30 days' };
export const sum = (x: Sum): string => (x.asset === 'USDC' ? exact(x.amount) : `${many(x.amount, 8)} ${x.asset}`);
/** A promise, or a guess: never more than it is, and with no more digits than somebody reads. The rest of them would only be cut off. */
export function about(x: Sum): string {
  const zeros = /^0\.(0*)/.exec(x.amount)?.[1]?.length ?? -1;
  return sum({ ...x, amount: round(x.amount, x.asset === 'USDC' ? 2 : Math.min(18, zeros + 5), 'floor') });
}
/** 50 stands as $50 where it is said in a sentence or on a button, $50.50 stays. */
export const short = (x: Sum): string => sum(x).replace(/\.00$/, '');
/** What a network takes, rounded up: in dollars, because a tiny part of a coin says nothing to most people. `one`: dollars for one ETH. */
function feeIn(x: Sum, one: Dec | null): string {
  const price = x.asset === 'USDC' ? '1' : x.asset === 'ETH' ? one : null;
  if (price) {
    const dollars = round(mul(x.amount, price, 'ceil'), 2, 'ceil');
    return cmp(dollars, '0.01') <= 0 ? 'about a cent' : `about ${exact(dollars)}`;
  }
  const zeros = /^0\.(0*)/.exec(x.amount)?.[1]?.length;
  return `about ${zeros === undefined ? many(x.amount, 6) : plain(round(x.amount, Math.min(18, zeros + 2), 'ceil'))} ${x.asset}`;
}
/** The same with the coin it is paid in. */
export const feeSum = (x: Sum, one: Dec | null): string => `${feeIn(x, one)}${one && x.asset === 'ETH' ? `, in ${x.asset}` : ''}`;
/** Dollars for one: with cents, and with all of its digits where one is worth less than a dollar. */
export const priceWords = (x: Dec): string =>
  cmp(x, '1') < 0 ? `$${plain(round(x, 8, 'half-up'))}` : exact(round(x, 2, 'half-up')).replace(/\.00$/, '');
export const share = (x: Dec): string => `${plain(mul(x, '100', 'half-up'))} %`;
export const fullDay = (when: number): string => dateWords(when, { weekday: 'short', day: 'numeric', month: 'short' });
/** The last moment of an order: with its hour, and with its day unless that is today. */
export const moment = (when: number): string => {
  const hour = timeWords(when, { hour: '2-digit', minute: '2-digit' });
  return new Date(when).toDateString() === new Date().toDateString() ? `today, ${hour}` : `${fullDay(when)}, ${hour}`;
};

const what = (side: 'buy' | 'sell', coin: string, gives: string): string => (side === 'buy' ? `Buy ${coin} for ${gives}` : `Sell ${gives}`);
export function titleOf(a: WalletAsk): string {
  const does = what(a.side, a.coin, short({ asset: a.side === 'buy' ? 'USDC' : a.coin, amount: a.give }));
  if (a.do === 'now') return does;
  if (a.do === 'repeat') return `${does} ${EVERY[a.every]}`;
  return a.do === 'stop' ? `${does} if it falls to ${priceWords(a.price)}` : `${does} at ${priceWords(a.price)}`;
}
/** `bare`: its price stands beside it already. */
export function nameOf(x: WalletOrder, bare = false): string {
  const does = what(x.side, x.coin, short(x.times ? { ...x.gives, amount: x.times.gives } : x.gives));
  if (x.times) return `${does}, ${x.times.all} times`;
  if (!x.price) return does;
  if (bare) return x.do === 'stop' ? `${does} if it falls` : does;
  return x.do === 'stop' ? `${does} if it falls to ${priceWords(x.price)}` : `${does} at ${priceWords(x.price)}`;
}

/** On the page of a coin, where nothing of it lies in trading. */
export const onlyThere = (amount: Dec, coin: string): string =>
  `You have ${many(amount, 6)} ${coin} in your own wallet, and none in trading.`;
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
        ? `How much ${coin} your own wallet holds isn’t known until you show that it’s yours.${buys ? ' Press Buy, then “From my wallet”.' : ''}`
        : null;
/** What there is of it. Dollars in cents, rounded down: never more than there are. */
export const thereIs = (x: Sum): string => sum(x.asset === 'USDC' ? { ...x, amount: round(x.amount, 2, 'floor') } : x);
/** Their money is there, only on a network where nothing can be ordered from the wallet: without this, "no dollars" reads as if it were gone. */
export const liesOn = (x: Sum & { on: readonly string[] }, network: string): string =>
  `${thereIs(x)} of yours lies on ${x.on.length > 2 ? `${x.on.length} other networks` : x.on.join(' and ')}. An order from your wallet can use only what is on ${network}.`;
/** Before something to try it with is offered. */
export const emptyWords = (network: string | null | undefined): string =>
  `${network ? `On ${network} this` : 'This'} wallet is still empty, and the money here isn’t real.`;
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
    ? `In a wallet it is called ${name}: ${coin} in the form that can be traded there. The ${coin} that pays the network is counted apart.`
    : null;
};
/** What they are about to agree to, in the words they could say themselves. */
export function agreesTo(r: WalletReviewed): string {
  const gives = short(r.gives),
    only = `${gives} may leave your wallet, and only if at least ${about(r.least)} comes back for it`;
  switch (r.ask.do) {
    case 'now':
      return `You allow one trade: ${only}.`;
    case 'at price':
      return `You allow one trade: ${only}. Until then the money stays with you.`;
    case 'repeat':
      return `You allow ${r.ask.times} trades, one ${EVERY[r.ask.every]}. Each may take ${short({ ...r.gives, amount: r.ask.give })} from your wallet, and nothing more.`;
    case 'stop':
      return `You allow one sale: ${gives} may leave your wallet once the price has fallen to ${priceWords(r.ask.price)}.`;
  }
}
/** What nobody promises. It stands right under what they agree to. */
export function warns(r: WalletReviewed): string | null {
  if (r.ask.do === 'stop')
    return `Our service has to be running at that moment. It sells everything or nothing, and it is no guarantee: nothing is sold if the price falls so fast that nobody pays ${about(r.least)} any more, or while the network has no fresh price.`;
  if (r.ask.do === 'repeat' && r.each)
    return 'A time is left out when nobody trades that close to the market price, when there is too little in your wallet, or when our service isn’t running then.';
  return null;
}
/** Its transactions are paid beside the trade. Whoever trades it pays the network too, and takes that out of what comes back. */
function networkTakes(r: WalletReviewed, fuelPrice: Dec | null): readonly (readonly [string, string])[] {
  const inside = r.network ? feeIn({ asset: r.least.asset, amount: r.network }, fuelPrice) : null;
  return r.transactions
    ? [
        ['The network takes', r.takes ? feeSum(r.takes, fuelPrice) : 'Not known right now'],
        ['Out of the trade too', inside ?? 'Known when it trades'],
      ]
    : [['The network takes', inside ? `${inside}, already taken off` : 'Taken off when it trades']];
}
/** The rows of a review: the same on the phone and on the Mac. */
export function factsOf(r: WalletReviewed, fuelPrice: Dec | null): readonly (readonly [string, string])[] {
  const each = r.each,
    last = each?.times.at(-1);
  return [
    ...(r.about ? ([['You get about', about(r.about)]] as const) : []),
    ...(each
      ? ([
          ['Each time', `Market price then, at most ${share(each.within)} worse`],
          ['First', each.times[0]! <= Date.now() + 60_000 ? 'Now' : moment(each.times[0]!)],
          ...(last ? ([['Last', fullDay(last)]] as const) : []),
          ['All of them together', short(r.gives)],
          // What they sign has a floor too. It stands last and says what it is for: on an ordinary day a time brings far more.
          ['Floor, if that price is wrong', `${about({ ...r.least, amount: each.least })} each`],
        ] as const)
      : ([['You get at least', about(r.least)]] as const)),
    ...(r.price && r.ask.do !== 'stop' && !each ? ([[`At worst, for one ${r.ask.coin}`, priceWords(r.price)]] as const) : []),
    ['Our fee', cmp(r.fee, '0') === 0 ? 'None' : `${share(r.fee)}, already taken off`],
    ...networkTakes(r, fuelPrice),
    ['It ends by itself', moment(r.ends)],
  ];
}
/** What the wallet is about to ask, one line each, so that nobody meets a window they don't understand. */
function permission(p: Permit, gives: string): string {
  const coin = p.asset === 'USDC' ? 'dollars' : p.asset,
    fee = 'Takes a network fee.';
  // Not all of it is for orders from here then, so nobody promises that.
  if (p.before !== undefined)
    return `Your wallet allows ${short({ asset: p.asset, amount: p.before })} of it already, and another app may use that too. ${
      cmp(p.most, p.before) > 0 ? 'The rest comes on top, for orders you confirmed here. ' : ''
    }${fee}`;
  const others = cmp(p.most, gives) > 0 ? 'For this one and your others that still wait. ' : '';
  return `${others}Up to that much of your ${coin} may be taken, and only for orders you confirmed. ${fee}`;
}
export function asksOf(r: WalletReviewed): readonly (readonly [string, string])[] {
  const p = r.permits[0],
    signs = r.asks - r.transactions,
    others = r.transactions - (p ? 1 : 0),
    plan = r.ask.do === 'repeat' || r.ask.do === 'stop';
  return [
    ...(signs > 0 ? ([['Sign the order', 'Free. It says exactly this trade, and nothing else.']] as const) : []),
    ...(p ? ([[`Permission for ${short({ asset: p.asset, amount: p.most })}`, permission(p, r.gives.amount)]] as const) : []),
    ...(others > 0
      ? ([
          [
            plan ? 'Start the order' : 'One more step',
            `${others === 1 ? 'It is' : `${others} times. They are`} written into the network, where only you can end it. Takes a network fee.`,
          ],
        ] as const)
      : []),
  ];
}
export const endsHow = (r: Pick<WalletReviewed, 'ask' | 'permits'>): string =>
  `${
    r.ask.do === 'repeat' || r.ask.do === 'stop'
      ? 'You can stop it at any time, for a network fee.'
      : r.ask.do === 'now'
        ? 'After that it can’t trade any more.'
        : 'You can stop it for free as long as it hasn’t traded.'
  }${r.permits.length ? ' You take the permission away in Money, under “From your wallet”.' : ''}`;

/** `good`: over and well. `wait`: something is still to come. `doubt`: nobody can be sure, or it needs them. `over`: over, and nothing came of it. */
export type Tone = 'good' | 'wait' | 'doubt' | 'over';
const STATE: Record<WalletState, readonly [string, Tone]> = {
  'getting ready': ['Getting ready', 'wait'],
  'half way': ['Not finished', 'doubt'],
  waits: ['Waits', 'wait'],
  runs: ['Goes on', 'wait'],
  traded: ['Traded', 'good'],
  stopping: ['Stopped, but not for certain', 'doubt'],
  stopped: ['Stopped', 'over'],
  ended: ['Its time is over', 'over'],
  refused: ['Turned down', 'over'],
  unsure: ['Not certain yet', 'doubt'],
  'not there': ['Nothing arrived so far', 'doubt'],
};
export const stateOf = (x: WalletOrder): readonly [string, Tone] =>
  x.stuck
    ? [
        x.stuck.is === 'money'
          ? `Not enough ${coins(x)} for it`
          : x.stuck.is === 'permission'
            ? 'Its permission is missing'
            : 'Can’t trade now',
        'doubt',
      ]
    : x.turnedDown
      ? ['Turned down, but could still trade', 'doubt']
      : x.state === 'stopping' && !x.may.includes('rule out')
        ? ['Stopped, not final yet', 'wait']
        : x.state === 'traded' && !x.final
          ? ['Traded, not final yet', 'wait']
          : x.state === 'runs' && x.times
            ? [`${x.times.done} of ${x.times.all} done`, 'wait']
            : x.state === 'waits' && x.do === 'now'
              ? ['Looks for the best price', 'wait']
              : x.state === 'ended' && x.times
                ? [`${x.times.done} of ${x.times.all} traded`, x.times.done ? 'good' : 'over']
                : STATE[x.state];
const coins = (x: WalletOrder): string => (x.gives.asset === 'USDC' ? 'dollars' : x.gives.asset);
/** What keeps one that waits from trading, and what helps. Nobody may count on it without having read this. */
function stuckSays(x: WalletOrder): string | null {
  if (!x.stuck || x.stuck.is === 'other') return null;
  const [has, needs] = [x.stuck.has, x.stuck.needs].map((amount) => short({ ...x.gives, amount })),
    none = cmp(x.stuck.has, '0') === 0;
  if (x.stuck.is === 'permission')
    return `${none ? 'Your wallet doesn’t allow its money to be taken any more' : `Your wallet allows only ${has} to be taken`}, and it needs ${needs}. Until you allow it again it can’t trade.`;
  // What is left over from selling all of it is no amount that anybody reads.
  const left =
    none || cmp(mul(x.stuck.has, '10000', 'ceil'), x.stuck.needs) < 0
      ? `There ${coins(x) === 'dollars' ? 'are no dollars' : `is no ${coins(x)}`} left in your wallet`
      : `Your wallet holds only ${has}`;
  if (x.do === 'stop')
    return left.startsWith('There')
      ? `${left}, so this stop sells nothing. Put ${needs} back, or stop it.`
      : `${left}, and this stop sells ${needs} or nothing. So now it sells nothing. Put the rest back, or stop it and set one for what is there.`;
  if (x.times) return `${left}, and each time takes ${needs}. The next one is left out unless enough is there by then.`;
  return `${left}, and this needs ${needs}. It can trade again as soon as that is there.`;
}
/** On Home, over its name: what they would otherwise count on. */
export const failsWords = (x: WalletOrder): string =>
  x.do === 'stop'
    ? `Your ${x.coin} stop sells nothing now`
    : x.times
      ? `Your next ${x.coin} buy would be left out`
      : `Your ${x.coin} order can’t trade now`;
export function meansOf(x: WalletOrder): string | null {
  const stuck = stuckSays(x);
  if (stuck) return x.words ? `${x.words} ${stuck}` : stuck;
  if (x.words) return x.words;
  const gives = short(x.gives);
  switch (x.state) {
    case 'getting ready':
      return 'The network is writing it down. You can leave this page.';
    case 'half way':
      return 'It stopped before the end. Nothing has traded, and your money is still in your wallet. Go on where it stopped, or put it away.';
    case 'waits':
      return x.do === 'stop'
        ? `Once one ${x.coin} costs ${x.price ? priceWords(x.price) : 'that much'} or less, all of it is sold or nothing is. Until then it stays in your wallet. Our service has to be running at that moment, and the network needs a fresh price.`
        : `${gives} stays in your wallet until it trades. Keep it there, or it can’t trade.${x.do === 'at price' ? ' It waits even while we are away.' : ''}`;
    case 'runs':
      return 'It takes the money from your wallet each time, so keep enough there. A time with too little is left out.';
    case 'traded':
      return x.final ? null : 'The network can still take this back for a few minutes.';
    case 'stopping':
      return null;
    case 'stopped':
      return 'It can’t trade any more.';
    case 'ended':
      return x.got ? null : 'It didn’t trade, and your money never left your wallet.';
    case 'refused':
      return 'It didn’t trade, and your money never left your wallet.';
    case 'unsure':
      return 'Nobody can say yet whether it arrived, so don’t order it a second time. This page asks again by itself.';
    case 'not there':
      return `Nobody has it so far. The first try may still come in until ${moment(x.ends)}. Trying again sends the very same order, so it can’t trade twice.`;
  }
}
/** What still comes, for a line in a list. */
export function underOf(x: WalletOrder): string {
  const [state] = stateOf(x);
  if (x.stuck) return state;
  if (x.state === 'runs' && x.times) return x.times.next ? `${state}, next ${moment(x.times.next)}` : state;
  if (x.state === 'waits') return x.do === 'now' ? state : `Waits until ${fullDay(x.ends)}`;
  return state;
}
export const isOver = (x: WalletOrder): boolean => x.final || ['stopped', 'ended', 'refused'].includes(x.state);
/** It stands for them as it should, and nothing has to be looked at. */
export const waitsWell = (x: WalletOrder): boolean => !x.stuck && ['waits', 'runs', 'getting ready'].includes(x.state);
export const DOES: Record<Exclude<WalletAct, 'go on'>, string> = {
  stop: 'Stop it',
  drop: 'Put it away',
  'rule out': 'Make certain that it can’t trade',
};
export const costsOf = (x: WalletOrder): string | null =>
  x.may.includes('stop')
    ? x.stopping === 'signature'
      ? 'Stopping it is one signature, and free.'
      : 'Stopping it takes one or two transactions: the second takes its permission away. Each costs a network fee.'
    : x.may.includes('rule out')
      ? 'Making certain takes one transaction, for a network fee.'
      : null;
export const allows = (p: Permit): readonly [string, string] => [
  `Up to ${short({ asset: p.asset, amount: p.most })}`,
  `${p.for === 'orders' ? 'For orders you signed' : 'For what repeats, and for stops'}${
    p.needed === null
      ? !p.others
        ? ''
        : p.others.cut === null
          ? '. Another app may use it too'
          : cmp(p.others.cut, '0') === 0
            ? '. No order here needs it, but another app may'
            : `. Orders here need ${short({ asset: p.asset, amount: p.others.cut })} of it, and another app may use the rest`
      : cmp(p.needed, '0') === 0
        ? '. Nothing needs it now'
        : cmp(p.needed, p.most) > 0
          ? `. Orders need ${short({ asset: p.asset, amount: p.needed })}, so not all of them can trade`
          : `. Orders need ${short({ asset: p.asset, amount: p.needed })} of it`
  }`,
];
/** The press that lets more be taken again, and what they read beside it: the whole figure, also of what else waits. */
export const raises = (x: WalletOrder): { press: string; says: string } | null => {
  if (!x.raise) return null;
  const [now, to] = [x.raise.now, x.raise.to].map((amount) => short({ ...x.gives, amount }));
  return {
    press: `Allow ${to}`,
    says: `Your wallet then allows ${to} to be taken instead of ${now}. That is all the ${coins(x)} your ${x.times || x.do === 'stop' ? 'repeated orders and stops' : 'waiting orders'} still need, and no more. It costs a network fee.`,
  };
};
/** The press that takes back what no order here needs. Whether another app does is known only to whoever uses it. */
export const cuts = (all: readonly Permit[]) => ({
  each: all.flatMap((p) => {
    const to = p.others?.cut;
    if (to == null) return [];
    const [now, only] = [p.most, to].map((amount) => short({ asset: p.asset, amount }));
    return [{ p, to, press: cmp(to, '0') === 0 ? `Take back the ${now}` : `Allow only ${only} instead of ${now}` }];
  }),
  says: 'You can set it to just what your orders here need. Do that only if no other app of yours still needs the rest: an order there could not trade any more.',
});
/** After a press that ends something, until the list has it. */
export const WENT = 'It went out. The network is counting it, and this page says so in a moment. No second press needed.';
/** Under the ways to take permissions away. */
export const TAKES_AWAY =
  'Each costs a network fee. With everything taken away nothing that waits can trade. A signed order can again once you allow it, but what repeats and every stop has to be set anew.';
/** Money that lies apart. It need not be from an order: anybody can send some there. */
export const liesApart = (all: readonly Sum[]): string =>
  `${all.map(sum).join(' and ')} ${all.length === 1 ? 'lies' : 'lie'} in your order account, and nothing that still trades needs it. Only you can take it back, with one transaction for a network fee.`;
/** What goes with it. Nobody may find out afterwards that their weekly buy is over. */
export const endsToo = (all: readonly { ends?: readonly string[] }[], items: readonly WalletOrder[]) => {
  const ids = [...new Set(all.flatMap((x) => x.ends ?? []))],
    shown = items.filter((x) => ids.includes(x.id)),
    lost = ids.length - shown.length;
  return ids.length
    ? {
        words: `Bringing it back also ends ${ids.length === 1 ? 'this order' : `these ${ids.length} orders`} for good.${
          lost ? ` ${lost === 1 ? 'One' : lost} of them can’t be shown here.` : ''
        }`,
        shown,
      }
    : null;
};
/** Of an order that was put away, or never was. What was allowed for it may still be there, and this is where somebody looks for it. */
export const GONE_NOW = 'This isn’t here any more. If your wallet still allows money for it, take that back below.';

/** The rows of the page of one order. */
export function orderFacts(x: WalletOrder): readonly (readonly [string, string])[] {
  const traded = x.state === 'traded',
    // Called off for good, but for the few minutes in which the network could take that back.
    over = isOver(x) || traded || (x.state === 'stopping' && !x.may.includes('rule out')),
    nothing = over && !x.got && !traded,
    // Of one that repeats and is over, only what went: the rest never left.
    went = x.times && over ? { ...x.gives, amount: mul(x.times.gives, String(x.times.done), 'floor') } : null;
  return [
    ...(x.got ? ([['You got', sum(x.got)]] as const) : []),
    went
      ? ['It took', `${short(went)}, ${x.times!.done} of ${x.times!.all} times`]
      : [x.times ? 'All of them together' : nothing ? 'It was for' : traded ? 'It took' : 'It may take', short(x.gives)],
    ...(x.times?.next && !over ? ([['Next', moment(x.times.next)]] as const) : []),
    ...(x.least && !over && !x.got ? ([['You get at least', about(x.least)]] as const) : []),
    ...(x.at ? ([[x.state === 'half way' ? 'Begun' : 'Ordered', moment(x.at)]] as const) : []),
    ...(over ? [] : ([['It ends by itself', moment(x.ends)]] as const)),
  ];
}
const PART = {
  comes: ['To come', 'wait'],
  open: ['Now', 'wait'],
  traded: ['Traded', 'good'],
  missed: ['Left out', 'over'],
  stopped: ['Stopped', 'over'],
} as const satisfies Record<string, readonly [string, Tone]>;
export const eachWords = (e: NonNullable<WalletOrder['each']>[number], asset: string): readonly [string, Tone] => [
  e.got ? sum({ asset, amount: e.got }) : PART[e.state][0],
  PART[e.state][1],
];
/** What is still open of the same order from before. It stands before the press. */
export const openSays = (x: WalletOrder): string =>
  x.state === 'unsure'
    ? `“${nameOf(x)}” from ${moment(x.at ?? x.ends)} has no answer yet. It may still trade until ${moment(x.ends)}.`
    : x.state === 'half way'
      ? `“${nameOf(x)}” from ${moment(x.at ?? x.ends)} isn’t finished. You can go on with it.`
      : x.state === 'runs' || x.state === 'waits'
        ? `“${nameOf(x)}” is there already. This would be a second one.`
        : `“${nameOf(x)}” from ${moment(x.at ?? x.ends)} is still open.`;
