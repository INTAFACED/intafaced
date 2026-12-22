import { useRef, useState } from 'react';
import { displayAmount, parseAmount } from '../../../../shared/money';
import { draftId, keys, type OrderIntent, type VenueMarket, type VenueOrder, type VenuePreview, type VenueUp } from '../../venue-api';
import { heldKeys, useVenueApi, type ActionResult, type RunAction } from '../../venue/VenueKit';
import { SessionStartHere, useSessionWanted } from '../../venue/VenueSession';
import { Button, Field } from '@intafaced/ui/lit';
import { DecimalInput, Sheet } from '@intafaced/ui/lit/templates';
import { placesOf } from './text';
import { TriggerEdit } from '../futures/TriggerEdit';
import { cancelThenPlace, type CancelThenPlace } from './cancel-then-place';
import { spotVenueCopy } from './venue-copy';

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
        : { tone: 'bad', text: t('Change refused', { detail: answer.outcome.refusal.detail }), code: answer.outcome.refusal.code };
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
              ? answer.outcome.refusal.detail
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
  return order.trigger ? <TriggerEdit {...props} order={{ ...order, trigger: order.trigger }} /> : <LimitEdit {...props} />;
}

function LimitEdit({ order, market, status, owner, run, onDone, onClose }: EditProps) {
  const { t } = spotVenueCopy.useCopy();
  const venue = useVenueApi();
  const [ask, signing] = useAsk(run);
  const [amount, setAmount] = useState(order.remaining);
  const [price, setPrice] = useState(order.price);
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [review, setReview] = useState<{ intent: OrderIntent; key: string; preview: VenuePreview } | null>(null);
  const draft = useRef<string | null>(null);
  const cloid = order.venueClientOrderId ?? '';
  const inPlace = status.amendsInPlace === true;
  const split = status.replacesCarryBuilderFee === false;
  const samePrice = price.trim() !== '' && cmp(price, order.price) === 0;
  const amountOk = amount.trim() !== '' && cmp(amount, '0') > 0;

  async function send(fn: () => Promise<void>) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      await fn();
    } finally {
      sending.current = false;
      setBusy(false);
      onDone();
    }
  }

  const replacementOf = (d: string): OrderIntent => ({
    kind: 'place_order',
    symbol: order.symbol,
    side: order.side,
    type: 'limit',
    amount: amount.trim(),
    price: price.trim(),
    timeInForce: order.timeInForce,
    reduceOnly: order.reduceOnly,
    clientOrderKey: keys.replacement(owner, order.symbol, d),
    builderFee: null,
  });

  const changeAmount = () =>
    send(async () => {
      setNote(null);
      const answer = await ask(
        { kind: 'amend_order', symbol: order.symbol, venueClientOrderId: cloid, amount: amount.trim(), price: order.price },
        { actionKey: keys.amend(owner, cloid, amount) },
      );
      const bad = notDone(t, answer);
      if (bad) return setNote(bad);
      const after = answer.kind === 'outcome' && answer.outcome.accepted ? answer.outcome.order : null;
      setNote({
        tone: 'good',
        text: t('Amend done', {
          amount: displayAmount(after?.remaining ?? amount),
          lock: `${displayAmount(after?.locked ?? '')} ${after?.lockedAsset ?? ''}`,
        }),
      });
    });

  const startReview = () =>
    send(async () => {
      setNote(null);
      draft.current ??= draftId();
      const intent = replacementOf(draft.current);
      const answer = await venue.preview(owner, intent);
      if (!answer.ok) return setNote({ tone: 'bad', text: t('Change refused', { detail: answer.message }), code: answer.code });
      setReview({ intent, key: keys.replace(owner, draft.current), preview: answer.data.value });
    });

  const confirm = () =>
    send(async () => {
      if (!review) return;
      if (split) {
        const result = await cancelThenPlace({
          ask,
          order,
          replacement: review.intent,
          key: review.key,
          readBack: async (id) => {
            const back = await venue.orderByClientId(owner, id);
            return back.ok ? back.data.value : undefined;
          },
        });
        const placed = result.kind === 'placed' && result.answer.kind === 'outcome' ? result.answer : null;
        if (result.kind === 'gone' || result.kind === 'filled' || placed) draft.current = null;
        const newId = placed?.outcome.accepted ? placed.outcome.order?.venueClientOrderId : null;
        if (newId) heldKeys(owner).set(newId, review.intent.clientOrderKey);
        return setNote(
          cancelledThenPlaced(t, result, {
            id: review.intent.clientOrderKey,
            price: review.intent.price,
            lock: `${displayAmount(review.preview.lock.amount)} ${review.preview.lock.asset}`,
          }),
        );
      }
      const answer = await ask(
        { kind: 'replace_order', symbol: order.symbol, venueClientOrderId: cloid, order: review.intent },
        { actionKey: review.key },
      );
      if (answer.kind === 'outcome') draft.current = null;
      const placed = answer.kind === 'outcome' && answer.outcome.accepted ? answer.outcome.legs?.[1] : undefined;
      const newId = placed?.accepted ? placed.order?.venueClientOrderId : null;
      if (newId) heldKeys(owner).set(newId, review.intent.clientOrderKey);
      setNote(replaced(t, answer, review.intent.clientOrderKey));
    });

  const pricePlaces = placesOf(market?.tickSize ?? order.price);
  const amountPlaces = placesOf(market?.lotSize ?? order.remaining);
  return !signing ? (
    <Sheet
      open
      role="alertdialog"
      title={t('Edit title', { side: order.side, symbol: order.symbol })}
      description={t('Edit intro', { amount: displayAmount(order.remaining), price: displayAmount(order.price), id: cloid })}
      testId="venue-edit"
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <>
          <Button tone="secondary" disabled={busy} onClick={onClose}>
            {t('Close')}
          </Button>
          {review ? (
            <Button tone="primary" disabled={busy} onClick={() => void confirm()}>
              {t('Confirm replace')}
            </Button>
          ) : samePrice && inPlace ? (
            <Button tone="primary" disabled={busy || !amountOk} onClick={() => void changeAmount()}>
              {t('Change amount')}
            </Button>
          ) : samePrice ? (
            <Button tone="primary" disabled={busy || !amountOk} onClick={() => void startReview()}>
              {t('Review new amount')}
            </Button>
          ) : (
            <Button tone="primary" disabled={busy || !amountOk || price.trim() === ''} onClick={() => void startReview()}>
              {t('Review new price')}
            </Button>
          )}
        </>
      }
    >
      {review ? (
        <div data-testid="venue-replace-review">
          <p>
            {t(split ? 'Replace review split' : 'Replace review', {
              old: displayAmount(order.price),
              amount: displayAmount(review.intent.amount),
              price: displayAmount(review.intent.price),
            })}
          </p>
          <p data-testid="venue-replace-id">{t('Replace id', { id: review.intent.clientOrderKey })}</p>
          <p data-testid="venue-replace-lock">
            {t('Replace lock', { lock: `${displayAmount(review.preview.lock.amount)} ${review.preview.lock.asset}` })}
          </p>
        </div>
      ) : (
        <>
          <DecimalInput
            placeholder="0"
            label={t('Price')}
            value={price}
            onValueChange={(next) => {
              setPrice(next);
              setNote(null);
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
              setNote(null);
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
      <SessionStartHere code={note?.code} />
    </Sheet>
  ) : null;
}

type Scope =
  | { kind: 'market'; symbol: string }
  | { kind: 'selected' }
  | { kind: 'all' }
  | { kind: 'spot' }
  | { kind: 'label'; label: string }
  | { kind: 'asked'; name: string; ids: readonly string[] };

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
  orders: readonly VenueOrder[];
  market: VenueMarket;
  markets: readonly VenueMarket[];
  status: VenueUp;
  owner: string | null;
  run: RunAction;
  selected: readonly VenueOrder[];
  onDone: () => void;
  spotOnly?: boolean;
  labelOf?: (clientOrderId: string) => string | undefined;
  asked?: { name: string; ids: readonly string[]; onClose: () => void };
}) {
  const { t } = spotVenueCopy.useCopy();
  const [ask, signing] = useAsk(run);
  const [label, setLabel] = useState('');
  const [scope, setScope] = useState<Scope | null>(asked ? { kind: 'asked', name: asked.name, ids: asked.ids } : null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [lines, setLines] = useState<Array<{ id: string; text: string; ok: boolean }> | null>(null);
  const [note, setNote] = useState<Note>(null);
  const draft = useRef<string | null>(null);
  const sessionWanted = useSessionWanted(note?.code);
  const most = status.cancelsPerAction ?? 0;
  const live = orders.filter((o) => isLive(o) && o.venueClientOrderId);
  const spot = new Set(markets.filter((m) => m.kind === 'spot').map((m) => m.symbol));
  const inScope = (s: Scope): VenueOrder[] =>
    s.kind === 'market'
      ? live.filter((o) => o.symbol === s.symbol)
      : s.kind === 'selected'
        ? selected.filter((o) => o.venueClientOrderId)
        : s.kind === 'spot'
          ? live.filter((o) => spot.has(o.symbol))
          : s.kind === 'label'
            ? live.filter((o) => labelOf?.(o.venueClientOrderId!) === s.label)
            : s.kind === 'asked'
              ? live.filter((o) => s.ids.includes(o.venueClientOrderId!))
              : live;
  const chosen = scope ? inScope(scope) : [];

  function open(s: Scope) {
    draft.current = null;
    setLines(null);
    setNote(null);
    setScope(s);
  }
  function close() {
    if (sending.current) return;
    setScope(null);
    asked?.onClose();
  }

  async function confirm() {
    if (!owner || !scope || sending.current || chosen.length === 0 || chosen.length > most) return;
    sending.current = true;
    setBusy(true);
    setNote(null);
    draft.current ??= draftId();
    const sent = chosen.map((o) => ({ symbol: o.symbol, venueClientOrderId: o.venueClientOrderId! }));
    const answer = await ask(
      { kind: 'cancel_orders', orders: sent },
      { actionKey: keys.cancelBatch(owner, draft.current), removesStop: true },
    );
    sending.current = false;
    setBusy(false);
    const bad = notDone(t, answer);
    if (bad) setNote(bad);
    else if (answer.kind === 'outcome' && answer.outcome.accepted) {
      draft.current = null;
      const legs = answer.outcome.legs ?? [];
      setLines(
        sent.map((o, i) => {
          const leg = legs[i];
          const ok = leg?.accepted === true;
          return {
            id: o.venueClientOrderId,
            ok,
            text: ok
              ? t('Cancel line done', { symbol: o.symbol, id: o.venueClientOrderId })
              : leg && !leg.accepted && leg.refusal.code === 'unknown_order'
                ? t('Cancel line unknown', { symbol: o.symbol, id: o.venueClientOrderId })
                : t('Cancel line refused', {
                    symbol: o.symbol,
                    id: o.venueClientOrderId,
                    detail: leg && !leg.accepted ? leg.refusal.detail : '',
                  }),
          };
        }),
      );
    }
    const nothingSent = answer.kind === 'rejected' || (answer.kind === 'refused' && answer.beforeWallet);
    if (!nothingSent) onDone();
  }

  const here = inScope({ kind: 'market', symbol: market.symbol }).length;
  const title =
    scope?.kind === 'market'
      ? t('Cancel market title', { symbol: scope.symbol })
      : scope?.kind === 'selected'
        ? t('Cancel selected title')
        : scope?.kind === 'spot'
          ? t('Cancel spot title')
          : scope?.kind === 'label'
            ? t('Cancel label title', { label: scope.label })
            : scope?.kind === 'asked'
              ? t('Cancel asked title', { name: scope.name })
              : t('Cancel every title');
  const intro =
    scope?.kind === 'market'
      ? t('Cancel market intro', { count: chosen.length, symbol: scope.symbol })
      : scope?.kind === 'spot'
        ? t('Cancel spot intro', { count: chosen.length })
        : scope?.kind === 'label'
          ? t('Cancel label intro', { count: chosen.length, label: scope.label })
          : t('Cancel many intro', { count: chosen.length });
  const wanted = label.trim();
  return (
    <div className="lt-stack" data-testid="venue-cancel-many">
      {asked ? null : most < 1 ? (
        <p className="lt-note" data-testid="venue-cancel-one-by-one">
          {t('Cancel one by one', { venue: status.venue.displayName })}
        </p>
      ) : (
        <p className="lt-row">
          <Button tone="secondary" disabled={!owner || here === 0} onClick={() => open({ kind: 'market', symbol: market.symbol })}>
            {t('Cancel all market', { symbol: market.symbol, count: here })}
          </Button>{' '}
          <Button tone="secondary" disabled={!owner || selected.length === 0} onClick={() => open({ kind: 'selected' })}>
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
      {scope !== null && !signing ? (
        <Sheet
          open
          role="alertdialog"
          title={title}
          description={intro}
          testId="venue-cancel-ask"
          onClose={close}
          footer={
            <>
              <Button tone="secondary" disabled={busy} onClick={close}>
                {lines ? t('Close') : t('Keep orders')}
              </Button>
              {lines || sessionWanted ? null : (
                <Button tone="primary" disabled={busy || chosen.length === 0 || chosen.length > most} onClick={() => void confirm()}>
                  {t('Confirm cancel', { count: chosen.length })}
                </Button>
              )}
            </>
          }
        >
          {chosen.length > most ? (
            <p className="lt-note lt-note-bad" role="alert">
              {t('Cancel too many', { count: chosen.length, most, venue: status.venue.displayName })}
            </p>
          ) : null}
          {scope.kind === 'asked' && !lines ? (
            <ul data-testid="venue-cancel-asked">
              {chosen.map((o) => (
                <li key={o.venueClientOrderId}>
                  {t('Cancel asked one', {
                    side: t(o.side === 'buy' ? 'Buy' : 'Sell'),
                    amount: displayAmount(o.remaining),
                    symbol: o.symbol,
                    price: displayAmount(o.trigger?.price ?? o.price),
                  })}
                </li>
              ))}
            </ul>
          ) : null}
          {lines ? (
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
          <SessionStartHere code={note?.code} onLive={() => void confirm()} />
        </Sheet>
      ) : null}
    </div>
  );
}
