/**
 * A pretend exchange with our service in front of it, for tests: three markets that really match, with exact amounts. It can lose an
 * answer, refuse, fill a part, or fall silent in one market. It only knows what an exchange knows: orders, positions, prices and fills.
 */
import { liquidationPriceOf, venueClientOrderId } from '@intafaced/venue-contracts';
import { add, compare, dec, roundScaled, str, sub, times, ZERO } from '../../../data/decimal';
import type { VenuePreview } from '../../../features/trade/venue-api';
import type { VenueOrder } from '../../../features/trade/plain';
import { createOrders, type OrdersDeps } from './engine';
import type { OwedExit } from './guards';
import { bringRarer } from './rarer-later';
import { soFar } from './so-far';
import { trailBegins } from './trail';

// A test about a ladder or a changed order reads its figures at once.
await bringRarer();

export const OWNER = '0x00000000000000000000000000000000000000a1';
const ok = <T>(data: T) => ({ ok: true as const, data });
const lost = { ok: false as const, reason: 'uncertain' as const, message: 'the connection was cut' };
const unreadable = { ok: false as const, reason: 'error' as const, message: 'It could not be read.' };
const min = (a: bigint, b: bigint) => (a < b ? a : b);
const abs = (a: bigint) => (a < ZERO ? -a : a);

type Trigger = NonNullable<VenueOrder['trigger']>;
/** What goes wrong in one market. */
export type Fault = 'orders' | 'cancels' | 'stops' | 'cut before' | 'cut after' | 'half' | 'nothing';
interface Intent {
  kind: string;
  symbol: string;
  side: 'buy' | 'sell';
  type: 'market' | 'limit';
  price: string;
  amount: string;
  timeInForce: VenueOrder['timeInForce'];
  reduceOnly: boolean;
  clientOrderKey: string;
  actionKey?: string;
  venueClientOrderId?: string;
  parentClientOrderKey?: string;
  trigger?: Pick<Trigger, 'price' | 'source' | 'role' | 'trail'> | null;
  exitsOnFill?: readonly { role: 'stop_loss' | 'take_profit'; price: string; source: 'mark' }[];
  orders?: Intent[];
  direction?: 'add' | 'remove';
  changeKey?: string;
  leverageBps?: number;
  marginMode?: 'cross' | 'isolated';
}
type Leg = { definite: true; accepted: boolean; venueRef: null; order: VenueOrder | null; asOf: string; refusal?: unknown };
/** One order the exchange took, and what it did to the position. */
export interface Took {
  readonly key: string;
  readonly market: string;
  readonly side: 'buy' | 'sell';
  readonly reduceOnly: boolean;
  readonly filled: string;
  readonly from: string;
  readonly to: string;
}

const MARKETS = [
  { symbol: 'BTC-PERP', baseAsset: 'BTC', tickSize: '1', lotSize: '0.001', price: '50000' },
  { symbol: 'ETH-PERP', baseAsset: 'ETH', tickSize: '0.1', lotSize: '0.01', price: '3000' },
  { symbol: 'SOL-PERP', baseAsset: 'SOL', tickSize: '0.01', lotSize: '0.1', price: '100' },
  /** The coin itself, which is owned: no position comes of it. */
  { symbol: 'SOL-USDC', baseAsset: 'SOL', tickSize: '0.01', lotSize: '0.01', price: '100' },
] as const;
const ofCoin = (symbol: string) => symbol === 'SOL-USDC';
/** What the exchange takes for a coin from an order that waited, and from one that didn't, in hundredths of a percent. */
const COIN_BPS = { maker: 4n, taker: 7n };

