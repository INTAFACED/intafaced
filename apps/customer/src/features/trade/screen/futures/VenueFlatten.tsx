import { useOnDesk } from '../summit/on-desk';
import { useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Button } from '@intafaced/ui/lit';
import { displayAmount } from '../../../../shared/money';
import { priceAtTick } from '../../venue/own-step';
import { usePreferences } from '../../../../shared/preferences';
import { stamp } from '../../../../shared/time';
import { draftId, heldReadSeconds, keys, type VenueMarket, type VenueOrder, type VenuePosition } from '../../venue-api';
import { orderPrice, outcomeText, useDeskSigning, useVenueApi, type RunAction } from '../../venue/VenueKit';
import { useSendReview, type ReviewCheck, type ReviewRead } from '../../venue/use-send-review';
import { venueCopy } from '../../venue/venue-copy';
import { SETTLED_STATUSES } from '../../venue/venue-words';
import { futuresVenueCopy } from './venue-copy';
import { WhyKey } from './WhyKey';
import { flattenHowWords } from './flatten-words';
import { FlattenReviewSheet, type CloseQuote, type FlattenAsk, type FlattenReview } from './FlattenReviewSheet';
import {
  cancelsGoneAreDone,
  closeIdOf,
  closeIntent,
  closeLeg,
  exitDoorKeysOf,
  flattenChanged,
  guardStillNeeded,
  laterOf,
  legAnswer,
  planLegs,
  verdictOf,
  type CloseLeg,
  type CloseTerms,
  type FlattenLeg,
  type FlattenVerdict,
} from './flatten-logic';

const FLATTEN_HOLD_MS = 650;
const FLATTEN_QUOTE_MAX_MS = 3_000;

type Unanswered = { readonly owner: string; readonly leg: CloseLeg; readonly clientOrderId: string | null };
const unanswered = new Map<string, Unanswered>();

