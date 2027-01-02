import { abs, add, compare, div, max, min, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueAccountSummary } from '@intafaced/venue-contracts';
import { amt, arr, int, obj, type Json } from './wire-json.js';

/**
 * External: what a new order may use. The venue names it per market (`activeAssetData.availableToTrade`), and these rules gave that figure
 * for about a thousand accounts, 26 December 2026, where both were read at one moment to the cent:
 *
 * - The one balance of a unified account holds back (`hold`) the margin its positions keep, 101% of what resting futures orders keep, and what
 *   resting buys of coins cost. An order in the same list of markets counts those orders at 100% only.
 * - In the main list a cross position keeps back a tenth of its value where that is more than its margin. A new order may use the difference
 *   if it is cross and in that list. One with margin of its own may not, and neither may one in another list.
 */
type State = { readonly [key: string]: Json };
/** The venue's own list. Every other one has the name of its DEX. */
export const MAIN_LIST = '';
/**
 * External: on Hyperliquid, spot pair coins start with `@` or contain `/` (`@107`, `PURR/USDC`), prediction markets start with `#`
 * or `+` (`#14881`), and spot fills carry `dir` `'Buy'`, `'Sell'`, or `'Spot Dust Conversion'`. Perpetual coins (main DEX like
 * `BTC`, or HIP-3 like `xyz:TSLA`) carry none of those markers and use position directions (`'Open Long'`, `'Close Long'`,
 * `'Long > Short'`, `'Liquidated ...'`, `'Auto-Deleveraging'`, `'Settlement'`).
 */
