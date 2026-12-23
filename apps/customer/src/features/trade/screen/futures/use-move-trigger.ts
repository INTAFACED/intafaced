import { useCallback } from 'react';
import type { TriggerMoveRequest, VenueApi } from '../../venue-api';
import { outcomeText, useVenueApi, useWhenConnected } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { samePrice } from './exit-figures';
import { runExitMove, type ExitMoveStep } from './exit-move-steps';
import { mayPass, refusalOf, useSignPrepared } from './VenueProtect';

const MOST_CALLS = 3;
export const GONE = 'trade.trigger_not_resting';

type NotSent = { readonly ok: false; readonly by: 'door' | 'venue'; readonly message: string; readonly code: string | null };
type Unknown = { readonly ok: false; readonly by: 'unknown'; readonly at: string };
export type ExitSendResult = { readonly ok: true } | NotSent | { readonly ok: false; readonly by: 'unfinished' } | Unknown;
export type HalfMoved =
  | { readonly ok: false; readonly by: 'both'; readonly message: string; readonly code: string | null }
  /** The new one rests. Whether the old one still does was not said. */
  | { readonly ok: false; readonly by: 'old' };
export type ExitMoveResult = ExitSendResult | HalfMoved;

const unanswered = new Map<string, string>();
const orderOf = (input: TriggerMoveRequest) => `${input.owner}:${input.venueClientOrderId}`.toLowerCase();
const isAnswered = (result: ExitMoveResult) =>
  result.ok || result.by === 'venue' || result.by === 'both' || result.by === 'old' || (result.by === 'door' && result.code === GONE);

const halfOf = (refusal: NotSent | Unknown): HalfMoved =>
  refusal.by === 'unknown' ? { ok: false, by: 'old' } : { ...refusal, by: 'both' };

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
    async (input: TriggerMoveRequest, half?: (now: HalfMoved) => void): Promise<ExitMoveResult> => {
      const step = async (placed: boolean): Promise<ExitMoveStep<NotSent | Unknown>> => {
        const asked = await connected(() => venue.moveTrigger(input));
        if (!asked.ok) {
          if (placed && asked.code === GONE) return { kind: 'done' };
          const refusal = { ok: false, by: 'door', message: asked.message, code: asked.code ?? null } as const;
          return { kind: 'refused', refusal, again: true };
        }
        const answer = await sign(asked.data, { intent: null }).catch(() => null);
        if (answer === null || answer.kind === 'unknown')
          return { kind: 'refused', refusal: { ok: false, by: 'unknown', at: input.triggerPrice }, again: true };
        const refused = refusalOf(answer, (r) => outcomeText(v, r));
        if (refused) {
          const by = answer.kind === 'outcome' ? 'venue' : 'door';
          return { kind: 'refused', refusal: { ok: false, by, ...refused }, again: mayPass(answer) };
        }
        return asked.data.next === 'done' ? { kind: 'done' } : { kind: 'more', placed: asked.data.does === 'place' };
      };
      const end = await runExitMove(MOST_CALLS, step, (refusal) => half?.(halfOf(refusal)));
      if (end.kind === 'done') return { ok: true };
      if (end.kind === 'unfinished') return { ok: false, by: 'unfinished' };
      if (!end.placed) return end.refusal;
      return halfOf(end.refusal);
    },
    [connected, venue, sign, v],
  );
  /** `half` hears at once that both rest, while the old one is still being taken off. */
  return useCallback(
    async (input: TriggerMoveRequest, half?: (now: HalfMoved) => void): Promise<ExitMoveResult> => {
      const order = orderOf(input);
      const earlier = unanswered.get(order);
      if (earlier !== undefined && !samePrice(earlier, input.triggerPrice)) {
        const before = { ...input, triggerPrice: earlier };
        if (!(await restsAt(venue, before)) && !isAnswered(await deliver(before))) return { ok: false, by: 'unknown', at: earlier };
        unanswered.delete(order);
      }
      const result = await deliver(input, half);
      if (!result.ok && result.by === 'unknown') unanswered.set(order, input.triggerPrice);
      else if (isAnswered(result)) unanswered.delete(order);
      return result;
    },
    [deliver, venue],
  );
}