const orNull = <T,>(answer: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([answer.catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);

function flattenCancelKey(base: string, draft: string, tries: number): string {
  return `${base}:flat${draft}${tries > 1 ? `:${tries}` : ''}`;
}

export interface FlattenHoldHandle {
  start(symbol: string): void;
  stop(): void;
}

export function FlattenHold({
  positions,
  orders,
  markets,
  owner,
  run,
  closeSlippageBps,
  closeWorst,
  cancelsPerAction,
  heldKey,
  venueName,
  onSettled,
  handle,
}: {
  positions: readonly VenuePosition[] | null;
  orders: readonly VenueOrder[];
  markets: readonly VenueMarket[];
  owner: string;
  run: RunAction;
  closeSlippageBps: number | null;
  closeWorst: (position: VenuePosition, tick: string, closeSlippageBps: number | null) => string;
  cancelsPerAction: number | null;
  heldKey: (venueClientOrderId: string) => string | undefined;
  venueName: string;
  onSettled: () => void;
  handle?: Ref<FlattenHoldHandle>;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const compact = useOnDesk();
  const v = venueCopy.useCopy().t;
  const { timeZone } = usePreferences();
  const venue = useVenueApi();
  const signing = useDeskSigning();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const running = useRef(false);
  const [holding, setHolding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [legs, setLegs] = useState<readonly FlattenLeg[]>([]);
  const [verdict, setVerdict] = useState<FlattenVerdict | null>(null);
  const live = useRef<FlattenLeg[]>([]);
  const exitDoorKeys = useRef(new Map<string, string>());
  const flatDraft = useRef('');
  const onlyMarket = useRef<string | null>(null);
  const [scoped, setScoped] = useState<string | null>(null);

  const askedId = (legId: string) => `${owner}:${legId}`.toLowerCase();

  const unread = positions === null;
  const anything = unread || positions.length > 0 || orders.length > 0;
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
      unanswered.delete(askedId(leg.id));
      return update(leg.id, { state, reason, refused });
    }
    const clientOrderId = answer.kind === 'unknown' ? answer.clientOrderId : null;
    const settled = await settledClose(clientOrderId);
    if (settled) unanswered.delete(askedId(leg.id));
    else unanswered.set(askedId(leg.id), { owner, leg, clientOrderId });
    return update(leg.id, {
      state: settled?.status === 'filled' ? 'done' : settled ? 'failed' : 'unknown',
      reason: settled?.status === 'filled' ? null : settled ? t('Flatten not filled', { status: settled.status }) : t('Flatten unknown'),
      refused: false,
    });
  }

  async function settledClose(clientOrderId: string | null): Promise<VenueOrder | null> {
    const back = clientOrderId ? await venue.orderByClientId(owner, clientOrderId).catch(() => null) : null;
    const order = back?.ok ? back.data.value : null;
    return order && SETTLED_STATUSES.includes(order.status) ? order : null;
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
    const [read, exits] = await Promise.all([
      readAccount(),
      venue.protections(owner).catch(() => null),
      ...[...unanswered].map(async ([id, asked]) => {
        if (asked.owner === owner && (await settledClose(asked.clientOrderId))) unanswered.delete(id);
      }),
    ]);
    if (exits?.ok) exitDoorKeys.current = exitDoorKeysOf(exits.data.protections);
    const now = 'failed' in read ? (positions === null ? null : { positions, orders }) : read;
    const retried = ask.retry;
    const heldStill = retried === null || now?.positions.some((p) => closeIdOf(p) === retried.id) === true;
    if (now === null || ('failed' in read && !heldStill)) return { ok: false, why: t('Flatten no answer') };
    const draft = draftId();
    const closeTerms = (position: VenuePosition): CloseTerms => {
      const asked = unanswered.get(askedId(closeIdOf(position)))?.leg;
      if (asked) return { ...asked, checking: true };
      return {
        position,
        clientOrderKey: keys.close(owner, position.symbol, `flat${draft}-${position.side}`),
        worst: worstOf(position),
        retryRefused: false,
        checking: false,
      };
    };
    const legsNow = retried ? retryLegs(retried, now, closeTerms) : planLegs(now.orders, now.positions, closeTerms, ask.only);
    if (retried && legsNow.length === 0) {
      await guarded(async () => update(retried.id, { state: 'done', reason: null }));
      return { ok: true, value: null };
    }
    const quotes = new Map<string, CloseQuote>();
    await Promise.all(
      legsNow.map(async (leg) => {
        if (leg.kind === 'cancel' || leg.checking) return;
        const quote = await orNull(venue.preview(owner, closeIntent(leg), { maxMs: 0 }), FLATTEN_QUOTE_MAX_MS);
        if (quote?.ok) quotes.set(leg.id, { fees: quote.data.value });
        else if (quote && heldReadSeconds(quote) === null && quote.code) quotes.set(leg.id, { refuses: quote.message });
      }),
    );
    const stays = retried
      ? 0
      : now.orders.filter((o) => o.venueClientOrderId === null && (ask.only === null || o.symbol === ask.only)).length;
    return { ok: true, value: { ask, draft, legs: legsNow, quotes, stays, readAt: 'failed' in read ? null : read.readAt } };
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
    return flattenChanged(reviewed, now, ask.retry ? { retryOf: ask.retry } : { only: ask.only }) ? 'changed' : 'same';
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
  });

  const retry = (leg: FlattenLeg) =>
    leg.kind === 'close' ? review.open({ only: onlyMarket.current, retry: leg }) : guarded(() => send(leg));

  const beginHold = (only: string | null) => {
    if (running.current || timer.current || positions === null || review.shown || review.stage !== 'idle') return;
    if (only === null ? !anything : !positions.some((p) => p.symbol === only) && !orders.some((o) => o.symbol === only)) return;
    setHolding(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      setHolding(false);
      void review.open({ only, retry: null });
    }, FLATTEN_HOLD_MS);
  };
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  };
  const pct = closeSlippageBps === null ? null : String(closeSlippageBps / 100);
  useImperativeHandle(handle, () => ({
    start(symbol: string) {
      if (symbol) beginHold(symbol);
    },
    stop,
  }));
  if (!anything && legs.length === 0 && !review.shown) return null;
  const how = (
    <>
      {compact && pct === null && positions !== null && positions.length > 0 ? (
        <>
          {orders.length > 0
            ? t('Flatten scope', {
                orders: t('Flatten open orders', { count: orders.length }),
                positions: t('Flatten positions', { count: positions.length }),
              })
            : t('Flatten scope positions', { positions: t('Flatten positions', { count: positions.length }) })}{' '}
          {t('Flatten limit unknown')} {t('Flatten review nothing new')}
        </>
      ) : (
        flattenHowWords({ t }, orders.length, positions?.length ?? 0, pct)
      )}
      {anything ? ` ${sessionSigns ? t('Flatten session signs') : t('Flatten wallet signs')}` : null}
    </>
  );
  const holdKey = (
    <Button
      tone="secondary"
      size={compact ? 'sm' : undefined}
      className="xd-hold"
      data-holding={holding || undefined}
      aria-disabled={busy || !anything || unread || undefined}
      aria-describedby="venue-flatten-how"
      onPointerDown={() => beginHold(null)}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          beginHold(null);
        }
      }}
      onKeyUp={stop}
    >
      {busy ? t('Flattening') : t('Flatten')}
    </Button>
  );
  return (
    <div className={compact ? 'ac-flatten' : 'xd-flatten'} data-testid="venue-flatten">
      {compact ? (
        <div className="ac-flatten-line">
          {holdKey}
          {unread || !anything ? null : <WhyKey label={t('What flatten does')}>{how}</WhyKey>}
        </div>
      ) : (
        holdKey
      )}
      {compact && !unread && anything ? <p className="ac-note">{t('Hold to review')}</p> : null}
      {review.shown ? (
        <FlattenReviewSheet review={review} shown={review.shown} markets={markets} sessionSigns={sessionSigns} venueName={venueName} />
      ) : null}
      {review.stage === 'reading' ? (
        <p className="lt-quiet" role="status" data-testid="venue-flatten-reading">
          {t('Flatten reading')}
        </p>
      ) : null}
      {review.problem && !review.shown ? (
        <p className="lt-callout lt-callout-bad" role="alert" data-testid="venue-flatten-problem">
          {review.problem}
        </p>
      ) : null}
      {verdict && verdict.kind !== 'running' ? (
        <p role="status" data-testid="venue-flatten-verdict" data-verdict={verdict.kind}>
          {verdict.kind === 'clear' ? (
            <>
              {scoped === null ? t('All clear', { venue: venueName }) : t('All clear on', { venue: venueName, symbol: scoped })}{' '}
              <time dateTime={verdict.readAt}>{stamp(verdict.readAt, timeZone)}</time>
            </>
          ) : verdict.readFailed ? (
            t('Not all clear read failed', { venue: venueName, detail: verdict.readFailed })
          ) : (
            <>
              {t('Not all clear', {
                markets: verdict.open
                  .map((symbol) => {
                    const why = legs.find((l) => l.symbol === symbol && l.state !== 'done' && l.reason)?.reason;
                    return why ? t('Still open why', { symbol, reason: why }) : symbol;
                  })
                  .join('; '),
                venue: venueName,
              })}{' '}
              {verdict.readAt ? <time dateTime={verdict.readAt}>{stamp(verdict.readAt, timeZone)}</time> : null}
            </>
          )}
        </p>
      ) : null}
      <span id="venue-flatten-how" className={!compact ? 'xd-risk-note' : unread || !anything ? 'ac-note' : 'lit-sr'}>
        {unread ? t('Flatten unread') : how}
      </span>
      {legs.length > 0 ? (
        <ol className="xd-risk-note" data-testid="venue-flatten-legs" aria-label={t('Flatten legs')}>
          {legs.map((leg) => (
            <li key={leg.id} data-leg={leg.kind} data-symbol={leg.symbol} data-state={leg.state}>
              {leg.kind === 'cancel'
                ? t('Flatten cancel line', {
                    symbol: leg.symbol,
                    side: leg.order.side,
                    amount: displayAmount(leg.order.remaining),
                    price: displayAmount(orderPrice(leg.order)),
                  })
                : pct === null
                  ? t('Flatten close without limit', {
                      symbol: leg.symbol,
                      side: leg.position.side,
                      size: displayAmount(leg.position.size),
                    })
                  : t('Flatten close line', {
                      symbol: leg.symbol,
                      side: leg.position.side,
                      size: displayAmount(leg.position.size),
                      worst: displayAmount(leg.worst),
                      pct,
                      mark: priceAtTick(leg.position.markPrice, markets.find((m) => m.symbol === leg.symbol)?.tickSize),
                    })}{' '}
              <span data-testid="venue-flatten-leg-state">{t(`Flatten state ${leg.state}`)}</span>
              {leg.reason ? <span data-testid="venue-flatten-leg-reason">{t('Flatten reason', { reason: leg.reason })}</span> : null}
              {leg.state === 'failed' && !busy ? (
                <Button tone="secondary" size="sm" onClick={() => void retry(leg)}>
                  {t('Flatten retry', { symbol: leg.symbol })}
                </Button>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}
