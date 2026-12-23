import { num } from '../../../../data/figures';
import { parseAmount } from '../../../../shared/money';
import type { PreparedAnswer, ProtectionRequest, VenueApi, VenueMarket, VenuePosition } from '../../venue-api';
import type { AroundSend } from '../../venue/send-action';
import { useSendReview, type SendReview } from '../../venue/use-send-review';
import { useVenueApi, type ActionResult } from '../../venue/VenueKit';
import { samePrice } from './exit-figures';
import type { ArmFacts, DropFacts } from './ProtectReview';
import { sameJudgement, samePosition, stopsLost } from './stop-cover';
import { earlierExit, exitAnswered, exitSignatures, exitUnanswered, sameExitTerms } from './unanswered-exits';
import { venueProtectCopy } from './venue-protect-copy';
import { firesAtOnce, stopStandsAt } from './venue-protect-logic';
import type { useSignPrepared } from './VenueProtect';

type PT = ReturnType<typeof venueProtectCopy.useCopy>['t'];
type Place = { readonly owner: string; readonly symbol: string };

async function positionNow(venue: VenueApi, { owner, symbol }: Place): Promise<{ position: VenuePosition | null; asOf: string } | null> {
  const read = await venue.positions(owner);
  if (!read.ok) return null;
  return { position: read.data.value.find((x) => x.symbol === symbol && parseAmount(x.size) > 0n) ?? null, asOf: read.data.asOf };
}

export async function protectionNow(venue: VenueApi, place: Place, id: string) {
  const [now, listed, orders] = await Promise.all([
    positionNow(venue, place),
    venue.protections(place.owner),
    venue.openOrders(place.owner),
  ]);
  if (!now || !listed.ok || !orders.ok) return null;
  return {
    ...now,
    all: listed.data.protections,
    orders: orders.data.value,
    protection: listed.data.protections.find((x) => x.id === id) ?? null,
  };
}

export async function notSentTwice<R extends ProtectionRequest>(
  venue: VenueApi,
  t: PT,
  request: R,
): Promise<{ request: R } | { why: string }> {
  const earlier = await earlierExit(venue, request);
  if (!earlier) return { request };
  const { kind, triggerPrice, trailingDistance, clientOrderId } = earlier.input;
  const words = { kind: t(`kind_${kind}`).toLowerCase(), price: num.exact(triggerPrice ?? trailingDistance) };
  if (earlier.state === 'rests') return { why: t('Earlier rests', words) };
  return sameExitTerms(earlier.input, request) ? { request: { ...request, clientOrderId } } : { why: t('Earlier waits', words) };
}

export async function signExitOnce(
  sign: ReturnType<typeof useSignPrepared>,
  created: Pick<PreparedAnswer, 'actionKey' | 'prepared'> & Partial<Pick<PreparedAnswer, 'signed' | 'lastOutcome'>>,
  request: ProtectionRequest,
  around?: AroundSend | null,
): Promise<ActionResult> {
  const { venueClientOrderId, nonce } = created.prepared;
  const answer = await sign(created, { intent: null, signatures: exitSignatures, ...(around ? { around } : {}) }).catch(
    (): ActionResult => ({
      kind: 'unknown',
      clientOrderId: venueClientOrderId,
      nonce,
    }),
  );
  if (answer.kind === 'unknown') exitUnanswered(request, created.prepared);
  if (answer.kind === 'outcome') exitAnswered(request);
  return answer;
}

export interface ArmAsk {
  readonly where: ArmFacts['where'];
  readonly requestOn: (position: VenuePosition | null) => ProtectionRequest | { readonly why: string };
}

export function useArmReview({
  owner,
  symbol,
  mark,
  send,
}: Place & { readonly mark: VenueMarket['mark'] | undefined; readonly send: (reviewed: ArmFacts) => Promise<void> }): SendReview<
  ArmAsk,
  ArmFacts
> {
  const { t } = venueProtectCopy.useCopy();
  const venue = useVenueApi();
  const wouldFireNow = (request: ProtectionRequest, position: VenuePosition | null): string | null => {
    const now = position?.markPrice ?? (mark?.known ? mark.value : null);
    const has = firesAtOnce(request, now);
    if (has === null || now === null) return null;
    const words = { kind: t(`kind_${request.kind}`).toLowerCase(), price: num.exact(request.triggerPrice), mark: num.exact(now) };
    return t(`Review fires ${has}`, words);
  };
  return useSendReview<ArmAsk, ArmFacts>({
    scope: `arm:${owner}:${symbol}`,
    read: async ({ where, requestOn }) => {
      const now = await positionNow(venue, { owner, symbol });
      if (!now) return { ok: false, why: t('Review unread') };
      const wanted = requestOn(now.position);
      const once = 'why' in wanted ? wanted : await notSentTwice(venue, t, wanted);
      if ('why' in once) return { ok: false, why: once.why };
      const passed = wouldFireNow(once.request, now.position);
      if (passed) return { ok: false, why: passed };
      return { ok: true, value: { ...once, where, position: now.position, readAt: now.asOf } };
    },
    check: async (was) => {
      const now = await positionNow(venue, { owner, symbol });
      if (!now) return { why: t('Review unread') };
      if (!samePosition(was.position, now.position)) return 'changed';
      if (!sameJudgement(was.position, now.position, stopStandsAt(was.request, was.position))) return 'changed';
      const passed = wouldFireNow(was.request, now.position);
      return passed ? { why: passed } : 'same';
    },
    send,
    noAnswer: t('Review unread'),
  });
}

export function useDropReview({
  owner,
  symbol,
  send,
}: Place & { readonly send: (reviewed: DropFacts) => Promise<void> }): SendReview<string, DropFacts> {
  const { t } = venueProtectCopy.useCopy();
  const venue = useVenueApi();
  const readDrop = async (id: string): Promise<{ value: DropFacts } | { why: string }> => {
    const now = await protectionNow(venue, { owner, symbol }, id);
    if (!now) return { why: t('Review unread') };
    const p = now.protection;
    if (!p || !(p.status === 'armed' || p.status === 'triggered')) return { why: t('Review gone') };
    const cover = {
      positions: now.position ? [now.position] : [],
      openOrders: now.orders,
      leaving: new Set([p.restsOn === 'engine' ? p.id.toLowerCase() : (p.venueClientOrderId?.toLowerCase() ?? '')]),
    };
    return {
      value: {
        protection: p,
        position: now.position,
        lost: stopsLost({ ...cover, protections: now.all }),
        terms: stopsLost(cover).length > 0 ? { removesStop: true } : {},
        readAt: now.asOf,
      },
    };
  };
  return useSendReview<string, DropFacts>({
    scope: `drop:${owner}:${symbol}`,
    read: async (id) => {
      const now = await readDrop(id);
      return 'why' in now ? { ok: false, why: now.why } : { ok: true, value: now.value };
    },
    check: async (was) => {
      const now = await readDrop(was.protection.id);
      if ('why' in now) return now;
      const same =
        samePosition(was.position, now.value.position) &&
        samePrice(now.value.protection.quantity, was.protection.quantity) &&
        now.value.lost.length === was.lost.length &&
        now.value.lost.every((lost, i) => lost.covers === was.lost[i]!.covers);
      return same ? 'same' : 'changed';
    },
    send,
    noAnswer: t('Review unread'),
  });
}
