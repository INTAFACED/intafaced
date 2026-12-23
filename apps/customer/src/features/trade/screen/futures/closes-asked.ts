import { useSyncExternalStore } from 'react';
import { heldReadSeconds, type AsOf, type OrderIntent, type VenueApi, type VenueOrder, type VenuePosition } from '../../venue-api';
import type { ActionResult, RunAction } from '../../venue/send-action';
import { becameOf, type WaitedOrder } from '../../venue/waited-order';
import { closesOfGone, shownOnDesk } from '../../venue/send-memory';
import { SETTLED_STATUSES } from '../../venue/venue-words';
import { closeIntent, type CloseLeg, type FlattenLeg } from './flatten-logic';
import type { CloseQuote } from './FlattenReviewSheet';
import { parseAmount } from '../../../../shared/money';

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

/** One position's own closes that the venue has not answered for. It outlives the window that sent them. */
export interface LostClose {
  readonly intent: OrderIntent;
  readonly part: number;
  readonly clientOrderId: string | null;
  readonly state: 'sending' | 'unanswered' | 'refused_again';
}
type Row = Pick<VenuePosition, 'symbol' | 'side'>;
/** A close that was lost, and what the venue said of it in the end. */
export interface EndedClose {
  readonly close: LostClose;
  readonly order: VenueOrder;
}

const NONE_LOST: readonly LostClose[] = [];
const NONE_ENDED: readonly EndedClose[] = [];
const lostCloses = new Map<string, readonly LostClose[]>();
/** Kept here and not in a window, so that what is known of a close is known in every window, whoever read it. */
const endedCloses = new Map<string, readonly EndedClose[]>();
const lostWatchers = new Set<() => void>();
const rowOf = (owner: string, { symbol, side }: Row) => `${owner}:${symbol}:${side}`.toLowerCase();

export const lostClosesOf = (owner: string, row: Row): readonly LostClose[] => lostCloses.get(rowOf(owner, row)) ?? NONE_LOST;

function putLost(
  owner: string,
  row: Row,
  next: readonly LostClose[],
  ended: readonly EndedClose[] = endedCloses.get(rowOf(owner, row)) ?? NONE_ENDED,
): void {
  if (next.length > 0) lostCloses.set(rowOf(owner, row), next);
  else lostCloses.delete(rowOf(owner, row));
  if (ended.length > 0) endedCloses.set(rowOf(owner, row), ended);
  else endedCloses.delete(rowOf(owner, row));
  for (const watcher of lostWatchers) watcher();
}

/**
 * The venue lists every position this owner has open. A lost close whose position is not among them was asked for one that is gone, so
 * it ends here: a new position on the same market and side is closed by its own size. Answers with those, for whoever says what became
 * of them.
 */
export function endLostClosesOfGone(owner: string, open: AsOf<readonly VenuePosition[]>): readonly LostClose[] {
  closesOfGone(owner, open);
  const held = new Set(open.value.filter((one) => parseAmount(one.size) > 0n).map((one) => rowOf(owner, one)));
  const asked = new Set([...lostCloses.keys(), ...endedCloses.keys()]);
  const gone = [...asked].filter((key) => key.startsWith(`${owner}:`.toLowerCase()) && !held.has(key));
  if (gone.length === 0) return NONE_LOST;
  const lost = gone.flatMap((key) => lostCloses.get(key) ?? NONE_LOST);
  for (const key of gone) {
    lostCloses.delete(key);
    endedCloses.delete(key);
  }
  for (const watcher of lostWatchers) watcher();
  return lost;
}

/** It was found to have arrived nowhere, and it never will: nothing has to repeat it, and nothing waits for it. */
export function closeNeverArrived(clientOrderKey: string): void {
  let ended = false;
  for (const [row, lost] of lostCloses) {
    const left = lost.filter((one) => one.intent.clientOrderKey !== clientOrderKey);
    if (left.length === lost.length) continue;
    ended = true;
    if (left.length > 0) lostCloses.set(row, left);
    else lostCloses.delete(row);
  }
  if (ended) for (const watcher of lostWatchers) watcher();
}

/** The row whose Close somebody holds right now, and that hasn't sent anything yet. */
let holding: string | null = null;
export const holdsClose = (owner: string, row: Row | null): void => void (holding = row && rowOf(owner, row));

/** True once, when the position under that hold is no longer among those the venue lists: its row, which says such things, went with it. */
export function heldCloseIsGone(owner: string, open: readonly VenuePosition[]): boolean {
  if (!holding?.startsWith(`${owner}:`.toLowerCase())) return false;
  if (open.some((one) => parseAmount(one.size) > 0n && rowOf(owner, one) === holding)) return false;
  holding = null;
  return true;
}

/** What the venue says of a lost close whose row is gone. Null: nothing definite. */
export const endOfLostClose = (venue: VenueApi, owner: string, clientOrderId: string | null): Promise<VenueOrder | null> =>
  settledClose(venue, { owner, elsewhere: null }, clientOrderId);

function watchLost(watcher: () => void): () => void {
  lostWatchers.add(watcher);
  return () => void lostWatchers.delete(watcher);
}
export const useLostCloses = (owner: string, row: Row): readonly LostClose[] =>
  useSyncExternalStore(watchLost, () => lostClosesOf(owner, row));
