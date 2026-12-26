import { abs, cut, d, div, fitsStep, max, min, mul, sum, text, type D } from './decimal.js';
import type { Account, Builder, Level, Order, World } from './world.js';
import { sure } from '@intafaced/feature-kit';

/** Orders, matching, stops, liquidation. Each call from outside is one step of the world. */

const TAKER_FEE = d('0.00045');
const MAKER_FEE = d('0.00015');
const SMALLEST_USD = d('10');
/** Whoever is on the other side of everything. */
const MAKER = `0x${'9'.repeat(40)}`;

export interface Wire {
  readonly a: number;
  readonly b: boolean;
  readonly p: string;
  readonly s: string;
  readonly r: boolean;
  readonly t: {
    readonly limit?: { readonly tif: string };
    readonly trigger?: { readonly isMarket: boolean; readonly triggerPx: string; readonly tpsl: string };
  };
  readonly c?: string;
}
export type Kind = 'entry' | 'stop' | 'close';
export const kindOf = (w: Wire): Kind => (w.t.trigger ? 'stop' : w.r ? 'close' : 'entry');

const held = (account: Account, coin: string): D => account.positions.now.get(coin)?.size ?? 0n;
const closes = (order: Pick<Order, 'buy'>, position: D): boolean => position !== 0n && order.buy === position < 0n;
/** What of an order can still be filled: a reduce-only one never turns the position round. */
function fillable(account: Account, o: Order): D {
  if (!o.reduceOnly) return o.size;
  const position = held(account, o.coin);
  return closes(o, position) ? min(o.size, abs(position)) : 0n;
}

function setStatus(
  world: World,
  { account, order, status, left = order.size }: { account: Account; order: Order; status: string; left?: bigint | undefined },
): Order {
  return world.keepOrder(account, { ...order, size: left, status, statusAt: world.now() });
}
function endOrder(world: World, { account, order, status }: { account: Account; order: Order; status: string }): void {
  setStatus(world, { account, order, status });
  world.note(`order ${status}`, account, { coin: order.coin, cloid: order.cloid, size: text(order.size) });
}

// ---- fills ----

function payBuilder(world: World, builder: Builder, value: D): D {
  const pay = (address: string, usdc: D): void => {
    const { rewards } = world.account(address);
    rewards.set(world.change, rewards.now + usdc);
  };
  const fee = cut((value * BigInt(builder.fee)) / 100_000n, 6);
  let left = fee;
  for (const s of builder.shares) {
    const part = cut((fee * BigInt(s.share)) / 100_000n, 8);
    left -= part;
    pay(s.address, part);
  }
  pay(builder.address, left);
  return fee;
}

function direction(before: D, signed: D): string {
  const after = before + signed;
  if (before === 0n || before > 0n === signed > 0n) return signed > 0n ? 'Open Long' : 'Open Short';
  if (after === 0n || after > 0n === before > 0n) return before > 0n ? 'Close Long' : 'Close Short';
  return before > 0n ? 'Long > Short' : 'Short > Long';
}

interface How {
  readonly fee: D;
  readonly crossed: boolean;
  readonly hash: string;
  readonly liquidation?: Record<string, unknown>;
}

function terms(world: World, account: Account, coin: string): { leverage: number; isIsolated: boolean } {
  const [p, setting, market] = [account.positions.now.get(coin), account.leverage.now.get(coin), world.market(coin)];
  return {
    leverage: p?.leverage ?? setting?.value ?? market?.maxLeverage ?? 1,
    isIsolated: p ? p.isolated !== null : (setting?.isIsolated ?? market?.onlyIsolated === true),
  };
}

