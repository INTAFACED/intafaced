/**
 * What the account has set aside in dollars: the margin behind its open trades, and what the orders that wait keep. The exchange counts the
 * margin in one figure and says the rest order by order, so every review adds them up here and nowhere else. What it doesn't say is null.
 */
import type { VenueAccountSummary, VenueOrder, VenuePosition, VenueUp } from '../../../features/trade/plain';
import { add, dec, str, sub, sumOf, times, ZERO, type Scaled } from './amounts';
import { CENT } from '../../base/cents.ts';
import { tradesCoins } from './words';

/** The account's own figures for one market. Null: what lies behind that market isn't known. */
export interface Money extends Omit<VenueAccountSummary, 'asset' | 'equity' | 'usedMargin'> {
  readonly asset: string;
  readonly equity: string | null;
  readonly usedMargin: string | null;
  /** Only where money lies apart: the part these figures are of (`partOf`). What is open and what waits in another part counts in none of them. */
  readonly part?: string;
}
const listOf = (symbol: string): string => /^([^:]+):/.exec(symbol)?.[1] ?? '';
/** The side for coins, which no list of markets can be called: a coin's own market reads "@107". */
const COINS = '@';
export const partOf = (symbol: string): string => (tradesCoins(symbol) ? COINS : listOf(symbol));
/**
 * External: a standard account at Hyperliquid keeps the dollars that buy coins apart from those behind futures, which are called `USDC-PERP` there, and
 * each list of markets has money of its own. An order can use only what lies in its own part.
 */
export const liesApart = (now: Pick<VenueAccountSummary, 'asset' | 'whole'>): boolean =>
  now.asset === 'USDC-PERP' && now.whole === undefined;
/** What a review of this market counts: worth, free and set aside of the same part. One balance behind everything stays as it is. */
export function behindMarket(now: VenueAccountSummary, symbol: string): Money {
  // Where the exchange gives no figure for the whole account, `equity` is that of a part.
  if (!liesApart(now)) return now.whole?.known === false ? { ...now, equity: null } : now;
  const part = partOf(symbol);
  const { dexEquity, freeOn, freeIsolated, ...rest } = now;
  if (part === '') return { ...rest, ...(freeIsolated === undefined ? {} : { freeIsolated }), part };
  // What the coins there are worth isn't worked out here, and what is free to buy with them is read for itself. No margin stands behind a coin.
  if (part === COINS) return { ...rest, part, equity: null, free: null, usedMargin: '0', crossAvailable: { known: false } };
  const own = dexEquity?.known ? dexEquity.value.find((one) => one.dex === part) : undefined;
  return {
    ...rest,
    part,
    asset: own?.asset ?? now.asset,
    equity: own?.equity ?? null,
    usedMargin: own?.usedMargin ?? null,
    free: freeOn?.find((one) => one.dex === part)?.free ?? null,
    // The exchange names this one for its own list alone.
    crossAvailable: { known: false },
  };
}

/** The account's own figures, with what is open and what waits in it. */
export interface Held {
  readonly summary: Pick<
    Money,
    'asset' | 'equity' | 'free' | 'withdrawable' | 'usedMargin' | 'heldAt' | 'whole' | 'part' | 'ordersHold'
  > | null;
  readonly orders: readonly VenueOrder[];
  readonly positions: readonly VenuePosition[];
  readonly status: { readonly venue: Pick<VenueUp['venue'], 'practice'> };
}
/**
 * External: where buys and sells of one future both wait, Hyperliquid holds the margin of the larger side only, although it lists each order as if it
 * stood alone (its test network, 27 December 2026: 60.3587 held, 60.3587 by this rule, 62.8535 added up). The practice exchange holds all of them.
 */
