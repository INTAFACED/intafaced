/**
 * What lies in a person's wallet on the network where its own orders trade, for their total. Where that is a network whose coins the total counts anyway,
 * there is nothing to add. The engine that reads that wallet comes in a file of its own (`live/from-wallet`), so it is joined where the page is put
 * together (`live/index.ts`).
 */
import { add, dec, ratio, str, ZERO, type Scaled } from '../../../data/decimal';
import { eachAt } from '../../base/cents.ts';
import type { Dec } from '../../plug';
import type { Sum, WalletNow, WalletTrade, WalletTrades } from '../../plug/from-wallet';
import { owner, userId } from '../services';
import { has, kept, LOADING, map, perObject, type Answer, type Get, type Store } from '../store';
import type { Coin } from './have';
import type { Moved } from './moved';
import { createPlaceMemory, isPast } from './place-memory';

interface Joined {
  /** Whether its service runs. */
  readonly runs: Store<Answer<boolean>>;
  readonly now: Store<Answer<WalletNow>>;
  /** What its orders put apart, and what comes back to the wallet only by a press. No wallet shows it. */
  readonly aside: Store<Answer<readonly Sum[]>>;
  /** The network's own coin there, which pays for every move and isn't among the coins it trades. Asked of the open wallet where the service didn't say it. */
  readonly fuel: (addressAndChain: string) => Store<Answer<Dec>>;
  /** Everything its orders traded. */
  readonly trades?: Store<Answer<WalletTrades>>;
}
let joined: Joined | null = null;
/** Said once, where the page is put together (`live/index.ts`). */
export const asksOrdersWallet = (one: Joined | null): void => void (joined = one);

export interface InOrders {
  /** The network's name. */
  readonly on: string;
  readonly address: string;
  readonly coins: readonly Coin[];
  readonly unread: readonly string[];
}
const FUEL = 'ETH';
/**
 * The name of the network where each of this person's wallets last had something of its own. Empty: nothing lay on a network of its own. A sign-out leaves
 * one yes for all of them (`left-behind.ts`), which goes for every wallet that wasn't read since.
 */
const memory = createPlaceMemory('orders-at');
const walletOf = (user: string, address: string): string => `${user} ${address.toLowerCase()}`;
/**
 * Only its owner's keys move it, so nothing that is wrong with our service touches it. Whoever misses it in their total has to read that. `late`: the
 * service answers, and tells no amount before it has caught up. It says so itself.
 */
const away = (late?: string | null) =>
  ({
    missing: 'unread',
    why: `${late ?? 'Our service for it is down right now.'} The money is still in your wallet and will show here again.`,
  }) as const;
const AWAY = away();
/** Nothing lay there when this browser last heard of it, and since then something can have come from another device. */
const HAD_NOTHING = { missing: 'unread', why: 'It was empty at the last check.' } as const;
/** Whether somebody has that wallet, and it said what it is. `null`: there is none, or nobody ever heard here of a service for it. */
function readyNow(get: Get, { runs: runsNow, now: wallet }: Joined, user: string, address: string): Answer<WalletNow> | null {
  const [of, runs] = [walletOf(user, address), get(runsNow)];
  const last = memory.last(of);
  const had = memory.had(of) || (last === null && memory.had(user));
  const hadNothing = (last ?? memory.last(user))?.length === 0;
  if (!has(runs)) return runs.missing === 'loading' ? LOADING : had ? AWAY : hadNothing ? HAD_NOTHING : null;
  if (!runs.value) return had ? AWAY : null;
  const now = get(wallet);
  if (!has(now)) return now.missing === 'loading' ? LOADING : hadNothing ? HAD_NOTHING : AWAY;
  return now;
}
/** `counted`: the networks whose coins stand in the total already. Null: nothing lies there that isn't counted. */
export function inOrders(get: Get, counted: readonly number[]): Answer<InOrders> | null {
  const [user, { address }] = [get(userId), get(owner)];
  if (!joined || user === null || address === null) return null;
  const now = readyNow(get, joined, user, address);
  if (now === null || !has(now)) return now;
  const { wallet, chainId, network, have, reading, late, fuel: told } = now.value;
  const none = () => (memory.keep(walletOf(user, address), []), isPast(now) ? HAD_NOTHING : null);
  if (wallet !== 'ready' || chainId === undefined) return none();
  if (reading) return LOADING;
  const [put, isCounted] = [get(joined.aside), counted.includes(chainId)];
  const fuel = isCounted ? null : told !== undefined ? { ...now, value: told } : get(joined.fuel(`${address} ${chainId}`));
  const reads = [now, ...(has(put) ? [put] : []), ...(fuel && has(fuel) ? [fuel] : [])];
  if (!isCounted && Object.keys(have).length === 0) return away(late);
  if (fuel && !has(fuel) && fuel.missing === 'loading') return LOADING;
  const all = new Map<string, Scaled>();
  const lies = (asset: string, amount: Dec) => void all.set(asset, add(all.get(asset) ?? ZERO, dec(amount) ?? ZERO));
  if (!isCounted) for (const [asset, amount] of Object.entries(have)) lies(asset, amount);
  if (fuel && has(fuel)) lies(FUEL, fuel.value);
  if (has(put)) for (const { asset, amount } of put.value) lies(asset, amount);
  const coins = [...all].flatMap(([asset, amount]): Coin[] => (amount === ZERO ? [] : [{ asset, amount: str(amount), sure: true }]));
  const unread = fuel && !has(fuel) ? [FUEL] : [];
  if (coins.length === 0 && unread.length === 0) return none();
  const on = network ?? 'another network';
  memory.keep(walletOf(user, address), [on]);
  return {
    value: { on, address, coins, unread },
    at: Math.min(...reads.map((one) => one.at)),
    ...(reads.some((one) => one.late) ? { late: true } : {}),
  };
}

