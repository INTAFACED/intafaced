import { useRef, useState } from 'react';
import { draftId, keys, type VenueMarket, type VenueOrder, type VenuePosition } from '../../venue-api';
import { outcomeText, useDeskSigning, useVenueApi, type RunAction } from '../../venue/VenueKit';
import { useSendReview, type ReviewCheck, type ReviewRead } from '../../venue/use-send-review';
import { venueCopy } from '../../venue/venue-copy';
import { closeAllCopy } from './close-all-copy';
import { scopeOf, type ScopeFound } from './close-all-scope';
import { closeAnswered, closeStillAsked, closeUnanswered, quotesOf, readBackCloses, type ClosePlace } from './closes-asked';
import type { FlattenAsk, FlattenReview } from './FlattenReviewSheet';
import {
  cancelsGoneAreDone,
  closeIdOf,
  closeIntent,
  closeLeg,
  exitDoorKeysOf,
  flattenChanged,
  guardStillNeeded,
  inScope,
  laterOf,
  legAnswer,
  planLegs,
  verdictOf,
  type CloseLeg,
  type CloseTerms,
  type FlattenLeg,
  type FlattenOnly,
  type FlattenVerdict,
} from './flatten-logic';
import { futuresVenueCopy } from './venue-copy';

function flattenCancelKey(base: string, draft: string, tries: number): string {
  return `${base}:flat${draft}${tries > 1 ? `:${tries}` : ''}`;
}

export interface FlattenDoor {
  readonly positions: readonly VenuePosition[] | null;
  readonly orders: readonly VenueOrder[];
  readonly quiet?: boolean;
  readonly markets: readonly VenueMarket[];
  readonly owner: string;
  readonly run: RunAction;
  readonly closeSlippageBps: number | null;
  readonly closeWorst: (position: VenuePosition, tick: string, closeSlippageBps: number | null) => string;
  readonly cancelsPerAction: number | null;
  readonly heldKey: (venueClientOrderId: string) => string | undefined;
  readonly venueName: string;
  readonly onSettled: () => void;
}

