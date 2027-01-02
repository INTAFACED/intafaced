import type { CowOrderWire, OrderTerms, OrderView, Step } from '@intafaced/onchain-desk-contract';
import { permissionStep } from '@intafaced/onchain-desk-contract/signed';
import { hexOf } from '@intafaced/feature-kit';
import { recoverAddress, size, type Address, type Hex } from 'viem';
import type { App } from '../app.js';
import { lower, type Header } from '../chain/chain.js';
import { COW, type Token } from '../chain/network.js';
import type { Read } from '../chain/reports.js';
import { eventsOn, readCursor, wayUp } from '../chain/scanner.js';
import { cancellationDigest, cancellationToSign, orderAppData, orderDigest, orderOf, orderToSign, orderUid } from '../cow/order.js';
import { invalidateCall } from '../cow/plan.js';
import { Refusal, stillCounting, Unsure } from '../errors.js';
import { toUnits, wire } from '../money.js';
import { stopPoint } from '../stop-point.js';
import { transact, type Db } from '../store/db.js';
import { orderViews } from '../store/views.js';
import { isAway, oneAtATime, putAway } from './begun.js';
import { heldFor, refusalOf, refuseWhileFrozen } from './freeze.js';
import { marketValue, pairOf, refuseOffMarket, type Pair } from './market.js';

/** CoW's own limits: https://github.com/cowprotocol/services, `order_validation.rs`. */
const LONGEST = 31_536_000;
const SHORTEST = 60;
const MOST_OPEN = 10;
/** An approval this large was given without a limit, by another app. It is ours to show and to end, not to make smaller on the way. */
export const NO_LIMIT = 1n << 255n;
/** Up to this long it is a swap at today's price; longer, it is a limit order. */
const SWAP_SECONDS = 1_800;

/** A wallet that is a contract signs in another way. An ordinary wallet that lent its address some code (EIP-7702) does not. */
async function refuseContract(app: App, wallet: Address): Promise<void> {
  const code = await app.chain.code(wallet);
  if (code !== undefined && code !== '0x' && !code.startsWith('0xef0100'))
    throw new Refusal('onchain_desk.contract_wallet', 'Swap and limit orders need an ordinary wallet; this one is a contract.');
}

/**
 * The signed orders of a wallet that can still trade, as far as the chain was read. Its signature is all that an order needs, so whatever left us signed is
 * among them until its time is over or the chain rules it out, also when CoW refused it or was told to drop it. `open`: it is one of those that CoW counts.
 */
const mayTrade = async (
  db: Db,
  wallet: Address,
): Promise<{ uid: Hex; sell_token: Address; sell_units: string; valid_to: bigint; open: boolean }[]> => db`
  SELECT o.uid, o.sell_token, o.sell_units::text AS sell_units, o.valid_to, o.state IN ('stored', 'open', 'cancelling') AS open FROM signed_orders o
  WHERE o.wallet = ${wallet}
    AND NOT EXISTS (SELECT 1 FROM fills f WHERE f.uid = o.uid) AND NOT EXISTS (SELECT 1 FROM invalidated i WHERE i.uid = o.uid)`;

/** What these can still take of one token. */
export const needs = (orders: readonly { sell_token: Address; sell_units: string }[], token: Token): bigint =>
  orders.filter((o) => o.sell_token === lower(token.address)).reduce((sum, o) => sum + BigInt(o.sell_units), 0n);

/**
 * The signed orders of a wallet that ended without a trade, as far as we have read. `ends`: the first second in which it can't trade any more, because its
 * time is over or its owner ruled it out on the chain, whichever came first. `never`: it was never placed. We turned it down, or it was begun and never came,
 * and its permission was given before that.
 */
