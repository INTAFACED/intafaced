/**
 * What the account has set aside in dollars: the margin behind its open trades, and what the orders that wait keep. The exchange counts the
 * margin in one figure and says the rest order by order, so every review adds them up here and nowhere else. What it doesn't say is null.
 */
import type { VenueAccountSummary, VenueOrder, VenuePosition } from '../../../features/trade/plain';
import { add, dec, str, times, ZERO, type Scaled } from './amounts';
import { tradesCoins } from './words';

/** The account's own figures, with what is open and what waits in it. */
export interface Held {
  readonly summary: Pick<VenueAccountSummary, 'asset' | 'equity' | 'free' | 'usedMargin'> | null;
  readonly orders: readonly VenueOrder[];
  readonly positions: readonly VenuePosition[];
}
const moneyOf = (asset: string): string => asset.replace(/-PERP$/, '');
/** It would open a trade, or make one bigger: only such an order can keep dollars aside. */
const opens = (o: VenueOrder): boolean => !o.reduceOnly && !o.trigger;
/** It goes against what is open in its market, so what it closes of that needs no margin. */
export const opposes = (o: VenueOrder, side: 'long' | 'short'): boolean => opens(o) && (o.side === 'buy') === (side === 'short');

/** With all its size, as if it closed nothing. */
const inFull = (o: VenueOrder, leverageBps: number): Scaled => (times(dec(o.remaining)!, dec(o.price)!) * 10_000n) / BigInt(leverageBps);
/**
 * What an order against an open trade keeps. It closes that trade first, and only what goes beyond it needs margin. One exchange says exactly
 * that. Another is read order by order as if none of them closed anything: then the sum is known only where all of them together just close.
 */
function against(o: VenueOrder, trade: VenuePosition, orders: readonly VenueOrder[]): Scaled | null {
  const all = orders.filter((one) => one.symbol === o.symbol && opposes(one, trade.side));
  if (all.reduce((sum, one) => add(sum, dec(one.remaining)!), ZERO) <= dec(trade.size)!) return ZERO;
  return all.some((one) => (dec(one.locked) ?? ZERO) < inFull(one, trade.leverageBps)) ? dec(o.locked) : null;
}
/** The dollars one order keeps. Null: it has to keep some, and the exchange doesn't say how many. */
export function keptBy(o: VenueOrder, { summary, positions, orders }: Held): Scaled | null {
  if (!opens(o)) return dec(o.locked) ?? ZERO;
  // A sale of a coin keeps the coin aside, and no dollars.
  if (tradesCoins(o.symbol) && o.side === 'sell') return ZERO;
  if (summary && moneyOf(o.lockedAsset) !== moneyOf(summary.asset)) return ZERO;
  if (dec(o.remaining) === ZERO) return ZERO;
  const trade = positions.find((one) => one.symbol === o.symbol);
  if (trade && opposes(o, trade.side)) return against(o, trade, orders);
  const locked = dec(o.locked);
  return locked === ZERO ? null : locked;
}
/** What all of these keep. */
export const kept = (orders: readonly VenueOrder[], held: Held): Scaled | null =>
  orders.reduce<Scaled | null>((sum, o) => {
    const one = keptBy(o, held);
    return sum === null || one === null ? null : add(sum, one);
  }, ZERO);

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

/** All that is set aside right now. */
export function setAside(held: Held): string | null {
  const [margin, waits] = [dec(held.summary?.usedMargin), kept(held.orders, held)];
  return margin === null || waits === null ? null : str(add(margin, waits));
}

const far = (a: Scaled, b: Scaled): Scaled => (a > b ? a - b : b - a);
const HALF_A_CENT = dec('0.005')!;
/**
 * The margin of a trade that has its own, without what the trade stands at now. One exchange counts that result in it and another beside it,
 * and neither says so. The account's own figures do: beside what is free and what is set aside, its worth has room for those results, or it has
 * not. Null: that can't be told apart.
 */
export function bareMargin(one: VenuePosition, held: Held): Scaled | null {
  const [margin, result] = [dec(one.margin), dec(one.unrealisedPnl)];
  if (margin === null || result === null || far(result, ZERO) < HALF_A_CENT) return margin;
  const [worth, free, used, waits] = [
    dec(held.summary?.equity),
    dec(held.summary?.free),
    dec(held.summary?.usedMargin),
    kept(held.orders, held),
  ];
  if (worth === null || free === null || used === null || waits === null) return null;
  const room = worth - free - used - waits;
  const results = held.positions.reduce((sum, p) => (p.marginMode === 'isolated' ? add(sum, dec(p.unrealisedPnl) ?? ZERO) : sum), ZERO);
  const [beside, inside] = [far(room, results), far(room, ZERO)];
  return beside * 4n < inside ? margin : inside * 4n < beside ? margin - result : null;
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
  return shifts ? null : kept(gone, held);
}
