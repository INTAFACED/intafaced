/** The sellers' way in, as Money says it on every screen: one question, and it opens the room where it is answered. */
import { lazy, useContext } from 'react';
import type { More } from '../../plug/more.ts';
import { HouseIs, useKnown, usePlug } from './kit.tsx';

export const SELLS = 'Get paid';
export const SELLS_WHAT = 'What do you sell, and for how much?';
/** A firm's own row under it: what waits there, or what it is for. */
export const PAYS_OUT = 'Payout desk';
/** Null: no payout desk runs here. */
export function usePaysOut(): { readonly go: () => void; readonly says: string; readonly waits: boolean } | null {
  const { more } = usePlug(),
    room = useKnown(more?.rooms)?.find((one) => one.name === 'payouts'),
    now = useKnown(more?.goes)?.find((one) => one.room.name === 'payouts')?.now,
    { leave } = useContext(HouseIs);
  return room && leave ? { go: () => leave({ room: 'more', part: 'payouts' }), says: now ?? room.tells, waits: !!now } : null;
}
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
