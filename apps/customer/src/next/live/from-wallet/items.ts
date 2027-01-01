/** What the service says of orders from a wallet, as the screens know it. */
import type { BegunView, DeskView, OrderView, PlanView, TradesView, WalletView } from '@intafaced/onchain-desk-contract';
import { endsWithHome, takenBy } from '@intafaced/onchain-desk-contract/signed';
import { NETWORK } from '@intafaced/onchain-desk-contract';
import { parseUnits } from 'viem';
import { add, compare, dec, ratio, str, ZERO } from '../../../data/decimal';
import { eachAt } from '../../base/cents.ts';
import type { Dec } from '../../plug';
import type { Every, Permit, Put, Sum, WalletAsk, WalletOrder, WalletState, WalletTrade, WalletTrades } from '../../plug/from-wallet';
import { COUNTING, ofOrderNote, ofPlanNote } from './notes';

/** The app calls a coin by its own name: wrapped ETH is the ETH that a wallet can trade with. */
export const coinOf = (symbol: string): string => (symbol === 'WETH' ? 'ETH' : symbol);
export const DOLLARS = 'USDC';
export const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
export const tokenAt = (desk: DeskView, address: string) => desk.tokens.find((t) => same(t.address, address)) ?? null;
const tokenKnown = (address: string) => NETWORK.tokens.find((t) => same(t.address, address));
export const tokenOf = (desk: DeskView, coin: string) => desk.tokens.find((t) => coinOf(t.symbol) === coin) ?? null;
/** The coins that trade against dollars there. */
export const coinsOf = (desk: DeskView): string[] =>
  tokenOf(desk, DOLLARS) ? desk.tokens.map((t) => coinOf(t.symbol)).filter((c) => c !== DOLLARS) : [];

const named = (desk: DeskView, address: string, amount: Dec): Sum => ({ asset: coinOf(tokenAt(desk, address)?.symbol ?? '?'), amount });
/** Dollars for one coin, in the digits it is written with. Null: there is nothing to divide. */
export function priceOf(dollars: Dec, coins: Dec): Dec | null {
  const [d, c] = [dec(dollars), dec(coins)];
  const one = d === null || c === null || c === ZERO ? null : ratio(d, c);
  return one === null ? null : eachAt(str(one));
}
/** The network's own page of a transaction. A network nobody here knows has none. */
const EXPLORERS: Readonly<Record<number, string>> = { 11155111: 'https://sepolia.etherscan.io' };
export const proofOf = (desk: DeskView, transaction: string | null | undefined): string | null =>
  transaction && desk.practice === null && EXPLORERS[desk.chainId] ? `${EXPLORERS[desk.chainId]}/tx/${transaction}` : null;

/** Where the orders trade, as it stands in "on …". On a network of our own nobody finds anything by the public one's name. */
const NAMES: Readonly<Record<number, string>> = { 11155111: 'Ethereum Sepolia' };
export const networkOf = (desk: DeskView): string | null => (desk.practice ? 'our own network' : (NAMES[desk.chainId] ?? null));

const ORDER: Record<OrderView['state'], WalletState> = {
  stored: 'waits',
  open: 'waits',
  cancelling: 'stopping',
  filled: 'traded',
  cancelled: 'stopped',
  expired: 'ended',
  refused: 'refused',
};
const CALLED_BACK =
  'It was called back, but somebody who had it already could still trade it until its time is over. Until then its money counts as needed. Make certain that it can’t trade, and that ends too.';
export const TAKES_BACK = 'It can’t trade any more, but for about a quarter of an hour the network can still take that back.';
/**
 * Whether the network can't take it back any more. A service that doesn't say so yet leaves an end open, for as long as the order could have lasted and
 * some minutes more: nobody reads "stopped" about one that still trades.
 */
export const FINAL_MS = 20 * 60_000;
const settled = (x: OrderView | PlanView, ends: number, now: number): boolean =>
  'settled' in x && typeof x.settled === 'boolean' ? x.settled : now > ends + FINAL_MS;