type Ended = { uid: Hex; sell_token: Address; sell_units: string; ends: bigint; never: boolean };
const MOST_ENDED = 60;
/** Blocks that aren't counted yet and are read for this. After a longer absence it is taken for the newest. */
const MOST_AHEAD = 100n;
/** A permission is worked out so long before the order is begun, at most. */
const REVIEWED = 900n;
const endedWithoutTrade = async (db: Db, wallet: Address): Promise<Ended[]> => db`
  (SELECT o.uid, o.sell_token, o.sell_units::text AS sell_units, LEAST(o.valid_to + 1, i.block_time) AS ends, false AS never
   FROM signed_orders o LEFT JOIN invalidated i ON i.uid = o.uid
   WHERE o.wallet = ${wallet} AND NOT EXISTS (SELECT 1 FROM fills f WHERE f.uid = o.uid) ORDER BY o.created_at DESC LIMIT 500)
  UNION ALL
  SELECT t.uid, t.sell_token, t.sell_units::text, t.at_time, true FROM turned_down t
  WHERE t.wallet = ${wallet} AND NOT EXISTS (SELECT 1 FROM signed_orders o WHERE o.uid = t.uid)
  UNION ALL
  SELECT b.id, b.sell_token, b.sell_units::text, b.began_at, true FROM begun b
  WHERE b.wallet = ${wallet} AND b.kind IN ('swap', 'limit') AND NOT EXISTS (SELECT 1 FROM signed_orders o WHERE o.uid = b.id)
    AND NOT EXISTS (SELECT 1 FROM turned_down t WHERE t.uid = b.id)`;
/** Orders that the contract calls ruled out, each with the time of the block in which that was done. */
type RuledOut = ReadonlyMap<string, bigint>;
/** `read`: what happened in the blocks after our copy. Where that isn't known, or says nothing of one, it is taken for the newest that ended. */
export function ruledOut(uids: readonly string[], { read, now }: { read: Read | null; now: bigint }): RuledOut {
  const at = new Map(uids.map((uid) => [uid, now]));
  for (const e of read?.events ?? []) {
    const known = e.kind === 'invalidated' ? at.get(e.uid) : undefined;
    // Doing it once more changes nothing.
    if (e.kind === 'invalidated' && known !== undefined && e.time < known) at.set(e.uid, e.time);
    // It traded first. So it took its money, and leaves nothing of its permission behind.
    if (e.kind === 'trade') at.delete(e.uid);
  }
  return at;
}
/** What happened between our copy and this block. Null: they aren't linked, or nobody can say. */
async function readSince(app: App, head: Header): Promise<Read | null> {
  const cursor = await readCursor(app.sql);
  if (cursor === null || head.number < cursor.number || head.number - cursor.number > MOST_AHEAD) return null;
  const way = await wayUp(app, cursor, head).catch(() => null);
  return way && eventsOn(app, way.blocks).catch(() => null);
}

/**
 * Whether what CoW may take beyond our own orders can be for another app. Each order of ours has its permission set to just what all of them need. So what
 * they leave is what all would have sold that ended since the last permission: that of one which was placed, or of one that never was. Any other figure was
 * set by somebody else, and isn't ours to lower.
 */
export async function mayBeOthers(
  db: Db,
  { wallet, token, now, cancelled, spare }: { wallet: Address; token: Token; now: bigint; cancelled: RuledOut; spare: bigint },
): Promise<boolean> {
  if (spare <= 0n) return false;
  const ended = (await endedWithoutTrade(db, wallet))
    .map((o) => (o.ends > now ? { ...o, ends: cancelled.get(o.uid) ?? o.ends } : o))
    .filter((o) => o.sell_token === lower(token.address) && o.ends <= now)
    .sort((a, b) => Number(b.ends - a.ends))
    .slice(0, MOST_ENDED);
  const placed = ended.filter((o) => !o.never);
  /** What the newest of them leave, one after the other, once all that ended after `all` are among them and none that ended before `least`. */
  const leaves = (units: bigint, { all, least }: { all: bigint; least: bigint }): boolean => {
    let sum = 0n;
    if (sum === units && !placed.some((o) => o.ends > all)) return true;
    for (const [i, o] of placed.entries()) {
      if (o.ends < least || sum > units) return false;
      sum += BigInt(o.sell_units);
      if (sum === units && !((placed[i + 1]?.ends ?? 0n) > all)) return true;
    }
    return false;
  };
  if (leaves(spare, { all: now, least: 0n })) return false;
  return !ended.some((o) => o.never && leaves(spare - BigInt(o.sell_units), { all: o.ends, least: o.ends - REVIEWED }));
}

