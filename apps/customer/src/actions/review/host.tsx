import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Guard } from '@intafaced/contracts/actions/guard';
import type { MoneyActionId } from '@intafaced/contracts/actions/registry';
import type { ReviewedOrder, VenueReviewReady } from '@intafaced/contracts/trade-venue-review-procedures';
import type { ActionResult } from '../../features/trade';
import type { ApiResult } from '../../shared/api';
import { useLeave } from '../../shared/leave';
import { useAfterPaint, useEventListener, useInterval, useTimeout } from '../../shared/outside';

const CONFIRMED: unique symbol = Symbol('a person confirmed this in the review');

export interface Confirmed {
  readonly [CONFIRMED]: true;
  readonly id: MoneyActionId;
  readonly key: string;
  readonly order: ReviewedOrder;
  readonly guard: Guard;
  readonly acceptedRiskTier: number | null;
}

export type Send = (confirmed: Confirmed) => Promise<ActionResult>;
export type Refusal = Extract<ApiResult<never>, { ok: false }>;

export interface ReviewAsk {
  readonly id: MoneyActionId;
  readonly quote: (closed: AbortSignal) => Promise<ApiResult<VenueReviewReady>>;
  readonly send: Send;
  readonly refused: (refusal: Refusal) => void;
  readonly answered: (answer: ActionResult, order: ReviewedOrder) => void;
}

interface Shown {
  readonly ask: ReviewAsk;
  readonly closed: AbortController;
  readonly ready: VenueReviewReady | null;
  readonly refusal: Refusal | null;
  readonly changed: { readonly why: string | null; readonly nth: number } | null;
  readonly sending: boolean;
  readonly answer: ActionResult | null;
}

export interface Steps {
  readonly waits: boolean;
  readonly acceptedRiskTier: number | null;
}

const CHANGED_SETTLE_MS = 700;
const UNSETTLED_READ_MS = 5_000;
const REVIEW_AGAIN: ReadonlySet<string> = new Set([
  'trade.venue_review_stale',
  'trade.venue_target_changed',
  'trade.venue_fee_above_review',
  'trade.venue_risk_tier_unconfirmed',
]);

const asksForAnotherReview = (answer: ActionResult): string | null =>
  answer.kind === 'refused' && REVIEW_AGAIN.has(answer.code ?? '') ? answer.message : null;
export const leavesTheDraft = (answer: ActionResult | null) =>
  answer === null || answer.kind === 'rejected' || answer.kind === 'wallet_failed';
const factsOf = ({ guard, order, pending }: VenueReviewReady) => JSON.stringify([guard.target, order.amount, pending]);

function nextRead({ ready, refusal, sending, answer }: Shown): number | null {
  if (sending) return null;
  if (answer?.kind === 'unknown') {
    const settled = refusal ? refusal.code === 'trade.venue_target_gone' : ready !== null && ready.pending === null;
    return settled ? null : UNSETTLED_READ_MS;
  }
  if (!leavesTheDraft(answer) || !ready) return null;
  return ready.pending?.blocks ? UNSETTLED_READ_MS : ready.guard.maxAgeMs / 2;
}

function useEnterHeld() {
  const down = useRef(false);
  const sinceOpen = useRef(false);
  const released = () => {
    down.current = false;
    sinceOpen.current = false;
  };
  useEventListener<KeyboardEvent>(document, 'keydown', (e) => e.key === 'Enter' && (down.current = true), true);
  useEventListener<KeyboardEvent>(document, 'keyup', (e) => ['Enter', 'Meta', 'Control'].includes(e.key) && released(), true);
  useEventListener(window, 'blur', released);
  return useMemo(() => ({ sinceOpen, opens: () => (sinceOpen.current = down.current) }), []);
}