/** `v`: the wallet it leaves from, to say what keeps it from trading. */
export function ofOrder(desk: DeskView, o: OrderView, now: number, v: WalletView | null = null): WalletOrder {
  const buys = tokenAt(desk, o.sellToken)?.symbol === DOLLARS,
    gives = named(desk, o.sellToken, o.sellAmount),
    least = named(desk, o.buyToken, o.atLeast),
    ends = o.validTo * 1000,
    // It was dropped or turned down, but whoever has it already could still fill it. The service says until when: this clock may be ahead of the network's.
    may = o.mayStillTrade,
    is: WalletState = may ? 'stopping' : ORDER[o.state],
    final = is === 'traded' ? (o.fill?.settled ?? false) : settled(o, ends, now),
    state: WalletState = is === 'stopped' && !final ? 'stopping' : is,
    says = ofOrderNote(o, v);
  return {
    id: o.uid,
    do: o.kind === 'swap' ? 'now' : 'at price',
    side: buys ? 'buy' : 'sell',
    coin: buys ? least.asset : gives.asset,
    gives,
    least,
    price: o.kind === 'limit' ? (buys ? priceOf(gives.amount, least.amount) : priceOf(least.amount, gives.amount)) : null,
    at: Date.parse(o.createdAt),
    ends,
    state,
    final: !['waits', 'stopping'].includes(state) && final,
    words: may
      ? (says.words ?? CALLED_BACK)
      : is === 'stopped' && !final
        ? // Where nobody has looked up yet whether it traded before, the note says so.
          o.note?.startsWith('It can’t')
          ? o.note
          : TAKES_BACK
        : is === 'ended' && !final
          ? 'Its time is over. In about a quarter of an hour it is certain that it didn’t trade.'
          : says.words,
    ...(state === 'waits' && says.stuck ? { stuck: says.stuck } : {}),
    ...(o.state === 'stored' && !may ? { unsent: true as const } : {}),
    ...(may && o.state === 'refused' ? { turnedDown: true as const } : {}),
    got: o.fill ? named(desk, o.buyToken, o.fill.bought) : null,
    may: may ? ['rule out'] : state === 'waits' ? ['stop'] : [],
    stopping: may ? 'transaction' : 'signature',
    proof: proofOf(desk, o.fill?.transaction),
  };
}
const PART = { upcoming: 'comes', open: 'open', filled: 'traded', missed: 'missed', cancelled: 'stopped' } as const;
export function ofPlan(desk: DeskView, p: PlanView, now: number, v: WalletView | null = null): WalletOrder {
  const buys = tokenAt(desk, p.sellToken)?.symbol === DOLLARS,
    each = dec(p.sellPerPart) ?? ZERO,
    gives = named(desk, p.sellToken, str(each * BigInt(p.partsInAll))),
    coin = buys ? coinOf(tokenAt(desk, p.buyToken)?.symbol ?? '?') : gives.asset,
    fills = p.parts.flatMap((x) => (x.fill ? [x.fill] : [])),
    // Of a long one only some parts are listed. What isn't there isn't counted as nothing.
    whole = p.parts.length >= p.partsInAll || fills.length >= p.partsFilled,
    got = fills.length && whole ? named(desk, p.buyToken, str(fills.reduce((n, f) => add(n, dec(f.bought) ?? ZERO), ZERO))) : null,
    traded = p.partsFilled > 0,
    ends = p.endsAt * 1000,
    // As long as the account agrees to it, money can still be taken for it. So it isn't over, and it can be stopped.
    over = (p.state === 'stopped' || p.state === 'finished') && !p.canStop && settled(p, ends, now),
    // While it still catches up it can't say whether a sale went through, and nothing may be concluded from that.
    unsure = p.note?.startsWith('We cannot tell yet whether it traded') ?? false,
    says = ofPlanNote(p, v),
    state: WalletState = unsure
      ? 'unsure'
      : p.state === 'stopped'
        ? over
          ? 'stopped'
          : 'stopping'
        : p.kind === 'stop'
          ? traded
            ? 'traded'
            : p.state === 'finished'
              ? 'ended'
              : 'waits'
          : p.state === 'active'
            ? 'runs'
            : p.state === 'settling'
              ? 'runs'
              : 'ended';
  const open = p.parts.find((x) => x.state === 'open' || x.state === 'upcoming');
  return {
    id: p.id,
    do: p.kind,
    side: buys ? 'buy' : 'sell',
    coin,
    gives,
    // What a repeated one is bound to is only a floor against a broken price, far below what it brings on an ordinary day.
    least: p.atLeast === null || p.kind === 'repeat' ? null : named(desk, p.buyToken, p.atLeast),
    price: p.trigger,
    at: null,
    ends,
    state,
    final: over && !unsure,
    words: says.words ?? (state === 'stopping' ? TAKES_BACK : state === 'traded' && !got ? COUNTING : null),
    ...((state === 'waits' || state === 'runs') && says.stuck ? { stuck: says.stuck } : {}),
    got,
    ...(p.kind === 'repeat'
      ? {
          each: p.parts.map((x) => ({ at: x.from * 1000, state: PART[x.state], got: x.fill?.bought ?? null })),
          times: {
            done: p.partsFilled,
            all: p.partsInAll,
            next: open && p.state === 'active' ? open.from * 1000 : null,
            gives: p.sellPerPart,
          },
        }
      : {}),
    // A stop that sold has nothing left to end. Should the network take its sale back, it waits again, and can be stopped again.
    may: p.canStop && state !== 'traded' ? ['stop'] : [],
    stopping: 'transaction',
    proof: proofOf(desk, fills.at(-1)?.transaction ?? p.transaction),
  };
}
/** What can't trade stands first: somebody may count on it. Then what they could still have to do something about, what waits, and what only has to settle. */
const RANK = (x: WalletOrder): number =>
  x.stuck
    ? 0
    : x.final
      ? 4
      : ['half way', 'not there', 'unsure'].includes(x.state) ||
          x.may.includes('rule out') ||
          (x.state === 'stopping' && x.may.includes('stop'))
        ? 1
        : ['traded', 'stopping'].includes(x.state)
          ? 3
          : 2;
