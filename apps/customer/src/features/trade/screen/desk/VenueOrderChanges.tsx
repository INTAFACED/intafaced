import { useContext, useRef, useState } from 'react';
import { num } from '../../../../data';
import { displayAmount, parseAmount } from '../../../../shared/money';
import { amountAtStep } from '../../venue/own-step';
import { useWhenSet } from '../../../../shared/outside';
import {
  draftId,
  keys,
  type OrderIntent,
  type VenueLegOutcome,
  type VenueMarket,
  type VenueOrder,
  type VenuePreview,
  type VenueUp,
} from '../../venue-api';
import { heldKeys, UnsentNote, useVenueApi, type ActionResult, type RunAction } from '../../venue/VenueKit';
import { SessionFirst, SessionStartHere, useSessionFirst, useSessionWanted } from '../../venue/VenueSession';
import { TypedLine, useKeyboardStart } from '../../venue/keyboard-start';
import { confirmKey, useSendReview, type ReviewCheck } from '../../venue/use-send-review';
import { venueCopy } from '../../venue/venue-copy';
import { entryKindOf } from '../../venue/waiting-entry';
import { Button, Field } from '@intafaced/ui/lit';
import { DecimalInput, Sheet } from '@intafaced/ui/lit/templates';
import { placesOf } from './text';
import { cancelBatches } from '../../risk/risk-model';
import { LostStops } from '../futures/LostStops';
import { leavingNow, losesTheSame, type Leaving } from '../futures/order-drop';
import { TriggerEdit } from '../futures/TriggerEdit';
import { canonical } from '../futures/venue-protect-logic';
import { cancelThenPlace, type CancelThenPlace } from './cancel-then-place';
import { spotVenueCopy } from './venue-copy';
import { PracticeMark } from '../../../../shared/PracticeMark';
import { deskName, namesIn } from '../../venue/desk-name';

type Note = { tone: 'good' | 'bad'; text: string; code?: string } | null;

const NOTE_CLASS = { good: 'lt-note lt-note-good', bad: 'lt-note lt-note-bad' } as const;

export function useAsk(run: RunAction): [RunAction, boolean] {
  const [signing, setSigning] = useState(false);
  const ask: RunAction = async (...args) => {
    setSigning(true);
    try {
      return await run(...args);
    } finally {
      setSigning(false);
    }
  };
  return [ask, signing];
}

type T = ReturnType<typeof spotVenueCopy.useCopy>['t'];

const isLive = (o: VenueOrder) => o.status === 'open' || o.status === 'partially_filled';
const cmp = (a: string, b: string) => {
  const x = parseAmount(a);
  const y = parseAmount(b);
  return x < y ? -1 : x > y ? 1 : 0;
};

function notDone(t: T, answer: ActionResult): Note {
  switch (answer.kind) {
    case 'rejected':
      return { tone: 'bad', text: t('Change wallet rejected') };
    case 'waiting':
      return { tone: 'bad', text: t('Change waiting') };
    case 'wallet_failed':
      return { tone: 'bad', text: t('Change wallet failed', { message: answer.message }) };
    case 'unknown':
      return { tone: 'bad', text: t('Change unknown') };
    case 'refused':
      return { tone: 'bad', text: t('Change refused', { detail: answer.message }), ...(answer.code ? { code: answer.code } : {}) };
    case 'outcome':
      return answer.outcome.accepted
        ? null
        : { tone: 'bad', text: t('Change refused', { detail: namesIn(answer.outcome.refusal.detail) }), code: answer.outcome.refusal.code };
  }
}

function replaced(t: T, answer: ActionResult, newId: string): Note {
  const first = notDone(t, answer);
  if (first || answer.kind !== 'outcome' || !answer.outcome.accepted) return first;
  const [cancel, placed] = answer.outcome.legs ?? [];
  if (!cancel?.accepted) return { tone: 'bad', text: t('Replace nothing changed', { detail: cancel ? cancel.refusal.detail : '' }) };
  if (!placed?.accepted) return { tone: 'bad', text: t('Replace refused after cancel', { detail: placed ? placed.refusal.detail : '' }) };
  const order = placed.order;
  return {
    tone: 'good',
    text: t('Replace done', {
      id: order?.venueClientOrderId ?? newId,
      price: displayAmount(order?.price ?? ''),
      lock: `${displayAmount(order?.locked ?? '')} ${order?.lockedAsset ?? ''}`,
    }),
  };
}