const addsUp = ({ status }: Held, symbol: string): boolean => status.venue.practice === true || tradesCoins(symbol);
const moneyOf = (asset: string): string => asset.replace(/-PERP$/, '');
/** It would open a trade, or make one bigger: only such an order can keep dollars aside. */
export const opens = (o: VenueOrder): boolean => !o.reduceOnly && !o.trigger;
/** It goes against what is open in its market, so what it closes of that needs no margin. */
export const opposes = (o: VenueOrder, side: 'long' | 'short'): boolean => opens(o) && (o.side === 'buy') === (side === 'short');

/**
 * The size that the margin of a waiting order for a future is reckoned with. External: Hyperliquid keeps that of all it was sent with until the order
 * is filled whole or cancelled (its test network, 27 December 2026: 345.95 held for 8,805, with 783 of them left). The practice exchange that of what is left.
 */
export const reckoned = (o: VenueOrder, { status }: Pick<Held, 'status'>): string => (status.venue.practice ? o.remaining : o.amount);
/** With all of that size, as if it closed nothing. */
const inFull = (o: VenueOrder, leverageBps: number, held: Pick<Held, 'status'>): Scaled =>
  (times(dec(reckoned(o, held))!, dec(o.price)!) * 10_000n) / BigInt(leverageBps);
interface Opposed {
  readonly trade: VenuePosition;
  readonly practice: boolean;
  /** All orders against the trade together just close it. */
  readonly closes: boolean;
  /** What the exchange lists for them already leaves out what they close. */
  readonly says: boolean;
}
/** The same for each of a trade's orders, and an account may have a thousand: reckoned anew for each, the page stood still for seconds. */
const opposed = new WeakMap<Held['orders'], Map<string, Opposed>>();
function opposedTo(trade: VenuePosition, held: Pick<Held, 'orders' | 'status'>): Opposed {
  const practice = held.status.venue.practice === true;
  const here = opposed.get(held.orders) ?? new Map<string, Opposed>();
  const known = here.get(trade.symbol);
  if (known?.trade === trade && known.practice === practice) return known;
  const all = held.orders.filter((one) => one.symbol === trade.symbol && opposes(one, trade.side));
  const closes = all.reduce((sum, one) => add(sum, dec(reckoned(one, held))!), ZERO) <= dec(trade.size)!;
  const says = !closes && all.some((one) => (dec(one.locked) ?? ZERO) < inFull(one, trade.leverageBps, held));
  const now = { trade, practice, closes, says };
  opposed.set(held.orders, here.set(trade.symbol, now));
  return now;
}
/**
 * What an order against an open trade keeps. It closes that trade first, and only what goes beyond it needs margin. One exchange says exactly
 * that. Another is read order by order as if none of them closed anything: then the sum is known only where all of them together just close.
 */
function against(o: VenueOrder, trade: VenuePosition, held: Pick<Held, 'orders' | 'status'>): Scaled | null {
  const { closes, says } = opposedTo(trade, held);
  return closes ? ZERO : says ? dec(o.locked) : null;
}
/** The dollars one order keeps. Null: it has to keep some, and the exchange doesn't say how many. */
export function keptBy(o: VenueOrder, held: Held): Scaled | null {
  const { summary, positions } = held;
  if (!opens(o)) return dec(o.locked) ?? ZERO;
  // A sale of a coin keeps the coin aside, and no dollars.
  if (tradesCoins(o.symbol) && o.side === 'sell') return ZERO;
  // Where money lies apart, its own part is all an order can keep, in whatever dollar that list takes.
  if (summary && summary.part === undefined && moneyOf(o.lockedAsset) !== moneyOf(summary.asset)) return ZERO;
  if (dec(o.remaining) === ZERO) return ZERO;
  const trade = positions.find((one) => one.symbol === o.symbol);
  if (trade && opposes(o, trade.side)) return against(o, trade, held);
  const locked = dec(o.locked);
  return locked === ZERO ? null : locked;
}
const total = (each: readonly (Scaled | null)[]): Scaled | null => (each.includes(null) ? null : sumOf(each as Scaled[]));
const larger = (a: Scaled, b: Scaled): Scaled => (a > b ? a : b);