export function useFlatten({
  positions,
  orders,
  quiet = false,
  markets,
  owner,
  run,
  closeSlippageBps,
  closeWorst,
  cancelsPerAction,
  heldKey,
  venueName,
  onSettled,
}: FlattenDoor) {
  const { t } = futuresVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const c = closeAllCopy.useCopy().t;
  const venue = useVenueApi();
  const signing = useDeskSigning();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [legs, setLegs] = useState<readonly FlattenLeg[]>([]);
  const [verdict, setVerdict] = useState<FlattenVerdict | null>(null);
  const live = useRef<FlattenLeg[]>([]);
  const exitDoorKeys = useRef(new Map<string, string>());
  const flatDraft = useRef('');
  const onlyMarket = useRef<FlattenOnly>(null);
  const [scoped, setScoped] = useState<FlattenOnly>(null);

  const scopeWords = (found: Exclude<ScopeFound, { scope: unknown }>, held: readonly VenuePosition[]) => {
    if ('none' in found) return c(`None ${found.none}`);
    const said = c(`Bad ${found.bad}`, { name: found.name.trim() });
    const names = held.map(({ symbol }) => symbol).join(', ');
    return names ? `${said} ${c('You hold', { held: names })}` : said;
  };
  const placeOf = (id: string): ClosePlace => ({ owner, elsewhere: null, id });

  const sessionSigns = signing?.live != null;

  const show = (next: FlattenLeg[]) => {
    live.current = next;
    setLegs(next);
  };
  const update = (id: string, change: Partial<FlattenLeg>) =>
    show(live.current.map((l) => (l.id === id ? ({ ...l, ...change } as FlattenLeg) : l)));
  const worstOf = (p: VenuePosition) => {
    const tick = markets.find((m) => m.symbol === p.symbol)?.tickSize;
    return tick ? closeWorst(p, tick, closeSlippageBps) : p.markPrice;
  };

  async function readAccount() {
    const [p, o] = await Promise.all([venue.positions(owner), venue.openOrders(owner)]);
    if (!p.ok) return { failed: p.message };
    if (!o.ok) return { failed: o.message };
    return { positions: p.data.value, orders: o.data.value, readAt: laterOf(p.data.asOf, o.data.asOf) };
  }

  async function send(leg: FlattenLeg) {
    update(leg.id, { state: sessionSigns ? 'sent' : 'signing', reason: null });
    const onSigned = () => update(leg.id, { state: 'sent' });
    const words = {
      notFilled: (status: string) => t('Flatten not filled', { status }),
      other: (r: Parameters<typeof outcomeText>[1]) => outcomeText(v, r),
    };
    if (leg.kind === 'cancel') {
      const id = leg.order.venueClientOrderId!;
      const key = heldKey(id) ?? exitDoorKeys.current.get(id.toLowerCase());
      const tries = leg.tries + 1;
      const answer = key
        ? await run(
            { kind: 'cancel_order', symbol: leg.symbol, clientOrderKey: key },
            { actionKey: flattenCancelKey(keys.cancel(key), flatDraft.current, tries), onSigned, removesStop: true },
          )
        : (cancelsPerAction ?? 0) >= 1
          ? await run(
              { kind: 'cancel_orders', orders: [{ symbol: leg.symbol, venueClientOrderId: id }] },
              {
                actionKey: keys.cancelBatch(owner, flattenCancelKey(`flatten-${id.slice(2)}`, flatDraft.current, tries)),
                onSigned,
                removesStop: true,
              },
            )
          : null;
      if (answer === null) return update(leg.id, { state: 'failed', reason: t('Flatten cancel not offered', { venue: venueName }), tries });
      const { state, reason } = legAnswer(leg, answer, words);
      if (state !== 'unknown') return update(leg.id, { state, reason, tries });
      const back = await venue.orderByClientId(owner, id).catch(() => null);
      const still = back?.ok ? back.data.value : undefined;
      return update(leg.id, {
        state: still === undefined ? 'unknown' : still === null || still.status !== 'open' ? 'done' : 'failed',
        reason: still === undefined ? t('Flatten unknown') : still && still.status === 'open' ? t('Flatten still open') : null,
        tries,
      });
    }
    const answer = await run(closeIntent(leg), leg.retryRefused ? { retryRefused: true, onSigned } : { onSigned });
    const { state, reason, refused } = legAnswer(leg, answer, words);
    if (state !== 'unknown') {
      closeAnswered(placeOf(leg.id));
      return update(leg.id, { state, reason, refused });
    }
    const clientOrderId = answer.kind === 'unknown' ? answer.clientOrderId : null;
    const settled = await closeUnanswered(venue, placeOf(leg.id), leg, clientOrderId);
    return update(leg.id, {
      state: settled?.status === 'filled' ? 'done' : settled ? 'failed' : 'unknown',
      reason: settled?.status === 'filled' ? null : settled ? t('Flatten not filled', { status: settled.status }) : t('Flatten unknown'),
      refused: false,
    });
  }

  async function settle() {
    const read = await readAccount();
    if (!('failed' in read)) show(cancelsGoneAreDone(live.current, read.orders));
    setVerdict(verdictOf(read, onlyMarket.current));
    onSettled();
  }

  async function guarded(work: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setVerdict({ kind: 'running' });
    try {
      await work();
      await settle();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function readReview(ask: FlattenAsk): Promise<ReviewRead<FlattenReview>> {
    const [read, exits] = await Promise.all([readAccount(), venue.protections(owner).catch(() => null), readBackCloses(venue, owner)]);
    if (exits?.ok) exitDoorKeys.current = exitDoorKeysOf(exits.data.protections);
    const now = 'failed' in read ? (positions === null || quiet || ask.typed ? null : { positions, orders }) : read;
    const retried = ask.retry;
    const heldStill = retried === null || now?.positions.some((p) => closeIdOf(p) === retried.id) === true;
    if (now === null || ('failed' in read && !heldStill)) return { ok: false, why: t('Flatten no answer') };
    const draft = draftId();
    const closeTerms = (position: VenuePosition): CloseTerms => {
      const asked = closeStillAsked(placeOf(closeIdOf(position)));
      if (asked) return { ...asked, checking: true };
      return {
        position,
        clientOrderKey: keys.close(owner, position.symbol, `flat${draft}-${position.side}`),
        worst: worstOf(position),
        retryRefused: false,
        checking: false,
      };
    };
    const wants = ask.typed ? scopeOf(ask.typed, now.positions, markets) : { scope: ask.only };
    if (!('scope' in wants)) return { ok: false, why: scopeWords(wants, now.positions) };
    const only = wants.scope;
    const legsNow = retried ? retryLegs(retried, now, closeTerms) : planLegs(now.orders, now.positions, closeTerms, only);
    if (ask.typed && legsNow.length === 0) return { ok: false, why: c('Nothing to close') };
    if (retried && legsNow.length === 0) {
      await guarded(async () => update(retried.id, { state: 'done', reason: null }));
      return { ok: true, value: null };
    }
    const quotes = await quotesOf(venue, owner, legsNow);
    const stays = retried ? 0 : now.orders.filter((o) => o.venueClientOrderId === null && inScope(only, o.symbol)).length;
    return {
      ok: true,
      value: { ask: { ...ask, only }, draft, legs: legsNow, quotes, stays, readAt: 'failed' in read ? null : read.readAt },
    };
  }

  function retryLegs(
    failed: CloseLeg,
    now: { positions: readonly VenuePosition[]; orders: readonly VenueOrder[] },
    terms: (p: VenuePosition) => CloseTerms,
  ): FlattenLeg[] {
    const held = now.positions.find((p) => closeIdOf(p) === failed.id);
    const kept = live.current.filter((l) => l.kind === 'cancel' && l.symbol === failed.symbol && l.state === 'kept');
    const still = cancelsGoneAreDone(kept, now.orders)
      .filter((l) => l.state !== 'done')
      .map((l): FlattenLeg => ({ ...l, state: 'waiting', reason: null }));
    if (!held) return still;
    const fresh = terms(held);
    return [
      closeLeg(failed.refused && !fresh.checking ? { ...fresh, clientOrderKey: failed.clientOrderKey, retryRefused: true } : fresh),
      ...still,
    ];
  }

  async function checkReview({ ask, legs: reviewed }: FlattenReview): Promise<ReviewCheck> {
    const now = await readAccount();
    if ('failed' in now) return 'same';
    const byResult = ask.typed?.only === 'winners' || ask.typed?.only === 'losers';
    const wants = ask.typed && !byResult ? scopeOf(ask.typed, now.positions, markets) : { scope: ask.only };
    if (!('scope' in wants)) return 'changed';
    return flattenChanged(reviewed, now, ask.retry ? { retryOf: ask.retry } : { only: wants.scope }) ? 'changed' : 'same';
  }

  const sendReviewed = ({ ask, draft, legs: reviewed }: FlattenReview) =>
    guarded(async () => {
      flatDraft.current = draft;
      if (ask.retry) {
        const { id } = ask.retry;
        if (!reviewed.some((l) => l.id === id)) update(id, { state: 'done', reason: null });
        for (const leg of reviewed) update(leg.id, leg);
      } else {
        onlyMarket.current = ask.only;
        setScoped(ask.only);
        show([...reviewed]);
      }
      for (const leg of reviewed) {
        if (guardStillNeeded(live.current, leg)) update(leg.id, { state: 'kept', reason: t('Flatten kept') });
        else await send(leg);
      }
    });

  const review = useSendReview<FlattenAsk, FlattenReview>({
    scope: owner,
    read: readReview,
    check: checkReview,
    send: sendReviewed,
    noAnswer: t('Flatten no answer'),
    differs: (was, is) => is.ask.typed !== undefined && was.legs.map(({ id }) => id).join() !== is.legs.map(({ id }) => id).join(),
  });

  const retry = (leg: FlattenLeg) =>
    leg.kind === 'close' ? review.open({ only: onlyMarket.current, retry: leg }) : guarded(() => send(leg));

  return { review, legs, verdict, busy, running, scoped, sessionSigns, retry };
}
