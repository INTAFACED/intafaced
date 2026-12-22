import { useCallback } from 'react';
import type { ProtectionRequest } from '../../venue-api';
import { outcomeText, useVenueApi, useWhenConnected } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { exitLinesCopy } from './exit-lines-copy';
import { exitStands } from './exit-read-back';
import type { ExitSendResult } from './use-move-trigger';
import { refusalOf, useSignPrepared } from './VenueProtect';

export type NewStopRequest = ProtectionRequest & { readonly triggerPrice: string };
export type NewStopResult = ExitSendResult | { readonly ok: false; readonly by: 'earlier'; readonly at: string };

const unanswered = new Map<string, { readonly input: NewStopRequest; readonly venueClientOrderId: string | null }>();
const marketOf = (input: NewStopRequest) => `${input.owner}:${input.symbol}`.toLowerCase();

export function useNewStop(owner: string) {
  const { t } = exitLinesCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const sign = useSignPrepared(owner);
  const connected = useWhenConnected(owner);
  const deliver = useCallback(
    async (input: NewStopRequest): Promise<ExitSendResult> => {
      const created = await connected(() => venue.createProtection(input));
      if (!created.ok) return { ok: false, by: 'door', message: created.message, code: created.code ?? null };
      if (created.data.restsOn !== 'venue') return { ok: false, by: 'door', message: t('Stop not on venue'), code: null };
      const answer = await sign(created.data).catch(() => null);
      if (answer === null || answer.kind === 'unknown') {
        unanswered.set(marketOf(input), { input, venueClientOrderId: created.data.prepared.venueClientOrderId });
        return { ok: false, by: 'unknown', at: input.triggerPrice };
      }
      unanswered.delete(marketOf(input));
      const refused = refusalOf(answer, (r) => outcomeText(v, r));
      return refused ? { ok: false, by: answer.kind === 'outcome' ? 'venue' : 'door', ...refused } : { ok: true };
    },
    [connected, venue, sign, t, v],
  );
  return useCallback(
    async (input: NewStopRequest): Promise<NewStopResult> => {
      const earlier = unanswered.get(marketOf(input));
      if (earlier) {
        const at = earlier.input.triggerPrice;
        const back = earlier.venueClientOrderId ? await venue.orderByClientId(owner, earlier.venueClientOrderId).catch(() => null) : null;
        const found = back?.ok ? back.data.value : null;
        if (found ? exitStands(found) : (await deliver(earlier.input)).ok) {
          unanswered.delete(marketOf(input));
          return { ok: false, by: 'earlier', at };
        }
        if (found) unanswered.delete(marketOf(input));
        if (unanswered.has(marketOf(input))) return { ok: false, by: 'unknown', at };
      }
      return deliver(input);
    },
    [deliver, venue, owner],
  );
}
