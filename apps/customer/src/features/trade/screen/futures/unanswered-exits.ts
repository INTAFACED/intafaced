import type { KeptSignature, ProtectionRequest, VenueApi } from '../../venue-api';
import { exitStands } from './exit-read-back';

const NEVER_ARRIVED_AFTER_MS = 60_000;
const TERMS = ['kind', 'side', 'quantity', 'triggerSource', 'triggerPrice', 'limitPrice', 'trailingDistance', 'replaces'] as const;

type Sent = { readonly input: ProtectionRequest; readonly venueClientOrderId: string | null; readonly sentAt: number };
export type EarlierExit = { readonly state: 'rests' | 'waiting'; readonly input: ProtectionRequest };
type ExitPlace = Pick<ProtectionRequest, 'owner' | 'symbol' | 'kind'>;

const unanswered = new Map<string, Sent>();
export const exitSignatures = new Map<string, KeptSignature>();

const isTarget = (kind: ProtectionRequest['kind']) => kind === 'take_profit' || kind === 'take_profit_limit';
const placeOf = ({ owner, symbol, kind }: ExitPlace) => `${owner}:${symbol}:${isTarget(kind) ? 'target' : 'stop'}`.toLowerCase();

export const sameExitTerms = (a: ProtectionRequest, b: ProtectionRequest) => TERMS.every((term) => (a[term] ?? null) === (b[term] ?? null));

export function exitUnanswered(input: ProtectionRequest, venueClientOrderId: string | null): void {
  unanswered.set(placeOf(input), { input, venueClientOrderId, sentAt: Date.now() });
}

export const exitAnswered = (input: ExitPlace): void => void unanswered.delete(placeOf(input));

async function readBack(venue: VenueApi, { input, venueClientOrderId }: Sent): Promise<'rests' | 'ended' | 'absent' | 'unread'> {
  if (venueClientOrderId !== null) {
    const back = await venue.orderByClientId(input.owner, venueClientOrderId).catch(() => null);
    if (!back?.ok) return 'unread';
    return back.data.value === null ? 'absent' : exitStands(back.data.value) ? 'rests' : 'ended';
  }
  const list = await venue.protections(input.owner).catch(() => null);
  if (!list?.ok) return 'unread';
  const found = list.data.protections.find((p) => p.clientOrderId === input.clientOrderId);
  return !found ? 'absent' : found.status === 'cancelled' || found.status === 'failed' ? 'ended' : 'rests';
}

export async function earlierExit(venue: VenueApi, place: ExitPlace): Promise<EarlierExit | null> {
  const sent = unanswered.get(placeOf(place));
  if (!sent) return null;
  const found = await readBack(venue, sent);
  const neverArrived = found === 'absent' && Date.now() - sent.sentAt > NEVER_ARRIVED_AFTER_MS;
  if (found === 'rests' || found === 'ended' || neverArrived) exitAnswered(place);
  if (found === 'ended' || neverArrived) return null;
  return { state: found === 'rests' ? 'rests' : 'waiting', input: sent.input };
}
