import { useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { displayAmount } from '../../../../shared/money';
import { amountAtStep } from '../../venue/own-step';
import { useChartOverlay, useChartPriceLines } from '../../../../shared/chart-overlay';
import { chartValue } from '../../../../shared/chart-value';
import {
  canonicalDecimal,
  draftId,
  keys,
  onStep,
  type MaybeKnown,
  type OrderIntent,
  type VenueMarket,
  type VenueOrder,
  type VenuePreview,
} from '../../venue-api';
import { useVenueApi, type ActionResult, type RunAction } from '../../venue/VenueKit';
import { SendReviewSheet } from './SendReviewSheet';
import { useSendReview } from '../../venue/use-send-review';
import { venuePriceAt } from '../futures/chart-price';
import { useDeskView } from '../futures/desk-view';
import { placeLabel, type PlacedLabel } from '../futures/label-rows';
import { priceStepOf } from '../perps/price-step';
import type { ChartOrderHost } from '../../../charts';
import { OWNER_VALUE_UNSET, ownerValue, useChartOwnerCounts } from '../../../charts';
import { protectionCheck, samePrice } from '../../../charts';
import { pricePane } from '../../../charts';
import { chartOrdersCopy } from './venue-chart-orders-copy';
import { Button, ChartMark, ChartOverlay, Field, Select } from '@intafaced/ui/lit';
import { deskName, namesIn } from '../../venue/desk-name';

type Side = 'buy' | 'sell';
type T = ReturnType<typeof chartOrdersCopy.useCopy>['t'];
type Note = { tone: 'good' | 'bad'; text: string; code?: string };

const NOTE_CLASS = { good: 'lt-note lt-note-good', bad: 'lt-note lt-note-bad' } as const;
interface PlaceFacts {
  readonly intent: OrderIntent;
  readonly preview: VenuePreview;
}
interface MoveAsk {
  readonly order: VenueOrder;
  readonly price: string;
}
interface MoveFacts extends MoveAsk, PlaceFacts {
  readonly actionKey: string;
}
interface FarMove extends MoveAsk {
  readonly distance: string;
  readonly limit: string;
}

const samePreview = (was: VenuePreview, now: VenuePreview) =>
  was.lock.asset === now.lock.asset &&
  samePrice(was.lock.amount, now.lock.amount) &&
  JSON.stringify([was.venueFee, was.builderFee]) === JSON.stringify([now.venueFee, now.builderFee]);
const sameResting = (was: VenueOrder, now: VenueOrder) => samePrice(was.price, now.price) && samePrice(was.remaining, now.remaining);
const NO_ANSWER: ActionResult = { kind: 'unknown', clientOrderId: null, nonce: null };

const ORDER_ENTRY_REFUSED = 'trade.chart.order_entry_refused' as const;

const DRAG_MIN_PX = 4;

const LIVE = new Set(['open', 'partially_filled']);
const isLineOrder = (order: VenueOrder, symbol: string) =>
  order.symbol === symbol && order.type === 'limit' && LIVE.has(order.status) && !!order.venueClientOrderId && !order.trigger;

function chartOrderRefusal(market: VenueMarket, venueName: string, t: T): string | null {
  const at = { symbol: market.symbol, venue: venueName };
  if (market.status === 'halted') return t('Off halted', at);
  if (market.status === 'cancel_only') return t('Off cancel only', at);
  if (market.status === 'delisted') return t('Off delisted', at);
  if (market.listing?.routing === 'stop') return t('Off routing stopped', at);
  if (market.listing?.routing === 'close_only') return t('Off close only', at);
  if (market.listing?.delisted) return t('Off delisted here', at);
  return null;
}

const known = (t: T, v: MaybeKnown<{ amount: string; asset: string }>) =>
  v.known ? `${displayAmount(v.value.amount)} ${v.value.asset}` : t('Not published');

function notPlaced(t: T, answer: ActionResult): Note | null {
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
        : { tone: 'bad', text: t('Refused', { detail: namesIn(answer.outcome.refusal.detail) }), code: answer.outcome.refusal.code };
  }
}

