import { useCallback } from 'react';
import type { TriggerMoveRequest, VenueApi } from '../../venue-api';
import { outcomeText, useVenueApi, useWhenConnected } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { samePrice } from './exit-figures';
import { refusalOf, useSignPrepared } from './VenueProtect';

const MOST_CALLS = 2;

export type ExitSendResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly by: 'door' | 'venue'; readonly message: string; readonly code: string | null }
  | { readonly ok: false; readonly by: 'unfinished' }
  | { readonly ok: false; readonly by: 'unknown'; readonly at: string };

const unanswered = new Map<string, string>();
const orderOf = (input: TriggerMoveRequest) => `${input.owner}:${input.venueClientOrderId}`.toLowerCase();
const isAnswered = (result: ExitSendResult) =>
  result.ok || result.by === 'venue' || (result.by === 'door' && result.code === 'trade.trigger_not_resting');

async function restsAt(venue: VenueApi, input: TriggerMoveRequest): Promise<boolean> {
  const read = await venue.openOrders(input.owner).catch(() => null);
  if (!read?.ok) return false;
  return read.data.value.some(
    (o) =>
      o.venueClientOrderId?.toLowerCase() === input.venueClientOrderId.toLowerCase() && samePrice(input.triggerPrice, o.trigger?.price),
  );
}

export function useMoveTrigger(owner: string) {
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const sign = useSignPrepared(owner);
  const connected = useWhenConnected(owner);
  const deliver = useCallback(
    async (input: TriggerMoveRequest): Promise<ExitSendResult> => {
      for (let call = 0; call < MOST_CALLS; call += 1) {
        const asked = await connected(() => venue.moveTrigger(input));
        if (!asked.ok) return { ok: false, by: 'door', message: asked.message, code: asked.code ?? null };
        const answer = await sign(asked.data).catch(() => null);
        if (answer === null || answer.kind === 'unknown') return { ok: false, by: 'unknown', at: input.triggerPrice };
        const refused = refusalOf(answer, (r) => outcomeText(v, r));
        if (refused) return { ok: false, by: answer.kind === 'outcome' ? 'venue' : 'door', message: refused.message, code: refused.code };
        if (asked.data.next === 'done') return { ok: true };
      }
      return { ok: false, by: 'unfinished' };
    },
    [connected, venue, sign, v],
  );
  return useCallback(
    async (input: TriggerMoveRequest): Promise<ExitSendResult> => {
      const order = orderOf(input);
      const earlier = unanswered.get(order);
      if (earlier !== undefined && !samePrice(earlier, input.triggerPrice)) {
        const before = { ...input, triggerPrice: earlier };
        if (!(await restsAt(venue, before)) && !isAnswered(await deliver(before))) return { ok: false, by: 'unknown', at: earlier };
        unanswered.delete(order);
      }
      const result = await deliver(input);
      if (!result.ok && result.by === 'unknown') unanswered.set(order, input.triggerPrice);
      else if (isAnswered(result)) unanswered.delete(order);
      return result;
    },
    [deliver, venue],
  );
}
