/** The sellers' way in, as Money says it on every screen: one question, and it opens the room where it is answered. */
import { useContext } from 'react';
import { HouseIs, useKnown, usePlug } from './kit.tsx';

export const SELLS = 'Get paid';
export const SELLS_WHAT = 'What do you sell, and for how much?';
/** Null: nobody can be paid by a link here yet. */
export function useSells(): (() => void) | null {
  const open = useKnown(usePlug().more?.rooms)?.some((room) => room.name === 'get-paid'),
    { leave } = useContext(HouseIs);
  return open && leave ? () => leave({ room: 'more', part: 'get-paid' }) : null;
}