export const useEndedCloses = (owner: string, row: Row): readonly EndedClose[] =>
  useSyncExternalStore(watchLost, () => endedCloses.get(rowOf(owner, row)) ?? NONE_ENDED);

/**
 * The lost close this ask has to repeat. A part never goes out beside a lost one, because both could sell.
 * The whole may, because it only reduces: that keeps a way out when the lost close can't be sent again.
 */
export const lostCloseToRepeat = (lost: readonly LostClose[], part: number, whole: string): LostClose | null =>
  (part === 100
    ? lost.find((one) => one.part === 100 && one.intent.amount === whole && one.state !== 'refused_again')
    : (lost.find((one) => one.part < 100) ?? lost[0])) ?? null;

const NO_ANSWER: ActionResult = { kind: 'unknown', clientOrderId: null, nonce: null };

/**
 * Only the venue's own answer for this order ends a lost close. A refusal of the repeat says nothing about the first one.
 * `hold.leaves` is asked in the step in which the order goes out: false takes it back, and then nothing was sent.
 */
export async function sendClose(
  run: RunAction,
  owner: string,
  {
    position,
    intent,
    part,
    sentBefore,
    waited,
  }: { position: Row; intent: OrderIntent; part: number; sentBefore: boolean; waited?: WaitedOrder | undefined },
  hold?: { readonly leaves: () => boolean; readonly givenUp: AbortSignal },
): Promise<ActionResult> {
  const key = intent.clientOrderKey;
  const update = (to: (was: LostClose) => LostClose | null) =>
    putLost(
      owner,
      position,
      lostClosesOf(owner, position).flatMap((one) => (one.intent.clientOrderKey === key ? (to(one) ?? []) : one)),
    );
  let noted = sentBefore;
  const note = () => {
    if (noted) return;
    noted = true;
    putLost(owner, position, [...lostClosesOf(owner, position), { intent, part, clientOrderId: null, state: 'sending' }]);
  };
  if (!hold) note();
  const opts: Parameters<RunAction>[1] = {
    ...(part === 100 && { whole: true }),
    ...(sentBefore && { resendLostWithSameSignature: true }),
    ...(waited && { around: (send, proof) => waited.send(key, send, becameOf, proof) }),
    ...(hold && {
      givenUp: hold.givenUp,
      leaves: () => {
        const goes = hold.leaves();
        if (goes) note();
        return goes;
      },
    }),
  };
  const answer = await run(intent, opts).catch(() => NO_ANSWER);
  if (answer.kind === 'unknown' || answer.kind === 'waiting') {
    note();
    const id = answer.kind === 'unknown' ? answer.clientOrderId : null;
    update((was) => ({ ...was, clientOrderId: id ?? was.clientOrderId, state: 'unanswered' }));
  } else if (answer.kind === 'outcome' || !sentBefore) update(() => null);
  else update((was) => ({ ...was, state: 'refused_again' }));
  // This one went out, so its row speaks of it and no longer of the ones before.
  if (answer.kind === 'outcome' || answer.kind === 'unknown') {
    const own = endedCloses.get(rowOf(owner, position))?.filter(({ close }) => close.intent.clientOrderKey === key);
    putLost(owner, position, lostClosesOf(owner, position), own ?? NONE_ENDED);
  }
  return answer;
}

/** True the first time this lost close is settled, so its row is read again once. What it came to is known from then on. */
export function lostCloseSettled(owner: string, row: Row, close: LostClose, order: VenueOrder): boolean {
  const lost = lostClosesOf(owner, row);
  const left = lost.filter((one) => one.intent.clientOrderKey !== close.intent.clientOrderKey);
  if (left.length === lost.length) return false;
  putLost(owner, row, left, [...(endedCloses.get(rowOf(owner, row)) ?? NONE_ENDED), { close, order }]);
  return true;
}

export async function readBackLostCloses(venue: VenueApi, owner: string, row: Row): Promise<boolean> {
  const settled = await Promise.all(
    lostClosesOf(owner, row).map(async (one) => {
      const order = await orNull(settledClose(venue, { owner, elsewhere: null }, one.clientOrderId), QUOTE_MAX_MS);
      return order !== null && lostCloseSettled(owner, row, one, order);
    }),
  );
  return settled.includes(true);
}

export async function quoteOf(venue: VenueApi, owner: string, intent: OrderIntent): Promise<CloseQuote | null> {
  const quote = await orNull(venue.preview(owner, intent, { maxMs: 0 }), QUOTE_MAX_MS);
  if (quote?.ok) return { fees: quote.data.value };
  return quote && heldReadSeconds(quote) === null && quote.code ? { refuses: quote.message } : null;
}

export async function quotesOf(venue: VenueApi, owner: string, legs: readonly FlattenLeg[]): Promise<ReadonlyMap<string, CloseQuote>> {
  const quotes = new Map<string, CloseQuote>();
  await Promise.all(
    legs.map(async (leg) => {
      if (leg.kind === 'cancel' || leg.checking) return;
      const quote = await quoteOf(venue, owner, closeIntent(leg));
      if (quote) quotes.set(leg.id, quote);
    }),
  );
  return quotes;
}