export const NON_PERP_COIN = /^[@#+]|\//;
const TENTH = parseAmount('10');
const HUNDRED = parseAmount('100');
const HELD_FOR_ORDERS = parseAmount('1.01');
const CENT = parseAmount('0.01');

/** The one balance of a unified account: all of it, what is held back, and what of it may leave. */
export interface OneBalance {
  readonly total: Amount;
  readonly hold: Amount;
  readonly leaves: Amount;
}

/** What rests in one list and would open a trade or buy something. */
export interface Resting {
  readonly futures: boolean;
  readonly any: boolean;
  /** A coin's own market, or a prediction. */
  readonly coins: boolean;
}

export type FreeMargin = Pick<UserVenueAccountSummary, 'free' | 'freeIsolated' | 'freeOn' | 'ordersHold'>;

/**
 * External: the venue takes the larger of margin and tenth for each cross position apart and adds them up, so one position's high margin never
 * covers another's tenth. A position with margin of its own keeps back exactly that margin and isn't counted.
 */
function keptBackPerPosition(state: State): Amount {
  if (!Array.isArray(state.assetPositions)) return ZERO;
  let kept = ZERO;
  for (const ap of state.assetPositions) {
    const p = obj(obj(ap, 'assetPosition').position, 'position');
    if (amt(p.szi, 'szi') === ZERO) continue;
    if (p.leverage !== undefined && obj(p.leverage, 'position leverage').type === 'isolated') continue;
    const tenth = div(abs(amt(p.positionValue, 'positionValue')), TENTH, 'floor');
    kept = add(kept, max(amt(p.marginUsed, 'marginUsed'), tenth));
  }
  return kept;
}

/** The cross margin of one list: what it is worth, what its positions use, and what the venue keeps back for them. Null: it isn't said. */
function crossOf(state: State, list: string): { readonly worth: Amount; readonly used: Amount; readonly kept: Amount } | null {
  const cross = state.crossMarginSummary === undefined ? null : obj(state.crossMarginSummary, 'crossMarginSummary');
  if (cross?.totalMarginUsed === undefined || cross.totalNtlPos === undefined) return null;
  const used = amt(cross.totalMarginUsed, 'cross totalMarginUsed');
  const tenth = div(amt(cross.totalNtlPos, 'cross totalNtlPos'), TENTH, 'floor');
  const kept = list === MAIN_LIST ? max(max(used, tenth), keptBackPerPosition(state)) : used;
  return { worth: amt(cross.accountValue, 'cross accountValue'), used, kept };
}

/** An account whose lists each have money of their own: an order may use what lies in its own list, and nothing there is counted at 101%. */
export async function freeOfSeparate(state: State, rests: (list: string) => Promise<Resting>): Promise<FreeMargin> {
  const leaves = amt(state.withdrawable, 'withdrawable');
  const cross = crossOf(state, MAIN_LIST);
  if (!cross) return { free: leaves };
  const free = max(min(add(leaves, sub(cross.kept, cross.used)), sub(cross.worth, cross.used)), leaves);
  if (free === leaves) return { free };
  // Once all of it is held back, the figures no longer tell the margin of the orders from the rest.
  if (leaves === ZERO && (await rests(MAIN_LIST)).any) return { free: null, freeIsolated: ZERO };
  return { free, freeIsolated: leaves };
}

/** One list of an account with one balance. */
interface Kept {
  readonly list: string;
  readonly used: Amount;
  /** What the venue keeps back for its positions above the margin they use. */
  readonly extra: Amount;
  /** What its resting orders hold, or where that isn't `exact`, the least they hold. */
  readonly least: Amount;
  readonly exact: boolean;
  /** It is worth nothing, so its own figures can't say whether orders rest there. */
  readonly empty: boolean;
}
function keptIn(list: string, state: State): Kept {
  const used = amt(obj(state.marginSummary, 'marginSummary').totalMarginUsed, 'totalMarginUsed');
  const cross = crossOf(state, list) ?? { worth: ZERO, used: ZERO, kept: ZERO };
  const leaves = amt(state.withdrawable, 'withdrawable');
  // What a list is worth and neither keeps for its positions nor lets go lies in its orders. Where it lets go nothing, they hold at least that.
  // One that is worth nothing holds nothing for them, unless the balance holds more than all lists say (`restsUnsaid`).
  const least = max(sub(sub(cross.worth, cross.kept), leaves), ZERO);
  const empty = cross.worth === ZERO && leaves === ZERO;
  return { list, used, extra: sub(cross.kept, cross.used), least, exact: leaves > ZERO || empty, empty };
}

/**
 * External: a list can be worth nothing and still have an order that the balance holds money for. An account with one sale of STRK in the main list had
 * $10,201.82 in `hold` for it while that list named zero everywhere, and a new order in the main list got the hundredth back: $6,900.18 where
 * $6,799.18 may leave (2 January 2027). So where the balance holds more than every list explains (`open`), those lists are asked for their orders.
 * The main one first, because buys of coins rest there and explain it too. The others cost a request each: only for more than a price that moved between
 * two reads.
 */
async function restsUnsaid(all: readonly Kept[], open: Amount, rests: Unified['rests']): Promise<ReadonlySet<Kept>> {
  const empty = all.filter((one) => one.empty);
  if (open < CENT || empty.length === 0) return new Set();
  const main = await rests(MAIN_LIST);
  const used = all.reduce((sum, one) => add(sum, one.used), ZERO);
  const asked = main.futures || main.coins || mul(open, HUNDRED, 'floor') <= used ? empty.filter(({ list }) => list === MAIN_LIST) : empty;
  return new Set((await Promise.all(asked.map(async (one) => ((await rests(one.list)).futures ? [one] : [])))).flat());
}

/**
 * External: what the waiting orders for futures hold, in the venue's own figures. Added up from the orders it is a little else: the venue keeps one sum
 * and one average price for each side of a market, and once it reckons them anew it cuts that average to the market's last digit. Orders worth 60,358.74
 * in PUMP, at 0.0015109 on average, then count with 0.00151: $7.64 less. Two of 20 accounts, 1 January 2027, and nothing else it says tells which.
 * Null: all of the balance is held, and then the venue doesn't say how much more they need. Or a list says too little, and buys of coins lie in `hold` too.
 */
async function ordersHoldOf(all: readonly Kept[], { one, rests }: Pick<Unified, 'one' | 'rests'>): Promise<Amount | null> {
  if (one.leaves === ZERO) return null;
  // A list that isn't exact has open trades that share its margin, or orders. Where trades are open its orders are asked for anyway (`heldApart`).
  const waits = await Promise.all(all.map(async ({ list, exact }) => exact || (await rests(list)).futures));
  const said = all.filter((_, at) => waits[at]);
  if (said.every(({ exact }) => exact)) return said.reduce((sum, { least }) => add(sum, least), ZERO);
  if ((await rests(MAIN_LIST)).coins) return null;
  const margin = all.reduce((sum, { used, extra }) => add(sum, add(used, extra)), ZERO);
  return div(max(sub(one.hold, margin), ZERO), HELD_FOR_ORDERS, 'floor');
}

interface Unified {
  /** The venue's own list. */
  readonly state: State;
  /** Each list that shares its balance. */
  readonly others: readonly (readonly [dex: string, state: State])[];
  readonly one: OneBalance;
  readonly rests: (list: string) => Promise<Resting>;
}
/** An account with one balance behind all its lists. */
export async function freeOfUnified({ state, others, one, rests }: Unified): Promise<FreeMargin> {
  const own = keptIn(MAIN_LIST, state);
  const apart = others.map(([dex, theirs]) => keptIn(dex, theirs));
  const lists = [own, ...apart];
  const held = ({ least }: Kept) => mul(least, HELD_FOR_ORDERS, 'floor');
  const everywhere = lists.reduce((sum, { used }) => add(sum, used), ZERO);
  // What of `hold` isn't there for a position, nor for an order that is known of.
  const open = lists.reduce((left, kept) => sub(left, add(add(kept.used, kept.extra), held(kept))), one.hold);
  const unsaid = await restsUnsaid(lists, open, rests);
  const known = (kept: Kept): Kept => (unsaid.has(kept) ? { ...kept, exact: false } : kept);
  const [main, beside] = [known(own), apart.map(known)];
  const all = [main, ...beside];
  /** The hundredth that a new order in this list gets back. Null: the venue's figures don't say it to the cent. */
  const hundredth = async (kept: Kept): Promise<Amount | null> => {
    // All that the lists leave open lies in the orders of this one.
    if (kept.empty && !kept.exact && all.every((other) => other === kept || other.exact) && !(await rests(MAIN_LIST)).coins)
      return div(div(open, HELD_FOR_ORDERS, 'floor'), HUNDRED, 'floor');
    const most = kept.exact ? kept.least : div(max(add(open, held(kept)), ZERO), HELD_FOR_ORDERS, 'ceil');
    const [low, high] = [div(kept.least, HUNDRED, 'floor'), div(most, HUNDRED, 'ceil')];
    if (sub(high, low) < CENT) return low;
    return (await rests(kept.list)).futures ? null : ZERO;
  };
  /** What an order may use that gets nothing of the tenth. Once nothing may leave, the venue no longer says how much is held back too much. */
  const plain = async (kept: Kept): Promise<Amount | null> => {
    const part = await hundredth(kept);
    if (part === null) return null;
    if (one.leaves > ZERO) return add(one.leaves, part);
    return part < CENT ? ZERO : null;
  };
  const most = sub(one.total, everywhere);
  const cross = async (apart: Amount | null): Promise<Amount | null> => {
    if (one.leaves > ZERO) return apart === null ? null : max(min(add(apart, main.extra), most), one.leaves);
    const left = max(min(main.extra, most), ZERO);
    if (left === ZERO) return apart;
    const orders = await Promise.all(all.map(({ list }) => rests(list)));
    return orders.some(({ any }) => any) ? null : left;
  };
  const freeIsolated = await plain(main);
  const free = await cross(freeIsolated);
  const freeOn = await Promise.all(beside.map(async (kept) => ({ dex: kept.list, free: await plain(kept) })));
  const ordersHold = await ordersHoldOf(all, { one, rests });
  return { free, ...(freeIsolated === free ? {} : { freeIsolated }), freeOn, ...(ordersHold === null ? {} : { ordersHold }) };
}

/**
 * External: what an order in a market holds more than `hold` and `withdrawable` say, by coin, for each open position of one list with own orders
 * against it. For a new order the venue takes the position off such orders once at the mark and once as the margin it uses. In those figures it
 * takes it off twice at one price: the orders' average limit above a long, and under a short the mark of when they last changed, which it never
 * names. Held to 15 accounts at one moment, 27 December 2026: the plain figure was up to $1,212 off.
 * Orders beside the position hold the margin of all they were sent with, also of what has filled (345.95 for 8,805 with 783 left, the same day).
 * Whether those against it do too, no account told: where that changes the figure, it isn't known.
 * An order that only closes counts as one of those, with all it was sent with. So one that was sent for more than twice what is open now holds margin
 * (26,747 for 4,000 with 919.74 open), and one far from the mark leaves a new order on its side less than is free (46.78 and 62,976.34 where 63.50 and
 * 86,306.77 were). One on the other side may use all that they hold, less what the orders there do: 673,852.53 in ZEN beside 650,482.17 elsewhere, with
 * 40,037.06 held for such exits and 16,666.67 for a buy. Seven accounts, each asked at one moment, 1 and 2 January 2027. Beside other orders against
 * the position no account told.
 * `orders`: what rests in that list. Null: it couldn't be read, and then no open position's market is known. `side`: only for a new order on it.
 */
export function heldApart(
  list: string,
  state: State,
  orders: readonly State[] | null,
): (readonly [coin: string, more: Amount | null, side?: 'buy' | 'sell'])[] {
  if (!Array.isArray(state.assetPositions)) return [];
  // An order that waits for its trigger holds nothing.
  const waiting = orders?.filter((one) => one.isTrigger !== true && !NON_PERP_COIN.test(String(one.coin)));
  const resting = waiting?.filter((one) => one.reduceOnly !== true);
  const left = (one: State): Amount => amt(one.sz, 'order size');
  const sent = (one: State): Amount => (one.origSz === undefined ? left(one) : amt(one.origSz, 'order size as sent'));
  type Size = typeof left;
  const many = (rows: readonly State[], sizeOf: Size) => rows.reduce((sum, one) => add(sum, sizeOf(one)), ZERO);
  /** Those that only close, where there is a position to close. */
  const exitsOf = (p: State, size: Amount): readonly State[] =>
    waiting?.filter((one) => one.coin === p.coin && one.reduceOnly === true && (one.side === 'A') === compare(size, ZERO) > 0) ?? [];
  const holding = new Set(resting?.map((one) => one.coin));
  for (const ap of state.assetPositions) {
    const p = obj(obj(ap, 'assetPosition').position, 'position');
    const size = amt(p.szi, 'szi');
    if (p.coin !== undefined && compare(many(exitsOf(p, size), sent), add(abs(size), abs(size))) > 0) holding.add(p.coin);
  }
  const kept = keptIn(list, state);
  return state.assetPositions.flatMap((ap): (readonly [string, Amount | null, ('buy' | 'sell')?])[] => {
    const p = obj(obj(ap, 'assetPosition').position, 'position');
    const size = amt(p.szi, 'szi');
    if (size === ZERO || typeof p.coin !== 'string') return [];
    if (!resting || !waiting) return [[p.coin, null]];
    const long = compare(size, ZERO) > 0;
    const own = resting.filter((one) => one.coin === p.coin);
    const against = own.filter((one) => (one.side === 'A') === long);
    const exits = exitsOf(p, size);
    if (against.length === 0 && exits.length === 0) return [];
    // Where no other market's orders hold anything, what the list holds for orders is held here.
    const alone = kept.exact && !kept.empty && [...holding].every((one) => one === p.coin) ? kept.least : null;
    const worth = (rows: readonly State[], sizeOf: Size) =>
      rows.reduce((sum, one) => add(sum, mul(sizeOf(one), amt(one.limitPx, 'order limit'), 'ceil')), ZERO);
    const times = parseAmount(String(int(obj(p.leverage, 'position leverage').value, 'leverage value')));
    const taken = add(div(abs(amt(p.positionValue, 'positionValue')), times, 'floor'), amt(p.marginUsed, 'marginUsed'));
    const beside = div(
      worth(
        own.filter((one) => !against.includes(one)),
        sent,
      ),
      times,
      'ceil',
    );
    /** What the larger side holds already, and what it holds more once a new order comes to it. Null: nobody says it. */
    const holdsBy = (rows: readonly State[], sizeOf: Size): { said: Amount; more: Amount } | null => {
      const [all, amount] = [worth(rows, sizeOf), many(rows, sizeOf)];
      const byAverage = div(sub(all, div(mul(all, add(abs(size), abs(size)), 'floor'), amount, 'floor')), times, 'floor');
      const anew = sub(div(all, times, 'ceil'), taken);
      if (max(byAverage, anew) <= beside) return { said: beside, more: ZERO };
      const said = alone ?? (long ? max(max(beside, byAverage), ZERO) : null);
      return said === null ? null : { said, more: sub(max(beside, anew), said) };
    };
    const [side, other] = long ? (['sell', 'buy'] as const) : (['buy', 'sell'] as const);
    if (against.length === 0) {
      const holds = holdsBy(exits, sent);
      if (holds === null) return [[p.coin, null, side]];
      // The larger side is held for both, so a new order on the other one may use what it holds above the orders there.
      const spare = sub(holds.said, beside);
      return [
        ...(holds.more === ZERO ? [] : [[p.coin, holds.more, side] as const]),
        ...(spare > ZERO ? [[p.coin, sub(ZERO, spare), other] as const] : []),
      ];
    }
    const more = holdsBy(against, left)?.more ?? null;
    if (more !== (holdsBy(against, sent)?.more ?? null)) return [[p.coin, null]];
    const unsaid = sub(div(worth(exits, sent), times, 'ceil'), taken);
    return [...(more === ZERO ? [] : [[p.coin, more] as const]), ...(unsaid > ZERO ? [[p.coin, null, side] as const] : [])];
  });
}

export function oneBalanceOf(spot: State, coin: string): OneBalance {
  const held = arr(spot.balances, 'spot balances').map((row) => obj(row, 'spot balance'));
  const row = held.find((one) => one.coin === coin);
  if (!row) return { total: ZERO, hold: ZERO, leaves: ZERO };
  const [total, hold] = [amt(row.total, 'spot total'), amt(row.hold, 'spot hold')];
  return { total, hold, leaves: max(sub(total, hold), ZERO) };
}