/** One fill at one price: the position, the money and a row in the fills. */
function fillAt(
  world: World,
  { account, order, level: { price, size }, how }: { account: Account; order: Order; level: Level; how: How },
): void {
  const before = account.positions.now.get(order.coin);
  const { leverage, isIsolated } = terms(world, account, order.coin);
  const [was, entry, aside] = [before?.size ?? 0n, before?.entry ?? 0n, before?.isolated ?? 0n];
  const signed = order.buy ? size : -size;
  const isReducing = was !== 0n && was > 0n !== signed > 0n;
  const isTurning = isReducing && abs(signed) > abs(was);
  const pnl = isReducing ? mul(was > 0n ? price - entry : entry - price, min(abs(was), size)) : 0n;
  const left = was + signed;
  const value = mul(price, size);
  const builderFee = order.builder ? payBuilder(world, order.builder, value) : 0n;
  const fee = cut(mul(value, how.fee), 6) + builderFee;
  account.cash.set(world.change, account.cash.now + pnl - fee);
  if (left === 0n) world.setPosition(account, order.coin, null);
  else {
    const isolated = isTurning
      ? mul(price, abs(left)) / BigInt(leverage)
      : isReducing
        ? (aside * abs(left)) / abs(was)
        : aside + value / BigInt(leverage);
    world.setPosition(account, order.coin, {
      size: left,
      entry: isTurning ? price : isReducing ? entry : div(mul(entry, abs(was)) + value, abs(left)),
      leverage,
      isolated: isIsolated ? isolated : null,
    });
  }
  const [time, tid, side] = [world.now(), world.newTid(), order.buy ? 'B' : 'A'];
  world.addFill(account, {
    coin: order.coin,
    px: text(price),
    sz: text(size),
    side,
    time,
    startPosition: text(was),
    dir: direction(was, signed),
    closedPnl: text(pnl),
    hash: how.hash,
    oid: order.oid,
    crossed: how.crossed,
    fee: text(fee),
    tid,
    ...(order.cloid === null ? {} : { cloid: order.cloid }),
    ...(how.liquidation ? { liquidation: how.liquidation } : {}),
    feeToken: 'USDC',
    ...(builderFee > 0n ? { builderFee: text(builderFee) } : {}),
    twapId: null,
  });
  const users = order.buy ? [account.address, MAKER] : [MAKER, account.address];
  world.addTrade({ coin: order.coin, side, px: text(price), sz: text(size), time, hash: how.hash, tid, users });
}

/** Walks the other side of the book within the order's price. Returns the size done and the average price. */
function take(
  world: World,
  { account, order, most = null, pieces = 1 }: { account: Account; order: Order; most?: D | null | undefined; pieces?: number | undefined },
): Level {
  let left = fillable(account, order);
  if (most !== null) left = min(left, most);
  const touched: Level[] = [];
  for (const level of world.levels(order.coin, { ask: order.buy })) {
    if (left <= 0n || (order.buy ? level.price > order.price : level.price < order.price)) break;
    const size = min(left, level.size);
    touched.push({ price: level.price, size });
    left -= size;
  }
  const [first] = touched;
  if (!first) return { size: 0n, price: 0n };
  const how = { fee: TAKER_FEE, crossed: true, hash: world.hash() };
  const step = 10n ** BigInt(18 - (world.market(order.coin)?.szDecimals ?? 0));
  for (const [i, t] of touched.entries()) {
    world.take(order.coin, t.price, t.size);
    const parts = BigInt(i === 0 ? Math.max(1, Math.min(pieces, Number(t.size / step))) : 1);
    const each = (t.size / step / parts) * step;
    for (let n = 1n; n < parts; n += 1n) fillAt(world, { account, order, level: { price: t.price, size: each }, how });
    fillAt(world, { account, order, level: { price: t.price, size: t.size - each * (parts - 1n) }, how });
  }
  shrinkReduceOnly(world, account, order.coin);
  const size = sum(touched.map((t) => t.size));
  return { size, price: touched.length === 1 ? first.price : div(sum(touched.map((t) => mul(t.price, t.size))), size) };
}

/**
 * External, seen on the test network: a reduce-only order on the book is cut to what is left to close. When the position is gone it ends as
 * "filled" with nothing left, though it was never filled whole.
 */
function shrinkReduceOnly(world: World, account: Account, coin: string): void {
  const position = held(account, coin);
  let room = abs(position);
  for (const o of world.resting(account).filter((x) => x.coin === coin && x.reduceOnly && x.trigger === null)) {
    const left = closes(o, position) ? min(o.size, room) : 0n;
    room -= left;
    if (left === o.size) continue;
    if (left === 0n) setStatus(world, { account, order: o, status: 'filled', left: 0n });
    else world.keepOrder(account, { ...o, size: left });
    world.note('reduce-only order cut', account, { coin, cloid: o.cloid, size: text(left) });
  }
}

