import { formatAmount, parseAmount } from '../../../../shared/money';
import { draftId, type VenueApi, type VenueMarket, type VenueOrder, type VenuePosition } from '../../venue-api';
import type { ActionResult, RunAction } from '../../venue/VenueKit';
import { SETTLED_STATUSES } from '../../venue/venue-words';
import { bestPricesNow, closeOrder, closePrice } from './close-order';
import { closeAnswered, closeStillAsked, closeUnanswered, type ClosePlace } from './closes-asked';
import { readOrderBack } from './exit-read-back';
import { closeIdOf, closeLeg } from './flatten-logic';
import { underSmallestOrder } from './smallest-order';
import { samePosition } from './stop-cover';

const POSITION_MAX_MS = 3_000;

export type HoldPart = 'close' | 'half';
export const HOLD_PERCENT = { close: 100, half: 50 } as const;

export type HoldSaid =
  | { readonly kind: 'sending' }
  | { readonly kind: 'checking' }
  | { readonly kind: 'unsent'; readonly why: 'unread' | 'changed' | 'gone' | 'small' | 'session' }
  | { readonly kind: 'refused'; readonly answer: ActionResult }
  | { readonly kind: 'closed'; readonly filled: string; readonly asked: string; readonly left: string }
  | {
      readonly kind: 'unanswered';
      readonly asked: string;
      readonly readAgain: () => Promise<void>;
      readonly askAgain: () => Promise<void>;
    };

export interface HeldClose {
  readonly owner: string;
  readonly symbol: string;
  readonly asset: string;
  readonly part: HoldPart;
  readonly said: HoldSaid;
}

export interface HoldAsk {
  readonly owner: string;
  readonly position: VenuePosition;
  readonly market: VenueMarket;
  readonly part: HoldPart;
  readonly closeSlippageBps: number;
  readonly venue: VenueApi;
  readonly run: RunAction;
  readonly signsAlone: () => boolean;
  readonly onDone: () => void;
}

const holds = new Map<string, HeldClose>();
const listeners = new Set<() => void>();
let all: readonly HeldClose[] = [];
const keyOf = (owner: string, symbol: string) => `${owner}:${symbol}`.toLowerCase();
const changed = () => {
  all = [...holds.values()];
  for (const listener of listeners) listener();
};

export const heldCloses = (): readonly HeldClose[] => all;
export const heldCloseOf = (held: readonly HeldClose[], owner: string, symbol: string): HeldClose | null =>
  held.find((one) => keyOf(one.owner, one.symbol) === keyOf(owner, symbol)) ?? null;
export function subscribeHeldCloses(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export const holdWaits = (held: HeldClose | null): boolean =>
  held !== null && (held.said.kind === 'sending' || held.said.kind === 'checking' || held.said.kind === 'unanswered');
export function dismissHeld(held: HeldClose): void {
  const key = keyOf(held.owner, held.symbol);
  if (holds.get(key) !== held || holdWaits(held)) return;
  holds.delete(key);
  changed();
}

const unknown = (): ActionResult => ({ kind: 'unknown', clientOrderId: null, nonce: null });
const orNull = <T>(answer: Promise<T>): Promise<T | null> =>
  Promise.race([answer.catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), POSITION_MAX_MS))]);
const settled = (order: VenueOrder | null | undefined): order is VenueOrder => !!order && SETTLED_STATUSES.includes(order.status);

export async function closeByHold(ask: HoldAsk): Promise<void> {
  const { owner, position, market, part, venue, run } = ask;
  const place: ClosePlace = { owner, elsewhere: null, id: closeIdOf(position) };
  if (holdWaits(heldCloseOf(all, owner, position.symbol)) || closeStillAsked(place)) return;
  const say = (said: HoldSaid) => {
    holds.set(keyOf(owner, position.symbol), { owner, symbol: position.symbol, asset: market.baseAsset, part, said });
    changed();
  };
  say({ kind: 'sending' });
  const [read, best] = await Promise.all([orNull(venue.positions(owner)), bestPricesNow(venue, market)]);
  if (!read?.ok) return say({ kind: 'unsent', why: 'unread' });
  const held = read.data.value.find((one) => one.symbol === position.symbol && parseAmount(one.size) > 0n) ?? null;
  if (!held || held.side !== position.side) return say({ kind: 'unsent', why: 'gone' });
  if (!samePosition(position, held)) return say({ kind: 'unsent', why: 'changed' });
  const price = closePrice({ position: held, market }, best, ask.closeSlippageBps);
  const intent = closeOrder({ owner, position: held, market, part: HOLD_PERCENT[part], id: draftId(), price });
  const asked = parseAmount(intent.amount);
  if (asked <= 0n || asked > parseAmount(held.size) || underSmallestOrder(market, { size: intent.amount, markPrice: held.markPrice }))
    return say({ kind: 'unsent', why: 'small' });
  if (!ask.signsAlone()) return say({ kind: 'unsent', why: 'session' });

  const leg = closeLeg({
    position: { ...held, size: intent.amount },
    clientOrderKey: intent.clientOrderKey,
    type: intent.type,
    worst: intent.price,
    retryRefused: false,
    checking: false,
  });
  const done = (said: HoldSaid) => {
    closeAnswered(place);
    say(said);
    ask.onDone();
  };
  const closed = ({ filled }: VenueOrder) =>
    done({ kind: 'closed', filled, asked: intent.amount, left: formatAmount(parseAmount(held.size) - parseAmount(filled)) });
  const look = async (id: string | null): Promise<VenueOrder | 'none' | 'unread'> => {
    say({ kind: 'checking' });
    const settledNow = await closeUnanswered(venue, place, leg, id);
    if (settledNow || id === null) return settledNow ?? 'unread';
    return readOrderBack(() => venue.orderByClientId(owner, id));
  };
  const stillWaits = () => heldCloseOf(all, owner, position.symbol)?.said.kind === 'unanswered';
  const wait = (id: string | null) => {
    const readAgain = async () => {
      const settledNow = await closeUnanswered(venue, place, leg, id);
      if (settledNow && stillWaits()) closed(settledNow);
    };
    say({ kind: 'unanswered', asked: intent.amount, readAgain, askAgain: () => askAgain(id) });
    ask.onDone();
  };
  const hear = async (answer: ActionResult, earlier: { readonly id: string | null } | null): Promise<void> => {
    const outcome = answer.kind === 'outcome' ? answer.outcome : null;
    if (outcome?.accepted && settled(outcome.order)) return closed(outcome.order);
    const open = outcome?.accepted || answer.kind === 'unknown' || answer.kind === 'waiting';
    if (!open && !earlier) return done({ kind: 'refused', answer });
    const id = ('clientOrderId' in answer ? answer.clientOrderId : null) ?? earlier?.id ?? null;
    const back = await look(id);
    if (typeof back === 'object' && settled(back)) return closed(back);
    return outcome && !outcome.accepted && back === 'none' ? done({ kind: 'refused', answer }) : wait(id);
  };
  const askAgain = async (id: string | null): Promise<void> => {
    if (!stillWaits()) return;
    const back = await look(id);
    if (typeof back === 'object') return settled(back) ? closed(back) : wait(id);
    await hear(await run(intent, { resendLostWithSameSignature: true }).catch(unknown), { id });
  };
  await hear(await run(intent).catch(unknown), null);
}