/** What the person reads before they sign, and what the order then holds: both are made from the same numbers. */
export const termsOf = (
  app: App,
  { sell, buy }: Pair,
  order: { sells: bigint; atLeast: bigint; endsAt: number; steps: readonly Step[] },
): OrderTerms => ({
  sellToken: sell.address,
  buyToken: buy.address,
  sells: wire(sell, order.sells),
  atLeast: wire(buy, order.atLeast),
  endsAt: order.endsAt,
  feeBps: app.settings.fee.bps,
  transactions: order.steps.length,
  guaranteed: false,
});

/** The orders that can still trade, as the contract says at this block. What we have counted may be a few blocks behind. */
export async function mayTradeAt(app: App, wallet: Address, head: Header) {
  const all = (await mayTrade(app.sql, wallet)).filter((o) => o.valid_to >= head.time);
  const filled = await Promise.all(all.map((o) => app.chain.filled(o.uid, head.hash)));
  const cancelled = all.filter((_, i) => filled[i]?.at === 'cancelled').map((o) => o.uid);
  return {
    open: all.filter((_, i) => filled[i]?.at === 'nothing'),
    cancelled: ruledOut(cancelled, { read: cancelled.length > 0 ? await readSince(app, head) : null, now: head.time }),
  };
}

const tooMany = () => new Refusal('onchain_desk.too_many_orders', `CoW allows ${MOST_OPEN} open orders for each wallet. Cancel one first.`);

export async function draftOrder(
  app: App,
  input: {
    wallet: Address;
    sellToken: string;
    buyToken: string;
    sellAmount: string;
    atLeast: string;
    validForSeconds: number;
    after?: number | undefined;
  },
) {
  const pair = pairOf(input.sellToken, input.buyToken);
  const { sell, buy } = pair;
  const wallet = lower(input.wallet);
  const sellUnits = toUnits(sell, input.sellAmount);
  const buyUnits = toUnits(buy, input.atLeast);
  await refuseWhileFrozen(app, wallet);
  await refuseContract(app, wallet);
  const head = await app.chain.current();
  // The customer's own node may be ahead of ours.
  if (head.number < BigInt(input.after ?? 0)) throw stillCounting();
  const { time } = head;
  refuseOffMarket(app, {
    pair,
    market: await marketValue(app, { pair, sellUnits, block: head }),
    units: buyUnits,
    what: 'Your lowest price',
  });
  const balance = await app.chain.balance(sell.address, wallet, head.hash);
  if (balance < sellUnits)
    throw new Refusal('onchain_desk.insufficient_balance', `This wallet holds ${wire(sell, balance)} ${sell.symbol}.`);
  const { open: before, cancelled } = await mayTradeAt(app, wallet, head);
  if (before.filter((o) => o.open).length >= MOST_OPEN) throw tooMany();

  const endsAt = (validTo: number): CowOrderWire =>
    orderOf({
      sellToken: sell.address,
      buyToken: buy.address,
      wallet,
      sellUnits,
      buyUnits,
      validTo,
      appData: orderAppData(app.settings.fee).hash,
    });
  let order = endsAt(Number(time) + input.validForSeconds);
  // The same order in the same block has the same number, and one that was put away is never taken. So this one lasts a second longer.
  for (let n = 1; n <= MOST_OPEN && (await isAway(app.sql, wallet, orderUid(order, wallet))); n += 1) order = endsAt(order.validTo + 1);
  const steps: Step[] = [];
  const allowed = await app.chain.allowance(sell.address, { owner: wallet, spender: COW.vaultRelayer.address }, head.hash);
  const [open, spare] = [needs(before, sell), allowed - needs(before, sell)];
  const others = allowed < NO_LIMIT && (await mayBeOthers(app.sql, { wallet, token: sell, now: time, cancelled, spare }));
  const needed = (others ? allowed : open) + sellUnits;
  if (allowed !== needed && allowed < NO_LIMIT) {
    const label = others
      ? `Allow CoW Protocol to take ${wire(sell, needed)} ${sell.symbol}: ${wire(sell, sellUnits)} for this order, on top of what it may take now`
      : `Allow CoW Protocol to take ${wire(sell, needed)} ${sell.symbol} for your orders that can trade, and no more`;
    steps.push(permissionStep(sell.address, { wallet, spender: COW.vaultRelayer.address, now: allowed, units: needed, label }));
  }
  return {
    uid: orderUid(order, wallet),
    terms: termsOf(app, pair, { sells: sellUnits, atLeast: buyUnits, endsAt: order.validTo, steps }),
    order,
    typedData: orderToSign(order),
    steps,
  };
}

