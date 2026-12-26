/** The way from a closed trade that lost to living it again, for the laptop's rooms and the phone. */
import { useContext } from 'react';
import { useAgainWith, type Lost } from '../../base/again.ts';
import type { Deal } from '../../plug/deal.ts';
import { HouseIs } from './kit.tsx';

export { AGAIN } from '../../base/again.ts';
export function useAgain(trade: Lost | null | undefined): (() => void) | null {
  const house = useContext(HouseIs),
    leave = house.leave;
  const again = useAgainWith(house.plug, trade, () => leave?.({ room: 'replay' }));
  return leave ? again : null;
}
/** The same for a page that knows the trade by its steps. */
export const lostOf = (d: Deal | null): Lost | null =>
  d?.is === 'closed' && d.openedAt !== null && d.closedAt !== null
    ? { market: d.market, openedAt: d.openedAt, closedAt: d.closedAt, result: d.net }
    : null;