type Side = VenueOrder['side'];
/** At least and at most so much. The same twice: exactly that. */
type Span = readonly [least: Scaled, most: Scaled];
const spanOf = (one: Scaled): Span => [one, one];
/** What the orders of one side of a market need by themselves. Null: the exchange doesn't say. */
function sideIn(symbol: string, side: Side, held: Held): Span | null {
  const own = held.orders.filter((o) => o.symbol === symbol && o.side === side && opens(o));
  const all = total(own.map((o) => keptBy(o, held)));
  if (all !== null) return spanOf(all);
  // Against an open trade they need something between nothing and all of it: they close that one first.
  const trade = held.positions.find((one) => one.symbol === symbol);
  return trade && own.every((o) => opposes(o, trade.side)) ? [ZERO, sumOf(own.map((o) => inFull(o, trade.leverageBps, held)))] : null;
}
/**
 * External: an order that only closes needs no margin, but Hyperliquid reckons it with all it was sent with. Once that is more than twice what is still
 * open it holds margin: what a new order on its side would then need, less what the exchange says it holds too little (`heldAt`, and `heldApart` in
 * `venue-hyperliquid`). Zero: none of them is that large. Null: it isn't known.
 */
function exitsHold(symbol: string, held: Held, beside: Scaled): Scaled | null {
  const trade = held.positions.find((one) => one.symbol === symbol);
  if (!trade) return ZERO;
  const here = held.orders.filter((o) => o.symbol === symbol && !o.trigger && (o.side === 'buy') === (trade.side === 'short'));
  const exits = here.filter((o) => o.reduceOnly).map((o) => ({ sent: dec(o.sentAmount ?? o.amount)!, price: dec(o.price)! }));
  const [size, mark, margin] = [dec(trade.size)!, dec(trade.markPrice), dec(trade.margin)];
  if (sumOf(exits.map(({ sent }) => sent)) <= 2n * size) return ZERO;
  const own = trade.marginMode === 'isolated' ? dec(trade.unrealisedPnl) : ZERO;
  const apart = held.summary?.heldAt?.find((one) => one.symbol === symbol && one.side === (trade.side === 'short' ? 'buy' : 'sell'));
  const more = apart ? dec(apart.heldMore) : ZERO;
  if (here.length > exits.length || mark === null || margin === null || own === null || more === null) return null;
  const by = (worth: Scaled): Scaled => (worth * 10_000n) / BigInt(trade.leverageBps);
  const needs = by(sumOf(exits.map(({ sent, price }) => times(sent, price)))) - by(times(size, mark)) - add(margin, own);
  return larger(sub(larger(needs, beside), more), ZERO);
}
/** What the orders in one market keep together. */
function keptIn(symbol: string, held: Held): Scaled | null {
  if (addsUp(held, symbol)) return total(held.orders.filter((o) => o.symbol === symbol).map((o) => keptBy(o, held)));
  const [buys, sells] = [sideIn(symbol, 'buy', held), sideIn(symbol, 'sell', held)];
  if (!buys || !sells) return null;
  const exits = exitsHold(symbol, held, larger(buys[0], sells[0]));
  if (exits === null) return null;
  const [least, most] = [larger(larger(buys[0], sells[0]), exits), larger(larger(buys[1], sells[1]), exits)];
  // What an exchange lists for one that only closes, as for the fee of a stop, stands beside both sides.
  const closing = total(held.orders.filter((o) => o.symbol === symbol && !opens(o)).map((o) => keptBy(o, held)));
  return least === most && closing !== null ? add(least, closing) : null;
}
const marketsOf = (orders: readonly VenueOrder[]): readonly string[] => [...new Set(orders.map((o) => o.symbol))];
/** Whether what is open or waits in this market counts in the account's own figures. */
const counts = ({ summary }: Held, symbol: string): boolean => summary?.part === undefined || summary.part === partOf(symbol);
/** What all orders keep of the money that those figures are about. */
export const kept = (held: Held): Scaled | null =>
  total(marketsOf(held.orders.filter((o) => counts(held, o.symbol))).map((symbol) => keptIn(symbol, held)));