/** `allows`: its permission was given already. Nothing takes that back by itself. */
const ALLOWS =
  ' Your wallet already allows money to be taken for it. Once you put it away, take that back where you see what your wallet allows.';
export const halfWay = (allows: boolean): string =>
  `It stopped before the end. Nothing was ordered, and your money is still in your wallet. Go on where it stopped, or put it away.${allows ? ALLOWS : ''}`;
/** Of one that a transaction places, and that this page knows only from our service: it may be on its way. */
const NOT_SEEN =
  'It isn’t set up so far. The network shows no order of it, and your money is still in your wallet. If something of your wallet is still on its way, wait for that first. Then go on where it stopped, or put it away.';
/** Whoever has it open there can still say yes, and nobody can call that back from here. */
const OPEN =
  'This order is still open in a wallet, maybe on your other device. Finish it there, or put it away. Whatever you confirmed there before can still arrive.';
const TOO_OLD =
  'It stopped before the end. Nothing was ordered, and your money is still in your wallet. Its price is from back then, so put it away and order it anew if you still want it.';
const DAYS: Readonly<Record<number, Every>> = { 1: 'day', 7: 'week', 30: 'month' };
/** What they asked for back then. Null: this app never asks for one like it. */
export function askOf(desk: DeskView, b: BegunView): WalletAsk | null {
  const [sell, buy] = [tokenAt(desk, b.sellToken), tokenAt(desk, b.buyToken)].map((t) => t && coinOf(t.symbol)),
    [give, opened, days] = [b.sellAmount, b.beganAt * 1000, b.validForSeconds / 86_400];
  if (!sell || !buy || (sell === DOLLARS) === (buy === DOLLARS)) return null;
  const side = sell === DOLLARS ? 'buy' : 'sell',
    coin = side === 'buy' ? buy : sell;
  if (b.kind === 'swap') return { do: 'now', side, coin, give, opened };
  if (b.kind === 'repeat') {
    const every = DAYS[(b.everySeconds ?? 0) / 86_400];
    return every && side === 'buy' ? { do: 'repeat', side, coin, give, every, times: b.parts, opened } : null;
  }
  if (b.price === null || !Number.isInteger(days)) return null;
  if (b.kind === 'limit') return { do: 'at price', side, coin, give, price: b.price, days, opened };
  return side === 'sell' ? { do: 'stop', side, coin, give, price: b.price, days, opened } : null;
}
/** One that was confirmed, and whose owner left before its last step. `[]`: it isn't one of this app's. */
export function ofBegun(desk: DeskView, w: WalletView, b: BegunView): WalletOrder[] {
  const ask = askOf(desk, b);
  if (!ask) return [];
  const each = dec(b.sellAmount) ?? ZERO,
    of = w.balances.find((x) => same(x.token, b.sellToken)),
    allows = (ask.do === 'repeat' || ask.do === 'stop' ? of?.planApproval : of?.orderApproval) === 'high';
  return [
    {
      id: b.id,
      do: ask.do,
      side: ask.side,
      coin: ask.coin,
      gives: named(desk, b.sellToken, str(each * BigInt(b.parts))),
      least: null,
      price: 'price' in ask ? ask.price : null,
      at: b.beganAt * 1000,
      ends: b.endsAt * 1000,
      state: b.placed ? 'getting ready' : b.placed === null ? 'unsure' : 'half way',
      final: false,
      words:
        b.placed !== false
          ? null
          : b.open
            ? OPEN
            : ask.do === 'now'
              ? TOO_OLD
              : ask.do === 'at price'
                ? halfWay(allows)
                : NOT_SEEN + (allows ? ALLOWS : ''),
      got: null,
      may: b.placed !== false ? [] : ask.do === 'now' || b.open ? ['drop'] : ['go on', 'drop'],
      stopping: ask.do === 'repeat' || ask.do === 'stop' ? 'transaction' : 'signature',
      proof: null,
      ...(ask.do === 'repeat' ? { times: { done: 0, all: b.parts, next: null, gives: b.sellAmount } } : {}),
    },
  ];
}
export const itemsOf = (desk: DeskView, w: WalletView, now: number): WalletOrder[] =>
  sorted([
    ...w.orders.map((o) => ({
      ...ofOrder(desk, o, now, w),
      ...(o.state === 'stored' || o.state === 'open' ? raiseOf(w, o.sellToken, 'orders') : {}),
    })),
    ...w.plans.map((p) => ({ ...ofPlan(desk, p, now, w), ...(p.state === 'active' ? raiseOf(w, p.sellToken, 'plans') : {}) })),
  ]);
