import { useCallback } from 'react';
import type { TriggerMoveRequest, VenueApi } from '../../venue-api';
import { outcomeText, useVenueApi, useWhenConnected } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { samePrice } from './exit-figures';
import { runExitMove, type ExitMoveStep } from './exit-move-steps';
import { attend, movesUnderWay, writtenDown } from './moves-under-way';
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
/** What is known while a step is asked again: both rest, or nobody has said yet whether the new one does. */
export type MoveSoFar = HalfMoved | Unknown;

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
    async (input: TriggerMoveRequest, half?: (now: MoveSoFar) => void): Promise<ExitMoveResult> => {
      const step = async (placed: boolean): Promise<ExitMoveStep<NotSent | Unknown>> => {
        const asked = await connected(() => venue.moveTrigger(input));
        if (!asked.ok) {
          if (placed && asked.code === GONE) return { kind: 'done' };
          const refusal = { ok: false, by: 'door', message: asked.message, code: asked.code ?? null } as const;
          return { kind: 'refused', refusal, again: true };
        }
        const { does, from, role, next } = asked.data;
        // Our service gives out the taking off of this one only once the new one was taken. It clears what an earlier move left first.
        const after = does === 'cancel' && next === 'done' ? 'yes' : undefined;
        const leaves = writtenDown({
          owner: input.owner,
          symbol: input.symbol,
          role,
          name: asked.data.actionKey,
          to: input.triggerPrice,
          old: [{ id: input.venueClientOrderId, price: from, on: 'venue' }],
        });
        const answer = await sign(asked.data, { intent: null, ...(does === 'place' ? { around: leaves } : {}) }).catch(() => null);
        if (answer === null || answer.kind === 'unknown') {
          // Where the exchange moves it in place there is no second half to go on with.
          const stands = after ?? (does === 'move' ? undefined : 'unknown');
          const refusal = { ok: false, by: 'unknown', at: input.triggerPrice } as const;
          return { kind: 'refused', refusal, again: true, ...(stands ? { stands } : {}) };
        }
        const refused = refusalOf(answer, (r) => outcomeText(v, r));
        if (refused) {
          const by = answer.kind === 'outcome' ? 'venue' : 'door';
          const stands = by === 'venue' && does === 'place' ? 'no' : after;
          return { kind: 'refused', refusal: { ok: false, by, ...refused }, again: mayPass(answer), ...(stands ? { stands } : {}) };
        }
        return next === 'done' ? { kind: 'done' } : { kind: 'more', placed: does === 'place' };
      };
      const free = attend('sends', [input.venueClientOrderId]);
      const soFar = (refusal: NotSent | Unknown, placed: boolean) => {
        if (placed) half?.(halfOf(refusal));
        else if (refusal.by === 'unknown') half?.(refusal);
      };
      const end = await runExitMove(MOST_CALLS, step, soFar).finally(free);
      if (end.kind === 'done') {
        movesUnderWay.gone(input.venueClientOrderId);
        return { ok: true };
      }
      if (end.kind === 'unfinished') return { ok: false, by: 'unfinished' };
      if (!end.placed) return end.refusal;
      return halfOf(end.refusal);
    },
    [connected, venue, sign, v],
  );
  /** `half` hears at once that both rest, or that no answer came, while that is still being asked again. */
  return useCallback(
    async (input: TriggerMoveRequest, half?: (now: MoveSoFar) => void): Promise<ExitMoveResult> => {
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
