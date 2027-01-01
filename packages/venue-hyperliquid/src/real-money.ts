import { max, mul, type Amount } from '@intafaced/ledger-client/money';
import type { RealMoneyMove } from '@intafaced/real-money-lock';
import { parseJson, type HlMarket } from './core.js';
import type { MsgpackValue } from './msgpack.js';
import { amt, arr, obj, str, type Json } from './wire-json.js';

/**
 * Read from the very action that is signed, never from what was asked for: which part of it puts real money to work.
 *
 * An order that only closes, a spot sale of what somebody holds, a cancel, a leverage or margin change, an approval and every way home
 * (a withdrawal, a move between the person's own accounts) put nothing new to work. They never ask the lock, so that somebody can
 * always get out, also after the release has ended. A kind this list doesn't know is refused.
 */
const NEVER_ASKS: ReadonlySet<string> = new Set([
  'cancel',
  'cancelByCloid',
  'scheduleCancel',
  'updateLeverage',
  'updateIsolatedMargin',
  'withdraw3',
  'sendToEvmWithData',
  'usdClassTransfer',
  'subAccountTransfer',
  'createSubAccount',
  'userSetAbstraction',
  'approveAgent',
  'approveBuilderFee',
  'claimRewards',
  'setReferrer',
]);

export interface WhatIsSigned {
  readonly action: Readonly<Record<string, MsgpackValue>>;
  readonly owner: string;
  readonly nonce: string;
}

export interface MarketFacts {
  readonly market: (asset: number) => Promise<HlMarket>;
  /** What one unit trades at now, or null when that can't be read. */
  readonly priceNow: (market: HlMarket) => Promise<Amount | null>;
}

export async function realMoneyMoves(signed: WhatIsSigned, facts: MarketFacts): Promise<readonly RealMoneyMove[]> {
  const { owner, nonce } = signed;
  // As it goes over the line.
  const action = obj(parseJson(JSON.stringify(signed.action)), 'action');
  const type = String(action.type);
  const account = owner.toLowerCase();
  if (NEVER_ASKS.has(type)) return [];
  if (type === 'order') {
    const legs = await Promise.all(arr(action.orders, 'orders').map((order) => orderMove(order, { account, facts })));
    return legs.filter((leg) => leg !== null);
  }
  if (type === 'modify') {
    const leg = await orderMove(obj(action.order, 'order'), { account, facts });
    // A changed order keeps its id, and is counted beside what it was: the smaller one may have traded already.
    return leg === null ? [] : [String(action.oid) === leg.key ? { ...leg, key: `${leg.key}:${nonce}` } : leg];
  }
  // A stop that follows the price only ever closes: nothing else goes out under this name (`trailWire`).
  if (type === 'trailingStop' && action.reduceOnly === true) return [];
  const to = typeof action.destination === 'string' ? action.destination.toLowerCase() : null;
  if (type === 'sendAsset' && to === account) return [];
  return [{ purpose: 'send', key: `${type}:${account}:${nonce}`, account, usd: type === 'usdSend' ? amt(action.amount, 'amount') : null }];
}

async function orderMove(
  raw: Json,
  { account, facts }: { readonly account: string; readonly facts: MarketFacts },
): Promise<RealMoneyMove | null> {
  const order = obj(raw, 'order');
  if (order.r === true) return null;
  const market = await facts.market(Number(order.a));
  if (market.kind === 'spot' && order.b === false) return null;
  return { purpose: 'trade', key: str(order.c, 'client id'), account, usd: await worth(order, market, facts) };
}

/**
 * The most the order can come to. A buy pays its price at worst. A sale can fill far above its price, so what the market stands at counts as
 * well. Null, and so refused: nobody knows it in US dollars.
 */
async function worth(order: Readonly<Record<string, Json>>, market: HlMarket, facts: MarketFacts): Promise<Amount | null> {
  const settlesIn = market.dex === null ? market.quote : market.dex.collateral?.name;
  if (settlesIn !== 'USDC') return null;
  let price = amt(order.p, 'price');
  const { trigger } = obj(order.t, 'order type');
  if (trigger !== undefined) price = max(price, amt(obj(trigger, 'trigger').triggerPx, 'trigger price'));
  if (order.b !== true) {
    const now = await facts.priceNow(market);
    if (now === null) return null;
    price = max(price, now);
  }
  return mul(price, amt(order.s, 'size'), 'ceil');
}
