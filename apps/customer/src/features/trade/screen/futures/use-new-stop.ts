import { useCallback } from 'react';
import { sentNothing, type ProtectionRequest } from '../../venue-api';
import { outcomeText, useVenueApi, useWhenConnected } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { exitLinesCopy } from './exit-lines-copy';
import type { ExitSendResult } from './use-move-trigger';
import { earlierExit, exitAnswered, exitSignatures, exitUnanswered } from './unanswered-exits';
import { refusalOf, useSignPrepared } from './VenueProtect';

export type NewStopRequest = ProtectionRequest & { readonly triggerPrice: string };
export type NewStopResult = ExitSendResult | { readonly ok: false; readonly by: 'earlier'; readonly at: string };

export function useNewStop(owner: string) {
  const { t } = exitLinesCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const sign = useSignPrepared(owner);
  const connected = useWhenConnected(owner);
  const deliver = useCallback(
    async (input: ProtectionRequest): Promise<ExitSendResult> => {
      const created = sentNothing(await connected(() => venue.createProtection(input)));
      if (!created.ok) return { ok: false, by: 'door', message: created.message, code: created.code ?? null };
      if (created.data.restsOn !== 'venue') return { ok: false, by: 'door', message: t('Stop not on venue'), code: null };
      const answer = await sign(created.data, { intent: null, signatures: exitSignatures }).catch(() => null);
      if (answer === null || answer.kind === 'unknown') {
        exitUnanswered(input, created.data.prepared);
        return { ok: false, by: 'unknown', at: input.triggerPrice ?? '' };
      }
      if (answer.kind === 'outcome') exitAnswered(input);
      const refused = refusalOf(answer, (r) => outcomeText(v, r));
      return refused ? { ok: false, by: answer.kind === 'outcome' ? 'venue' : 'door', ...refused } : { ok: true };
    },
    [connected, venue, sign, t, v],
  );
  return useCallback(
    async (input: NewStopRequest): Promise<NewStopResult> => {
      const earlier = await earlierExit(venue, input);
      if (earlier) {
        const at = earlier.input.triggerPrice ?? '';
        if (earlier.state === 'rests' || (await deliver(earlier.input)).ok) return { ok: false, by: 'earlier', at };
        if (await earlierExit(venue, input)) return { ok: false, by: 'unknown', at };
      }
      return deliver(input);
    },
    [deliver, venue],
  );
}
