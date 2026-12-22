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
  type OrderIntent,
  type VenueMarket,
  type VenueOrder,
  type VenuePreview,
} from '../../venue-api';
import type { ActionResult, RunAction } from '../../venue/VenueKit';
import { SendReviewSheet } from './SendReviewSheet';
import { useSendReview } from '../../venue/use-send-review';
import { venuePriceAt } from '../futures/chart-price';
import { useDeskView } from '../futures/desk-view';
import { placeLabel, type PlacedLabel } from '../futures/label-rows';
import { priceStepOf } from '../perps/price-step';
import type { ChartOrderHost } from '../../../charts';
import { pricePane } from '../../../charts';
import {
  chartOrderRefusal,
  DRAG_MIN_PX,
  feeSaid,
  isLineOrder,
  isResting,
  NO_ANSWER,
  NOTE_CLASS,
  notPlaced,
  samePreview,
  useChartWork,
  useOrderMove,
  type ChartNote,
} from './chart-order-move';
import { chartOrdersCopy } from './venue-chart-orders-copy';
import { Button, ChartMark, ChartOverlay, Field, Select } from '@intafaced/ui/lit';

type Side = 'buy' | 'sell';
interface PlaceFacts {
  readonly intent: OrderIntent;
  readonly preview: VenuePreview;
}
const inOneAction = () => false;
const ORDER_ENTRY_REFUSED = 'trade.chart.order_entry_refused' as const;

export interface VenueChartOrdersProps {
  host: ChartOrderHost | null;
  market: VenueMarket;
  venueName: string;
  movesPostOnly: boolean;
  splits?: (order: VenueOrder) => boolean;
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
  splits = inOneAction,
  owner,
  openOrders,
  run,
  resend,
  onPlaced,
  onChanged,
}: VenueChartOrdersProps) {
  const { t } = chartOrdersCopy.useCopy();
  const refusal = chartOrderRefusal(market, venueName, t);
  const locked = refusal !== null || owner === null;
  const chart = useChartWork(owner);
  const { busy, note, setNote, work, sending, previewed } = chart;
  const moving = useOrderMove({ market, owner, off: refusal, run, splits, postOnly: movesPostOnly, onChanged }, chart);
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<Side>('buy');
  const [price, setPrice] = useState('');
  const [amount, setAmount] = useState('');
  const [lost, setLost] = useState<OrderIntent | null>(null);
  const [cursor, setCursor] = useState<{ y: number; price: string } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; price: string } | null>(null);
  const [drag, setDrag] = useState<{ id: string; y: number; from: number } | null>(null);
  const priceField = useRef<HTMLInputElement>(null);
  const placeDraft = useRef<{ fields: string; id: string } | null>(null);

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
      asset: market.baseAsset,
      price: displayAmount(order?.price ?? intent.price),
      status: order?.status ?? '',
    };
    setOpen(false);
    setPrice('');
    setNote({ tone: 'good', text: order && !isResting(order.status) ? t('Placed filled', words) : t('Placed', words) });
  };

  const sendAgain = () =>
    void work(async () => {
      if (!lost) return;
      answered(lost, await resend(lost).catch(() => NO_ANSWER));
    });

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
    moving.move(order, venuePriceAt(host.main.coordinateToPrice(y - pricePane(host).top), market));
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
                    asset: market.baseAsset,
                    price: displayAmount(order.price),
                  })}
                  onPointerDown={(event) => onHandleDown(event, order)}
                  onPointerMove={onHandleMove}
                  onPointerUp={(event) => onHandleUp(event, order)}
                  onPointerCancel={onHandleCancel}
                  onLostPointerCapture={onHandleCancel}
                >
                  {sideWord(order.side)} {displayAmount(order.remaining)} {market.baseAsset}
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
  const shownNote: ChartNote | null = unread !== null ? { tone: 'bad', text: unread } : note;
  const placeShown = placing.shown;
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
              label={t('Amount', { base: market.baseAsset })}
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
              asset: market.baseAsset,
              price: displayAmount(placeShown.intent.price),
            })}
          </p>
          <p data-testid="chart-review-lock" data-lock={placeShown.preview.lock.amount} data-lock-asset={placeShown.preview.lock.asset}>
            {t('Review lock', {
              lock: `${amountAtStep(placeShown.preview.lock.amount, placeShown.preview.lock.asset)} ${placeShown.preview.lock.asset}`,
              venueFee: feeSaid(t, placeShown.preview.venueFee),
              builderFee: feeSaid(t, placeShown.preview.builderFee),
            })}
          </p>
        </SendReviewSheet>
      )}
      {lost && (
        <Button tone="secondary" size="sm" onClick={sendAgain} disabled={busy || locked} data-testid="chart-send-again">
          {t('Send again')}
        </Button>
      )}
      {moving.answers}
      {shownNote && !placeShown && !moving.shown && (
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
