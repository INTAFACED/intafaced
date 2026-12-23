import { useSyncExternalStore } from 'react';
import {
  draftId,
  heldReadSeconds,
  keys,
  partOf,
  type OrderIntent,
  type VenueApi,
  type VenueMarket,
  type VenueOrder,
  type VenuePosition,
} from '../../venue-api';
import type { ActionResult, RunAction } from '../../venue/VenueKit';
import { shownOnDesk } from '../../venue/send-memory';
import { SETTLED_STATUSES } from '../../venue/venue-words';
import { closeMarketPrice, closeWorstPrice } from './close-prices';
import { closeIntent, type CloseLeg, type FlattenLeg } from './flatten-logic';
import type { CloseQuote } from './FlattenReviewSheet';

const QUOTE_MAX_MS = 3_000;
const CLOSE_BEST_PRICES_MAX_MS = 3_000;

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

async function settledClose(
  venue: VenueApi,
  { owner, elsewhere }: Pick<ClosePlace, 'owner' | 'elsewhere'>,
  clientOrderId: string | null,
): Promise<VenueOrder | null> {
  if (clientOrderId === null) return null;
  const back = await (
    elsewhere === null ? venue.orderByClientId(owner, clientOrderId) : venue.ordersByClientIdOn(elsewhere, owner, clientOrderId)
  ).catch(() => null);
  const order = back?.ok ? back.data.value : null;
  if (!order || !SETTLED_STATUSES.includes(order.status)) return null;
  shownOnDesk(owner, clientOrderId);
  return order;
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

/** The order that closes a part of a position. It is reduce-only, so whatever has changed by then it can only make it smaller. */
export async function newCloseIntent(
  venue: VenueApi,
  owner: string,
  {
    market,
    position,
    part,
    closeSlippageBps,
  }: { market: VenueMarket; position: VenuePosition; part: number; closeSlippageBps: number | null },
): Promise<OrderIntent> {
  const type = market.orderTypes.includes('market') ? 'market' : 'limit';
  const best =
    type === 'market' ? await venue.bestPrices(position.symbol, AbortSignal.timeout(CLOSE_BEST_PRICES_MAX_MS)).catch(() => null) : null;
  return {
    kind: 'place_order',
    symbol: position.symbol,
    side: position.side === 'long' ? 'sell' : 'buy',
    type,
    amount: part === 100 ? position.size : partOf(position.size, part, market.lotSize),
    price:
      type === 'market'
        ? closeMarketPrice(position, market.tickSize, best?.ok ? best.data : null, closeSlippageBps)
        : closeWorstPrice(position, market.tickSize, closeSlippageBps),
    timeInForce: 'IOC',
    reduceOnly: true,
    clientOrderKey: keys.close(owner, position.symbol, draftId()),
    builderFee: null,
  };
}

/** One position's own closes that the venue has not answered for. It outlives the window that sent them. */
export interface LostClose {
  readonly intent: OrderIntent;
  readonly part: number;
  readonly clientOrderId: string | null;
  readonly state: 'sending' | 'unanswered' | 'refused_again';
}
type Row = Pick<VenuePosition, 'symbol' | 'side'>;

const NONE_LOST: readonly LostClose[] = [];
const lostCloses = new Map<string, readonly LostClose[]>();
const lostWatchers = new Set<() => void>();
const rowOf = (owner: string, { symbol, side }: Row) => `${owner}:${symbol}:${side}`.toLowerCase();

export const lostClosesOf = (owner: string, row: Row): readonly LostClose[] => lostCloses.get(rowOf(owner, row)) ?? NONE_LOST;

function putLost(owner: string, row: Row, next: readonly LostClose[]): void {
  if (next.length > 0) lostCloses.set(rowOf(owner, row), next);
  else lostCloses.delete(rowOf(owner, row));
  for (const watcher of lostWatchers) watcher();
}

function watchLost(watcher: () => void): () => void {
  lostWatchers.add(watcher);
  return () => void lostWatchers.delete(watcher);
}
export const useLostCloses = (owner: string, row: Row): readonly LostClose[] =>
  useSyncExternalStore(watchLost, () => lostClosesOf(owner, row));

/**
 * The lost close this ask has to repeat. A part never goes out beside a lost one, because both could sell.
 * The whole may, because it only reduces: that keeps a way out when the lost close can't be sent again.
 */
export const lostCloseToRepeat = (lost: readonly LostClose[], part: number, whole: string): LostClose | null =>
  (part === 100
    ? lost.find((one) => one.part === 100 && one.intent.amount === whole && one.state !== 'refused_again')
    : (lost.find((one) => one.part < 100) ?? lost[0])) ?? null;

const NO_ANSWER: ActionResult = { kind: 'unknown', clientOrderId: null, nonce: null };

/** Only the venue's own answer for this order ends a lost close. A refusal of the repeat says nothing about the first one. */
export async function sendClose(
  run: RunAction,
  owner: string,
  { position, intent, part, sentBefore }: { position: Row; intent: OrderIntent; part: number; sentBefore: boolean },
): Promise<ActionResult> {
  const key = intent.clientOrderKey;
  const update = (to: (was: LostClose) => LostClose | null) =>
    putLost(
      owner,
      position,
      lostClosesOf(owner, position).flatMap((one) => (one.intent.clientOrderKey === key ? (to(one) ?? []) : one)),
    );
  if (!sentBefore) putLost(owner, position, [...lostClosesOf(owner, position), { intent, part, clientOrderId: null, state: 'sending' }]);
  const opts = { ...(part === 100 && { whole: true }), ...(sentBefore && { resendLostWithSameSignature: true }) };
  const answer = await run(intent, opts).catch(() => NO_ANSWER);
  if (answer.kind === 'unknown' || answer.kind === 'waiting') {
    const id = answer.kind === 'unknown' ? answer.clientOrderId : null;
    update((was) => ({ ...was, clientOrderId: id ?? was.clientOrderId, state: 'unanswered' }));
  } else if (answer.kind === 'outcome' || !sentBefore) update(() => null);
  else update((was) => ({ ...was, state: 'refused_again' }));
  return answer;
}

/** True the first time this lost close is settled, so its row is read again once. */
export function lostCloseSettled(owner: string, row: Row, close: LostClose): boolean {
  const lost = lostClosesOf(owner, row);
  const left = lost.filter((one) => one.intent.clientOrderKey !== close.intent.clientOrderKey);
  if (left.length === lost.length) return false;
  putLost(owner, row, left);
  return true;
}

export async function readBackLostCloses(venue: VenueApi, owner: string, row: Row): Promise<boolean> {
  const settled = await Promise.all(
    lostClosesOf(owner, row).map(async (one) => {
      const order = await orNull(settledClose(venue, { owner, elsewhere: null }, one.clientOrderId), QUOTE_MAX_MS);
      return order !== null && lostCloseSettled(owner, row, one);
    }),
  );
  return settled.includes(true);
}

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