// ---- placing ----

/** The whole order counts, not only what the book would give. Making a position smaller is always allowed. */
function lacksMargin(world: World, account: Account, order: Order): boolean {
  const was = held(account, order.coin);
  const wanted = was + (order.buy ? order.size : -order.size);
  if (order.reduceOnly || abs(wanted) <= abs(was)) return false;
  const { leverage, isIsolated } = terms(world, account, order.coin);
  const has = isIsolated ? (account.positions.now.get(order.coin)?.isolated ?? 0n) : world.marginOf(order.coin, { size: was, leverage });
  return world.marginOf(order.coin, { size: wanted, leverage }) - has > world.crossValue(account) - world.crossMargin(account);
}

type Answer = Record<string, unknown> | string;

/** Places what one signed action holds. The answers are the venue's, one for each order. */
export function placeOrders(
  world: World,
  { account, wires, grouping, builder }: { account: Account; wires: readonly Wire[]; grouping: string; builder: Builder | null },
): Answer[] {
  return world.step(() => {
    const first = wires[0];
    if (first && kindOf(first) === 'entry' && world.next.marks) {
      const { marks } = world.next;
      world.next.marks = null;
      moveMarks(world, marks);
    }
    let parent: { order: Order; done: D } | null = null;
    return wires.map((wire) => {
      const order = readOrder(world, { account, w: wire, builder });
      if (typeof order === 'string') return { error: order };
      if (wire.t.trigger)
        return grouping === 'normalTpsl' && parent !== null
          ? attached(world, { account, stop: order, entered: parent })
          : placeStop(world, account, order);
      const { answer, done } = placeNow(world, account, order);
      parent = { order, done };
      return answer;
    });
  });
}

function readOrder(world: World, { account, w, builder }: { account: Account; w: Wire; builder: Builder | null }): Order | string {
  const m = world.markets[w.a];
  const end = ` asset=${w.a}`;
  if (!m || m.isDelisted) return `Order has invalid asset.${end}`;
  const [price, size, trigger] = [d(w.p), d(w.s), w.t.trigger ? d(w.t.trigger.triggerPx) : null];
  if (size <= 0n || cut(size, m.szDecimals) !== size) return `Order has invalid size.${end}`;
  if (price <= 0n || !fitsStep(price, m.szDecimals) || (trigger !== null && !fitsStep(trigger, m.szDecimals)))
    return `Price must be divisible by tick size.${end}`;
  const cloid = w.c?.toLowerCase() ?? null;
  if (cloid !== null && world.rules.sameCloid === 'refuse' && world.ordersOf(account).some((o) => o.cloid === cloid)) {
    world.note('second order with a used client id refused', account, { coin: m.name, cloid });
    return `Duplicate cloid.${end}`;
  }
  if (builder) {
    if (builder.fee > 100) return 'Builder fee is too high.';
    if ((account.approvals.now.get(builder.address) ?? 0) < builder.fee) return `Builder fee has not been approved.${end}`;
    const its = world.known(builder.address);
    if (!its || world.value(its) < d('100')) return 'Builder has insufficient balance to be approved.';
    if (world.rules.sharersMustExist && builder.shares.some((s) => !world.known(s.address))) return 'Builder fee recipient does not exist.';
  }
  const now = world.now();
  return {
    oid: world.newOid(),
    cloid,
    coin: m.name,
    buy: w.b,
    price,
    size,
    original: size,
    reduceOnly: w.r,
    trigger,
    tpsl: w.t.trigger?.tpsl ?? null,
    tif: w.t.limit?.tif ?? null,
    builder,
    at: now,
    status: 'open',
    statusAt: now,
  };
}