export interface VenueChartOrdersProps {
  host: ChartOrderHost | null;
  market: VenueMarket;
  venueName: string;
  movesPostOnly: boolean;
  owner: string | null;
  openOrders: readonly VenueOrder[] | null;
  run: RunAction;
  resend: (intent: OrderIntent) => Promise<ActionResult>;
  onPlaced: (intent: OrderIntent, answer: ActionResult) => void;
  onChanged: () => void;
}

export function VenueChartOrders({
  host,
  market,
  venueName,
  movesPostOnly,
  owner,
  openOrders,
  run,
  resend,
  onPlaced,
  onChanged,
}: VenueChartOrdersProps) {
  const { t } = chartOrdersCopy.useCopy();
  const venue = useVenueApi();
  const counts = useChartOwnerCounts();
  const protectionRead = ownerValue(counts, 'orderProtectionBps');
  const protectionBps = protectionRead.ok ? protectionRead.value : null;
  const refusal = chartOrderRefusal(market, venueName, t);
  const locked = refusal !== null || owner === null;
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<Side>('buy');
  const [price, setPrice] = useState('');
  const [amount, setAmount] = useState('');
  const [lost, setLost] = useState<OrderIntent | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [farMove, setFarMove] = useState<FarMove | null>(null);
  const [cursor, setCursor] = useState<{ y: number; price: string } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; price: string } | null>(null);
  const [drag, setDrag] = useState<{ id: string; y: number; from: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const priceField = useRef<HTMLInputElement>(null);
  const placeDraft = useRef<{ fields: string; id: string } | null>(null);
  const moveDraft = useRef<{ key: string; id: string } | null>(null);

  const { hideBalances } = useDeskView();
  const lineOrders = useMemo(
    () => (hideBalances ? [] : (openOrders ?? []).filter((order) => isLineOrder(order, market.symbol))),
    [hideBalances, openOrders, market.symbol],
  );

  useChartOverlay(host, {
    onCrosshair: (param) => {
      if (!host || !param.point) return;
      const pane = pricePane(host);
      if (param.paneIndex !== undefined && param.paneIndex !== pane.index) return setCursor(null);
      const snapped = venuePriceAt(host.main.coordinateToPrice(param.point.y), market);
      setCursor(snapped ? { y: pane.top + param.point.y, price: snapped } : null);
    },
    onContextMenu: (event) => {
      if (!host) return;
      const box = host.element.getBoundingClientRect();
      const y = event.clientY - box.top;
      const pane = pricePane(host);
      if (y < pane.top || y > pane.top + pane.height) return setMenu(null);
      const snapped = venuePriceAt(host.main.coordinateToPrice(y - pane.top), market);
      if (snapped) setMenu({ x: event.clientX - box.left, y, price: snapped });
    },
  });

  const projected = open && !locked && !hideBalances && onStep(price.trim(), priceStepOf(market, price)) ? price.trim() : null;

  const token = (s: Side) => (s === 'buy' ? '--market-up' : '--market-down');
  useChartPriceLines(
    host,
    [
      ...(projected
        ? [
            {
              price: chartValue(projected),
              token: token(side),
              lineWidth: 1,
              lineStyle: 2,
              title: t(side === 'buy' ? 'Preview buy' : 'Preview sell'),
            },
          ]
        : []),
      ...lineOrders.map((order) => ({
        price: chartValue(order.price),
        token: token(order.side),
        lineWidth: 2,
        lineStyle: 0,
        title: `${t(order.side === 'buy' ? 'Buy' : 'Sell')} ${order.remaining}`,
      })),
    ],
    `${projected ?? ''}|${side}|${lineOrders.map((o) => `${o.venueClientOrderId}:${o.price}:${o.remaining}`).join(',')}`,
  );

  const openTicketAt = (at: string, as?: Side) => {
    if (locked) return;
    setMenu(null);
    setOpen(true);
    setPrice(at);
    if (as) setSide(as);
    setNote(null);
    requestAnimationFrame(() => priceField.current?.focus());
  };

  const work = async (fn: () => Promise<void>) => {
    if (!working.current) await sending(fn);
  };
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

  const previewed = async (intent: OrderIntent): Promise<VenuePreview | null> => {
    const answer = owner ? await venue.preview(owner, intent) : null;
    if (answer?.ok) return answer.data.value;
    if (answer) setNote({ tone: 'bad', text: t('Not checked', { detail: answer.message }), code: answer.code });
    return null;
  };

  const placing = useSendReview<OrderIntent, PlaceFacts>({
    scope: `chart-place:${owner}:${market.symbol}`,
    read: async (intent) => {
      const preview = await previewed(intent);
      return { ok: true, value: preview && { intent, preview } };
    },
    check: async (was) => {
      if (locked) return { why: refusal ?? t('No wallet') };
      const now = await previewed(was.intent);
      if (!now) return { why: t('Check unanswered') };
      return samePreview(was.preview, now) ? 'same' : 'changed';
    },
    send: ({ intent }) => sending(async () => answered(intent, await run(intent).catch(() => NO_ANSWER))),
    noAnswer: t('Check unanswered'),
  });

  const place = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (locked || !owner) return;
    void work(async () => {
      setNote(null);
      const p = price.trim();
      const a = amount.trim();
      const tick = priceStepOf(market, p);
      if (!onStep(p, tick) || !onStep(a, market.lotSize))
        return setNote({ tone: 'bad', text: t('Invalid', { tick, lot: market.lotSize }) });
      const fields = `${side}:${canonicalDecimal(p)}:${canonicalDecimal(a)}`;
      if (placeDraft.current?.fields !== fields) placeDraft.current = { fields, id: draftId() };
      const intent: OrderIntent = {
        kind: 'place_order',
        symbol: market.symbol,
        side,
        type: 'limit',
        amount: a,
        price: p,
        timeInForce: 'GTC',
        reduceOnly: false,
        clientOrderKey: keys.order(owner, market.symbol, placeDraft.current.id),
        builderFee: null,
      };
      await placing.open(intent);
    });
  };

  const answered = (intent: OrderIntent, answer: ActionResult) => {
    onPlaced(intent, answer);
    if (answer.kind === 'unknown') {
      setLost(intent);
      return setNote({ tone: 'bad', text: t('Lost') });
    }
    const bad = notPlaced(t, answer);
    if (answer.kind === 'outcome') {
      placeDraft.current = null;
      setLost(null);
    }
    if (bad) return setNote(bad);
    if (answer.kind !== 'outcome' || !answer.outcome.accepted) return;
    const order = answer.outcome.order;
    const words = {
      side: t(intent.side === 'buy' ? 'Buy' : 'Sell'),
      amount: displayAmount(intent.amount),
      asset: deskName(market.baseAsset),
      price: displayAmount(order?.price ?? intent.price),
      status: order?.status ?? '',
    };
    setOpen(false);
    setPrice('');
    setNote({ tone: 'good', text: order && !LIVE.has(order.status) ? t('Placed filled', words) : t('Placed', words) });
  };

  const sendAgain = () =>
    void work(async () => {
      if (!lost) return;
      answered(lost, await resend(lost).catch(() => NO_ANSWER));
    });

  const restingNow = async (id: string | null | undefined): Promise<{ order: VenueOrder } | { why: string }> => {
    const read = owner ? await venue.openOrders(owner) : null;
    if (!read?.ok) return { why: t('Move unread') };
    const order = read.data.value.find((o) => o.venueClientOrderId === id && isLineOrder(o, market.symbol));
    return order ? { order } : { why: t('Move gone') };
  };

  const replacementOf = (order: VenueOrder, to: string): { intent: OrderIntent; actionKey: string } => {
    const key = `${order.venueClientOrderId}:${canonicalDecimal(to)}:${canonicalDecimal(order.remaining)}`;
    if (moveDraft.current?.key !== key) moveDraft.current = { key, id: draftId() };
    const draft = moveDraft.current.id;
    const intent: OrderIntent = {
      kind: 'place_order',
      symbol: order.symbol,
      side: order.side,
      type: 'limit',
      amount: order.remaining,
      price: to,
      timeInForce: order.timeInForce,
      reduceOnly: order.reduceOnly,
      clientOrderKey: keys.replacement(owner ?? '', order.symbol, draft),
      builderFee: null,
    };
    return { intent, actionKey: keys.replace(owner ?? '', draft) };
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
    check: async (was) => {
      if (locked) return { why: refusal ?? t('No wallet') };
      const [now, preview] = await Promise.all([restingNow(was.order.venueClientOrderId), previewed(was.intent)]);
      if ('why' in now) return now;
      if (!preview) return { why: t('Check unanswered') };
      return samePreview(was.preview, preview) && sameResting(was.order, now.order) ? 'same' : 'changed';
    },
    send: (facts) => sending(() => moveOrder(facts)),
    noAnswer: t('Check unanswered'),
  });

  const dropped = (order: VenueOrder, y: number) =>
    void work(async () => {
      setNote(null);
      if (!host || locked) return;
      const to = venuePriceAt(host.main.coordinateToPrice(y - pricePane(host).top), market);
      if (!to || samePrice(to, order.price)) return;
      const tape = await venue.trades(market.symbol, 1);
      const last = tape.ok ? (tape.data.value[0]?.price ?? null) : null;
      const check = protectionCheck(to, last, protectionBps);
      if (check.kind === 'unset')
        return !protectionRead.ok && protectionRead.why === 'unset'
          ? setNote({ tone: 'bad', text: t('Protection unset'), code: OWNER_VALUE_UNSET })
          : setNote({ tone: 'bad', text: t('Protection unread') });
      if (check.kind === 'no-reference') return setNote({ tone: 'bad', text: t('Protection no last') });
      if (check.kind === 'beyond') return setFarMove({ order, price: to, distance: check.distance, limit: check.limit });
      await moving.open({ order, price: to });
    });

  const moveOrder = async ({ order: old, price: to, intent, actionKey, preview }: MoveFacts) => {
    if (!old.venueClientOrderId) return;
    const answer = await run(
      { kind: 'replace_order', symbol: old.symbol, venueClientOrderId: old.venueClientOrderId, order: intent },
      { actionKey },
    ).catch(() => NO_ANSWER);
    onChanged();
    if (answer.kind === 'unknown') return setNote({ tone: 'bad', text: t('Move unknown') });
    if (answer.kind === 'outcome') moveDraft.current = null;
    const bad = notPlaced(t, answer);
    if (bad) return setNote(bad);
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
        lock: order
          ? `${displayAmount(order.locked)} ${order.lockedAsset}`
          : `${amountAtStep(preview.lock.amount, preview.lock.asset)} ${preview.lock.asset}`,
      }),
    });
  };

  const onHandleDown = (event: ReactPointerEvent<HTMLElement>, order: VenueOrder) => {
    if (locked || busy || !host) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const top = host.element.getBoundingClientRect().top;
    setDrag({ id: order.venueClientOrderId ?? '', y: event.clientY - top, from: event.clientY - top });
  };
  const onHandleCancel = () => setDrag(null);
  const onHandleMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (!drag || !host) return;
    setDrag({ ...drag, y: event.clientY - host.element.getBoundingClientRect().top });
  };
  const onHandleUp = (event: ReactPointerEvent<HTMLElement>, order: VenueOrder) => {
    if (!drag || !host) return;
    const y = event.clientY - host.element.getBoundingClientRect().top;
    const from = drag.from;
    setDrag(null);
    if (Math.abs(y - from) < DRAG_MIN_PX) return;
    dropped(order, y);
  };

  const stage = host?.element.parentElement ?? null;
  const pane = host ? pricePane(host) : null;
  const yOf = (value: string | null | undefined) => {
    const y = host && pane && value ? host.main.priceToCoordinate(chartValue(value)) : null;
    return y === null || !pane ? null : pane.top + y;
  };
  const projectedY = yOf(projected);
  const logo = host?.element.querySelector('#tv-attr-logo')?.getBoundingClientRect();
  const chartBox = host?.element.getBoundingClientRect();
  const logoRow: PlacedLabel[] =
    logo && chartBox
      ? [{ y: (logo.top + logo.bottom) / 2 - chartBox.top, start: logo.left - chartBox.left, end: logo.right - chartBox.left }]
      : [];
  const besideLogo = (y: number) => placeLabel([], y, 0, false, logoRow);
  const sideWord = (s: Side) => t(s === 'buy' ? 'Buy' : 'Sell');

  const overlay =
    stage && host && pane
      ? createPortal(
          <ChartOverlay data-testid="chart-trading-overlay" data-pane-top={pane.top} data-pane-height={pane.height}>
            {projected && projectedY !== null && (
              <ChartMark
                kind="preview"
                y={projectedY}
                x={besideLogo(projectedY)}
                data-testid="chart-preview-line"
                data-side={side}
                data-price={projected}
              >
                {t(side === 'buy' ? 'Preview buy' : 'Preview sell')} · {displayAmount(projected)} · {t('Not placed')}
              </ChartMark>
            )}
            {lineOrders.map((order) => {
              const id = order.venueClientOrderId ?? '';
              const y = drag?.id === id ? drag.y : yOf(order.price);
              if (y === null) return null;
              return (
                <ChartMark
                  key={id}
                  as="button"
                  kind="line"
                  y={y}
                  x={besideLogo(y)}
                  data-testid="chart-order-line"
                  data-client-order-id={id}
                  data-side={order.side}
                  data-price={order.price}
                  data-amount={order.remaining}
                  disabled={locked}
                  aria-label={t('Order line', {
                    side: sideWord(order.side),
                    amount: displayAmount(order.remaining),
                    asset: deskName(market.baseAsset),
                    price: displayAmount(order.price),
                  })}
                  onPointerDown={(event) => onHandleDown(event, order)}
                  onPointerMove={onHandleMove}
                  onPointerUp={(event) => onHandleUp(event, order)}
                  onPointerCancel={onHandleCancel}
                  onLostPointerCapture={onHandleCancel}
                >
                  {sideWord(order.side)} {displayAmount(order.remaining)} {deskName(market.baseAsset)}
                </ChartMark>
              );
            })}
            {cursor && !locked && (
              <ChartMark
                as="button"
                kind="plus"
                y={cursor.y}
                data-testid="chart-axis-plus"
                data-price={cursor.price}
                aria-label={t('Create at', { price: displayAmount(cursor.price) })}
                onClick={() => openTicketAt(cursor.price)}
              >
                +
              </ChartMark>
            )}
            {menu && !locked && (
              <ChartMark kind="menu" y={menu.y} x={menu.x} role="menu" aria-label={t('Order menu')}>
                <Button tone="bare" type="button" role="menuitem" onClick={() => openTicketAt(menu.price, 'buy')}>
                  {t('Menu buy', { price: displayAmount(menu.price) })}
                </Button>
                <Button tone="bare" type="button" role="menuitem" onClick={() => openTicketAt(menu.price, 'sell')}>
                  {t('Menu sell', { price: displayAmount(menu.price) })}
                </Button>
                <Button tone="bare" type="button" role="menuitem" onClick={() => setMenu(null)}>
                  {t('Menu close')}
                </Button>
              </ChartMark>
            )}
          </ChartOverlay>,
          stage,
        )
      : null;

  const unread = placing.problem ?? moving.problem;
  const shownNote: Note | null = unread !== null ? { tone: 'bad', text: unread } : note;
  const placeShown = placing.shown;
  const moveShown = moving.shown;
  const becomesPostOnly = movesPostOnly && moveShown?.intent.timeInForce === 'GTC';
  return (
    <div className="lt-stack-tight lt-tight" data-testid="chart-trading" data-locked={locked ? 'true' : 'false'}>
      {overlay}
      {refusal !== null ? (
        <p className="lt-note" role="status" data-testid="chart-trading-refusal" data-code={ORDER_ENTRY_REFUSED}>
          {refusal}
        </p>
      ) : owner === null ? (
        <p className="lt-note" role="status" data-testid="chart-trading-refusal">
          {t('No wallet')}
        </p>
      ) : null}
      <Button tone="secondary" size="sm" aria-expanded={open} disabled={locked} onClick={() => setOpen((v) => !v)}>
        {t('Order on chart')}
      </Button>
      {open && (
        <form className="lt-stack-tight lt-tight" aria-label={t('Ticket title')} onSubmit={place}>
          <fieldset className="lt-row" disabled={locked || busy}>
            <Select
              label={t('Side')}
              value={side}
              options={[
                { value: 'buy', label: t('Buy') },
                { value: 'sell', label: t('Sell') },
              ]}
              onChange={(value) => setSide(value as Side)}
            />
            <Field
              label={t('Limit price', { quote: market.quoteAsset })}
              ref={priceField}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={price}
              onChange={(event) => setPrice(event.target.value)}
            />
            <Field
              label={t('Amount', { base: deskName(market.baseAsset) })}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
            <Button tone="primary" size="sm" type="submit">
              {t('Place')}
            </Button>
          </fieldset>
        </form>
      )}
      {placeShown && (
        <SendReviewSheet
          review={placing}
          testId="chart-order-review"
          title={t('Review order')}
          confirmLabel={t('Confirm')}
          asOf={null}
          note={t('Review before send')}
        >
          <p>
            {t('Review line', {
              side: sideWord(placeShown.intent.side),
              amount: displayAmount(placeShown.intent.amount),
              asset: deskName(market.baseAsset),
              price: displayAmount(placeShown.intent.price),
            })}
          </p>
          <p data-testid="chart-review-lock" data-lock={placeShown.preview.lock.amount} data-lock-asset={placeShown.preview.lock.asset}>
            {t('Review lock', {
              lock: `${amountAtStep(placeShown.preview.lock.amount, placeShown.preview.lock.asset)} ${placeShown.preview.lock.asset}`,
              venueFee: known(t, placeShown.preview.venueFee),
              builderFee: known(t, placeShown.preview.builderFee),
            })}
          </p>
        </SendReviewSheet>
      )}
      {lost && (
        <Button tone="secondary" size="sm" onClick={sendAgain} disabled={busy || locked} data-testid="chart-send-again">
          {t('Send again')}
        </Button>
      )}
      {farMove && (
        <div className="lt-callout" role="alertdialog" aria-label={t('Protection title')} data-testid="chart-protection">
          <p>{t('Protection ask', { price: displayAmount(farMove.price), distance: farMove.distance, limit: farMove.limit })}</p>
          <Button
            tone="primary"
            size="sm"
            disabled={busy || locked}
            onClick={() => {
              setFarMove(null);
              void work(() => moving.open(farMove));
            }}
          >
            {t('Protection continue')}
          </Button>
          <Button tone="secondary" size="sm" onClick={() => setFarMove(null)} disabled={busy}>
            {t('Cancel')}
          </Button>
        </div>
      )}
      {moveShown && (
        <SendReviewSheet
          review={moving}
          testId="chart-move-review"
          title={t('Review move')}
          confirmLabel={t('Confirm')}
          asOf={null}
          note={t('Review before send')}
        >
          <p>
            {t(becomesPostOnly ? 'Move line post only' : 'Move line', {
              side: sideWord(moveShown.order.side),
              amount: displayAmount(moveShown.order.remaining),
              asset: deskName(market.baseAsset),
              from: displayAmount(moveShown.order.price),
              to: displayAmount(moveShown.price),
            })}
          </p>
          <p>{t('Move note')}</p>
          {becomesPostOnly ? <p data-testid="chart-move-post-only">{t('Move post only')}</p> : null}
          <p data-testid="chart-move-lock" data-lock={moveShown.preview.lock.amount}>
            {t('Move lock', {
              lock: `${amountAtStep(moveShown.preview.lock.amount, moveShown.preview.lock.asset)} ${moveShown.preview.lock.asset}`,
            })}
          </p>
        </SendReviewSheet>
      )}
      {shownNote && !placeShown && !moveShown && (
        <p
          className={NOTE_CLASS[shownNote.tone]}
          role="status"
          data-testid="chart-trading-note"
          data-tone={shownNote.tone}
          data-code={shownNote.code}
        >
          {shownNote.text}
        </p>
      )}
    </div>
  );
}