/** The orders that money is kept for, each with its part of it. Where the exchange doesn't say it, with what it lists for that order. */
export function keepers(held: Held): readonly { readonly order: VenueOrder; readonly keeps: Scaled }[] {
  return marketsOf(held.orders).flatMap((symbol) => {
    const here = held.orders.filter((o) => o.symbol === symbol);
    const said = keptIn(symbol, held) !== null;
    const [buys, sells] = [sideIn(symbol, 'buy', held), sideIn(symbol, 'sell', held)];
    const smaller = said && !addsUp(held, symbol) ? (buys![0] >= sells![0] ? 'sell' : 'buy') : null;
    return here.flatMap((order) => {
      const keeps = said ? keptBy(order, held)! : (dec(order.locked) ?? ZERO);
      return (order.side === smaller && opens(order)) || keeps <= ZERO ? [] : [{ order, keeps }];
    });
  });
}

/**
 * How much more own orders on the other side of a market keep than those on this one. An order that is new on this side needs nothing of its own up to
 * there: the exchange lets it use that much more (`availableToTrade`, which it names for each side). Null: it doesn't say how much.
 */
export function spareFor(side: Side, symbol: string, held: Held): Span | null {
  if (addsUp(held, symbol)) return spanOf(ZERO);
  const [own, other] = [sideIn(symbol, side, held), sideIn(symbol, side === 'buy' ? 'sell' : 'buy', held)];
  return own && other && [larger(sub(other[0], own[1]), ZERO), larger(sub(other[1], own[0]), ZERO)];
}
/** What of this margin the exchange already keeps for own orders on the other side. Null: only it knows. */
export function sharedBy(margin: Scaled, spare: Span | null): Scaled | null {
  if (!spare) return null;
  const [least, most] = spare.map((one) => (one < margin ? one : margin)) as [Scaled, Scaled];
  return least === most ? least : null;
}

/**
 * What is still set aside once trades with this much margin are closed. `last`: nothing else is open. Then it is what orders keep and nothing
 * more: the margin of a trade follows its price, so two figures read a moment apart never meet to the cent. Null: they contradict each other.
 */
export function once(now: Scaled, gone: Scaled, waits: Scaled, last: boolean): Scaled | null {
  const left = now - gone;
  const off = left > waits ? left - waits : waits - left;
  if (last && off * 100n <= gone) return waits;
  return left < ZERO ? null : left;
}

/**
 * What lies behind a trade now, its result in it where the margin is its own: that money is worth no more than what is left of it. The practice exchange
 * says such a margin without the result.
 */
export function behindTrade(one: VenuePosition, { status }: Pick<Held, 'status'>): Scaled | null {
  const [margin, result] = [dec(one.margin), dec(one.unrealisedPnl)];
  if (one.marginMode !== 'isolated' || !status.venue.practice) return margin;
  return margin === null || result === null ? null : add(margin, result);
}
/**
 * What the practice exchange leaves out of its one figure for the margin: the results of trades with their own margin. Of a margin below zero, as after
 * winnings were taken out, it counts nothing there.
 */
function besideMargin(held: Held): Scaled | null {
  if (!held.status.venue.practice) return ZERO;
  return total(
    held.positions
      .filter((one) => one.marginMode === 'isolated')
      .map((one) => {
        const [margin, all] = [dec(one.margin), behindTrade(one, held)];
        return margin === null || all === null ? null : sub(all, larger(margin, ZERO));
      }),
  );
}
/** The margin behind what is open and what every waiting order needs, as if there were always enough. Null: a part of it isn't known. */
function needed(held: Held): Scaled | null {
  const [margin, waits, beside] = [dec(held.summary?.usedMargin), kept(held), besideMargin(held)];
  return margin === null || waits === null || beside === null ? null : add(add(margin, waits), beside);
}
interface Sums {
  readonly equity: string | null | undefined;
  readonly free: string | null | undefined;
}
/**
 * The most that can be set aside of an account with these sums. External: Hyperliquid never holds more for orders than lies there (`hold` is never above
 * `total`: 59 accounts whose orders need more, 1 January 2027). The trades' own margin is another matter: a loss can make it more than there is. Null:
 * these figures set no limit.
 */
