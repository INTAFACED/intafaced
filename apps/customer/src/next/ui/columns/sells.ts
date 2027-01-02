/** The sellers' way in, as Money says it on every screen: one question, and it opens the room where it is answered. */
import { lazy, useContext } from 'react';
import type { More } from '../../plug/more.ts';
import { HouseIs, useKnown, usePlug } from './kit.tsx';

export const SELLS = 'Get paid';
export const SELLS_WHAT = 'What do you sell, and for how much?';
/** Brought only to who may have a shop: `useShops`. */
export const ShopRow = lazy(() => import('../rooms/shop/row.tsx'));
/** Null: no shop is run here. */
export function useShops(): More | null {
  const { more } = usePlug();
  return useKnown(more?.rooms)?.some((room) => room.name === 'shop') ? more! : null;
}
/** Null: nobody can be paid by a link here yet. */
export function useSells(): (() => void) | null {
  const open = useKnown(usePlug().more?.rooms)?.some((room) => room.name === 'get-paid'),
    { leave } = useContext(HouseIs);
  return open && leave ? () => leave({ room: 'more', part: 'get-paid' }) : null;
}
