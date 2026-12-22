import { useRef, useState } from 'react';
import { displayAmount } from '../../../../shared/money';
import {
  canonicalDecimal,
  draftId,
  keys,
  type MaybeKnown,
  type OrderIntent,
  type VenueMarket,
  type VenueOrder,
  type VenuePreview,
} from '../../venue-api';
import { Button } from '@intafaced/ui/lit';
import { heldKeys, SESSION_NEEDED, useVenueApi, type ActionResult, type RunAction } from '../../venue/VenueKit';
import { SessionStartHere } from '../../venue/VenueSession';
import { useSendReview, type ReviewCheck } from '../../venue/use-send-review';
import { OWNER_VALUE_UNSET, ownerValue, protectionCheck, samePrice, useChartOwnerCounts } from '../../../charts';
import { cancelThenPlace, type CancelThenPlace } from './cancel-then-place';
import { cancelledThenPlaced, heldBy, moneyWords } from './order-change-words';
import { useOnDesk } from '../summit/on-desk';
import { venueCopy } from '../../venue/venue-copy';
import { ReplaceFacts, sameButPriced, type Replaced } from './ReplaceFacts';
import { SendReviewSheet } from './SendReviewSheet';
import { chartOrdersCopy } from './venue-chart-orders-copy';
import { spotVenueCopy } from './venue-copy';

type T = ReturnType<typeof chartOrdersCopy.useCopy>['t'];
export type ChartNote = { tone: 'good' | 'bad'; text: string; code?: string };

export const NOTE_CLASS = { good: 'lt-note lt-note-good', bad: 'lt-note lt-note-bad' } as const;
export const NO_ANSWER: ActionResult = { kind: 'unknown', clientOrderId: null, nonce: null };
export const DRAG_MIN_PX = 4;

export const isResting = (status: VenueOrder['status']) => status === 'open' || status === 'partially_filled';
export const isLineOrder = (order: VenueOrder, symbol: string) =>
  order.symbol === symbol && order.type === 'limit' && isResting(order.status) && !!order.venueClientOrderId && !order.trigger;

export const samePreview = (was: VenuePreview, now: VenuePreview) =>
  was.lock.asset === now.lock.asset &&
  samePrice(was.lock.amount, now.lock.amount) &&
  JSON.stringify([was.venueFee, was.builderFee]) === JSON.stringify([now.venueFee, now.builderFee]);
const sameResting = (was: VenueOrder, now: VenueOrder) => samePrice(was.price, now.price) && samePrice(was.remaining, now.remaining);

export function chartOrderRefusal(market: VenueMarket, venueName: string, t: T): string | null {
  const at = { symbol: market.symbol, venue: venueName };
  if (market.status === 'halted') return t('Off halted', at);
  if (market.status === 'cancel_only') return t('Off cancel only', at);
  if (market.status === 'delisted') return t('Off delisted', at);
  if (market.listing?.routing === 'stop') return t('Off routing stopped', at);
  if (market.listing?.routing === 'close_only') return t('Off close only', at);
  if (market.listing?.delisted) return t('Off delisted here', at);
  return null;
}

export const feeSaid = (t: T, v: MaybeKnown<{ amount: string; asset: string }>) => (v.known ? moneyWords(v.value) : t('Not published'));

export function notPlaced(t: T, answer: ActionResult): ChartNote | null {
  switch (answer.kind) {
    case 'rejected':
      return { tone: 'bad', text: t('Wallet rejected') };
    case 'waiting':
      return { tone: 'bad', text: t('Wallet waiting') };
    case 'wallet_failed':
      return { tone: 'bad', text: t('Wallet failed', { message: answer.message }) };
    case 'unknown':
      return { tone: 'bad', text: t('Lost') };
    case 'refused':
      return { tone: 'bad', text: t('Door refused', { detail: answer.message }), ...(answer.code ? { code: answer.code } : {}) };
    case 'outcome':
      return answer.outcome.accepted
        ? null
        : { tone: 'bad', text: t('Refused', { detail: answer.outcome.refusal.detail }), code: answer.outcome.refusal.code };
  }
}

interface ChartWork {
  readonly busy: boolean;
  readonly note: ChartNote | null;
  readonly setNote: (note: ChartNote | null) => void;
  readonly work: (fn: () => Promise<void>) => Promise<void>;
  readonly sending: (fn: () => Promise<void>) => Promise<void>;
  readonly previewed: (intent: OrderIntent) => Promise<VenuePreview | null>;
}

