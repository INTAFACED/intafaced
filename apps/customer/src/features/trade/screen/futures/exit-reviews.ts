import { num } from '../../../../data/figures';
import { parseAmount } from '../../../../shared/money';
import type { PreparedAnswer, ProtectionRequest, ProtectionView, VenueApi, VenueMarket, VenuePosition } from '../../venue-api';
import type { AroundSend } from '../../venue/send-action';
import { useSendReview, type SendReview } from '../../venue/use-send-review';
import { useVenueApi, type ActionResult } from '../../venue/VenueKit';
import { samePrice } from './exit-figures';
import type { ArmFacts, DropFacts } from './ProtectReview';
import { inTheWay, sameJudgement, samePosition, stopsLost, stopsResting } from './stop-cover';
import { earlierExit, exitAnswered, exitSignatures, exitUnanswered, sameExitTerms } from './unanswered-exits';
import { venueProtectCopy } from './venue-protect-copy';
import { coverage, firesAtOnce, stopStandsAt } from './venue-protect-logic';
import type { useSignPrepared } from './VenueProtect';

type PT = ReturnType<typeof venueProtectCopy.useCopy>['t'];
type Place = { readonly owner: string; readonly symbol: string };

async function positionNow(venue: VenueApi, { owner, symbol }: Place): Promise<{ position: VenuePosition | null; asOf: string } | null> {
  const read = await venue.positions(owner);
  if (!read.ok) return null;
  return { position: read.data.value.find((x) => x.symbol === symbol && parseAmount(x.size) > 0n) ?? null, asOf: read.data.asOf };
}

async function exitsNow(venue: VenueApi, place: Place) {
  const [now, listed, orders] = await Promise.all([
    positionNow(venue, place),
    venue.protections(place.owner),
    venue.openOrders(place.owner),
  ]);
  if (!now || !listed.ok || !orders.ok) return null;
  return { ...now, all: listed.data.protections, orders: orders.data.value };
}

export async function protectionNow(venue: VenueApi, place: Place, id: string) {
  const now = await exitsNow(venue, place);
  return now && { ...now, protection: now.all.find((x) => x.id === id) ?? null };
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
  /** It becomes the one stop of the position, so every stop that rests on it goes. */
  readonly takesOver?: boolean;
  /** Stops that were placed somewhere else may stay beside it. A move can't leave one. */
  readonly beside?: boolean;
}

const sameStops = (was: readonly ProtectionView[] = [], now: readonly ProtectionView[] = []) => {
  const said = (stops: readonly ProtectionView[]) => stops.map((p) => [p.id, p.quantity, p.triggerPrice].join()).sort();
  return said(was).join() === said(now).join();
};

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
  type Now = NonNullable<Awaited<ReturnType<typeof positionNow>>> & Partial<NonNullable<Awaited<ReturnType<typeof exitsNow>>>>;
  const exitsOrPosition = (all: boolean): Promise<Now | null> => (all ? exitsNow : positionNow)(venue, { owner, symbol });

  function takenOver(
    request: ProtectionRequest,
    { position, orders = [], all = [] }: Now,
    beside: boolean,
  ): Pick<ArmFacts, 'goes' | 'stands' | 'standsAs' | 'stays' | 'beside'> | { why: string } {
    if (!position) return { why: t('Stop position gone') };
    const { ours, elsewhere } = stopsResting(position, orders, all);
    const kept = elsewhere.filter((one) => inTheWay(one, beside)).map(({ price }) => num.exact(price));
    if (kept.length > 0) return { why: t('Stop elsewhere', { count: kept.length, prices: kept.join(', ') }) };
    const stands = ours.find(
      (p) =>
        samePrice(p.triggerPrice, request.triggerPrice) &&
        p.triggerSource === request.triggerSource &&
        !p.limitPrice &&
        coverage(p.quantity, position.size)?.whole === true,
    );
    const goes = ours.filter((p) => p !== stands);
    if (stands && goes.length === 0) return { why: t('Stop stands', { price: num.exact(request.triggerPrice) }) };
    const standsAs = stands?.venueClientOrderId ?? null;
    return { goes, stands: stands !== undefined, standsAs, stays: elsewhere.map(({ price }) => price), beside };
  }

  async function readArm({ where, requestOn, takesOver = false, beside = false }: ArmAsk): Promise<ArmFacts | { why: string }> {
    const now = await exitsOrPosition(takesOver);
    if (!now) return { why: t('Review unread') };
    const wanted = requestOn(now.position);
    if ('why' in wanted) return wanted;
    const over = takesOver ? takenOver(wanted, now, beside) : {};
    if ('why' in over) return over;
    const old = where === 'venue' ? (over.goes ?? []).flatMap((p) => (p.restsOn === 'venue' && p.venueClientOrderId) || []) : [];
    const request = old.length === 0 ? wanted : { ...wanted, replaces: old.length === 1 ? old[0]! : old };
    const once = over.stands ? { request } : await notSentTwice(venue, t, request);
    if ('why' in once) return once;
    const passed = wouldFireNow(once.request, now.position);
    return passed ? { why: passed } : { ...once, ...over, where, position: now.position, readAt: now.asOf };
  }

  return useSendReview<ArmAsk, ArmFacts>({
    scope: `arm:${owner}:${symbol}`,
    read: async (ask) => {
      const now = await readArm(ask);
      return 'why' in now ? { ok: false, why: now.why } : { ok: true, value: now };
    },
    check: async (was) => {
      const now = await exitsOrPosition(was.goes !== undefined);
      if (!now) return { why: t('Review unread') };
      if (!samePosition(was.position, now.position)) return 'changed';
      if (!sameJudgement(was.position, now.position, stopStandsAt(was.request, was.position))) return 'changed';
      const over = was.goes === undefined ? {} : takenOver(was.request, now, was.beside === true);
      if ('why' in over) return over;
      if (!sameStops(was.goes, over.goes) || was.stands !== over.stands || was.stays?.join() !== over.stays?.join()) return 'changed';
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
