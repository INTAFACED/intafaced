/** A firm's own way in, as Money says it on every screen. Apart from `sells.ts`, which brings the shop: what closes a trade reaches this file too. */
import { useContext } from 'react';
import { HouseIs, useKnown, usePlug } from './kit.tsx';

export const PAYS_OUT = 'Payout desk';
/** Null: no payout desk runs here. */
export function usePaysOut(): { readonly go: () => void; readonly says: string; readonly waits: boolean } | null {
  const { more } = usePlug(),
    room = useKnown(more?.rooms)?.find((one) => one.name === 'payouts'),
    now = useKnown(more?.goes)?.find((one) => one.room.name === 'payouts')?.now,
    { leave } = useContext(HouseIs);
  return room && leave ? { go: () => leave({ room: 'more', part: 'payouts' }), says: now ?? room.tells, waits: !!now } : null;
}
