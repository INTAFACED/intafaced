import { max, mul, type Amount } from '@intafaced/ledger-client/money';
import type { RealMoneyMove } from '@intafaced/real-money-lock';
import { parseJson, type HlMarket } from './core.js';
import type { MsgpackValue } from './msgpack.js';
import { amt, arr, obj, str, type Json } from './wire-json.js';

/**
 * Read from the very action that is signed, never from what was asked for: which part of it puts real money to work.
 *
 * An order that only closes, a spot sale of what somebody holds, a cancel, a leverage or margin change, an approval and every way home
 * (a withdrawal to the wallet whose account it is, a move between the person's own accounts) put nothing new to work. They never ask the lock,
 * so that somebody can always get out, also after the release has ended. Money that goes to any other address is a payment, whatever the exchange
 * calls it, and asks. A kind nothing here knows is refused.
 */
const NEVER_ASKS: ReadonlySet<string> = new Set([
  'cancel',
  'cancelByCloid',
  'scheduleCancel',
  'updateLeverage',
  'updateIsolatedMargin',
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
    const legs = await Promise.all(arr(action.orders, 'orders').map((order) => orderMove(order, { account, facts, nonce })));
    const opens = legs.filter((leg) => leg !== null);
    // Two under one name would count as one. Nobody sends such a list, so its size isn't known.
    return new Set(opens.map((leg) => leg.key)).size === opens.length ? opens : opens.map((leg) => ({ ...leg, usd: null }));
  }
  if (type === 'modify') {
    const leg = await orderMove(obj(action.order, 'order'), { account, facts, nonce });
    // A changed order keeps its id, and is counted beside what it was: the smaller one may have traded already.
    return leg === null ? [] : [String(action.oid) === leg.key ? { ...leg, key: `${leg.key}:${nonce}` } : leg];
  }
  // A stop that follows the price only ever closes: nothing else goes out under this name (`trailWire`).
  if (type === 'trailingStop' && action.reduceOnly === true) return [];
  if (goesHome(type, action, account)) return [];
  return [
    { purpose: 'send', key: `${type}:${account}:${nonce}`, account, usd: isInDollars(type, action) ? amt(action.amount, 'amount') : null },
  ];
}

/** Whether it ends at the very wallet whose account this is. */
function goesHome(type: string, action: Readonly<Record<string, Json>>, account: string): boolean {
  const isOwn = (to: Json | undefined) => typeof to === 'string' && to.toLowerCase() === account;
  if (type === 'withdraw3' || type === 'sendAsset') return isOwn(action.destination);
  // External: with data the money goes to a contract's call, and the address can be written in another way than a wallet's.
  return type === 'sendToEvmWithData' && isOwn(action.destinationRecipient) && action.addressEncoding === 'hex' && action.data === '0x';
}

/** Whether its amount is US dollars. */
const isInDollars = (type: string, action: Readonly<Record<string, Json>>): boolean =>
  type === 'usdSend' || type === 'withdraw3' || (type === 'sendToEvmWithData' && action.token === 'USDC');

/** External: once an order has ended, Hyperliquid may take another under its client id. So its signature is counted with it, by its nonce. */
async function orderMove(
  raw: Json,
  { account, facts, nonce }: { readonly account: string; readonly facts: MarketFacts; readonly nonce: string },
): Promise<RealMoneyMove | null> {
  const order = obj(raw, 'order');
  if (order.r === true) return null;
  const market = await facts.market(Number(order.a));
  if (market.kind === 'spot' && order.b === false) return null;
  return { purpose: 'trade', key: str(order.c, 'client id'), signed: nonce, account, usd: await worth(order, market, facts) };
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
