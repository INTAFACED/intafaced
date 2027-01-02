/** The way from a closed trade that lost to living it again, for the laptop's rooms and the phone. */
import { useContext } from 'react';
import { useAgainOnce, useAgainWith, worstOf, type Lost } from '../../base/again.ts';
import type { MarketId, Time, Trade } from '../../plug.ts';
import type { Deal } from '../../plug/deal.ts';
import { HouseIs, everyTrade, useKnown } from './kit.tsx';

export { AGAIN } from '../../base/again.ts';
export function useAgain(trade: Lost | null | undefined): (() => void) | null {
  const house = useContext(HouseIs),
    leave = house.leave;
  const again = useAgainWith(house.plug, trade, () => leave?.({ room: 'replay' }));
  return leave ? again : null;
}
/** Under "Since you left" and the day's card: the largest loss they tell of, until it was lived again. */
export function useAgainSince(from: Time, until: Time): (() => void) | null {
  const { plug, leave } = useContext(HouseIs),
    trades = useKnown(plug.trades),
    again = useAgainOnce(plug, worstOf(trades, from, until), () => leave?.({ room: 'replay' }));
  return leave ? again : null;
}
/** For a receipt that knows only what it closed and when: the trade that ended with that order, once the list has it. */
export function useEnded(market: MarketId | null, closedAt: Time | null): Trade | undefined {
  const trades = useKnown(everyTrade(useContext(HouseIs).plug));
  return closedAt === null ? undefined : trades?.find((x) => x.market === market && Math.abs(x.closedAt - closedAt) <= 1000);
}
/** The same for such a receipt. */
export function useAgainAfter(market: MarketId | null, closedAt: Time | null): (() => void) | null {
  return useAgain(useEnded(market, closedAt));
}
/** The same for a page that knows the trade by its steps. */
export const lostOf = (d: Deal | null): Lost | null =>
  d?.is === 'closed' && d.openedAt !== null && d.closedAt !== null && d.net !== null
    ? { market: d.market, openedAt: d.openedAt, closedAt: d.closedAt, result: d.net }
    : null;