export interface Ordered {
  readonly rows: readonly Moved[];
  /** Null: nothing is missing. */
  readonly unread: string | null;
  readonly note: string;
}
/** One trade as one line, like a coin that was bought at the exchange. Without its time it can stand in no list. */
const lineOf = perObject((one: WalletTrade & { readonly at: number }): Omit<Moved, 'proof'> => {
  const [gave, came] = [dec(one.gives.amount) ?? ZERO, dec(one.got.amount) ?? ZERO],
    [coins, dollars] = one.side === 'buy' ? [came, gave] : [gave, came],
    each = ratio(dollars, coins);
  return {
    id: `ordered:${one.id}`,
    at: one.at,
    kind: 'spot',
    what: 'trade',
    state: 'done',
    words: `${one.coin}-USDC ${one.side === 'buy' ? 'bought' : 'sold'}`,
    more: each === null ? null : `${str(coins)} at ${eachAt(str(each))}`,
    market: `${one.coin}-USDC`,
    asset: one.coin,
    amount: null,
    where: 'orders',
    legs: [
      { where: 'orders', asset: one.gives.asset, amount: -gave },
      { where: 'orders', asset: one.got.asset, amount: came },
    ],
    // what CoW, its solvers and our fee took is in the price: `got` is what came in after all of it
    fee: null,
    arrives: { asset: one.got.asset, amount: came },
    ...(each === null ? {} : { each: { asset: one.coin, price: each } }),
    closed: ZERO,
    funding: ZERO,
    to: null,
    other: null,
  };
});
const isTimed = (one: WalletTrade): one is WalletTrade & { readonly at: number } => one.at !== null;
type Given = NonNullable<WalletTrades['given']>;
/** What we put into it at one moment, a line for each coin: wrapped or not, ETH is one coin here. */
const givenLines = perObject((given: Given): readonly Moved[] => {
  const all = new Map<string, { at: number; asset: string; amount: Scaled }>();
  for (const { at, asset, amount } of given) {
    const id = `given:${at}:${asset}`;
    all.set(id, { at, asset, amount: add(all.get(id)?.amount ?? ZERO, dec(amount) ?? ZERO) });
  }
  return [...all].map(([id, { at, asset, amount }]) => ({
    id,
    at,
    kind: 'in',
    what: 'deposit',
    state: 'done',
    grant: true,
    name: 'INTAFACED',
    words: `${asset} added`,
    more: 'From us. Not real money',
    market: null,
    asset,
    amount: str(amount),
    where: 'orders',
    legs: [{ where: 'orders', asset, amount }],
    fee: null,
    closed: ZERO,
    funding: ZERO,
    to: null,
    other: null,
  }));
});
/** Two ask, with what answers now and with what was said before. Most of the time it is the same. */
const orderedOf = kept(({ trades: { list, more, given }, on }: { trades: WalletTrades; on: string }): Ordered => {
  const timed = list.filter(isTimed);
  return {
    rows: [
      ...timed.map((one) => ({ ...lineOf(one), proof: { words: `On ${on}`, value: one.transaction, link: one.proof } })),
      ...givenLines(given ?? []),
    ],
    unread:
      given === null
        ? 'Deposits to your wallet for orders couldn’t be read'
        : timed.length < list.length
          ? 'The times of some wallet trades are still loading'
          : null,
    note: more
      ? `On ${on} only your last ${list.length} order fills are listed, all costs included in their price`
      : `On ${on} only ${given ? 'what we added and ' : ''}your order fills are listed, all costs included in their price`,
  };
}, 2);
/**
 * What orders from the person's own wallet traded, and what we put into it, for the list of what happened. `isListed`: the wallet's own list has that network, and tells of the same
 * trades there. Null: there is nothing to tell, or it is told already.
 */
export function ordersTraded(get: Get, isListed: (chainId: number) => boolean): Answer<Ordered> | null {
  const [user, { address }] = [get(userId), get(owner)];
  if (!joined?.trades || user === null || address === null) return null;
  const now = readyNow(get, joined, user, address);
  if (now === null || !has(now)) return now;
  const { wallet, chainId, network } = now.value;
  if (wallet !== 'ready' || chainId === undefined || isListed(chainId)) return null;
  return map(get(joined.trades), (trades) => orderedOf({ trades, on: network ?? 'another network' }));
}