export function exchange() {
  const price = new Map<string, bigint>(MARKETS.map((one) => [one.symbol, dec(one.price)!]));
  /** What is owned, free or kept aside. */
  const owned = { USDC: dec('1000')!, SOL: dec('10')! };
  /** More than zero is a long. */
  const size = new Map<string, bigint>();
  const entry = new Map<string, bigint>();
  /** Trades with a margin of their own, and how much that is. Every other trade shares the account's. */
  const margins = new Map<string, bigint>();
  /** Each change of a margin the exchange took, by its name: the same one again changes nothing. */
  const changed = new Map<string, bigint>();
  /** Which resting one a new one takes the place of, by the new one's key: our service checks that and passes it on. */
  const replacing = new Map<string, string | readonly string[]>();
  const orders = new Map<string, VenueOrder>();
  const fills: Record<string, unknown>[] = [];
  const took: Took[] = [];
  const faults = new Map<string, Fault>();
  const prepared = new Map<string, { intent: Intent; reviewedAt?: string; signed: number | null; withdrawn: boolean; accepted: boolean }>();
  const box = new Map<string, string>();
  const state = {
    reads: true,
    /** It says which share of a trade has to stay behind it, as the real one does: where a trade is closed follows from that. */
    tiers: true,
    coinQuote: null as Pick<VenuePreview, 'venueFee' | 'builderFee' | 'rates' | 'role' | 'fill' | 'builderFeeBps'> | null,
    settle: true,
    /** Whether an order can be looked up by its name. Our service still says whether it arrived. */
    named: true,
    /** Whether a stop can get another price without becoming another order. The real exchange can't. */
    movesInPlace: false,
    /** It lets a stop follow the price. */
    trails: false,
    /** Such a stop goes out alone once the trade is open, and the exchange knows it by its number only. */
    trailsAlone: false,
    /** It takes a large order over time, each piece with its own stop. */
    spreads: false,
    severalTargets: false,
    /** A frozen account still closes and cancels there. */
    closesFrozen: false,
    /** It takes one target with an entry, for all of it, and that one takes its stop along when it fills (Hyperliquid's `normalTpsl`). */
    byPart: false,
    /** It holds an order that opens once a price is reached, and our service sets its stop then. */
    breakouts: true,
    cancelsPerAction: 20,
    /** The exchange turns down the cancel of this one order, and takes the others that were asked for with it. */
    keeps: null as string | null,
    /** What the exchange takes from an order that trades at once, in hundredths of a percent. */
    taker: '4.5',
    /** How many reads still show a position after it closed. */
    slow: 0,
    /** How many reads of its fills don't show the last ones yet. */
    fillsBehind: 0,
    submits: 0,
    /** After so many, the file that signs is gone: what the browser says then. */
    goneAfter: null as { submits: number; why: string } | null,
    /** Whether INTAFACED may set a stop on each part that fills. */
    stopsAllowed: true,
    /** The most this wallet agreed to as our fee, in hundredths of a percent. */
    feeAgreed: '1',
    /** Our fee on a sale and on an order that only waits, where they differ from the one on a trade. */
    ourOther: {} as { saleFeeBps?: string | null; waitingFeeBps?: string; mostFeeBps?: string },
    /** Every order our service was told goes out at one press, without its review. */
    atOnce: [] as { amount: string; price: string; most: string | undefined }[],
    /** What our service answers to such an order. Null: it takes it. */
    atOnceNo: null as string | null,
    /** What our own engine says it still has to set on the parts of an entry that filled. */
    owed: [] as OwedExit[],
    /** Where the exchange says it would close the position by force after an order. Undefined: it doesn't say. */
    ends: undefined as string | ((intent: Intent) => string | undefined) | undefined,
    /** Where it says so for the position that is open now. Null: it doesn't say. */
    forced: null as string | null,
    /** How the exchange keeps the dollars for coins and those behind trades: in one balance, or on two sides. */
    mode: { mode: 'unified' } as { mode: string; spot?: object[]; perps?: object[] },
    /** The dollars that no trade and no order holds. */
    free: dec('80000')!,
    /** Whether the account's own figures follow what is open and what waits. Otherwise they stand still. */
    counts: false,
    /** Whether what the account is worth follows its trades too: what they stand at, what they made, and their fees. Only with `counts`. */
    follows: false,
    /** It is the practice exchange. */
    practice: false,
    /** How much of that margin it doesn't show yet: the price moved between two reads. */
    late: '0',
    /** What happens at the exchange while an action is on its way to it. */
    onTheWay: null as null | (() => void),
  };
  let made = 0;
  const now = () => new Date().toISOString();
  const as = <T>(value: T) => ok({ venueId: 'sim', value, asOf: now() });
  const rules = (symbol: string) => MARKETS.find((one) => one.symbol === symbol)!;
  const best = (symbol: string) => {
    const tick = dec(rules(symbol).tickSize)!;
    return { bid: sub(price.get(symbol)!, tick), ask: add(price.get(symbol)!, tick) };
  };
  const live = (o: VenueOrder) => o.status === 'open' || o.status === 'partially_filled';
  const refusal = (code: string, detail: string): Leg =>
    ({ definite: true, accepted: false, venueRef: null, order: null, refusal: { venueId: 'sim', code, detail }, asOf: now() }) as Leg;
  const accepted = (order: VenueOrder | null): Leg => ({ definite: true, accepted: true, venueRef: null, order, asOf: now() });

  /** What orders that wait keep aside: dollars for a purchase of a coin, the coin itself for a sale. */
  const aside = (asset: 'USDC' | 'SOL') =>
    [...orders.values()].reduce(
      (sum, o) => (live(o) && ofCoin(o.symbol) && o.lockedAsset === asset ? add(sum, dec(o.locked)!) : sum),
      ZERO,
    );
  const lockOf = ({ side, price: at }: Pick<Intent, 'side' | 'price'>, left: bigint): bigint =>
    side === 'buy' ? times(left, dec(at)!) : left;
  /** The same for a coin: the dollars and the coin change places, and the fee comes off what arrives. */
  function swap(o: VenueOrder, at: bigint, amount: bigint, waited: boolean): VenueOrder {
    if (amount <= ZERO) return o;
    const [worth, bps] = [times(at, amount), waited ? COIN_BPS.maker : COIN_BPS.taker];
    const way = o.side === 'buy' ? 1n : -1n;
    owned.USDC += o.side === 'buy' ? -worth : worth - (worth * (bps + 1n)) / 10_000n;
    owned.SOL += way * amount - (o.side === 'buy' ? (amount * bps) / 10_000n : ZERO);
    const filled = add(dec(o.filled)!, amount);
    const left = sub(dec(o.amount)!, filled);
    took.push({ key: o.venueClientOrderId!, market: o.symbol, side: o.side, reduceOnly: false, filled: str(amount), from: '0', to: '0' });
    return {
      ...o,
      filled: str(filled),
      remaining: str(left),
      locked: str(lockOf(o, left)),
      averagePrice: str(at),
      status: left === ZERO ? 'filled' : 'partially_filled',
    };
  }

  /** Fills up to `most` of an order at this price, and moves the position by it. */
  function trade(o: VenueOrder, at: bigint, most: bigint, waited = true): VenueOrder {
    if (ofCoin(o.symbol)) return swap(o, at, most, waited);
    const was = size.get(o.symbol) ?? ZERO;
    const way = o.side === 'buy' ? 1n : -1n;
    const open = was === ZERO || was > ZERO === way > ZERO ? ZERO : abs(was);
    const amount = o.reduceOnly ? min(most, open) : most;
    if (amount <= ZERO) return o;
    const is = was + way * amount;
    const before = entry.get(o.symbol) ?? ZERO;
    if (was === ZERO || was > ZERO !== is > ZERO) entry.set(o.symbol, at);
    else if (abs(is) > abs(was)) entry.set(o.symbol, (abs(was) * entry.get(o.symbol)! + amount * at) / abs(is));
    size.set(o.symbol, is);
    const value = times(at, amount);
    fills.push({
      fillId: `fill-${fills.length}`,
      symbol: o.symbol,
      side: o.side,
      amount: str(amount),
      price: str(at),
      venueClientOrderId: o.venueClientOrderId,
      positionBefore: str(was),
      realisedPnl: open === ZERO ? null : str(was > ZERO ? times(sub(at, before), amount) : times(sub(before, at), amount)),
      venueFee: str((value * 45n) / 100_000n),
      builderFee: str(value / 10_000n),
      filledAt: now(),
    });
    took.push({
      key: o.venueClientOrderId!,
      market: o.symbol,
      side: o.side,
      reduceOnly: o.reduceOnly,
      filled: str(amount),
      from: str(was),
      to: str(is),
    });
    const filled = add(dec(o.filled)!, amount);
    const left = sub(dec(o.amount)!, filled);
    return {
      ...o,
      filled: str(filled),
      remaining: str(left),
      averagePrice: str(at),
      status: left === ZERO ? 'filled' : 'partially_filled',
    };
  }

  function place(intent: Intent, waits = false): Leg {
    const { symbol, side } = intent;
    const fault = faults.get(symbol);
    if (fault === 'orders' && !intent.trigger) return refusal('bad', 'not today');
    if (fault === 'stops' && intent.trigger) return refusal('bad', 'no stop today');
    const id = venueClientOrderId('sim', intent.clientOrderKey);
    if (orders.has(id)) return accepted(orders.get(id)!);
    const amount = dec(intent.amount)!;
    if (roundLot(amount, symbol) !== amount) return refusal('bad', 'not a lot');
    const o: VenueOrder = {
      venueOrderId: `${(made += 1)}`,
      venueClientOrderId: id,
      symbol,
      side,
      type: intent.type,
      timeInForce: intent.timeInForce,
      price: intent.price,
      amount: intent.amount,
      filled: '0',
      remaining: intent.amount,
      averagePrice: null,
      status: 'open',
      locked: ofCoin(symbol) ? str(lockOf(intent, amount)) : intent.reduceOnly ? '0' : keeps(symbol, amount, intent.price),
      lockedAsset: ofCoin(symbol) && side === 'sell' ? 'SOL' : 'USDC',
      reduceOnly: intent.reduceOnly,
      ...(waits ? { waitsForEntry: true } : {}),
      ...(intent.parentClientOrderKey ? { parentClientOrderId: venueClientOrderId('sim', intent.parentClientOrderKey) } : {}),
      trigger: intent.trigger ? { ...intent.trigger, state: 'waiting', triggeredAt: null, failure: null } : null,
    };
    if (ofCoin(symbol)) {
      const asset = side === 'buy' ? 'USDC' : 'SOL';
      if (intent.reduceOnly || intent.trigger) return refusal('bad', 'a coin has no position to close');
      if (dec(o.locked)! > sub(owned[asset], aside(asset))) return refusal('insufficient_balance', `not enough ${asset}`);
    }
    const held = size.get(symbol) ?? ZERO;
    if (intent.trigger && !intent.reduceOnly) {
      if (!state.breakouts || fires(o)) return refusal('bad', 'it would fire at once');
      // It keeps nothing aside until it fires.
      const entry = { ...o, locked: '0' };
      orders.set(id, entry);
      for (const one of intent.exitsOnFill ?? [])
        state.owed.push({
          id: `${id}:${one.role}`,
          symbol,
          kind: one.role,
          triggerPrice: one.price,
          status: 'waiting',
          unprotected: '0',
          entryId: id,
        });
      return accepted(entry);
    }
    if (intent.trigger) {
      // An exchange may refuse this: a stop that isn't part of an opening order, for more than is open.
      if (!intent.parentClientOrderKey && amount > abs(held)) return refusal('reduce_only', 'larger than the position');
      // Our service refuses a second one for all of it, unless it takes the place of the first.
      const second = [...orders.values()].some(
        (one) =>
          live(one) &&
          one.symbol === symbol &&
          one.side === side &&
          !one.waitsForEntry &&
          one.trigger?.role === intent.trigger!.role &&
          amount >= abs(held) &&
          dec(one.remaining)! >= abs(held) &&
          !intent.clientOrderKey.startsWith(`trigger-move:${one.venueClientOrderId}:`) &&
          ![replacing.get(intent.clientOrderKey) ?? []].flat().includes(one.venueClientOrderId ?? one.venueOrderId ?? ''),
      );
      if (!intent.parentClientOrderKey && second)
        return refusal('trade.venue_whole_close_taken', 'one for the whole position already rests');
      if (state.trailsAlone && intent.trigger.trail) {
        const nameless: VenueOrder = { ...o, venueClientOrderId: null };
        orders.set(o.venueOrderId!, nameless);
        return accepted(nameless);
      }
      orders.set(id, o);
      return accepted(o);
    }
    if (intent.reduceOnly && (held === ZERO || held > ZERO === (side === 'buy'))) return refusal('reduce_only', 'nothing to reduce');
    // Our service: next to a stop and a target for all of it, no limit for all of it.
    const forAll = (role: Trigger['role']) =>
      [...orders.values()].some(
        (one) =>
          live(one) &&
          one.symbol === symbol &&
          one.side === side &&
          one.reduceOnly &&
          !one.waitsForEntry &&
          one.trigger?.role === role &&
          dec(one.remaining)! >= abs(held),
      );
    if (intent.reduceOnly && intent.timeInForce !== 'IOC' && amount >= abs(held) && forAll('stop_loss') && forAll('take_profit'))
      return refusal('trade.venue_whole_close_taken', 'both already rest (0x1)');
    const meets = side === 'buy' ? best(symbol).ask : best(symbol).bid;
    const limit = dec(intent.price)!;
    const crosses = side === 'buy' ? limit >= meets : limit <= meets;
    if (state.counts && !crosses && held === ZERO) {
      orders.set(id, o);
      const left = free();
      orders.delete(id);
      if (left < ZERO) return refusal('insufficient_balance', `this order needs ${str(-left)} more than the money you have free`);
    }
    if (intent.timeInForce === 'ALO' && crosses) return refusal('venue_rejected', 'Post only order would have immediately matched');
    const part = fault === 'nothing' || !crosses ? ZERO : fault === 'half' ? roundLot(amount / 2n, symbol) : amount;
    let done = trade(o, meets, part, false);
    if (intent.timeInForce === 'IOC' && live(done)) done = { ...done, status: 'canceled', remaining: '0' };
    orders.set(id, done);
    return accepted(done);
  }
  const roundLot = (amount: bigint, symbol: string) => {
    const lot = dec(rules(symbol).lotSize)!;
    return (amount / lot) * lot;
  };

  const fires = (o: VenueOrder): boolean => {
    const [at, level] = [price.get(o.symbol)!, dec(o.trigger!.price)!];
    return (o.side === 'sell') === /stop/.test(o.trigger!.role) ? at <= level : at >= level;
  };
  /** Our service sets what an entry brought on what filled of it. */
  function setExits(entry: VenueOrder): void {
    const own = state.owed.filter((one) => one.entryId === entry.venueClientOrderId);
    state.owed = state.owed.filter((one) => !own.includes(one));
    if (dec(entry.filled) === ZERO) return;
    for (const one of own)
      place({
        kind: 'place_order',
        symbol: entry.symbol,
        side: entry.side === 'buy' ? 'sell' : 'buy',
        type: 'market',
        timeInForce: 'IOC',
        reduceOnly: true,
        amount: entry.filled,
        price: one.triggerPrice,
        clientOrderKey: `exit:${OWNER}:${one.id.replaceAll(':', '-')}`,
        trigger: { price: one.triggerPrice, source: 'mark', role: one.kind },
      });
  }

  function cancel(id: string, symbol: string): Leg {
    if (faults.get(symbol) === 'cancels' || state.keeps === id) return refusal('bad', 'cancels are down');
    const [key = id, o] = [...orders].find(([name, one]) => name === id || one.venueOrderId === id) ?? [];
    if (!o) return refusal('unknown_order', `no order ${id}`);
    if (o.status === 'canceled') return accepted(o);
    if (!live(o)) return refusal('order_final', `the order is already ${o.status}`);
    const gone: VenueOrder = { ...o, status: 'canceled', locked: '0' };
    orders.set(key, gone);
    if (o.trigger && !o.reduceOnly) setExits(gone);
    for (const [child, one] of orders) if (one.parentClientOrderId === key && live(one)) orders.set(child, { ...one, status: 'canceled' });
    return accepted(gone);
  }

  /** Whether each cancel that was asked for said that a stop goes. */
  const cancels: boolean[] = [];
  /** The service's own rule (`assertStopKept`): a cancel that leaves less of a position under a stop has to say so. */
  function losesStop(gone: readonly Partial<Intent>[]): boolean {
    const ids = new Set(gone.map((one) => one.venueClientOrderId));
    return [...size].some(([symbol, held]) => {
      const stops = [...orders.values()].filter(
        (o) =>
          live(o) &&
          o.symbol === symbol &&
          o.reduceOnly &&
          !o.waitsForEntry &&
          o.trigger?.role === 'stop_loss' &&
          (o.side === 'sell') === held > ZERO,
      );
      const cover = (some: readonly VenueOrder[]) =>
        min(
          some.reduce((all, o) => add(all, dec(o.remaining)!), ZERO),
          abs(held),
        );
      return cover(stops.filter((o) => !ids.has(o.venueClientOrderId ?? '') && !ids.has(o.venueOrderId ?? ''))) < cover(stops);
    });
  }

  /** How each market is set for the next trade in it. */
  const settings = new Map<string, { leverageBps: number; marginMode: 'cross' | 'isolated' }>();
  const settingOf = (symbol: string) => settings.get(symbol) ?? { leverageBps: 50_000, marginMode: 'cross' as const };
  function apply(intent: Intent): Leg & { legs?: Leg[] } {
    if (intent.kind === 'place_order') return place(intent);
    if (intent.kind === 'place_orders') {
      const [first, ...exits] = intent.orders!;
      const lone = state.trailsAlone && exits.some((one) => one.trigger?.trail);
      const several = state.byPart && exits.some((one) => one.amount !== first!.amount);
      if (lone || several) return refusal('not_offered', lone ? 'a stop that follows goes out alone' : 'a target is for all of the entry');
      const leg = place(first!);
      const rests = leg.order?.status === 'open';
      const nothing = !leg.accepted || (!rests && dec(leg.order!.filled) === ZERO);
      return {
        ...accepted(null),
        legs: [
          leg,
          ...exits.map((one) =>
            nothing
              ? refusal('bad', 'its entry did not fill')
              : place({ ...one, amount: rests ? one.amount : str(min(dec(one.amount)!, dec(leg.order!.filled)!)) }, rests),
          ),
        ],
      };
    }
    if (intent.kind === 'update_isolated_margin') return changeMargin(intent);
    if (intent.kind === 'cancel_order') return cancel(intent.venueClientOrderId!, intent.symbol);
    if (intent.kind === 'cancel_orders')
      return { ...accepted(null), legs: intent.orders!.map((o) => cancel(o.venueClientOrderId!, o.symbol)) };
    if (intent.kind === 'move') {
      const o = orders.get(intent.venueClientOrderId!)!;
      const next = { ...o, trigger: { ...o.trigger!, price: intent.price } };
      orders.set(intent.venueClientOrderId!, next);
      return accepted(next);
    }
    if (intent.kind === 'update_leverage') {
      const [was, waited] = [settingOf(intent.symbol), [...orders]];
      settings.set(intent.symbol, { leverageBps: intent.leverageBps!, marginMode: intent.marginMode! });
      // What waits there keeps its margin at the leverage of now, whatever it was when it was placed.
      for (const [id, o] of waited) if (o.symbol === intent.symbol) orders.set(id, asItWaits(o));
      if (state.counts && free() < ZERO) {
        settings.set(intent.symbol, was);
        for (const [id, o] of waited) orders.set(id, o);
        return refusal('insufficient_balance', 'that needs more margin than the money you have free');
      }
    }
    return accepted(null);
  }
  /** What a waiting order for a future keeps aside: its value at the leverage its market is set to now, also of what has filled of it. */
  const keeps = (symbol: string, amount: bigint, at: string): string =>
    str((times(amount, dec(at)!) * 10_000n) / BigInt(settingOf(symbol).leverageBps));
  const asItWaits = (o: VenueOrder): VenueOrder =>
    ofCoin(o.symbol) || o.reduceOnly || o.trigger || !live(o) ? o : { ...o, locked: keeps(o.symbol, dec(o.amount)!, o.price) };

  /** The exchange wants 1 % of a trade's worth kept in it, and doesn't let more out than leaves 10 %. */
  const marginOf = (symbol: string) => {
    const [held, margin] = [size.get(symbol) ?? ZERO, margins.get(symbol)];
    if (margin === undefined || held === ZERO) return null;
    const [mark, from] = [price.get(symbol)!, entry.get(symbol)!];
    const minimum = times(mark, abs(held)) / 10n;
    const spare = sub(add(margin, times(sub(mark, from), held)), minimum);
    const end = liquidationPriceOf({
      tiers: [{ maintenanceRate: dec('0.01')!, maintenanceDeduction: ZERO }],
      size: held,
      cash: sub(margin, times(held, from)),
      step: dec(rules(symbol).tickSize)!,
    })!;
    return { held, margin, minimum, removable: spare > ZERO ? min(spare, margin) : ZERO, end };
  };
  const endOf = (symbol: string) => {
    const { end } = marginOf(symbol)!;
    return end > ZERO ? { known: true, value: str(end) } : { known: false, none: true };
  };
  function changeMargin({ symbol, direction, amount: asked, changeKey }: Intent): Leg {
    if (changed.has(changeKey!)) return accepted(null);
    const now = marginOf(symbol);
    const amount = dec(asked)!;
    if (faults.get(symbol) === 'orders') return refusal('bad', 'not today');
    if (!now) return refusal('venue_rejected', `no isolated position is open on ${symbol}`);
    if (direction === 'add' && amount > state.free) return refusal('insufficient_balance', 'not enough free');
    if (direction === 'remove' && amount > now.removable) return refusal('venue_rejected', 'more than can be taken out');
    const signed = direction === 'add' ? amount : -amount;
    margins.set(symbol, add(now.margin, signed));
    state.free = sub(state.free, signed);
    changed.set(changeKey!, signed);
    return accepted(null);
  }

  const symbolOf = (intent: Intent): string => intent.symbol ?? intent.orders![0]!.symbol;
  const keep = (key: string, intent: Intent, reviewedAt?: string) => {
    if (!prepared.has(key)) prepared.set(key, { intent, reviewedAt, signed: null, withdrawn: false, accepted: false });
    return {
      actionKey: key,
      reused: false,
      signed: prepared.get(key)!.signed !== null,
      lastOutcome: null,
      prepared: {
        digest: `0x${key}`,
        nonce: '1',
        venueClientOrderId: intent.clientOrderKey ? venueClientOrderId('sim', intent.clientOrderKey) : null,
        typedData: { domain: { name: 'INTAFACED Practice' }, types: {}, primaryType: 'x', message: {} },
        signer: { role: 'owner', address: OWNER },
      },
    };
  };
  const read =
    <T>(value: () => T) =>
    async () =>
      state.reads ? as(value()) : unreadable;
  /** What the lists still show of a position that closed a moment ago. */
  let shown = new Map<string, bigint>();
  const positions = () => {
    if (state.slow > 0) state.slow -= 1;
    else shown = new Map(size);
    return [...shown].flatMap(([symbol, held]) => {
      if (held === ZERO) return [];
      const [mark, from] = [price.get(symbol)!, entry.get(symbol)!];
      return [
        {
          symbol,
          side: held > ZERO ? 'long' : 'short',
          size: str(abs(held)),
          entryPrice: str(from),
          markPrice: str(mark),
          liquidationPrice:
            state.forced !== null ? { known: true, value: state.forced } : marginOf(symbol) ? endOf(symbol) : { known: false },
          unrealisedPnl: str(times(sub(mark, from), held)),
          marginMode: margins.has(symbol) ? 'isolated' : 'cross',
          leverageBps: settingOf(symbol).leverageBps,
          margin: str(margins.get(symbol) ?? (times(mark, abs(held)) * 10_000n) / BigInt(settingOf(symbol).leverageBps)),
        },
      ];
    });
  };
  const behind = () => positions().reduce((sum, one) => add(sum, dec(one.margin)!), ZERO);
  /** Where buys and sells of a future both wait, the larger side is held for both, although each order says all of its own. */
  const inOrders = () => {
    const [holds, held] = [new Map<string, bigint>(), new Set(positions().map(({ symbol }) => symbol))];
    for (const o of orders.values()) {
      if (!live(o) || o.lockedAsset !== 'USDC') continue;
      const key = ofCoin(o.symbol) || held.has(o.symbol) ? `${o.symbol}:both` : `${o.symbol}:${o.side}`;
      holds.set(key, add(holds.get(key) ?? ZERO, dec(o.locked)!));
    }
    const of = (key: string) => holds.get(key) ?? ZERO;
    const markets = new Set([...holds.keys()].map((key) => key.slice(0, key.lastIndexOf(':'))));
    return [...markets].reduce((sum, at) => {
      const [buys, sells] = [of(`${at}:buy`), of(`${at}:sell`)];
      return add(sum, add(of(`${at}:both`), buys > sells ? buys : sells));
    }, ZERO);
  };
  const resultOf = (some: ReturnType<typeof positions>) => some.reduce((sum, one) => add(sum, dec(one.unrealisedPnl)!), ZERO);
  const worth = () => {
    if (!state.follows) return dec('100000')!;
    const paid = fills.reduce(
      (sum, one) => sum + (dec(one.realisedPnl as string) ?? ZERO) - dec(one.venueFee as string)! - dec(one.builderFee as string)!,
      ZERO,
    );
    return dec('100000')! + paid + resultOf(positions());
  };
  /** What neither a trade nor an order holds, where the account's figures follow both. Below zero: more is held than there is. */
  const free = () =>
    worth() - behind() - inOrders() - (state.follows ? resultOf(positions().filter((one) => one.marginMode === 'isolated')) : ZERO);
  /** As every exchange says it: never below zero. */
  const freeSaid = () => str(state.counts ? (free() > ZERO ? free() : ZERO) : state.free);
  const venue = {
    markets: read(() =>
      MARKETS.map((one) => ({
        ...one,
        kind: ofCoin(one.symbol) ? 'spot' : 'perpetual',
        quoteAsset: 'USDC',
        status: 'open',
        minOrderNotional: '10',
        maxLeverageBps: 500_000,
        marginModes: ['cross', 'isolated'],
        orderTypes: ['market', 'limit'],
        timeInForce: ['GTC', 'IOC', 'ALO'],
        triggerSources: ['mark'],
        marginAssets: ['USDC'],
        mark: { known: true, value: str(price.get(one.symbol)!) },
        feed: { known: false },
        takerFeeBps: ofCoin(one.symbol) ? { known: false } : { known: true, value: state.taker },
        makerFeeBps: ofCoin(one.symbol) ? { known: false } : { known: true, value: '1.5' },
        feeTerms: { known: true, value: { feeTimes: '1', rebateTimes: '1' } },
        initialMarginBps: null,
        maintenanceMarginBps: null,
        ...(state.tiers || margins.has(one.symbol)
          ? {
              marginTiers: {
                known: true,
                value: [{ fromNotional: '0', maxLeverageBps: 500_000, maintenanceRate: '0.01', maintenanceDeduction: '0' }],
              },
            }
          : {}),
      })),
    ),
    bestPrices: async (symbol: string) =>
      ok({
        venueId: 'sim',
        value: { symbol, bid: str(best(symbol).bid), ask: str(best(symbol).ask) },
        asOf: now(),
        slippageCapBps: { known: true, value: '50' },
      }),
    positions: read(positions),
    openOrders: read(() => [...orders.values()].filter(live)),
    fills: async (_owner: string, since: string) => {
      const hidden = state.fillsBehind > 0 ? 1 : 0;
      state.fillsBehind -= hidden;
      return as(fills.slice(0, fills.length - hidden).filter((one) => String(one.filledAt) >= since));
    },
    fundingPayments: read(() => []),
    entryExits: async () => ok({ exits: state.owed }),
    accountSummary: read(() => ({
      asset: 'USDC',
      equity: str(worth()),
      free: freeSaid(),
      usedMargin: state.counts ? str(add(behind(), dec(state.late)!)) : '20000',
      crossAvailable: { known: true, value: '80000' },
    })),
    balances: read(() =>
      (['USDC', 'SOL'] as const).map((asset) => ({
        asset,
        free: str(sub(owned[asset], aside(asset))),
        locked: str(aside(asset)),
        total: str(owned[asset]),
      })),
    ),
    accountMode: read(() => state.mode),
    feeTier: async () =>
      as({
        account: {
          perpetual: null,
          spot: { makerFeeBps: { known: true, value: `${COIN_BPS.maker}` }, takerFeeBps: { known: true, value: `${COIN_BPS.taker}` } },
        },
      }),
    isolatedMargin: async (_owner: string, { symbol }: { symbol: string }) => {
      const now = marginOf(symbol);
      if (!state.reads || !now) return unreadable;
      return as({
        symbol,
        side: now.held > ZERO ? 'long' : 'short',
        size: str(abs(now.held)),
        margin: str(now.margin),
        minimumMargin: str(now.minimum),
        removable: str(now.removable),
        free: freeSaid(),
        asset: 'USDC',
        liquidationPrice: endOf(symbol),
        rule: 'TEST',
      });
    },
    leverage: async (_owner: string, symbol: string) => as({ symbol, ...settingOf(symbol) }),
    // As Hyperliquid: it doesn't say beforehand what another leverage changes.
    leverageChange: async () => ({ ok: false as const, code: 'trade.venue.not_offered', message: 'not offered' }),
    protectionAgent: async () => ok({ approved: state.stopsAllowed }),
    builderFeeApproval: async () => (state.feeAgreed === 'unread' ? unreadable : as(state.feeAgreed)),
    preview: async (_owner: string, intent: Intent) => {
      if (state.coinQuote && ofCoin(intent.symbol)) return as(state.coinQuote);
      const value = typeof state.ends === 'function' ? state.ends(intent) : state.ends;
      return as(value ? { perpetual: { liquidationPrice: { known: true, value } } } : {});
    },
    orderByClientId: async (_owner: string, id: string) => (state.settle && state.named ? as(orders.get(id) ?? null) : lost),
    prepare: async ({
      intent,
      actionKey,
      reviewedAt,
      removesStop,
      instant,
      instantMaxQuote,
    }: {
      intent: Intent;
      actionKey: string;
      reviewedAt?: string;
      removesStop?: boolean;
      instant?: boolean;
      instantMaxQuote?: string;
    }) => {
      if (instant) {
        if (state.atOnceNo) return { ok: false as const, reason: 'refused' as const, code: state.atOnceNo, message: 'TEST' };
        state.atOnce.push({ amount: intent.amount, price: intent.price, most: instantMaxQuote });
      }
      if (intent.kind === 'cancel_orders') {
        cancels.push(removesStop === true);
        if (removesStop !== true && losesStop(intent.orders!))
          return {
            ok: false as const,
            reason: 'refused' as const,
            code: 'trade.venue_stop_left_open',
            message: 'cancelling this would leave the position with less stop than it has now. Nothing was sent',
          };
      }
      return ok(keep(intent.actionKey ?? intent.clientOrderKey ?? actionKey, intent, reviewedAt));
    },
    createProtection: async (one: {
      symbol: string;
      kind: string;
      side: 'buy' | 'sell';
      quantity: string;
      triggerPrice?: string;
      trailingPercent?: string;
      trailingDistance?: string;
      replaces?: string | readonly string[];
      clientOrderId: string;
    }) => {
      const key = `protect:${one.clientOrderId}`;
      const follows = one.kind === 'trailing_stop';
      if (one.replaces) replacing.set(key, one.replaces);
      const gone = [one.replaces ?? []].flat().some((id) => !orders.has(id));
      if (gone)
        return { ok: false as const, reason: 'refused' as const, code: 'trade.trigger_not_resting', message: 'It is no longer there.' };
      const trail = follows
        ? {
            by: one.trailingPercent ? ('percent' as const) : ('price' as const),
            retracement: (one.trailingPercent ?? one.trailingDistance)!,
          }
        : null;
      const at = trail
        ? trailBegins({ by: trail.by, away: trail.retracement }, one.side === 'sell' ? 'long' : 'short', str(price.get(one.symbol)!), {
            tickSize: '1',
          })!
        : one.triggerPrice!;
      const trigger = { price: at, source: 'mark', role: follows ? 'stop_loss' : one.kind, ...(trail ? { trail } : {}) };
      const intent = {
        kind: 'place_order',
        symbol: one.symbol,
        side: one.side,
        type: 'market',
        price: at,
        amount: one.quantity,
        timeInForce: 'IOC',
        reduceOnly: true,
        clientOrderKey: key,
        trigger,
      } as Intent;
      return ok({ restsOn: 'venue', ...keep(key, intent) });
    },
    /** As our service does it where an exchange can't change one in its place: a new one for no more than is open, then the old one off. */
    moveTrigger: async (one: { symbol: string; venueClientOrderId: string; triggerPrice: string }) => {
      if (!state.reads) return unreadable;
      const id = one.venueClientOrderId;
      const o = orders.get(id);
      if (!o || !live(o))
        return { ok: false as const, reason: 'refused' as const, code: 'trade.trigger_not_resting', message: 'It is no longer there.' };
      if (state.movesInPlace) {
        const intent = { kind: 'move', symbol: one.symbol, venueClientOrderId: id, price: one.triggerPrice } as Intent;
        return ok({ does: 'move', next: 'done', ...keep(`move:${(made += 1)}`, intent) });
      }
      const amount = str(min(dec(o.remaining)!, abs(size.get(one.symbol) ?? ZERO)));
      const key = `trigger-move:${id}:${one.triggerPrice}:${amount}`;
      const placed = orders.get(venueClientOrderId('sim', key));
      if (placed && live(placed)) {
        const intent = { kind: 'cancel_order', symbol: one.symbol, venueClientOrderId: id } as Intent;
        return ok({ does: 'cancel', next: 'done', ...keep(`trigger-move:cancel:${id}:${one.triggerPrice}`, intent) });
      }
      const intent = {
        kind: 'place_order',
        symbol: one.symbol,
        side: o.side,
        type: o.type,
        price: one.triggerPrice,
        amount,
        timeInForce: 'IOC',
        reduceOnly: true,
        clientOrderKey: key,
        trigger: { price: one.triggerPrice, source: 'mark', role: o.trigger!.role },
      } as Intent;
      return ok({ does: 'place', next: 'call_again', ...keep(key, intent) });
    },
    submit: async (key: string) => {
      state.submits += 1;
      state.onTheWay?.();
      const row = prepared.get(key)!;
      const fault = faults.get(symbolOf(row.intent));
      if (fault === 'cut before') return lost;
      if (row.withdrawn) return ok({ outcome: refusal('order_final', 'withdrawn') });
      // The service's own rule: the same order, signed after this review was opened, isn't sent again.
      const terms = ({ intent }: { intent: Intent }) => {
        const one = intent.kind === 'place_orders' ? intent.orders![0]! : intent;
        return JSON.stringify([
          // The parts of one press are no order sent twice (`same-order.ts`).
          /:p\d+(:entry)?$/.test(one.clientOrderKey) ? one.clientOrderKey : null,
          one.kind,
          one.symbol,
          one.side,
          one.type,
          one.amount,
          one.type === 'market' ? null : one.price,
          one.reduceOnly,
        ]);
      };
      const since = row.reviewedAt ? Date.parse(row.reviewedAt) : Infinity;
      if ([...prepared.values()].some((one) => one !== row && one.signed !== null && one.signed >= since && terms(one) === terms(row)))
        return {
          ok: false as const,
          reason: 'refused' as const,
          code: 'trade.venue_same_order_sent',
          message: 'This same order was already sent.',
        };
      row.signed ??= Date.now();
      const outcome = apply(row.intent);
      row.accepted = outcome.accepted;
      return fault === 'cut after' ? lost : ok({ outcome });
    },
  };
  const api = {
    call: async (record: { name: string }, input: { actionKey: string }) => {
      if (record.name !== 'trade.venueAction.settle') return ok({ today: null, cooling: null });
      if (!state.settle) return lost;
      const row = prepared.get(input.actionKey)!;
      if (row.signed === null) {
        row.withdrawn = true;
        return ok({ state: 'never_sent', detail: null });
      }
      return ok({ state: row.accepted ? 'accepted' : 'waiting', detail: null });
    },
  };
  type Turn = (lock: { name: string } | null) => Promise<unknown>;
  const busy = new Set<string>();
  const locks = {
    request: async (name: string, a: Turn | { ifAvailable?: boolean }, b?: Turn) => {
      const run = b ?? (a as Turn);
      if (busy.has(name) && b && (a as { ifAvailable?: boolean }).ifAvailable) return run(null);
      while (busy.has(name)) await Promise.resolve();
      busy.add(name);
      try {
        return await run({ name });
      } finally {
        busy.delete(name);
      }
    },
  };
  const storageOf = (kept: Map<string, string>) => ({
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
    key: (i: number) => [...kept.keys()][i] ?? null,
    get length() {
      return kept.size;
    },
  });
  const deps = (): OrdersDeps =>
    ({
      api: () => api,
      venue: () => venue,
      status: () => ({
        venue: { id: 'sim', ...(state.practice ? { practice: true } : {}) },
        chainId: 1,
        tradesSignedBy: 'owner_wallet',
        ...(state.closesFrozen ? { tradesSignedBy: 'session_key', ownerSignsCloses: true } : {}),
        builder: { address: '0x00000000000000000000000000000000000000b9', feeBps: '1', ...state.ourOther },
        closeSlippageBps: 1000,
        exitsWithEntry: true,
        ...(state.breakouts ? { entersOnTrigger: true, exitsOnTriggerEntry: true } : {}),
        ...(state.practice || state.spreads ? { spreads: true, spreadStopsByPiece: !state.practice } : {}),
        ...(state.trails ? { trailsStops: true } : {}),
        ...(state.trailsAlone ? { trailsStopsAlone: true } : {}),
        ...(state.severalTargets ? { severalTargets: true } : {}),
        ...(state.byPart ? { targetsByPart: true } : {}),
        cancelsPerAction: state.cancelsPerAction,
      }),
      acting: () => acting(null),
      box: storageOf(box),
      locks,
      soFar: (symbol: string) => {
        const position = positions().find((one) => one.symbol === symbol);
        return position ? soFar(position as never, fills as never, []) : null;
      },
    }) as never;

  const acting = (session: object | null) => ({
    owner: OWNER,
    venue,
    sign: async () => {
      if (state.goneAfter && state.submits >= state.goneAfter.submits) throw new TypeError(state.goneAfter.why);
      return { status: 'signed', signature: '0x1' };
    },
    connect: async () => ({ ok: true }),
    session: () => session,
    say: (words: string) => words,
  });

  /** The price goes there. Limits that it meets fill, and stops that it passes fire. */
  function priceTo(symbol: string, to: string) {
    price.set(symbol, dec(to)!);
    for (const [id, o] of orders) {
      if (o.symbol !== symbol || !live(o)) continue;
      const at = price.get(symbol)!;
      if (!o.trigger || (!o.reduceOnly && o.trigger.state === 'triggered')) {
        const limit = dec(o.price)!;
        if (o.side === 'buy' ? at <= limit : at >= limit) orders.set(id, trade(o, limit, dec(o.remaining)!));
        if (o.trigger && !live(orders.get(id)!)) setExits(orders.get(id)!);
        for (const [child, one] of orders)
          if (one.parentClientOrderId === id && orders.get(id)!.status === 'filled') orders.set(child, { ...one, waitsForEntry: false });
        continue;
      }
      const { trail } = o.trigger;
      if (trail && !o.waitsForEntry) {
        const next = trailBegins({ by: trail.by, away: trail.retracement }, o.side === 'sell' ? 'long' : 'short', to, { tickSize: '1' })!;
        const better = o.side === 'sell' ? dec(next)! > dec(o.trigger.price)! : dec(next)! < dec(o.trigger.price)!;
        if (better) {
          orders.set(id, { ...o, trigger: { ...o.trigger, price: next } });
          continue;
        }
      }
      if (!o.reduceOnly) {
        if (!fires(o)) continue;
        const reaches = o.side === 'buy' ? at <= dec(o.price)! : at >= dec(o.price)!;
        // A limit the price jumped past rests there from now on, like any other.
        const rests = !reaches && o.type === 'limit';
        const done = reaches ? trade(o, at, dec(o.remaining)!) : rests ? o : { ...o, status: 'rejected' as const };
        const entered = { ...done, trigger: { ...o.trigger, state: reaches || rests ? 'triggered' : 'failed' } } as VenueOrder;
        orders.set(id, entered);
        if (rests) continue;
        setExits(entered);
        continue;
      }
      const level = dec(o.trigger.price)!;
      const falls = (o.side === 'sell') === /stop/.test(o.trigger.role);
      if (o.waitsForEntry || !(falls ? at <= level : at >= level)) continue;
      orders.set(id, { ...trade(o, at, dec(o.remaining)!), status: 'filled', trigger: { ...o.trigger, state: 'triggered' } } as VenueOrder);
      if (state.byPart && o.parentClientOrderId)
        for (const [sibling, one] of orders)
          if (one.parentClientOrderId === o.parentClientOrderId && live(one)) orders.set(sibling, { ...one, status: 'canceled' });
    }
  }

  return {
    state,
    faults,
    /** Every key has ended, and the wallet signs an order that only closes by itself. */
    byWallet: (() => acting({ tradesSignedBy: 'owner_wallet', live: null, closesByWallet: true })) as never,
    /** The same, only that nobody could say whether it is frozen. `first`: what the wallet waits for before it signs. */
    unread: (() => acting({ tradesSignedBy: 'owner_wallet', live: null, closesByWallet: true, freezeUnread: true })) as never,
    slowly: ((first: () => Promise<unknown>) => () => ({
      ...acting({ tradesSignedBy: 'owner_wallet', live: null, closesByWallet: true }),
      sign: async () => {
        await first();
        return { status: 'signed', signature: '0x1' };
      },
    })) as never as (first: () => Promise<unknown>) => never,
    /** What a page asks them itself. */
    asked: { venue: venue as never, api },
    cancels,
    orders,
    took,
    priceTo,
    /** What is open now: more than zero is a long. */
    held: (symbol: string) => str(size.get(symbol) ?? ZERO),
    /** What is owned of the dollars and of the coin, and how much of it nothing keeps aside. */
    has: (asset: 'USDC' | 'SOL') => ({ all: str(owned[asset]), free: str(sub(owned[asset], aside(asset))) }),
    /** The trade in this market gets a margin of its own. */
    alone: (symbol: string, margin: string) => void margins.set(symbol, dec(margin)!),
    /** What a trade with its own margin holds, and every change of it that the exchange took. */
    margin: (symbol: string) => ({
      held: str(margins.get(symbol) ?? ZERO),
      free: str(state.free),
      changes: [...changed.values()].map(str),
    }),
    /** Every dollar it has set aside: behind what is open, and for the orders that wait. */
    aside: () => str(add(behind(), inOrders())),
    /** What a new order may use. */
    free: () => str(free()),
    resting: (symbol?: string) => [...orders.values()].filter((o) => live(o) && (!symbol || o.symbol === symbol)),
    /** This much of an order that rests trades at its price. What came with it waits until all of it has. */
    fill(id: string, amount: string) {
      const o = orders.get(id)!;
      orders.set(id, trade(o, dec(o.price)!, dec(amount)!));
    },
    /** Something another program of the same person placed. */
    place: (intent: Partial<Intent>) =>
      place({
        kind: 'place_order',
        type: 'limit',
        timeInForce: 'GTC',
        reduceOnly: false,
        clientOrderKey: `else:${(made += 1)}`,
        ...intent,
      } as Intent).order!,
    /** Something placed on the exchange's own site: it has a number and no id of ours. */
    placeThere(intent: Partial<Intent>): VenueOrder {
      const made = this.place(intent);
      const there = { ...made, venueClientOrderId: null };
      orders.delete(made.venueClientOrderId!);
      orders.set(made.venueOrderId!, there);
      return there;
    },
    tab: (over: Partial<OrdersDeps> = {}) => createOrders({ ...deps(), ...over }),
    /** The same person on another device: nothing is shared but the account. */
    device: () =>
      createOrders({
        ...deps(),
        box: storageOf(new Map()),
        locks: { request: (_: string, a: Turn, b?: Turn) => (b ?? a)({ name: 'own' }) },
      } as never),
    half: (amount: string, symbol: string) => str(roundLot(roundScaled(dec(amount)! / 2n, 18, 'down'), symbol)),
    same: (a: string, b: string) => compare(dec(a)!, dec(b)!) === 0,
  };
}
export type Exchange = ReturnType<typeof exchange>;