async function signer(digest: Hex, signature: Hex): Promise<Address | null> {
  // CoW takes 65 bytes and the two classic values at the end.
  if (size(signature) !== 65 || !/(1b|1c)$/i.test(signature)) return null;
  return recoverAddress({ hash: digest, signature }).then(
    (by) => lower(by),
    () => null,
  );
}

/** Everything is checked again here: what comes back need not be what we drafted. */
export async function submitOrder(app: App, input: { wallet: Address; order: CowOrderWire; signature: Hex }): Promise<OrderView> {
  const { order, signature } = input;
  const wallet = lower(input.wallet);
  const pair = pairOf(order.sellToken, order.buyToken);
  if ((await signer(orderDigest(order), signature)) !== wallet)
    throw new Refusal('onchain_desk.signature_invalid', 'The signature is not from this wallet, or not for this order.');
  const uid = orderUid(order, wallet);
  const [known] = await app.sql`SELECT 1 FROM signed_orders WHERE uid = ${uid}`;
  if (known) return readOrder(app, uid);
  return whileAsked(app, uid, () => takeOrder(app, { wallet, pair, order, signature, uid }));
}

/** Orders that somebody is waiting for an answer about, each with how many times it was sent at once. */
const taking = new Map<string, number>();
export const isTaken = (uid: string): boolean => taking.has(uid);
async function whileAsked(app: App, uid: string, work: () => Promise<OrderView>): Promise<OrderView> {
  taking.set(uid, (taking.get(uid) ?? 0) + 1);
  try {
    return await work();
  } catch (err) {
    // "No" to one copy is the truth about the order only when no other copy is under way or got through.
    if ((taking.get(uid) ?? 0) > 1) throw new Unsure(err);
    const here = await app.sql`SELECT 1 FROM signed_orders WHERE uid = ${uid}`.catch(() => null);
    if (here === null) throw new Unsure(err);
    if (here.length === 0) throw err;
    return await readOrder(app, uid);
  } finally {
    const left = (taking.get(uid) ?? 1) - 1;
    if (left > 0) taking.set(uid, left);
    else taking.delete(uid);
  }
}

const MOST_TURNED_DOWN = 20;
/** Its permission may be there already, and it is known by this that nobody but us asked for it. The order itself is kept nowhere. */
async function turnedDown(
  app: App,
  { wallet, uid, token, units, time }: { wallet: Address; uid: Hex; token: Token; units: bigint; time: bigint },
) {
  await app.sql`
    INSERT INTO turned_down (uid, wallet, sell_token, sell_units, at_time)
    VALUES (${uid}, ${wallet}, ${lower(token.address)}, ${units.toString()}, ${time}) ON CONFLICT DO NOTHING`;
  await app.sql`
    DELETE FROM turned_down WHERE wallet = ${wallet}
      AND uid NOT IN (SELECT uid FROM turned_down WHERE wallet = ${wallet} ORDER BY at_time DESC, uid LIMIT ${MOST_TURNED_DOWN})`;
}