function cancelledThenPlaced(t: T, result: CancelThenPlace, reviewed: { id: string; price: string; lock: string }): Note {
  switch (result.kind) {
    case 'not_cancelled': {
      const bad = notDone(t, result.answer);
      return result.detail !== null || !bad ? { tone: 'bad', text: t('Replace nothing changed', { detail: result.detail ?? '' }) } : bad;
    }
    case 'gone':
      return { tone: 'bad', text: t('Replace gone') };
    case 'filled':
      return { tone: 'bad', text: t('Replace filled', { filled: displayAmount(result.filled) }) };
    case 'unsure':
      return { tone: 'bad', text: t('Replace cancel unsure') };
    case 'placed': {
      const answer = result.answer;
      if (answer.kind === 'unknown') return { tone: 'bad', text: t('Replace placed unknown') };
      const bad = notDone(t, answer);
      if (bad) {
        const detail =
          answer.kind === 'refused'
            ? answer.message
            : answer.kind === 'outcome' && !answer.outcome.accepted
              ? namesIn(answer.outcome.refusal.detail)
              : bad.text;
        return { ...bad, text: t('Replace refused after cancel', { detail }) };
      }
      const order = answer.kind === 'outcome' && answer.outcome.accepted ? answer.outcome.order : null;
      return {
        tone: 'good',
        text: t('Replace done', {
          id: order?.venueClientOrderId ?? reviewed.id,
          price: displayAmount(order?.price ?? reviewed.price),
          lock: order ? `${displayAmount(order.locked)} ${order.lockedAsset}` : reviewed.lock,
        }),
      };
    }
  }
}

type EditProps = {
  order: VenueOrder;
  market: VenueMarket | null;
  status: VenueUp;
  owner: string;
  run: RunAction;
  onDone: () => void;
  onClose: () => void;
};

export function VenueEditOrder(props: EditProps) {
  const { order } = props;
  if (entryKindOf(order)) return null;
  return order.trigger ? <TriggerEdit {...props} order={{ ...order, trigger: order.trigger }} /> : <LimitEdit {...props} />;
}

interface EditAsk {
  readonly amount: string;
  readonly price: string;
  readonly amends: boolean;
  readonly draft: string;
}
interface Replacement {
  readonly intent: OrderIntent;
  readonly key: string;
  readonly preview: VenuePreview;
}
interface EditFacts {
  readonly ask: EditAsk;
  readonly order: VenueOrder;
  readonly replacement: Replacement | null;
}
interface Edited {
  readonly note: Note;
  readonly next: 'close' | 'send again' | 'edit again';
}

