import type { VenueApi, VenueOrder } from '../../venue-api';
import type { ActionResult, RunAction } from '../../venue/VenueKit';
import { SETTLED_STATUSES } from '../../venue/venue-words';
import type { CloseOrder } from './close-order';
import { closeAnswered, closeUnanswered, type ClosePlace } from './closes-asked';
import { readOrderBack } from './exit-read-back';
import type { CloseLeg } from './flatten-logic';

export interface CloseSend {
  readonly venue: VenueApi;
  readonly run: RunAction;
  readonly place: ClosePlace;
  readonly leg: CloseLeg;
  readonly intent: CloseOrder;
  readonly onChecking: () => void;
}

export type CloseHeard =
  | { readonly kind: 'settled'; readonly order: VenueOrder }
  | { readonly kind: 'refused'; readonly answer: ActionResult }
  | { readonly kind: 'unanswered'; readonly id: string | null };

const unknown = (): ActionResult => ({ kind: 'unknown', clientOrderId: null, nonce: null });
const settled = (order: VenueOrder | null | undefined): order is VenueOrder => !!order && SETTLED_STATUSES.includes(order.status);

function heard(place: ClosePlace, said: Exclude<CloseHeard, { kind: 'unanswered' }>): CloseHeard {
  closeAnswered(place);
  return said;
}

async function look({ venue, place, leg, onChecking }: CloseSend, id: string | null): Promise<VenueOrder | 'none' | 'unread'> {
  onChecking();
  const settledNow = await closeUnanswered(venue, place, leg, id);
  if (settledNow || id === null) return settledNow ?? 'unread';
  return readOrderBack(() => venue.orderByClientId(place.owner, id));
}

async function hear(ask: CloseSend, answer: ActionResult, earlier: { readonly id: string | null } | null): Promise<CloseHeard> {
  const outcome = answer.kind === 'outcome' ? answer.outcome : null;
  if (outcome?.accepted && settled(outcome.order)) return heard(ask.place, { kind: 'settled', order: outcome.order });
  const open = outcome?.accepted || answer.kind === 'unknown' || answer.kind === 'waiting';
  if (!open && !earlier) return heard(ask.place, { kind: 'refused', answer });
  const id = ('clientOrderId' in answer ? answer.clientOrderId : null) ?? earlier?.id ?? null;
  const back = await look(ask, id);
  if (typeof back === 'object' && settled(back)) return heard(ask.place, { kind: 'settled', order: back });
  return outcome && !outcome.accepted && back === 'none' ? heard(ask.place, { kind: 'refused', answer }) : { kind: 'unanswered', id };
}

export const sendClose = async (ask: CloseSend): Promise<CloseHeard> => hear(ask, await ask.run(ask.intent).catch(unknown), null);

export async function sendCloseAgain(ask: CloseSend, id: string | null): Promise<CloseHeard> {
  const back = await look(ask, id);
  if (typeof back === 'object') return settled(back) ? heard(ask.place, { kind: 'settled', order: back }) : { kind: 'unanswered', id };
  return hear(ask, await ask.run(ask.intent, { resendLostWithSameSignature: true }).catch(unknown), { id });
}
