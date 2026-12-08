import { useCallback } from 'react';
import type { TriggerMoveRequest } from '../../../features/trade/venue-api';
import { outcomeText, useVenueApi, useWhenConnected } from '../../../features/trade/venue/VenueKit';
import { venueCopy } from '../../../features/trade/venue/venue-copy';
import { refusalOf, useSignPrepared } from './VenueProtect';

/** At most this many calls per move: the move in place; or the new order placed, then the old one cancelled. */
const MOST_CALLS = 2;

/** How a move ended: taken; refused by our door before anything was signed (`door`), or by the venue (`venue`). */
export type MoveTriggerResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly by: 'door' | 'venue'; readonly message: string; readonly code: string | null }
  | { readonly ok: false; readonly by: 'unfinished' };

/**
 * One move of a resting stop or take profit (J-derivatives-32), from a dragged chart line or the exit order's Edit: our
 * door answers the next action (`/protections/move`) and the person signs it and it is sent, again while the door says
 * `call_again`. On a venue that moves a trigger in place that is one action; on one that moves none in place, the new
 * order is placed first and the old one cancelled after, so a refusal leaves the old one where the venue holds it.
 */
export function useMoveTrigger(owner: string) {
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const sign = useSignPrepared(owner);
  const connected = useWhenConnected(owner);
  return useCallback(
    async (input: TriggerMoveRequest): Promise<MoveTriggerResult> => {
      for (let call = 0; call < MOST_CALLS; call += 1) {
        const asked = await connected(() => venue.moveTrigger(input));
        if (!asked.ok) return { ok: false, by: 'door', message: asked.message, code: asked.code ?? null };
        const refused = refusalOf(await sign(asked.data), (r) => outcomeText(v, r));
        if (refused) return { ok: false, by: 'venue', message: refused.message, code: refused.code };
        if (asked.data.next === 'done') return { ok: true };
      }
      return { ok: false, by: 'unfinished' };
    },
    [connected, venue, sign, v],
  );
}