const mostAside = ({ equity, free }: Sums, margin: Scaled | null, { status }: Pick<Held, 'status'>): Scaled | null => {
  const worth = dec(equity);
  return status.venue.practice || worth === null || margin === null ? null : larger(sub(worth, dec(free) ?? ZERO), margin);
};
/** What a review counts on from: what everything needs, and at the practice exchange what is set aside. */
export const asideBefore = (held: Held): Scaled | null => (held.status.venue.practice ? dec(setAside(held)) : needed(held));
/**
 * What is set aside once all needs that much, `margin` of it behind trades, and the account stands at those sums. While something is free all of it is
 * held: the sums can be a moment older than the orders, and a review goes by the orders.
 */
export function asideAt(all: Scaled, sums: Sums, margin: Scaled | null, held: Pick<Held, 'status'>): string {
  const most = (dec(sums.free) ?? ZERO) > ZERO ? null : mostAside(sums, margin, held);
  return str(most !== null && all > most ? most : all);
}
/** All that is set aside right now, so that with what is free it comes to what the account is worth. */
export function setAside(held: Held): string | null {
  const [all, beside] = [needed(held), besideMargin(held)];
  if (all === null || beside === null) return null;
  const [worth, free] = [dec(held.summary?.equity), dec(held.summary?.free)];
  if (held.summary && !held.status.venue.practice) return asideAt(all, held.summary, dec(held.summary.usedMargin), held);
  if (beside === ZERO || worth === null || free === null || free <= ZERO) return str(all);
  // The results are read a moment apart from the account's own figures. Those are of one moment, so they decide where the two nearly meet.
  const said = sub(worth, free);
  return str(far(said, all) * 100n <= all ? said : all);
}

/**
 * The same as the account shows it, where it stands beside what is free: never more than the exchange holds by its own figures. They can say less than the
 * orders need, for it goes on holding what an order was placed with after the market's highest leverage was lowered. Where it says what the orders hold
 * (`ordersHold`), that is the sum: it doesn't always reckon them as they are listed. Only what buys of coins keep is added up here then.
 */
export function asideShown(held: Held): string | null {
  const { summary } = held;
  if (!summary) return setAside(held);
  const [margin, futures] = [dec(summary.usedMargin), dec(summary.ordersHold)];
  if (margin !== null && futures !== null) {
    const coins = total(held.orders.filter((o) => tradesCoins(o.symbol) && counts(held, o.symbol)).map((o) => keptBy(o, held)));
    return coins === null ? null : str(add(add(margin, futures), coins));
  }
  // Where it doesn't say what an order may use, it still says what may leave, of its own list. All the rest is held.
  const free = summary.free ?? (summary.part ? null : summary.withdrawable);
  const [all, most] = [dec(setAside(held)), mostAside({ equity: summary.equity, free }, dec(summary.usedMargin), held)];
  return all === null ? null : str(most !== null && all > most ? most : all);
}

const far = (a: Scaled, b: Scaled): Scaled => (a > b ? a - b : b - a);
const HALF_A_CENT = CENT / 2n;
/**
 * The margin of a trade that has its own, without what the trade stands at now. One exchange counts that result in it and another beside it,
 * and neither says so. The account's own figures do: beside what is free and what is set aside, its worth has room for those results, or it has
 * not. Null: that can't be told apart.
 */
