import { useContext, useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { chartValue } from '../../../../shared/chart-value';
import { createPortal } from 'react-dom';
import { useDataEnv } from '../../../../data/hooks';
import { fmtAmount, fmtPrice } from '../../../../data/format';
import { useSession } from '../../../session';
import { draftSchema, type Draft, type Order, type Preview } from '../../../trade';
import { useDeskApi, useOpenOrders, useRefreshPrivate } from '../../../trade';
import type { DeskMarket } from '../../../trade';
import { asReplacement, previewIsOrderable } from '../../../trade';
import { replaceKey } from '../../../trade';
import { resendOrder } from '../../../trade';
import { forgetReviewId, reviewIdFor } from '../../../trade';
import type { ChartHost } from '../chart-host';
import { chartsCopy } from '../copy';
import { OWNER_VALUE_UNSET } from '../owner-values';
import { ChartLookContext, drawsOrderKind } from '../chart-look';
import { onTick, protectionCheck, samePrice, snapToTick } from './chart-orders';
import './chart-trading.css';
import { pricePane, useChartOverlay, useChartPriceLines, type PricePaneHost } from '../../../../shared/chart-overlay';
import { Button, Field, Select } from '../deps';

type Side = 'buy' | 'sell';
type Note = { tone: 'good' | 'bad'; text: string; code?: string };
type Move =
  | { stage: 'protect'; order: Order; price: string; distance: string; limit: string }
  | { stage: 'review'; order: Order; price: string; draft: Draft; preview: Preview };

const ORDER_ENTRY_REFUSED = 'trade.chart.order_entry_refused' as const;

export interface ChartTradingProps {
  host: ChartHost | null;
  market: DeskMarket;
  refusal: string | null;
  protectionBps: number | null;
  protectionWhy?: 'loading' | 'unavailable' | 'unset' | null;
  replaying?: boolean;
  orderButton?: boolean;
}

const DRAG_MIN_PX = 4;

const isLineOrder = (order: Order, symbol: string): order is Order & { price: string } =>
  order.symbol === symbol && order.type === 'limit' && order.price !== null && order.price !== undefined;

export { pricePane, type PricePaneHost };

export function ChartTrading({
  host,
  market,
  refusal,
  protectionBps,
  protectionWhy = null,
  replaying = false,
  orderButton = true,
}: ChartTradingProps) {
  const { t } = chartsCopy.useCopy();
  const { userId, api: client } = useSession();
  const env = useDataEnv();
  const api = useDeskApi();
  const openOrders = useOpenOrders(userId !== null);
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<Side>('buy');
  const [price, setPrice] = useState('');
  const [amount, setAmount] = useState('');
  const [review, setReview] = useState<{ draft: Draft; preview: Preview } | null>(null);
  const [lost, setLost] = useState<Draft | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [move, setMove] = useState<Move | null>(null);
  const [cursor, setCursor] = useState<{ y: number; price: string } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; price: string } | null>(null);
  const [drag, setDrag] = useState<{ id: string; y: number; from: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const priceField = useRef<HTMLInputElement>(null);
  const locked = refusal !== null || replaying;
  const signedIn = userId !== null;

  const look = useContext(ChartLookContext);
  const drawsLimits = drawsOrderKind(look, 'limit');
  const lineOrders = useMemo(
    () =>
      openOrders.status === 'ready' && drawsLimits
        ? openOrders.data.filter((order): order is Order & { price: string } => isLineOrder(order, market.symbol))
        : [],
    [openOrders, market.symbol, drawsLimits],
  );
  const refreshOrders = useRefreshPrivate();

  useChartOverlay(signedIn ? host : null, {
    onCrosshair: (param) => {
      if (!host || !param.point) return;
      const pane = pricePane(host);
      if (param.paneIndex !== undefined && param.paneIndex !== pane.index) return setCursor(null);
      const at = host.main.coordinateToPrice(param.point.y);
      const snapped = at === null ? null : snapToTick(at, host.tickSize);
      setCursor(snapped ? { y: pane.top + param.point.y, price: snapped } : null);
    },
    onContextMenu: (event) => {
      if (!host) return;
      const box = host.element.getBoundingClientRect();
      const y = event.clientY - box.top;
      const pane = pricePane(host);
      if (y < pane.top || y > pane.top + pane.height) return setMenu(null);
      const at = host.main.coordinateToPrice(y - pane.top);
      const snapped = at === null ? null : snapToTick(at, host.tickSize);
      if (snapped) setMenu({ x: event.clientX - box.left, y, price: snapped });
    },
  });

  const projected = open && signedIn && !locked && onTick(price, market.tickSize) ? price : null;

  const lineKey = `${projected ?? ''}|${side}|${lineOrders.map((o) => `${o.id}:${o.price}:${o.remaining}`).join(',')}`;
  const tone = (s: Side) => (s === 'buy' ? '--market-up' : '--market-down');
  useChartPriceLines(
    host,
    [
      ...(projected
        ? [
            {
              price: chartValue(projected),
              token: tone(side),
              lineWidth: 1,
              lineStyle: 2,
              title: t(side === 'buy' ? 'Chart preview buy' : 'Chart preview sell'),
            },
          ]
        : []),
      ...lineOrders.map((order) => ({
        price: chartValue(order.price),
        token: tone(order.side),
        lineWidth: 2,
        lineStyle: 0,
        title: `${t(order.side === 'buy' ? 'Buy' : 'Sell')} ${order.remaining}`,
      })),
    ],
    lineKey,
  );

  const openTicketAt = (at: string, as?: Side) => {
    if (locked) return;
    setMenu(null);
    setOpen(true);
    setPrice(at);
    if (as) setSide(as);
    setReview(null);
    setNote(null);
    requestAnimationFrame(() => priceField.current?.focus());
  };

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };

  const place = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (locked || !userId) return;
    void run(async () => {
      setNote(null);
      const body = {
        symbol: market.symbol,
        side,
        type: 'limit' as const,
        amount: amount.trim(),
        price: price.trim(),
        timeInForce: 'GTC' as const,
        postOnly: false,
      };
      const parsed = draftSchema.safeParse({ ...body, clientOrderId: 'chart-check' });
      if (!parsed.success || !onTick(body.price, market.tickSize)) {
        setNote({ tone: 'bad', text: t('Chart order invalid', { tick: market.tickSize }) });
        return;
      }
      const draft: Draft = { ...parsed.data, clientOrderId: reviewIdFor(userId, body) };
      env.poller.recordExternalRequest();
      const answer = await api.preview(draft);
      if (!answer.ok) return setNote({ tone: 'bad', text: answer.message ?? t('Chart order unchecked') });
      if (!previewIsOrderable(answer.data))
        return setNote({ tone: 'bad', text: answer.data.refusals.map((row) => row.message).join(' ') || t('Chart order unchecked') });
      setReview({ draft, preview: answer.data });
    });
  };

  const placed = (order: Order) => {
    forgetReviewId(order.clientOrderId ?? '');
    setReview(null);
    setLost((was) => (was && was.clientOrderId === order.clientOrderId ? null : was));
    setOpen(false);
    setPrice('');
    setNote({
      tone: 'good',
      text: t('Chart order placed', {
        side: t(order.side === 'buy' ? 'Buy' : 'Sell'),
        amount: fmtAmount(order.amount),
        asset: market.base,
        price: fmtPrice(order.price ?? '', market.tickSize),
      }),
    });
    refreshOrders();
  };

  const confirm = () =>
    void run(async () => {
      if (!review) return;
      env.poller.recordExternalRequest(2);
      const result = await api.place(review.draft, review.preview);
      if (result.ok) return placed(result.data);
      if (result.reason === 'changed' && 'preview' in result && result.preview) {
        setReview({ draft: review.draft, preview: result.preview as Preview });
        return setNote({ tone: 'bad', text: t('Chart order changed') });
      }
      if (result.reason === 'uncertain') {
        setLost(review.draft);
        setReview(null);
        return setNote({ tone: 'bad', text: t('Chart order lost') });
      }
      forgetReviewId(review.draft.clientOrderId);
      setReview(null);
      setNote({ tone: 'bad', text: result.message ?? t('Chart order unchecked') });
    });

  const sendAgain = () =>
    void run(async () => {
      if (!lost) return;
      env.poller.recordExternalRequest();
      const result = await resendOrder(client, lost);
      if (result.ok) return placed(result.order);
      if (result.reason === 'unsure') return setNote({ tone: 'bad', text: t('Chart order lost') });
      forgetReviewId(lost.clientOrderId);
      setLost(null);
      setNote({ tone: 'bad', text: t('Chart order refused') });
    });

  const reviewMove = async (order: Order, to: string) => {
    const draft = draftSchema.safeParse({
      symbol: order.symbol,
      side: order.side,
      type: 'limit',
      amount: order.remaining,
      price: to,
      timeInForce: 'GTC',
      postOnly: false,
      clientOrderId: replaceKey(order.id, to, order.remaining),
    });
    if (!draft.success) return setNote({ tone: 'bad', text: t('Chart order unchecked') });
    env.poller.recordExternalRequest();
    const answer = await api.preview(draft.data);
    if (!answer.ok) return setNote({ tone: 'bad', text: answer.message ?? t('Chart order unchecked') });
    const preview = asReplacement(answer.data);
    if (!previewIsOrderable(preview))
      return setNote({ tone: 'bad', text: preview.refusals.map((row) => row.message).join(' ') || t('Chart order unchecked') });
    setMove({ stage: 'review', order, price: to, draft: draft.data, preview });
  };

  const dropped = (order: Order, y: number) =>
    void run(async () => {
      setNote(null);
      if (!host || locked) return;
      const at = host.main.coordinateToPrice(y - pricePane(host).top);
      const to = at === null ? null : snapToTick(at, market.tickSize);
      if (!to || samePrice(to, order.price ?? '')) return;
      const ticker = await api.ticker(market.symbol);
      const last = ticker.ok ? (ticker.data.last ?? ticker.data.close) : null;
      const check = protectionCheck(to, last, protectionBps);
      if (check.kind === 'unset')
        return protectionWhy === 'unset'
          ? setNote({ tone: 'bad', text: t('Chart protection unset'), code: OWNER_VALUE_UNSET })
          : setNote({ tone: 'bad', text: t('Chart protection unread') });
      if (check.kind === 'no-reference') return setNote({ tone: 'bad', text: t('Chart protection no last') });
      if (check.kind === 'beyond') return setMove({ stage: 'protect', order, price: to, distance: check.distance, limit: check.limit });
      await reviewMove(order, to);
    });

  const confirmMove = () =>
    void run(async () => {
      if (!move || move.stage !== 'review') return;
      env.poller.recordExternalRequest(2);
      const result = await api.replace(move.order, move.draft, move.preview, (fresh) => previewIsOrderable(asReplacement(fresh)));
      if (!result.ok && result.reason === 'changed' && 'preview' in result && result.preview) {
        setMove({ ...move, preview: asReplacement(result.preview) });
        return setNote({ tone: 'bad', text: t('Chart order changed') });
      }
      setMove(null);
      refreshOrders();
      if (result.ok && result.data.accepted && result.data.replacement)
        return setNote({
          tone: 'good',
          text: t('Chart order moved', { price: fmtPrice(result.data.replacement.price ?? move.price, market.tickSize) }),
        });
      if (result.ok) return setNote({ tone: 'bad', text: t('Chart order not moved') });
      setNote({
        tone: 'bad',
        text: result.reason === 'uncertain' ? t('Chart move uncertain') : (result.message ?? t('Chart order not moved')),
      });
    });

  const onHandleDown = (event: ReactPointerEvent<HTMLButtonElement>, order: Order) => {
    if (locked || busy || !host) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const top = host.element.getBoundingClientRect().top;
    setDrag({ id: order.id, y: event.clientY - top, from: event.clientY - top });
  };
  const onHandleCancel = () => setDrag(null);
  const onHandleMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!drag || !host) return;
    setDrag({ ...drag, y: event.clientY - host.element.getBoundingClientRect().top });
  };
  const onHandleUp = (event: ReactPointerEvent<HTMLButtonElement>, order: Order) => {
    if (!drag || !host) return;
    const y = event.clientY - host.element.getBoundingClientRect().top;
    const from = drag.from;
    setDrag(null);
    if (Math.abs(y - from) < DRAG_MIN_PX) return;
    dropped(order, y);
  };

  const stage = host?.element.parentElement ?? null;
  const paneTop = host ? pricePane(host).top : 0;
  const yOf = (value: string | null | undefined) => {
    const y = host && value ? host.main.priceToCoordinate(chartValue(value)) : null;
    return y === null ? null : paneTop + y;
  };
  const projectedY = yOf(projected);

  const overlay =
    stage && host && signedIn
      ? createPortal(
          <div
            className="ct-overlay"
            data-testid="chart-trading-overlay"
            data-pane-top={paneTop}
            data-pane-height={host ? pricePane(host).height : 0}
          >
            {projected && projectedY !== null && (
              <div
                className="ct-line ct-line--preview"
                data-testid="chart-preview-line"
                data-side={side}
                data-price={projected}
                style={{ insetBlockStart: `${projectedY}px` }}
              >
                {t(side === 'buy' ? 'Chart preview buy' : 'Chart preview sell')} · {fmtPrice(projected, market.tickSize)} ·{' '}
                {t('Chart preview not placed')}
              </div>
            )}
            {lineOrders.map((order) => {
              const y = drag?.id === order.id ? drag.y : yOf(order.price);
              if (y === null) return null;
              return (
                <Button
                  tone="bare"
                  key={order.id}
                  type="button"
                  className="ct-line ct-line--order"
                  data-testid="chart-order-line"
                  data-order-id={order.id}
                  data-side={order.side}
                  data-price={order.price ?? ''}
                  data-amount={order.remaining}
                  disabled={locked}
                  aria-label={t('Chart order line', {
                    side: t(order.side === 'buy' ? 'Buy' : 'Sell'),
                    amount: order.remaining,
                    asset: market.base,
                    price: fmtPrice(order.price ?? '', market.tickSize),
                  })}
                  style={{ insetBlockStart: `${y}px` }}
                  onPointerDown={(event) => onHandleDown(event, order)}
                  onPointerMove={onHandleMove}
                  onPointerUp={(event) => onHandleUp(event, order)}
                  onPointerCancel={onHandleCancel}
                  onLostPointerCapture={onHandleCancel}
                >
                  {t(order.side === 'buy' ? 'Buy' : 'Sell')} {order.remaining} {market.base}
                </Button>
              );
            })}
            {cursor && !locked && orderButton && (
              <Button
                tone="bare"
                type="button"
                className="ct-plus"
                data-testid="chart-axis-plus"
                data-price={cursor.price}
                aria-label={t('Chart create at', { price: fmtPrice(cursor.price, market.tickSize) })}
                style={{ insetBlockStart: `${cursor.y}px` }}
                onClick={() => openTicketAt(cursor.price)}
              >
                +
              </Button>
            )}
            {menu && !locked && (
              <div
                className="ct-menu"
                role="menu"
                aria-label={t('Chart order menu')}
                style={{ insetBlockStart: `${menu.y}px`, insetInlineStart: `${menu.x}px` }}
              >
                <Button tone="bare" type="button" role="menuitem" onClick={() => openTicketAt(menu.price, 'buy')}>
                  {t('Chart menu buy', { price: fmtPrice(menu.price, market.tickSize) })}
                </Button>
                <Button tone="bare" type="button" role="menuitem" onClick={() => openTicketAt(menu.price, 'sell')}>
                  {t('Chart menu sell', { price: fmtPrice(menu.price, market.tickSize) })}
                </Button>
                <Button tone="bare" type="button" role="menuitem" onClick={() => setMenu(null)}>
                  {t('Chart menu close')}
                </Button>
              </div>
            )}
          </div>,
          stage,
        )
      : null;

  if (!signedIn)
    return (
      <div className="lt-toolbar" data-testid="chart-trading">
        <p className="cw-note">{t('Chart trading signed out')}</p>
      </div>
    );

  return (
    <div className="lt-toolbar" data-testid="chart-trading" data-locked={locked ? 'true' : 'false'}>
      {overlay}
      {refusal === null && replaying && (
        <p className="cw-note" role="status" data-testid="chart-trading-replay">
          {t('Chart trading replay')}
        </p>
      )}
      {refusal !== null && (
        <p className="cw-note" role="status" data-testid="chart-trading-refusal" data-code={ORDER_ENTRY_REFUSED}>
          {refusal}
        </p>
      )}
      <Button tone="bare" type="button" aria-expanded={open} disabled={locked} onClick={() => setOpen((v) => !v)}>
        {t('Order on chart')}
      </Button>
      {open && (
        <form className="ct-ticket" aria-label={t('Chart order ticket')} onSubmit={place}>
          <fieldset disabled={locked || busy}>
            <Select
              className="cw-select cw-select--inline"
              label={t('Chart side')}
              value={side}
              onChange={(value) => {
                setSide(value as Side);
                setReview(null);
              }}
              options={[
                { value: 'buy', label: t('Buy') },
                { value: 'sell', label: t('Sell') },
              ]}
            />
            <Field
              ref={priceField}
              className="cw-select cw-select--inline"
              label={t('Chart limit price', { quote: market.quote })}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={price}
              onChange={(event) => {
                setPrice(event.target.value);
                setReview(null);
              }}
            />
            <Field
              className="cw-select cw-select--inline"
              label={t('Chart amount', { base: market.base })}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              onChange={(event) => {
                setAmount(event.target.value);
                setReview(null);
              }}
            />
            <Button tone="bare" type="submit">
              {t('Place')}
            </Button>
          </fieldset>
        </form>
      )}
      {review && (
        <div className="lt-toolbar" role="dialog" aria-label={t('Chart review order')} data-testid="chart-order-review">
          <p>
            {t('Chart review line', {
              side: t(review.draft.side === 'buy' ? 'Buy' : 'Sell'),
              amount: review.draft.amount,
              asset: market.base,
              price: fmtPrice(review.draft.price ?? '', market.tickSize),
            })}
          </p>
          <p>
            {t('Chart review hold', {
              hold: fmtAmount(review.preview.holdAmount ?? ''),
              holdAsset: review.preview.holdAsset ?? '',
              fee: fmtAmount(review.preview.estimatedFee ?? ''),
              feeAsset: review.preview.feeAsset ?? '',
            })}
          </p>
          <Button tone="bare" type="button" onClick={confirm} disabled={busy || locked}>
            {t('Confirm')}
          </Button>
          <Button tone="bare" type="button" onClick={() => setReview(null)} disabled={busy}>
            {t('Cancel')}
          </Button>
        </div>
      )}
      {lost && (
        <Button tone="bare" type="button" onClick={sendAgain} disabled={busy || locked} data-testid="chart-send-again">
          {t('Chart send again')}
        </Button>
      )}
      {move?.stage === 'protect' && (
        <div className="lt-toolbar" role="alertdialog" aria-label={t('Chart protection title')} data-testid="chart-protection">
          <p>{t('Chart protection ask', { price: fmtPrice(move.price, market.tickSize), distance: move.distance, limit: move.limit })}</p>
          <Button tone="bare" type="button" disabled={busy || locked} onClick={() => void run(() => reviewMove(move.order, move.price))}>
            {t('Chart protection continue')}
          </Button>
          <Button tone="bare" type="button" onClick={() => setMove(null)} disabled={busy}>
            {t('Cancel')}
          </Button>
        </div>
      )}
      {move?.stage === 'review' && (
        <div className="lt-toolbar" role="dialog" aria-label={t('Chart review move')} data-testid="chart-move-review">
          <p>
            {t('Chart move line', {
              side: t(move.order.side === 'buy' ? 'Buy' : 'Sell'),
              amount: move.order.remaining,
              asset: market.base,
              from: fmtPrice(move.order.price ?? '', market.tickSize),
              to: fmtPrice(move.price, market.tickSize),
            })}
          </p>
          <p>{t('Chart move note')}</p>
          <Button tone="bare" type="button" onClick={confirmMove} disabled={busy || locked}>
            {t('Confirm')}
          </Button>
          <Button tone="bare" type="button" onClick={() => setMove(null)} disabled={busy}>
            {t('Cancel')}
          </Button>
        </div>
      )}
      {note && (
        <p className="cw-note" role="status" data-testid="chart-trading-note" data-tone={note.tone} data-code={note.code}>
          {note.text}
        </p>
      )}
    </div>
  );
}