function LimitEdit({ order: opened, market, status, owner, run, onDone, onClose }: EditProps) {
  const { t } = spotVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const [ask, signing] = useAsk(run);
  const [amount, setAmount] = useState(opened.remaining);
  const [price, setPrice] = useState(opened.price);
  const [edited, setEdited] = useState<(Edited & { facts: EditFacts }) | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const draft = useRef<{ terms: string; id: string } | null>(null);
  const cloid = opened.venueClientOrderId ?? '';
  const inPlace = status.amendsInPlace === true;
  const split = status.replacesCarryBuilderFee === false;
  const samePrice = price.trim() !== '' && cmp(price, opened.price) === 0;
  const amountOk = amount.trim() !== '' && cmp(amount, '0') > 0;

  async function restingNow(): Promise<{ order: VenueOrder } | { why: string }> {
    const read = await venue.openOrders(owner);
    if (!read.ok) return { why: t('Change unread') };
    const order = read.data.value.find((o) => o.venueClientOrderId === cloid && isLive(o));
    if (!order) return { why: t('Change gone') };
    const holds = read.data.value.some((o) => o.waitsForEntry && o.parentClientOrderId?.toLowerCase() === cloid.toLowerCase());
    return holds ? { why: t('Change holds exits') } : { order };
  }

  const review = useSendReview<EditAsk, EditFacts>({
    scope: `edit:${owner}:${cloid}`,
    read: async (terms) => {
      const now = await restingNow();
      if ('why' in now) return { ok: false, why: now.why };
      const { order } = now;
      if (terms.amends) return { ok: true, value: { ask: terms, order, replacement: null } };
      const intent: OrderIntent = {
        kind: 'place_order',
        symbol: order.symbol,
        side: order.side,
        type: 'limit',
        amount: terms.amount,
        price: terms.price,
        timeInForce: order.timeInForce,
        reduceOnly: order.reduceOnly,
        clientOrderKey: keys.replacement(owner, order.symbol, terms.draft),
        builderFee: null,
      };
      const answer = await venue.preview(owner, intent);
      if (!answer.ok) return { ok: false, why: t('Change refused', { detail: answer.message }) };
      return {
        ok: true,
        value: { ask: terms, order, replacement: { intent, key: keys.replace(owner, terms.draft), preview: answer.data.value } },
      };
    },
    check: async (was) => {
      const now = await restingNow();
      if ('why' in now) return now;
      return cmp(now.order.remaining, was.order.remaining) === 0 && cmp(now.order.price, was.order.price) === 0 ? 'same' : 'changed';
    },
    send,
    noAnswer: t('Change unread'),
  });

  async function send(facts: EditFacts) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      setEdited({ facts, ...(await (facts.replacement ? replace(facts.order, facts.replacement) : amend(facts))) });
    } catch {
      setEdited({ facts, note: { tone: 'bad', text: t('Change unknown') }, next: 'send again' });
    } finally {
      sending.current = false;
      setBusy(false);
      onDone();
    }
  }

  const nextAfter = (answer: ActionResult, changed: boolean): Edited['next'] => {
    if (answer.kind === 'outcome') draft.current = null;
    return changed ? 'close' : answer.kind === 'unknown' ? 'send again' : 'edit again';
  };

  async function amend({ ask: terms, order }: EditFacts): Promise<Edited> {
    const answer = await ask(
      { kind: 'amend_order', symbol: order.symbol, venueClientOrderId: cloid, amount: terms.amount, price: order.price },
      { actionKey: keys.amend(owner, cloid, terms.amount) },
    );
    const bad = notDone(t, answer);
    const next = nextAfter(answer, bad === null);
    if (bad) return { note: bad, next };
    const after = answer.kind === 'outcome' && answer.outcome.accepted ? answer.outcome.order : null;
    return {
      note: {
        tone: 'good',
        text: t('Amend done', {
          amount: displayAmount(after?.remaining ?? terms.amount),
          lock: `${displayAmount(after?.locked ?? '')} ${after?.lockedAsset ?? ''}`,
        }),
      },
      next,
    };
  }

  async function replace(order: VenueOrder, { intent, key, preview }: Replacement): Promise<Edited> {
    const placedUnder = (placedId: string | null | undefined) => {
      if (placedId) heldKeys(owner).set(placedId, intent.clientOrderKey);
    };
    if (split) {
      const result = await cancelThenPlace({
        ask,
        order,
        replacement: intent,
        key,
        readBack: async (id) => {
          const back = await venue.orderByClientId(owner, id);
          return back.ok ? back.data.value : undefined;
        },
      });
      const note = cancelledThenPlaced(t, result, {
        id: intent.clientOrderKey,
        price: intent.price,
        lock: `${amountAtStep(preview.lock.amount, preview.lock.asset)} ${preview.lock.asset}`,
      });
      if (result.kind === 'not_cancelled') return { note, next: nextAfter(result.answer, false) };
      if (result.kind === 'unsure' || (result.kind === 'placed' && result.answer.kind !== 'outcome')) return { note, next: 'send again' };
      if (result.kind === 'placed' && result.answer.kind === 'outcome' && result.answer.outcome.accepted)
        placedUnder(result.answer.outcome.order?.venueClientOrderId);
      return { note, next: 'close' };
    }
    const answer = await ask({ kind: 'replace_order', symbol: order.symbol, venueClientOrderId: cloid, order: intent }, { actionKey: key });
    const [cancelled, placed] = answer.kind === 'outcome' && answer.outcome.accepted ? (answer.outcome.legs ?? []) : [];
    if (placed?.accepted) placedUnder(placed.order?.venueClientOrderId);
    return { note: replaced(t, answer, intent.clientOrderKey), next: nextAfter(answer, cancelled?.accepted === true) };
  }

  function startReview() {
    setEdited(null);
    const terms = `${canonical(amount)}@${canonical(price)}`;
    if (draft.current?.terms !== terms) draft.current = { terms, id: draftId() };
    void review.open({ amount: amount.trim(), price: price.trim(), amends: samePrice && inPlace, draft: draft.current.id });
  }

  const pricePlaces = placesOf(market?.tickSize ?? opened.price);
  const amountPlaces = placesOf(market?.lotSize ?? opened.remaining);
  const sent = edited && edited.next !== 'edit again' ? edited : null;
  const shown = review.shown ?? review.leaving ?? sent?.facts ?? null;
  const reading = review.stage === 'reading';
  const note: Note = review.problem ? { tone: 'bad', text: review.problem } : (edited?.note ?? null);
  const confirmLabel = shown?.replacement ? t('Confirm replace') : t('Confirm amend');
  const sessionFirst = useSessionFirst();
  const confirms = confirmKey(review);
  return !signing ? (
    <Sheet
      open
      role="alertdialog"
      title={t('Edit title', { side: opened.side, symbol: deskName(opened.symbol) })}
      mark={<PracticeMark />}
      description={t('Edit intro', { amount: displayAmount(opened.remaining), price: displayAmount(opened.price), id: cloid })}
      testId="venue-edit"
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <>
          <Button tone="secondary" disabled={busy} onClick={onClose}>
            {t('Close')}
          </Button>
          {review.shown && sessionFirst ? null : review.shown || review.leaving ? (
            <Button tone="primary" {...confirms} busy={busy} disabled={busy || confirms.disabled}>
              {confirmLabel}
            </Button>
          ) : sent?.next === 'send again' ? (
            <Button tone="primary" disabled={busy} onClick={() => void send(sent.facts)}>
              {confirmLabel}
            </Button>
          ) : sent ? null : (
            <Button tone="primary" busy={reading} disabled={reading || busy || !amountOk || price.trim() === ''} onClick={startReview}>
              {!samePrice ? t('Review new price') : inPlace ? t('Change amount') : t('Review new amount')}
            </Button>
          )}
        </>
      }
    >
      {review.changed ? (
        <p className="lt-note lt-note-bad" role="alert" data-testid="send-review-changed">
          {v('Review changed')}
        </p>
      ) : null}
      {shown?.replacement ? (
        <div data-testid="venue-replace-review">
          <p>
            {t(split ? 'Replace review split' : 'Replace review', {
              old: displayAmount(shown.order.price),
              amount: displayAmount(shown.replacement.intent.amount),
              price: displayAmount(shown.replacement.intent.price),
            })}
          </p>
          <p data-testid="venue-replace-id">{t('Replace id', { id: shown.replacement.intent.clientOrderKey })}</p>
          <p data-testid="venue-replace-lock">
            {t('Replace lock', {
              lock: `${amountAtStep(shown.replacement.preview.lock.amount, shown.replacement.preview.lock.asset)} ${shown.replacement.preview.lock.asset}`,
            })}
          </p>
        </div>
      ) : shown ? (
        <p data-testid="venue-amend-review">
          {t('Amend review', {
            from: displayAmount(shown.order.remaining),
            to: displayAmount(shown.ask.amount),
            price: displayAmount(shown.order.price),
          })}
        </p>
      ) : (
        <>
          <DecimalInput
            placeholder="0"
            label={t('Price')}
            value={price}
            onValueChange={(next) => {
              setPrice(next);
              setEdited(null);
            }}
            precision={pricePlaces}
            aria-label={t('Price')}
          />
          <DecimalInput
            placeholder="0"
            label={t('Amount left')}
            value={amount}
            onValueChange={(next) => {
              setAmount(next);
              setEdited(null);
            }}
            precision={amountPlaces}
            aria-label={t('Amount left')}
          />
          <p className="lt-note">{samePrice ? (inPlace ? t('Amend in place note') : t('Amend replace note')) : t('New price note')}</p>
        </>
      )}
      {note ? (
        <p
          className={NOTE_CLASS[note.tone]}
          role={note.tone === 'good' ? 'status' : 'alert'}
          data-testid="venue-edit-note"
          data-code={note.code ?? ''}
        >
          {note.text}
        </p>
      ) : null}
      {review.shown ? <SessionFirst /> : <SessionStartHere code={note?.code} onLive={startReview} />}
    </Sheet>
  ) : null;
}

