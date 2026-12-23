import type { KeptSignature, PreparedAnswer, ProtectionRequest, VenueApi } from '../../venue-api';
import { exitStands } from './exit-read-back';

const NEVER_ARRIVED_AFTER_MS = 60_000;
const EXPIRED_FOR_SURE_MS = 10 * 60_000;
const TERMS = ['kind', 'side', 'quantity', 'triggerSource', 'triggerPrice', 'limitPrice', 'trailingDistance', 'replaces'] as const;

type Signed = Pick<PreparedAnswer['prepared'], 'venueClientOrderId' | 'expiresAtMs'>;
type Sent = { readonly input: ProtectionRequest; readonly signed: Signed | null; readonly sentAt: number };
type Found = 'rests' | 'ended' | 'never-arrived' | 'waiting';
export type EarlierExit = { readonly state: 'rests' | 'waiting'; readonly input: ProtectionRequest };
type ExitPlace = Pick<ProtectionRequest, 'owner' | 'symbol' | 'kind'>;

const unanswered = new Map<string, Sent>();
export const exitSignatures = new Map<string, KeptSignature>();

const isTarget = (kind: ProtectionRequest['kind']) => kind === 'take_profit' || kind === 'take_profit_limit';
const placeOf = ({ owner, symbol, kind }: ExitPlace) => `${owner}:${symbol}:${isTarget(kind) ? 'target' : 'stop'}`.toLowerCase();

export const sameExitTerms = (a: ProtectionRequest, b: ProtectionRequest) =>
  TERMS.every((term) => String(a[term] ?? '') === String(b[term] ?? ''));

export function exitUnanswered(input: ProtectionRequest, signed: Signed | null): void {
  unanswered.set(placeOf(input), { input, signed, sentAt: Date.now() });
}

export const exitAnswered = (input: ExitPlace): void => void unanswered.delete(placeOf(input));

/** It was found to have arrived nowhere, and it never will: the next one needn't wait for it. */
export function exitNeverArrived(clientOrderId: string): void {
  for (const [place, { input }] of unanswered) if (input.clientOrderId === clientOrderId) unanswered.delete(place);
}

async function readBack(venue: VenueApi, { input, signed, sentAt }: Sent): Promise<Found> {
  if (signed !== null && signed.venueClientOrderId !== null) {
    const back = await venue.orderByClientId(input.owner, signed.venueClientOrderId).catch(() => null);
    if (!back?.ok) return 'waiting';
    if (back.data.value !== null) return exitStands(back.data.value) ? 'rests' : 'ended';
    const ends = signed.expiresAtMs === undefined ? Number.POSITIVE_INFINITY : signed.expiresAtMs + EXPIRED_FOR_SURE_MS;
    return Date.parse(back.data.asOf) > ends ? 'never-arrived' : 'waiting';
  }
  const list = await venue.protections(input.owner).catch(() => null);
  if (!list?.ok) return 'waiting';
  const found = list.data.protections.find((p) => p.clientOrderId === input.clientOrderId);
  if (found) return found.status === 'cancelled' || found.status === 'failed' ? 'ended' : 'rests';
  return signed === null && Date.now() - sentAt > NEVER_ARRIVED_AFTER_MS ? 'never-arrived' : 'waiting';
}

export async function earlierExit(venue: VenueApi, place: ExitPlace): Promise<EarlierExit | null> {
  const sent = unanswered.get(placeOf(place));
  if (!sent) return null;
  const found = await readBack(venue, sent);
  if (found !== 'waiting') exitAnswered(place);
  return found === 'rests' || found === 'waiting' ? { state: found, input: sent.input } : null;
}