export function bareMargin(one: VenuePosition, held: Held): Scaled | null {
  const [margin, result] = [dec(one.margin), dec(one.unrealisedPnl)];
  // The practice exchange counts it beside: its margin is what was put in.
  if (margin === null || result === null || far(result, ZERO) < HALF_A_CENT || held.status.venue.practice) return margin;
  const [worth, free, used, waits] = [dec(held.summary?.equity), dec(held.summary?.free), dec(held.summary?.usedMargin), kept(held)];
  if (worth === null || free === null || used === null || waits === null) return null;
  const room = worth - free - used - waits;
  // More is kept than there is, and the exchange says zero for what is free: how far below zero that is stands in this sum too.
  if (free === ZERO && room < -HALF_A_CENT) return null;
  const results = held.positions.reduce(
    (sum, p) => (p.marginMode === 'isolated' && counts(held, p.symbol) ? add(sum, dec(p.unrealisedPnl) ?? ZERO) : sum),
    ZERO,
  );
  const [beside, inside] = [far(room, results), far(room, ZERO)];
  return beside * 4n < inside ? margin : inside * 4n < beside ? margin - result : null;
}

/** Up to this leverage a trade keeps back nothing above its margin, in ten thousandths. */
const TEN_TIMES = 100_000;
/**
 * What is really free in this market while the exchange says zero. A trade that stands at a loss can need more margin than the account is worth. Every
 * exchange says zero then, and what comes free fills that gap first. The account's own figures say how deep it is: what it is worth, less all that is
 * set aside. `shares`: an order there shares the margin of the whole account. Null: those figures don't say it.
 *
 * External: the practice exchange counts what a trade with its own margin made or lost beside that margin. Hyperliquid counts it in the margin. It also
 * holds back a tenth of a trade's worth where that is more than its margin, which only an order that shares the margin gets back, and
 * orders in another list of markets at 101% (`free-margin` in `venue-hyperliquid`).
 */
export function belowZero(held: Held, symbol: string, shares: boolean): Scaled | null {
  const { summary, positions, orders, status } = held;
  const [worth, used, waits] = [dec(summary?.equity), dec(summary?.usedMargin), kept(held)];
  if (!summary || worth === null || used === null || waits === null) return null;
  let beside = ZERO;
  if (status.venue.practice) {
    const results = besideMargin(held);
    if (results === null) return null;
    beside = results;
  } else {
    const list = summary.part ?? listOf(symbol);
    const oneBalance = summary.whole?.known === true;
    const elsewhere = (o: VenueOrder) => counts(held, o.symbol) && (tradesCoins(o.symbol) ? !oneBalance : listOf(o.symbol) !== list);
    if ((summary.heldAt ?? []).some((one) => counts(held, one.symbol)) || (list !== '' && !oneBalance)) return null;
    if (orders.some((o) => elsewhere(o) && keptBy(o, held) !== ZERO)) return null;
    const more = (one: VenuePosition) => counts(held, one.symbol) && one.marginMode === 'cross' && one.leverageBps > TEN_TIMES;
    if ((!shares || list !== '') && positions.some(more)) return null;
  }
  const left = worth - used - waits - beside;
  // Above zero the exchange would have said so: it keeps something that these figures don't show.
  return left > CENT ? null : left < ZERO ? left : ZERO;
}

/**
 * What comes free once these orders are cancelled. Null: another one would then close what they closed until now and needs less itself, and only
 * the exchange knows how much.
 */
export function freed(gone: readonly VenueOrder[], held: Held): Scaled | null {
  const shifts = held.positions.some(
    ({ symbol, side }) =>
      gone.some((o) => o.symbol === symbol && opposes(o, side)) &&
      held.orders.some((o) => !gone.includes(o) && o.symbol === symbol && opposes(o, side) && keptBy(o, held) !== ZERO),
  );
  if (shifts) return null;
  const rest = { ...held, orders: held.orders.filter((o) => !gone.includes(o)) };
  return total(
    marketsOf(gone).map((symbol) => {
      if (addsUp(held, symbol)) return total(gone.filter((o) => o.symbol === symbol).map((o) => keptBy(o, held)));
      const [now, then] = [keptIn(symbol, held), keptIn(symbol, rest)];
      return now === null || then === null ? null : sub(now, then);
    }),
  );
}