function useOneReview() {
  const [shown, setShown] = useState<Shown | null>(null);
  const now = useRef<Shown | null>(null);
  const turn = useRef(0);
  const enter = useEnterHeld();
  const [painted, setPainted] = useState<{ ready: VenueReviewReady; at: number } | null>(null);
  const [settled, setSettled] = useState<VenueReviewReady | null>(null);
  const [aged, setAged] = useState<VenueReviewReady | null>(null);

  const put = useCallback((next: Shown | null) => {
    now.current = next;
    setShown(next);
  }, []);

  const read = useCallback(
    async (ask: ReviewAsk, why: string | null = null) => {
      const asked = now.current;
      if (asked?.ask !== ask) return;
      const mine = ++turn.current;
      const heard = await ask.quote(asked.closed.signal);
      const at = now.current;
      if (turn.current !== mine || at?.ask !== ask || at.sending) return;
      if (heard.ok) {
        const moved = at.ready !== null && factsOf(at.ready) !== factsOf(heard.data);
        const changed = why !== null || (moved && at.answer === null) ? { why, nth: mine } : at.changed;
        return put({ ...at, ready: heard.data, refusal: null, changed });
      }
      if (at.ready !== null || at.refusal !== null || at.answer !== null || why !== null)
        return put({ ...at, ready: null, refusal: heard });
      put(null);
      ask.refused(heard);
    },
    [put],
  );

  const open = useCallback(
    (ask: ReviewAsk) => {
      enter.opens();
      now.current?.closed.abort();
      put({ ask, closed: new AbortController(), ready: null, refusal: null, changed: null, sending: false, answer: null });
      void read(ask);
    },
    [enter, put, read],
  );
  const close = useCallback(
    (ask: ReviewAsk) => {
      if (now.current?.ask !== ask) return;
      now.current.closed.abort();
      put(null);
    },
    [put],
  );
  const again = useCallback((ask: ReviewAsk) => void read(ask), [read]);

  useAfterPaint(shown?.ready ?? null, (ready) => setPainted({ ready, at: performance.now() }));
  useTimeout(() => setSettled(shown?.ready ?? null), shown?.ready && shown.changed ? CHANGED_SETTLE_MS : null, shown?.ready);
  useTimeout(() => setAged(shown?.ready ?? null), shown?.ready?.guard.maxAgeMs ?? null, shown?.ready);
  useInterval(() => shown && void read(shown.ask), shown && nextRead(shown));

  const asks = shown?.ready != null && !shown.sending && leavesTheDraft(shown.answer);
  const outdated = asks && aged === shown.ready;
  const armed =
    asks &&
    !outdated &&
    painted?.ready === shown.ready &&
    (shown.changed === null || settled === shown.ready) &&
    !shown.ready?.pending?.blocks;

  const confirm = async (press: Event, { waits, acceptedRiskTier }: Steps) => {
    const at = now.current;
    if (!armed || waits || at !== shown || !at?.ready || !painted) return;
    if (!press.isTrusted || press.timeStamp < painted.at) return;
    if (press instanceof KeyboardEvent && (press.repeat || enter.sinceOpen.current)) return;
    if (press instanceof MouseEvent && press.detail > 1) return;
    const { ask, ready } = at;
    const { order, guard } = ready;
    put({ ...at, sending: true, answer: null, changed: null });
    const answer = await ask
      .send({ [CONFIRMED]: true, id: ask.id, key: order.clientOrderKey, order, guard, acceptedRiskTier })
      .catch((): ActionResult => ({ kind: 'unknown', clientOrderId: null, nonce: null }));
    const why = now.current?.ask === ask ? asksForAnotherReview(answer) : null;
    if (why === null) ask.answered(answer, order);
    if (now.current?.ask !== ask) return;
    put({ ...at, sending: false, changed: null, answer: why === null ? answer : null, ready: why === null ? ready : null });
    if (why !== null || answer.kind === 'unknown') await read(ask, why);
  };

  return { shown, armed, outdated, open, close, again, confirm };
}

const ReviewContext = createContext<ReturnType<typeof useOneReview> | null>(null);

export function ReviewHost({ children }: { children: ReactNode }) {
  return <ReviewContext.Provider value={useOneReview()}>{children}</ReviewContext.Provider>;
}

export function useReview() {
  const host = useContext(ReviewContext);
  if (!host) throw new Error('no ReviewHost above this: the app mounts one in Shell.tsx');
  const { open, close, again, confirm } = host;
  const mine = useRef<ReviewAsk | null>(null);
  const shown = host.shown !== null && host.shown.ask === mine.current ? host.shown : null;
  const closeMine = () => {
    if (mine.current) close(mine.current);
  };
  useLeave(closeMine);
  return {
    shown,
    armed: shown !== null && host.armed,
    outdated: shown !== null && host.outdated,
    confirm,
    open: (ask: ReviewAsk) => {
      mine.current = ask;
      open(ask);
    },
    close: closeMine,
    again: () => {
      if (mine.current) again(mine.current);
    },
  };
}
export type Review = ReturnType<typeof useReview>;