function refuse(
  world: World,
  { account, order, status, why }: { account: Account; order: Order; status: string; why: string },
): { error: string } {
  setStatus(world, { account, order, status });
  world.note('order refused', account, { coin: order.coin, cloid: order.cloid, size: text(order.size), text: why });
  return { error: `${why} asset=${world.markets.findIndex((m) => m.name === order.coin)}` };
}
const named = ({ oid, cloid }: Order): Record<string, unknown> => ({ oid, ...(cloid === null ? {} : { cloid }) });

function rest(world: World, { account, order, what }: { account: Account; order: Order; what: string }): Answer {
  setStatus(world, { account, order, status: 'open' });
  world.note(what, account, { coin: order.coin, cloid: order.cloid, size: text(order.size), price: text(order.trigger ?? order.price) });
  return { resting: named(order) };
}

function placeNow(world: World, account: Account, order: Order): { answer: Answer; done: D } {
  const position = held(account, order.coin);
  const no = (status: string, why: string) => ({ answer: refuse(world, { account, order, status, why }), done: 0n });
  if (order.reduceOnly && world.rules.refuseCloses) return no('rejected', 'Trading is halted.');
  const isWholeClose = order.reduceOnly && order.size >= abs(position);
  if (!isWholeClose && mul(min(order.price, world.mark(order.coin)), order.size) < SMALLEST_USD)
    return no('minTradeNtlRejected', 'Order must have minimum value of $10.');
  if (order.reduceOnly && !closes(order, position)) return no('reduceOnlyRejected', 'Reduce only order would increase position.');
  if (lacksMargin(world, account, order)) return no('perpMarginRejected', 'Insufficient margin to place order.');
  const best = world.levels(order.coin, { ask: order.buy })[0]?.price;
  const crosses = best !== undefined && (order.buy ? order.price >= best : order.price <= best);
  if (order.tif === 'Alo' && crosses) return no('badAloPxRejected', 'Post only order would have immediately matched.');
  if (order.tif !== 'Ioc' && !crosses) return { answer: rest(world, { account, order, what: 'order resting' }), done: 0n };
  const { fills, pieces } = order.reduceOnly ? { fills: null, pieces: 1 } : world.next;
  if (!order.reduceOnly) world.next = { ...world.next, fills: null, pieces: 1 };
  const { size, price } = take(world, { account, order, most: fills, pieces });
  if (size === 0n) return no('iocCancelRejected', 'Order could not immediately match against any resting orders.');
  const isOver = order.reduceOnly && held(account, order.coin) === 0n;
  const left = isOver ? 0n : order.size - size;
  setStatus(world, { account, order, status: left === 0n ? 'filled' : order.tif === 'Ioc' ? 'canceled' : 'open', left });
  world.note(order.reduceOnly ? 'close filled' : 'entry filled', account, {
    coin: order.coin,
    cloid: order.cloid,
    size: text(size),
    price: text(price),
  });
  return { answer: { filled: { totalSz: text(size), avgPx: text(price), ...named(order) } }, done: size };
}

/** A stop loss waits for the price to go against the position, a take profit for the other way. */
const waitsAbove = (o: Order): boolean => (o.tpsl === 'tp' ? !o.buy : o.buy);

function placeStop(world: World, account: Account, order: Order): Answer {
  const no = (status: string, why: string): Answer => refuse(world, { account, order, status, why });
  if (world.rules.refuseStops) return no('rejected', 'Trigger orders are not accepted right now.');
  if (mul(order.price, order.size) < SMALLEST_USD) return no('minTradeNtlRejected', 'Order must have minimum value of $10.');
  const [mark, trigger] = [world.mark(order.coin), sure(order.trigger)];
  if (waitsAbove(order) ? trigger <= mark : trigger >= mark) return no('badTriggerPxRejected', 'Invalid TP/SL price.');
  const isReducing = closes(order, held(account, order.coin));
  if (!isReducing && world.rules.stopBeforePosition === 'refuse')
    return no('reduceOnlyRejected', 'Reduce only order would increase position.');
  const answer = rest(world, { account, order, what: 'stop placed' });
  if (!isReducing && world.rules.stopBeforePosition === 'drop') endOrder(world, { account, order, status: 'reduceOnlyCanceled' });
  return answer;
}

