import { heldReadSeconds, type VenueApi, type VenueOrder } from '../../venue-api';
import { SETTLED_STATUSES } from '../../venue/venue-words';
import { closeIntent, type CloseLeg, type FlattenLeg } from './flatten-logic';
import type { CloseQuote } from './FlattenReviewSheet';

const QUOTE_MAX_MS = 3_000;

export interface ClosePlace {
  readonly owner: string;
  readonly elsewhere: string | null;
  readonly id: string;
}
type Unanswered = { readonly place: ClosePlace; readonly leg: CloseLeg; readonly clientOrderId: string | null };

const unanswered = new Map<string, Unanswered>();
const keyOf = ({ owner, elsewhere, id }: ClosePlace) => `${owner}:${elsewhere ?? ''}:${id}`.toLowerCase();

export const closeAnswered = (place: ClosePlace): void => void unanswered.delete(keyOf(place));
export const closeStillAsked = (place: ClosePlace): CloseLeg | null => unanswered.get(keyOf(place))?.leg ?? null;

export async function settledClose(
  venue: VenueApi,
  { owner, elsewhere }: Pick<ClosePlace, 'owner' | 'elsewhere'>,
  clientOrderId: string | null,
): Promise<VenueOrder | null> {
  if (clientOrderId === null) return null;
  const back = await (
    elsewhere === null ? venue.orderByClientId(owner, clientOrderId) : venue.ordersByClientIdOn(elsewhere, owner, clientOrderId)
  ).catch(() => null);
  const order = back?.ok ? back.data.value : null;
  return order && SETTLED_STATUSES.includes(order.status) ? order : null;
}

export async function closeUnanswered(
  venue: VenueApi,
  place: ClosePlace,
  leg: CloseLeg,
  clientOrderId: string | null,
): Promise<VenueOrder | null> {
  const settled = await settledClose(venue, place, clientOrderId);
  if (settled) closeAnswered(place);
  else unanswered.set(keyOf(place), { place, leg, clientOrderId });
  return settled;
}

export async function readBackCloses(venue: VenueApi, owner: string): Promise<void> {
  await Promise.all(
    [...unanswered.values()].map(async ({ place, clientOrderId }) => {
      if (place.owner === owner && (await settledClose(venue, place, clientOrderId))) closeAnswered(place);
    }),
  );
}

const orNull = <T>(answer: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([answer.catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);

export async function quotesOf(venue: VenueApi, owner: string, legs: readonly FlattenLeg[]): Promise<ReadonlyMap<string, CloseQuote>> {
  const quotes = new Map<string, CloseQuote>();
  await Promise.all(
    legs.map(async (leg) => {
      if (leg.kind === 'cancel' || leg.checking) return;
      const quote = await orNull(venue.preview(owner, closeIntent(leg), { maxMs: 0 }), QUOTE_MAX_MS);
      if (quote?.ok) quotes.set(leg.id, { fees: quote.data.value });
      else if (quote && heldReadSeconds(quote) === null && quote.code) quotes.set(leg.id, { refuses: quote.message });
    }),
  );
  return quotes;
}