/** Only where the service says that it's too little, and its figure is what the orders on this page come to. */
function raiseOf(w: WalletView, token: string, of: 'orders' | 'plans'): Pick<WalletOrder, 'raise'> {
  const b = w.late ? undefined : w.balances.find((x) => same(x.token, token)),
    coin = tokenKnown(token),
    all = takenBy(w, token, of);
  if (!b || !coin || all === null || (of === 'orders' ? b.orderApproval : b.planApproval) !== 'low') return {};
  const [now, needs] = of === 'orders' ? [b.allowedForOrders, b.neededForOrders] : [b.allowedForPlans, b.neededForPlans];
  return parseUnits(needs, coin.decimals) === all && parseUnits(now, coin.decimals) < all ? { raise: { now, to: needs } } : {};
}
export const sorted = (all: readonly WalletOrder[]): WalletOrder[] =>
  [...all].sort((a, b) => RANK(a) - RANK(b) || (b.at ?? b.ends) - (a.at ?? a.ends));

/** Only where what the service names is what the orders on this page come to. */
function cutTo(w: WalletView, token: string, of: Permit['for'], [needed, most]: readonly [Dec, Dec]): Dec | null {
  const coin = tokenKnown(token),
    all = coin ? takenBy(w, token, of) : null;
  return coin && all !== null && parseUnits(needed, coin.decimals) === all && all < parseUnits(most, coin.decimals) ? needed : null;
}
export function permitsOf(desk: DeskView, w: WalletView): Permit[] {
  const known = !w.late;
  return w.balances.flatMap((b) => {
    const asset = coinOf(tokenAt(desk, b.token)?.symbol ?? '?');
    return (
      [
        ['orders', b.allowedForOrders, b.neededForOrders, b.orderApproval],
        ['plans', b.allowedForPlans, b.neededForPlans, b.planApproval],
      ] as const
    ).flatMap(([kind, most, needed, how]) =>
      compare(dec(most) ?? ZERO, ZERO) > 0
        ? [
            {
              asset,
              most,
              needed: known && how !== 'unknown' && how !== 'shared' ? needed : null,
              for: kind,
              ...(known && how === 'shared' ? { others: { cut: cutTo(w, b.token, kind, [needed, most]) } } : {}),
            },
          ]
        : [],
    );
  });
}
/** What can come home, and by the service's own rule what ends with it. The check before it is signed goes by the same one. */
export const asideOf = (desk: DeskView, w: WalletView): Put[] =>
  w.balances.flatMap((b) => {
    if (b.home !== 'free' || compare(dec(b.free) ?? ZERO, ZERO) <= 0) return [];
    const coin = tokenAt(desk, b.token),
      ends = coin
        ? w.plans
            .filter((p) => same(p.sellToken, b.token) && endsWithHome(p, parseUnits(b.allowedFromAccount, coin.decimals)))
            .map((p) => p.id)
        : [];
    return [{ ...named(desk, b.token, b.free), ...(ends.length ? { ends } : {}) }];
  });

/** Each trade by itself, also those of an order that has run for years. One against another coin than dollars is none of this app's. */
export const tradesOf = (desk: DeskView, { trades, more, given }: TradesView): WalletTrades => ({
  list: trades.flatMap((one): WalletTrade[] => {
    const [gives, got] = [named(desk, one.sellToken, one.sold), named(desk, one.buyToken, one.bought)],
      buys = gives.asset === DOLLARS;
    if (buys === (got.asset === DOLLARS)) return [];
    return [
      {
        id: one.uid,
        at: one.at === null ? null : one.at * 1000,
        side: buys ? 'buy' : 'sell',
        coin: buys ? got.asset : gives.asset,
        gives,
        got,
        transaction: one.transaction,
        proof: proofOf(desk, one.transaction),
      },
    ];
  }),
  more,
  ...(given === undefined
    ? {}
    : { given: given && given.map(({ symbol, amount, at }) => ({ asset: coinOf(symbol), amount, at: at * 1000 })) }),
});