/** A stop sent together with its entry. */
function attached(
  world: World,
  { account, stop, entered: { order: entry, done } }: { account: Account; stop: Order; entered: { order: Order; done: D } },
): Answer {
  const { partialEntry } = world.rules;
  const place = (size: D): Answer => {
    const answer = placeStop(world, account, { ...stop, size, original: size });
    return typeof answer === 'object' && 'error' in answer ? answer : 'waitingForTrigger';
  };
  if (done === entry.size) return place(stop.size);
  if (done !== 0n && partialEntry === 'never') return 'waitingForFill';
  if (done !== 0n && partialEntry !== 'cancel-stop') return place(partialEntry === 'stop-full-size' ? stop.size : done);
  setStatus(world, { account, order: stop, status: 'siblingFilledCanceled' });
  return 'waitingForFill';
}

export function cancelOrder(world: World, account: Account, find: (o: Order) => boolean): 'success' | { error: string } {
  return world.step(() => {
    const order = world.resting(account).find(find);
    if (!order) return { error: 'Order was never placed, already canceled, or filled.' };
    endOrder(world, { account, order, status: 'canceled' });
    return 'success';
  });
}

/** External: with an open position the margin mode cannot change, and the leverage of an isolated one only goes up. */
export function setLeverage(
  world: World,
  { account, coin, value, isCross }: { account: Account; coin: string; value: number; isCross: boolean },
): string | null {
  return world.step(() => {
    const market = world.market(coin);
    if (!market || value < 1 || value > market.maxLeverage) return 'Invalid leverage value';
    if (isCross && market.onlyIsolated) return 'Cross margin is not allowed for this asset.';
    const p = account.positions.now.get(coin);
    if (p && (p.isolated === null) !== isCross) return 'Cannot switch leverage type with open position.';
    if (p && p.isolated !== null && value < p.leverage) return 'Cannot decrease leverage with open position.';
    if (p) world.setPosition(account, coin, { ...p, leverage: value });
    account.leverage.set(world.change, new Map(account.leverage.now).set(coin, { value, isIsolated: !isCross }));
    world.note('leverage set', account, { coin, text: `${value}x ${isCross ? 'cross' : 'isolated'}` });
    return null;
  });
}

// ---- what tests do to the market ----

/** The owner's own order on the same account, outside any feature. Below zero it sells. `at`: it rests at this price. */
export function byHand(
  world: World,
  { address, coin, size, at }: { address: string; coin: string; size: string; at?: string | undefined },
): void {
  world.step(() => {
    const account = world.account(address);
    const buy = !size.startsWith('-');
    const now = world.now();
    const order: Order = {
      oid: world.newOid(),
      cloid: null,
      coin,
      buy,
      price: at === undefined ? (buy ? d('99999999') : 1n) : d(at),
      size: abs(d(size)),
      original: abs(d(size)),
      reduceOnly: false,
      trigger: null,
      tpsl: null,
      tif: at === undefined ? 'Ioc' : 'Gtc',
      builder: null,
      at: now,
      status: 'open',
      statusAt: now,
    };
    if (at !== undefined) return void rest(world, { account, order, what: 'order by hand' });
    const done = take(world, { account, order });
    setStatus(world, { account, order, status: done.size === order.size ? 'filled' : 'canceled', left: order.size - done.size });
    world.note('filled by hand', account, { coin, size: text(done.size), price: text(done.price) });
  });
}

/** The marks jump. In this order: the move, the stops it reached, the limit orders, the liquidations. */
export function moveMarks(world: World, prices: Readonly<Record<string, string>>): void {
  world.step(() => {
    for (const [coin, price] of Object.entries(prices)) {
      if (!world.marks.has(coin)) throw new Error(`the pretend venue has no market ${coin}`);
      world.marks.get(coin)?.set(world.change, d(price));
    }
    const moves = Object.entries(prices).map(([coin, price]) => `${coin} ${price}`);
    world.note('marks set', null, { text: moves.join(', ') });
    for (const account of world.accounts.values()) {
      triggerStops(world, account);
      fillResting(world, account);
      liquidate(world, account);
    }
  });
}