async function takeOrder(
  app: App,
  { wallet, pair, order, signature, uid }: { wallet: Address; pair: Pair; order: CowOrderWire; signature: Hex; uid: Hex },
): Promise<OrderView> {
  const { document, hash } = orderAppData(app.settings.fee);
  if (lower(order.appData) !== hash || lower(order.receiver) !== wallet || order.feeAmount !== '0')
    throw new Refusal('onchain_desk.not_our_order', 'This order was not made by this desk, or its fee has changed since. Start again.');
  const sellUnits = BigInt(order.sellAmount);
  const buyUnits = BigInt(order.buyAmount);
  toUnits(pair.sell, wire(pair.sell, sellUnits));
  toUnits(pair.buy, wire(pair.buy, buyUnits));
  await refuseContract(app, wallet);
  const head = await app.chain.current();
  const { time } = head;
  const left = order.validTo - Number(time);
  if (left < SHORTEST || left > LONGEST)
    throw new Refusal('onchain_desk.validity_refused', 'The order has run out, or lasts longer than a year. Start again.');
  const market = await marketValue(app, { pair, sellUnits, block: head });
  try {
    refuseOffMarket(app, { pair, market, units: buyUnits, what: 'Your lowest price' });
  } catch (err) {
    await turnedDown(app, { wallet, uid, token: pair.sell, units: sellUnits, time });
    throw err;
  }
  const [balance, allowance] = await Promise.all([
    app.chain.balance(pair.sell.address, wallet),
    app.chain.allowance(pair.sell.address, { owner: wallet, spender: COW.vaultRelayer.address }),
  ]);
  if (balance < sellUnits) {
    await turnedDown(app, { wallet, uid, token: pair.sell, units: sellUnits, time });
    throw new Refusal('onchain_desk.insufficient_balance', `This wallet holds ${wire(pair.sell, balance)} ${pair.sell.symbol}.`);
  }
  if (allowance < sellUnits)
    throw new Refusal(
      'onchain_desk.not_approved',
      `CoW Protocol may not take ${wire(pair.sell, sellUnits)} ${pair.sell.symbol} yet. Send the approval first.`,
    );
  const held = await heldFor(app, wallet);
  if (held !== null) {
    await turnedDown(app, { wallet, uid, token: pair.sell, units: sellUnits, time });
    throw refusalOf(held);
  }

  await transact(app.sql, async (tx) => {
    // One wallet at a time, or two orders sent at once could both be the tenth.
    await oneAtATime(tx, wallet);
    if (await isAway(tx, wallet, uid)) throw putAway();
    // The same order may have come a moment ago, and then it is one of those that count.
    const [here] = await tx`SELECT 1 FROM signed_orders WHERE uid = ${uid}`;
    if (here) return;
    if ((await mayTrade(tx, wallet)).filter((o) => o.open).length >= MOST_OPEN) throw tooMany();
    await tx`INSERT INTO app_data (hash, document) VALUES (${hash}, ${document}) ON CONFLICT DO NOTHING`;
    await tx`
      INSERT INTO signed_orders (uid, wallet, kind, sell_token, buy_token, sell_units, buy_units, valid_to, app_data, signature)
      VALUES (${uid}, ${wallet}, ${left <= SWAP_SECONDS ? 'swap' : 'limit'}, ${lower(pair.sell.address)}, ${lower(pair.buy.address)},
              ${order.sellAmount}, ${order.buyAmount}, ${order.validTo}, ${hash}, ${lower(signature)})
      ON CONFLICT DO NOTHING`;
  });
  stopPoint('order.stored');
  return readOrder(app, uid);
}

export async function readOrder(app: App, uid: string): Promise<OrderView> {
  const [view] = await orderViews(app, { uid: lower(uid) });
  if (view === undefined) throw new Refusal('onchain_desk.order_not_found', 'There is no such order here.');
  return view;
}

const CLOSED: readonly OrderView['state'][] = ['filled', 'cancelled', 'expired', 'refused'];
async function openOrder(app: App, uid: string): Promise<OrderView> {
  const order = await readOrder(app, uid);
  if (CLOSED.includes(order.state)) throw new Refusal('onchain_desk.order_closed', `This order is ${order.state} already.`);
  return order;
}

export async function cancellation(app: App, id: string) {
  // One that CoW refused, or was only told to drop, can still be ruled out for good.
  const asked = await readOrder(app, id);
  const { uid } = asked.mayStillTrade ? asked : await openOrder(app, id);
  const ruledOut = invalidateCall(hexOf(uid));
  return {
    typedData: cancellationToSign(hexOf(uid)),
    onChain: {
      label: 'Make this order impossible on the chain. This is the only cancellation that nobody can be too late for',
      to: ruledOut.target,
      data: ruledOut.callData,
      value: '0' as const,
      onlyIf: null,
    },
  };
}

export async function cancelOrder(app: App, id: string, signature: Hex): Promise<OrderView> {
  const order = await openOrder(app, id);
  if ((await signer(cancellationDigest(hexOf(order.uid)), signature)) !== lower(order.wallet))
    throw new Refusal('onchain_desk.signature_invalid', 'The signature is not from the wallet that owns this order.');
  await app.sql`
    UPDATE signed_orders SET state = 'cancelling', cancel_signature = ${lower(signature)}, next_try_at = now(), attempts = 0, not_found = 0
    WHERE uid = ${order.uid} AND state IN ('stored', 'open')`;
  stopPoint('cancel.stored');
  return readOrder(app, order.uid);
}