type Scope =
  | { kind: 'market'; symbol: string }
  | { kind: 'selected'; ids: readonly string[] }
  | { kind: 'all' }
  | { kind: 'spot' }
  | { kind: 'label'; label: string }
  | { kind: 'asked'; name: string; ids: readonly string[] };

interface ManyFacts extends Leaving {
  readonly scope: Scope;
  readonly key: string;
  readonly part: number;
}
type CancelLine = { id: string; text: string; ok: boolean };

export function VenueCancelMany({
  orders,
  market,
  markets,
  status,
  owner,
  run,
  selected,
  onDone,
  spotOnly = true,
  labelOf,
  asked,
}: {
  orders: readonly VenueOrder[] | null;
  market: VenueMarket | null;
  markets: readonly VenueMarket[];
  status: VenueUp;
  owner: string | null;
  run: RunAction;
  selected: readonly VenueOrder[];
  onDone: () => void;
  spotOnly?: boolean;
  labelOf?: (clientOrderId: string) => string | undefined;
  asked?: { scope: Scope; onClose: () => void };
}) {
  const { t } = spotVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const [ask, signing] = useAsk(run);
  const [label, setLabel] = useState('');
  const [scope, setScope] = useState<Scope | null>(asked?.scope ?? null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [answered, setAnswered] = useState<{ facts: ManyFacts; lines: readonly CancelLine[]; note: Note } | null>(null);
  const note = answered?.note ?? null;
  const lines = answered?.lines ?? [];
  const finished = answered !== null && note === null;
  const sessionWanted = useSessionWanted(note?.code);
  const most = status.cancelsPerAction ?? 0;
  const cancellable = (o: VenueOrder) => isLive(o) && o.venueClientOrderId !== null;
  const live = orders?.filter(cancellable) ?? [];
  const spot = new Set(markets.filter((m) => m.kind === 'spot').map((m) => m.symbol));
  const inScope = (s: Scope, o: VenueOrder): boolean => {
    if (!cancellable(o)) return false;
    switch (s.kind) {
      case 'market':
        return o.symbol === s.symbol;
      case 'spot':
        return spot.has(o.symbol);
      case 'label':
        return (o.label ?? labelOf?.(o.venueClientOrderId!)) === s.label;
      case 'selected':
      case 'asked':
        return s.ids.includes(o.venueClientOrderId!);
      case 'all':
        return true;
    }
  };

  const review = useSendReview<Scope, ManyFacts>({
    scope: `cancel-many:${owner ?? ''}`,
    read: async (s) => {
      const now = owner ? await leavingNow(venue, owner, (resting) => resting.filter((o) => inScope(s, o))) : null;
      if (!owner || !now) return { ok: false, why: t('Cancel many unread') };
      return { ok: true, value: { ...now, scope: s, key: keys.cancelBatch(owner, draftId()), part: 0 } };
    },
    check,
    send,
    differs: (was, now) => !restTheSame(was.orders, now.orders),
    noAnswer: t('Cancel many unread'),
  });

  async function check(was: ManyFacts): Promise<ReviewCheck> {
    const ids = new Set(was.orders.map((o) => o.venueClientOrderId));
    const now = owner ? await leavingNow(venue, owner, (resting) => resting.filter((o) => ids.has(o.venueClientOrderId))) : null;
    if (!now) return { why: t('Cancel many unread') };
    return losesTheSame(was, now) && (!asked || restTheSame(was.orders, now.orders)) ? 'same' : 'changed';
  }

  useWhenSet(asked?.scope ?? null, open);
  function open(s: Scope) {
    setAnswered(null);
    setScope(s);
    void review.open(s);
  }
  function close() {
    if (sending.current) return;
    review.close();
    setScope(null);
    setAnswered(null);
    asked?.onClose();
  }

  async function send(facts: ManyFacts) {
    const parts = cancelBatches(facts.orders, most);
    if (sending.current || parts.length === 0) return;
    sending.current = true;
    setBusy(true);
    const done = facts.part > 0 ? [...lines] : [];
    let nothingSent = facts.part === 0;
    let bad: Note = null;
    let left = facts;
    for (const [i, part] of parts.entries()) {
      const at = facts.part + i;
      const sent = part.map((o) => ({ symbol: o.symbol, venueClientOrderId: o.venueClientOrderId! }));
      const answer = await ask(
        { kind: 'cancel_orders', orders: sent },
        { actionKey: at === 0 ? facts.key : `${facts.key}-${at}`, ...facts.terms },
      ).catch((): ActionResult => ({ kind: 'unknown', clientOrderId: null, nonce: null }));
      bad = notDone(t, answer);
      nothingSent &&= answer.kind === 'rejected' || (answer.kind === 'refused' && answer.beforeWallet);
      if (bad) {
        left = { ...facts, orders: parts.slice(i).flat(), part: at };
        break;
      }
      const legs = answer.kind === 'outcome' && answer.outcome.accepted ? (answer.outcome.legs ?? []) : [];
      done.push(...sent.map((o, n) => cancelLine(t, o, legs[n])));
    }
    sending.current = false;
    setBusy(false);
    setAnswered({ facts: left, note: bad, lines: done });
    if (!nothingSent) onDone();
  }

  async function again({ facts }: { facts: ManyFacts }) {
    if (sending.current || review.stage !== 'idle') return;
    if ((await check(facts).catch(() => 'changed')) === 'same') return send(facts);
    setAnswered(null);
    void review.open(facts.scope);
  }

  const here = market ? live.filter((o) => o.symbol === market.symbol).length : 0;
  const facts = review.shown ?? review.leaving ?? answered?.facts ?? null;
  const count = facts?.orders.length ?? 0;
  const confirms = confirmKey(review);
  const start = useKeyboardStart(
    useContext(TypedLine),
    review.armed &&
      !review.changed &&
      (review.problem === null || review.sameAgain) &&
      review.shown?.lost.length === 0 &&
      count > 0 &&
      most > 0,
    () => {
      if (sessionWanted) return 'session first';
      if (review.armed) return 'read first';
      confirms.onClick();
      return review.shown && review.stage === 'idle' ? 'too early' : null;
    },
  );
  const shows = scope !== null && !signing && (facts !== null || review.stage !== 'idle' || review.problem !== null);
  const wanted = label.trim();
  return (
    <div className="lt-stack" data-testid="venue-cancel-many">
      {asked ? null : most < 1 ? (
        <p className="lt-note" data-testid="venue-cancel-one-by-one">
          {t('Cancel one by one', { venue: status.venue.displayName })}
        </p>
      ) : owner && orders === null ? (
        <p className="lt-note" role="status" data-testid="venue-cancel-waits">
          {t('Cancel many waits')}
        </p>
      ) : (
        <p className="lt-row">
          {market ? (
            <Button tone="secondary" disabled={!owner || here === 0} onClick={() => open({ kind: 'market', symbol: market.symbol })}>
              {t('Cancel all market', { symbol: deskName(market.symbol), count: here })}
            </Button>
          ) : null}{' '}
          <Button
            tone="secondary"
            disabled={!owner || selected.length === 0}
            onClick={() => open({ kind: 'selected', ids: selected.flatMap((o) => o.venueClientOrderId ?? []) })}
          >
            {t('Cancel selected', { count: selected.length })}
          </Button>{' '}
          <Button tone="secondary" disabled={!owner || live.length === 0} onClick={() => open({ kind: 'all' })}>
            {t('Cancel every market')}
          </Button>{' '}
          {spotOnly ? (
            <Button tone="secondary" disabled={!owner || live.length === 0} onClick={() => open({ kind: 'spot' })}>
              {t('Cancel spot only')}
            </Button>
          ) : null}
        </p>
      )}
      {most >= 1 && labelOf && !asked ? (
        <p className="lt-row">
          <Field
            label={t('Cancel label field')}
            aria-label={t('Cancel label field')}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />{' '}
          <Button tone="secondary" disabled={!owner || wanted === ''} onClick={() => open({ kind: 'label', label: wanted })}>
            {t('Cancel label')}
          </Button>
        </p>
      ) : null}
      {scope !== null && shows ? (
        <Sheet
          open
          role="alertdialog"
          title={cancelTitle(t, scope)}
          mark={<PracticeMark />}
          description={
            !facts
              ? undefined
              : count > most && most > 0
                ? t('Cancel many intro parts', { count, most, venue: status.venue.displayName })
                : cancelIntro(t, scope, count)
          }
          testId="venue-cancel-ask"
          onClose={close}
          footer={
            <>
              <Button tone="secondary" disabled={busy} onClick={close}>
                {finished || lines.length > 0 ? t('Close') : t('Keep orders')}
              </Button>
              {finished || sessionWanted ? null : facts === null ? (
                <Button
                  tone="primary"
                  busy={review.stage === 'reading'}
                  disabled={review.stage === 'reading'}
                  onClick={() => void review.open(scope)}
                >
                  {t('Cancel many read again')}
                </Button>
              ) : (
                <Button
                  tone="primary"
                  {...(review.shown === null && answered ? { onClick: () => void again(answered) } : confirms)}
                  busy={busy}
                  disabled={busy || count === 0 || most < 1 || (review.shown !== null && confirms.disabled)}
                  {...start.send}
                >
                  {t('Confirm cancel', { count })}
                </Button>
              )}
            </>
          }
        >
          {review.stage === 'reading' && facts === null ? (
            <p className="lt-note" role="status">
              {t('Cancel many reading')}
            </p>
          ) : null}
          {review.changed ? (
            <p className="lt-note lt-note-bad" role="alert" data-testid="send-review-changed">
              {v('Review changed')}
            </p>
          ) : null}
          {review.problem ? (
            <p className="lt-note lt-note-bad" role="alert">
              {review.problem}
            </p>
          ) : null}
          <UnsentNote why={start.unsent} confirm={t('Confirm cancel', { count })} />
          {facts && !finished ? (
            <LostStops lost={facts.lost} unitOf={(symbol) => markets.find((m) => m.symbol === symbol)?.baseAsset ?? symbol} />
          ) : null}
          {count > 0 && most < 1 ? (
            <p className="lt-note lt-note-bad" role="alert">
              {t('Cancel one by one', { venue: status.venue.displayName })}
            </p>
          ) : null}
          {asked && !finished ? (
            <section {...start.review}>
              <ul data-testid="venue-cancel-asked">
                {facts?.orders.map((o) => (
                  <li key={o.venueClientOrderId}>
                    {t('Cancel asked one', {
                      side: t(o.side === 'buy' ? 'Buy' : 'Sell'),
                      amount: num.exact(o.remaining),
                      symbol: deskName(o.symbol),
                      price: num.exact(o.trigger?.price ?? o.price),
                    })}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {finished && lines.every((l) => l.ok) ? <p role="status">{t('Cancel many done', { count: lines.length })}</p> : null}
          {lines.length > 0 ? (
            <ul data-testid="venue-cancel-lines">
              {lines.map((l) => (
                <li key={l.id} data-client-order-id={l.id} data-ok={l.ok ? 'yes' : 'no'}>
                  {l.text}
                </li>
              ))}
            </ul>
          ) : null}
          {note ? (
            <p className="lt-note lt-note-bad" role="alert" data-code={note.code ?? ''}>
              {note.text}
            </p>
          ) : null}
          <SessionStartHere code={note?.code} onLive={() => void (answered && again(answered))} />
        </Sheet>
      ) : null}
    </div>
  );
}

const restTheSame = (was: readonly VenueOrder[], now: readonly VenueOrder[]): boolean =>
  was.length === now.length &&
  was.every((order, i) => {
    const other = now[i]!;
    return (
      order.venueClientOrderId === other.venueClientOrderId &&
      cmp(order.remaining, other.remaining) === 0 &&
      cmp(order.trigger?.price ?? order.price, other.trigger?.price ?? other.price) === 0
    );
  });

function cancelTitle(t: T, scope: Scope): string {
  switch (scope.kind) {
    case 'market':
      return t('Cancel market title', { symbol: deskName(scope.symbol) });
    case 'selected':
      return t('Cancel selected title');
    case 'asked':
      return t('Cancel asked title', { name: scope.name });
    case 'spot':
      return t('Cancel spot title');
    case 'label':
      return t('Cancel label title', { label: scope.label });
    case 'all':
      return t('Cancel every title');
  }
}

function cancelIntro(t: T, scope: Scope, count: number): string {
  if (count === 0) return t('Cancel many none');
  if (scope.kind === 'market') return t('Cancel market intro', { count, symbol: deskName(scope.symbol) });
  if (scope.kind === 'spot') return t('Cancel spot intro', { count });
  if (scope.kind === 'label') return t('Cancel label intro', { count, label: scope.label });
  if (scope.kind === 'all') return t('Cancel every intro', { count });
  return t('Cancel many intro', { count });
}

function cancelLine(
  t: T,
  { symbol, venueClientOrderId: id }: { symbol: string; venueClientOrderId: string },
  leg: VenueLegOutcome | undefined,
): CancelLine {
  if (leg?.accepted) return { id, ok: true, text: t('Cancel line done', { symbol: deskName(symbol), id }) };
  const refusal = leg?.refusal;
  if (refusal?.code === 'unknown_order') return { id, ok: false, text: t('Cancel line unknown', { symbol: deskName(symbol), id }) };
  return { id, ok: false, text: t('Cancel line refused', { symbol: deskName(symbol), id, detail: refusal?.detail ?? '' }) };
}