function triggerStops(world: World, account: Account): void {
  for (const order of world.resting(account).filter((o) => o.trigger !== null)) {
    const [mark, trigger] = [world.mark(order.coin), sure(order.trigger)];
    if (waitsAbove(order) ? mark < trigger : mark > trigger) continue;
    const could = fillable(account, order);
    if (could === 0n) {
      endOrder(world, { account, order, status: 'reduceOnlyCanceled' });
      continue;
    }
    const { size, price } = take(world, { account, order });
    // A stop larger than the position is through once the position is gone. One the book could not take whole is not.
    setStatus(world, {
      account,
      order,
      status: size === 0n ? 'iocCancelRejected' : size === could ? 'filled' : 'canceled',
      left: size === could ? 0n : order.size - size,
    });
    world.note('stop triggered', account, { coin: order.coin, cloid: order.cloid, size: text(size), price: text(price) });
  }
}

/** Limit orders the mark reached are filled at their own price. */
function fillResting(world: World, account: Account): void {
  for (const order of world.resting(account).filter((o) => o.trigger === null)) {
    const mark = world.mark(order.coin);
    if (order.buy ? mark <= order.price : mark >= order.price) fillOrder(world, { account, order, most: order.size });
  }
}
function fillOrder(world: World, { account, order, most }: { account: Account; order: Order; most: D }): void {
  const size = min(most, fillable(account, order));
  if (size === 0n) return;
  fillAt(world, { account, order, level: { price: order.price, size }, how: { fee: MAKER_FEE, crossed: false, hash: world.hash() } });
  const left = order.size - size;
  setStatus(world, { account, order, status: left === 0n ? 'filled' : 'open', left });
  shrinkReduceOnly(world, account, order.coin);
  world.note('resting order filled', account, { coin: order.coin, cloid: order.cloid, size: text(size), price: text(order.price) });
}
/** Somebody takes a part of an order on the book. */
export function fillPart(world: World, oid: number, size: string): void {
  world.step(() => {
    for (const account of world.accounts.values()) {
      const order = account.orders.get(oid)?.kept.now;
      if (order?.status === 'open') fillOrder(world, { account, order, most: d(size) });
    }
  });
}

function liquidate(world: World, account: Account): void {
  const all = [...account.positions.now];
  const lost = all.filter(([coin, p]) => p.isolated !== null && p.isolated + world.upnl(coin, p) < world.maintenance(coin, p));
  const cross = all.filter(([, p]) => p.isolated === null);
  const isCross = cross.length > 0 && world.crossValue(account) < sum(cross.map(([coin, p]) => world.maintenance(coin, p)));
  if (isCross) lost.push(...cross);
  if (lost.length === 0) return;
  const [value, now] = [max(world.value(account), 0n), world.now()];
  const worth = sum(lost.map(([coin, p]) => mul(abs(p.size), world.mark(coin))));
  for (const [coin, p] of lost) {
    const [price, size] = [world.mark(coin), abs(p.size)];
    const order: Order = {
      oid: world.newOid(),
      cloid: null,
      coin,
      buy: p.size < 0n,
      price,
      size,
      original: size,
      reduceOnly: true,
      trigger: null,
      tpsl: null,
      tif: 'Ioc',
      builder: null,
      at: now,
      status: 'open',
      statusAt: now,
    };
    const liquidation = { liquidatedUser: account.address, markPx: text(price), method: 'market' };
    fillAt(world, { account, order, level: { price, size }, how: { fee: 0n, crossed: true, hash: world.hash(), liquidation } });
    setStatus(world, { account, order, status: 'filled', left: 0n });
    world.note('liquidated', account, { coin, size: text(size), price: text(price) });
  }
  for (const o of world.resting(account))
    if (isCross || lost.some(([coin]) => coin === o.coin)) endOrder(world, { account, order: o, status: 'liquidatedCanceled' });
  world.addLedger(account, {
    type: 'liquidation',
    liquidatedNtlPos: text(worth),
    accountValue: text(value),
    leverageType: isCross ? 'Cross' : 'Isolated',
    liquidatedPositions: lost.map(([coin, p]) => ({ coin, szi: text(p.size) })),
  });
}