export function useChartWork(owner: string | null): ChartWork {
  const { t } = chartOrdersCopy.useCopy();
  const venue = useVenueApi();
  const [note, setNote] = useState<ChartNote | null>(null);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const sending = async (fn: () => Promise<void>) => {
    working.current = true;
    setBusy(true);
    try {
      await fn();
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  const work = async (fn: () => Promise<void>) => {
    if (!working.current) await sending(fn);
  };
  const previewed = async (intent: OrderIntent): Promise<VenuePreview | null> => {
    const answer = owner ? await venue.preview(owner, intent) : null;
    if (answer?.ok) return answer.data.value;
    if (answer) setNote({ tone: 'bad', text: t('Not checked', { detail: answer.message }), code: answer.code });
    return null;
  };
  return { busy, note, setNote, work, sending, previewed };
}

interface MoveAsk {
  readonly order: VenueOrder;
  readonly price: string;
}
interface MoveFacts extends MoveAsk {
  readonly intent: OrderIntent;
  readonly preview: VenuePreview;
  readonly actionKey: string;
}
interface FarMove extends MoveAsk {
  readonly distance: string;
  readonly limit: string;
}
interface Stopped {
  readonly facts: MoveFacts;
  readonly session: boolean;
}

interface MoveDoor {
  readonly market: VenueMarket;
  readonly owner: string | null;
  readonly off: string | null;
  readonly run: RunAction;
  readonly splits: (order: VenueOrder) => boolean;
  readonly postOnly: boolean;
  readonly onChanged: () => void;
}

export function useOrderMove({ market, owner, off, run, splits, postOnly, onChanged }: MoveDoor, chart: ChartWork) {
  const { t } = chartOrdersCopy.useCopy();
  const { t: changeWords } = spotVenueCopy.useCopy();
  const venue = useVenueApi();
  const protectionRead = ownerValue(useChartOwnerCounts(), 'orderProtectionBps');
  const { busy, setNote, work, sending, previewed } = chart;
  const [far, setFar] = useState<FarMove | null>(null);
  const [asked, setAsked] = useState<MoveAsk | null>(null);
  const [stopped, setStopped] = useState<Stopped | null>(null);
  const draft = useRef<{ key: string; id: string } | null>(null);
  const locked = off !== null || owner === null;

  const restingNow = async (id: string | null | undefined): Promise<{ order: VenueOrder } | { why: string }> => {
    const read = owner ? await venue.openOrders(owner) : null;
    if (!read?.ok) return { why: t('Move unread') };
    const order = read.data.value.find((o) => o.venueClientOrderId === id && isLineOrder(o, market.symbol));
    return order ? { order } : { why: t('Move gone') };
  };

  const replacementOf = (order: VenueOrder, to: string): { intent: OrderIntent; actionKey: string } => {
    const key = `${order.venueClientOrderId}:${canonicalDecimal(to)}:${canonicalDecimal(order.remaining)}`;
    if (draft.current?.key !== key) draft.current = { key, id: draftId() };
    const { id } = draft.current;
    const intent: OrderIntent = {
      kind: 'place_order',
      symbol: order.symbol,
      side: order.side,
      type: 'limit',
      amount: order.remaining,
      price: to,
      timeInForce: order.timeInForce,
      reduceOnly: order.reduceOnly,
      clientOrderKey: keys.replacement(owner ?? '', order.symbol, id),
      builderFee: null,
    };
    return { intent, actionKey: keys.replace(owner ?? '', id) };
  };

  const check = async (was: MoveFacts): Promise<ReviewCheck> => {
    if (locked) return { why: off ?? t('No wallet') };
    const [now, preview] = await Promise.all([restingNow(was.order.venueClientOrderId), previewed(was.intent)]);
    if ('why' in now) return now;
    return preview && samePreview(was.preview, preview) && sameResting(was.order, now.order) ? 'same' : 'changed';
  };

  const moving = useSendReview<MoveAsk, MoveFacts>({
    scope: `chart-move:${owner}:${market.symbol}`,
    read: async ({ order: dragged, price: to }) => {
      const now = await restingNow(dragged.venueClientOrderId);
      if ('why' in now) {
        setNote({ tone: 'bad', text: now.why });
        return { ok: true, value: null };
      }
      const { intent, actionKey } = replacementOf(now.order, to);
      const preview = await previewed(intent);
      return { ok: true, value: preview && { order: now.order, price: to, intent, actionKey, preview } };
    },
    check,
    send: (facts) => sending(() => send(facts)),
    noAnswer: t('Check unanswered'),
  });

  const review = async (ask: MoveAsk) => {
    setAsked(ask);
    await moving.open(ask);
  };

  const move = (order: VenueOrder, to: string | null) =>
    void work(async () => {
      setNote(null);
      setStopped(null);
      if (locked || !to || samePrice(to, order.price)) return;
      const tape = await venue.trades(market.symbol, 1);
      const last = tape.ok ? (tape.data.value[0]?.price ?? null) : null;
      const found = protectionCheck(to, last, protectionRead.ok ? protectionRead.value : null);
      if (found.kind === 'unset')
        return !protectionRead.ok && protectionRead.why === 'unset'
          ? setNote({ tone: 'bad', text: t('Protection unset'), code: OWNER_VALUE_UNSET })
          : setNote({ tone: 'bad', text: t('Protection unread') });
      if (found.kind === 'no-reference') return setNote({ tone: 'bad', text: t('Protection no last') });
      if (found.kind === 'beyond') return setFar({ order, price: to, distance: found.distance, limit: found.limit });
      await review({ order, price: to });
    });

  const said = (facts: MoveFacts, note: ChartNote | null, retries: boolean) => {
    setNote(note);
    const session = note?.code === SESSION_NEEDED;
    setStopped(session || retries ? { facts, session } : null);
  };

  const send = async (facts: MoveFacts) => {
    if (!facts.order.venueClientOrderId) return;
    setStopped(null);
    await (splits(facts.order) ? inTwoSteps(facts) : inOneStep(facts));
  };

  const lockOf = ({ preview }: MoveFacts) => moneyWords(preview.lock);

  const inOneStep = async (facts: MoveFacts) => {
    const { order: old, price: to, intent, actionKey } = facts;
    const answer = await run(
      { kind: 'replace_order', symbol: old.symbol, venueClientOrderId: old.venueClientOrderId!, order: intent },
      { actionKey },
    ).catch(() => NO_ANSWER);
    onChanged();
    if (answer.kind === 'unknown') return setNote({ tone: 'bad', text: t('Move unknown') });
    if (answer.kind === 'outcome') draft.current = null;
    const bad = notPlaced(t, answer);
    if (bad) return said(facts, bad, false);
    if (answer.kind !== 'outcome' || !answer.outcome.accepted) return;
    const [cancelled, placed] = answer.outcome.legs ?? [];
    if (!cancelled?.accepted)
      return setNote({ tone: 'bad', text: t('Move nothing changed', { detail: cancelled ? cancelled.refusal.detail : '' }) });
    if (!placed?.accepted) return setNote({ tone: 'bad', text: t('Move cancelled only', { detail: placed ? placed.refusal.detail : '' }) });
    const order = placed.order;
    setNote({
      tone: 'good',
      text: t('Moved', {
        price: displayAmount(order?.price ?? to),
        lock: heldBy(order, lockOf(facts)),
      }),
    });
  };

  const inTwoSteps = async (facts: MoveFacts) => {
    const { order, price, intent, actionKey } = facts;
    const result = await cancelThenPlace({
      ask: (step, opts) => run(step, opts).catch(() => NO_ANSWER),
      order,
      replacement: intent,
      key: actionKey,
      readBack: async (id) => {
        const back = owner ? await venue.orderByClientId(owner, id) : null;
        return back?.ok ? back.data.value : undefined;
      },
    }).catch((): CancelThenPlace => ({ kind: 'unsure' }));
    onChanged();
    const answer = result.kind === 'placed' ? result.answer : null;
    if (answer?.kind === 'outcome') draft.current = null;
    const placedId = answer?.kind === 'outcome' && answer.outcome.accepted ? answer.outcome.order?.venueClientOrderId : null;
    if (owner && placedId) heldKeys(owner).set(placedId, intent.clientOrderKey);
    const waits = result.kind === 'unsure' || answer?.kind === 'unknown';
    said(facts, cancelledThenPlaced(changeWords, result, { price, lock: lockOf(facts) }), waits);
  };

  const again = () => {
    if (!stopped) return;
    const { facts, session } = stopped;
    void work(async () => {
      if (session && (await check(facts)) !== 'same') {
        setStopped(null);
        return review(facts);
      }
      await send(facts);
    });
  };

  const reviewFar = () => {
    if (!far) return;
    setFar(null);
    void work(() => review(far));
  };

  const underway = far ?? (moving.stage !== 'idle' || moving.shown || moving.leaving ? asked : null);
  return {
    move,
    underway,
    sending: moving.stage === 'sending',
    problem: moving.problem,
    shown: moving.shown !== null,
    answers: (
      <>
        {far ? (
          <div className="lt-callout" role="alertdialog" aria-label={t('Protection title')} data-testid="chart-protection">
            <p>{t('Protection ask', { price: displayAmount(far.price), distance: far.distance, limit: far.limit })}</p>
            <Button tone="primary" size="sm" disabled={busy || locked} onClick={reviewFar}>
              {t('Protection continue')}
            </Button>
            <Button tone="secondary" size="sm" onClick={() => setFar(null)} disabled={busy}>
              {t('Cancel')}
            </Button>
          </div>
        ) : null}
        {moving.shown ? (
          <MoveReview review={moving} facts={moving.shown} market={market} split={splits(moving.shown.order)} postOnly={postOnly} />
        ) : null}
        {stopped && !stopped.session ? (
          <Button tone="secondary" size="sm" onClick={again} disabled={busy || locked} data-testid="chart-move-again">
            {t('Move again')}
          </Button>
        ) : null}
        <SessionStartHere code={stopped?.session ? SESSION_NEEDED : undefined} onLive={again} />
      </>
    ),
  };
}

const replacedBy = ({ order, price, intent, preview }: MoveFacts): Replaced => ({
  side: order.side,
  from: { price: order.price, amount: order.remaining },
  to: { price, amount: intent.amount },
  preview,
});

function MoveReview({
  review,
  facts,
  market,
  split,
  postOnly,
}: {
  review: ReturnType<typeof useSendReview<MoveAsk, MoveFacts>>;
  facts: MoveFacts;
  market: VenueMarket;
  split: boolean;
  postOnly: boolean;
}) {
  const { t } = chartOrdersCopy.useCopy();
  const change = spotVenueCopy.useCopy().t;
  const v = venueCopy.useCopy().t;
  const onDesk = useOnDesk();
  const { order, price, intent, preview } = facts;
  const becomesPostOnly = !split && postOnly && intent.timeInForce === 'GTC';
  const now = replacedBy(facts);
  const was = review.was && replacedBy(review.was);
  return (
    <SendReviewSheet
      review={review}
      testId="chart-move-review"
      title={t('Review move')}
      confirmLabel={onDesk ? change(order.side === 'buy' ? 'Replace buy key' : 'Replace sell key') : t('Confirm')}
      changedSays={onDesk && was && sameButPriced(was, now) ? v('Price changed') : undefined}
      asOf={null}
      note={t('Review before send')}
    >
      {onDesk ? (
        <ReplaceFacts
          now={now}
          was={was}
          gap={split ? change('Replace gap') : t('Move note')}
          unit={{ base: market.baseAsset, quote: market.quoteAsset }}
          lockTestId="chart-move-lock"
        />
      ) : (
        <>
          <p>
            {t(becomesPostOnly ? 'Move line post only' : 'Move line', {
              side: t(order.side === 'buy' ? 'Buy' : 'Sell'),
              amount: displayAmount(order.remaining),
              asset: market.baseAsset,
              from: displayAmount(order.price),
              to: displayAmount(price),
            })}
          </p>
          <p>{t(split ? 'Move note split' : 'Move note')}</p>
        </>
      )}
      {becomesPostOnly ? <p data-testid="chart-move-post-only">{t('Move post only')}</p> : null}
      {split && order.reduceOnly ? <p data-testid="chart-move-reduce-only">{t('Move reduce only')}</p> : null}
      {split && preview.role === 'taker' ? (
        <p className="lt-callout lt-callout-bad" role="alert" data-testid="chart-move-trades">
          {t('Move trades now')}
        </p>
      ) : null}
      {onDesk ? null : (
        <p data-testid="chart-move-lock" data-lock={preview.lock.amount}>
          {t('Move lock', { lock: moneyWords(preview.lock) })}
          {split ? ` ${t('Move fees', { venueFee: feeSaid(t, preview.venueFee), builderFee: feeSaid(t, preview.builderFee) })}` : ''}
        </p>
      )}
    </SendReviewSheet>
  );
}
