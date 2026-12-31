/**
 * What lies in a person's wallet on the network where its own orders trade, for their total. Where that is a network whose coins the total counts anyway,
 * there is nothing to add. The engine that reads that wallet comes in a file of its own (`live/from-wallet`), so it is joined where the page is put
 * together (`live/index.ts`).
 */
import { add, dec, str, ZERO, type Scaled } from '../../../data/decimal';
import type { Dec } from '../../plug';
import type { Sum, WalletNow } from '../../plug/from-wallet';
import { owner, userId } from '../services';
import { has, LOADING, type Answer, type Get, type Store } from '../store';
import type { Coin } from './have';
import { createPlaceMemory } from './place-memory';

interface Joined {
  /** Whether its service runs. */
  readonly runs: Store<Answer<boolean>>;
  readonly now: Store<Answer<WalletNow>>;
  /** What its orders put apart, and what comes back to the wallet only by a press. No wallet shows it. */
  readonly aside: Store<Answer<readonly Sum[]>>;
  /** The network's own coin there, which pays for every move and isn't among the coins it trades. Asked of the open wallet where the service didn't say it. */
  readonly fuel: (addressAndChain: string) => Store<Answer<Dec>>;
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
/** The name of the network where this person's wallet last had something of its own. Empty: nothing lay on a network of its own. */
const memory = createPlaceMemory('orders-at');
/** Only its owner's keys move it, so nothing that is wrong with our service touches it. Whoever finds it missing from their total has to read that. */
const STAYS = 'Its money is still in your wallet, and it shows here again by itself';
const AWAY = { missing: 'unread', why: `Our service for it doesn’t answer right now. ${STAYS}` } as const;
/** It answers, and tells no amount before it has caught up (`balances` in its contract). */
const BEHIND = { missing: 'unread', why: `Our service for it was away and is still reading what happened since. ${STAYS}` } as const;
/** `counted`: the networks whose coins stand in the total already. Null: nothing lies there that isn't counted. */
export function inOrders(get: Get, counted: readonly number[]): Answer<InOrders> | null {
  const [user, { address }] = [get(userId), get(owner)];
  if (!joined || user === null || address === null) return null;
  const known = memory.last(user);
  // whoever never had any doesn't wait for this read, nor hears that it failed
  if (known?.length === 0) {
    const now = get(joined.now);
    if (!has(now) || now.value.wallet !== 'ready') return null;
  }
  const runs = get(joined.runs);
  if (!has(runs)) return runs.missing === 'loading' ? LOADING : known?.length ? AWAY : null;
  if (!runs.value) return known?.length ? AWAY : null;
  const now = get(joined.now);
  if (!has(now)) return now.missing === 'loading' ? LOADING : AWAY;
  const { wallet, chainId, network, have, reading, late, fuel: told } = now.value;
  const none = () => (memory.keep(user, []), null);
  if (wallet !== 'ready' || chainId === undefined) return none();
  if (reading) return LOADING;
  const [put, isCounted] = [get(joined.aside), counted.includes(chainId)];
  const fuel = isCounted ? null : told !== undefined ? { ...now, value: told } : get(joined.fuel(`${address} ${chainId}`));
  const reads = [now, ...(has(put) ? [put] : []), ...(fuel && has(fuel) ? [fuel] : [])];
  if (!isCounted && Object.keys(have).length === 0) return late ? BEHIND : AWAY;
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
  memory.keep(user, [on]);
  return {
    value: { on, address, coins, unread },
    at: Math.min(...reads.map((one) => one.at)),
    ...(reads.some((one) => one.late) ? { late: true } : {}),
  };
}
