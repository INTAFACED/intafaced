import { useCallback } from 'react';
import type { TriggerMoveRequest } from '../../venue-api';
import { outcomeText, useVenueApi, useWhenConnected } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { refusalOf, useSignPrepared } from './VenueProtect';

const MOST_CALLS = 2;

export type MoveTriggerResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly by: 'door' | 'venue'; readonly message: string; readonly code: string | null }
  | { readonly ok: false; readonly by: 'unfinished' };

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
