import { useContext, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Button, ChartMark, ChartOverlay } from '@intafaced/ui/lit';
import { displayAmount, displayCents, parseAmount } from '../../../../shared/money';
import { useChartOverlay, useChartPricesInView } from '../../../../shared/chart-overlay';
import { chartValue } from '../../../../shared/chart-value';
import { useContainerQueryWidth } from '../../../../shared/outside';
import type { VenueMarket, VenueOrder, VenuePosition } from '../../venue-api';
import { outcomeText, useVenueApi, useWhenConnected } from '../../venue/VenueKit';
import { useMoveTrigger } from './use-move-trigger';
import { venueCopy } from '../../venue/venue-copy';
import type { ChartOrderHost } from '../../../charts';
import { snapToTick } from '../../../charts';
import { pricePane } from '../../../charts';
import { BreakevenAnswer } from './BreakevenAnswer';
import type { BreakevenNote } from './use-breakeven';
import { exitOf, netAt, openingStop, rAt, samePrice, type FeeBasis } from './exit-figures';
import { exitLinesCopy } from './exit-lines-copy';
import { useDeskView } from './desk-view';
import { ChartLookContext, drawsOrderKind, orderKindOf } from '../../../charts';
import { chartOwnLabel, LABEL_START_PX, placeKey, placeLabel, type PlacedLabel } from './label-rows';
import { refusalOf, useExitSigner, useSignPrepared, type Refusal } from './VenueProtect';
import { closingSide, protectionClientId } from './venue-protect-logic';

type T = ReturnType<typeof exitLinesCopy.useCopy>['t'];
type LineKind = 'stop' | 'target' | 'entry';
type Drag = { kind: LineKind; y: number; from: number };
type Note = { tone: 'good' | 'bad'; text: string; code?: string | null };

const DRAG_MIN_PX = 4;
const TOUCH_APART_PX = 46;
const TOUCH_CSS_PRESS_BOX_ROOM_MAX_PX = 1023;
const VOLUME_LEGEND_PARTS = '[data-testid="perps-chart-volume"] > *';
const NOTE_CLASS = { good: 'lt-note lt-note-good', bad: 'lt-note lt-note-bad' } as const;

const deviceStore = (): Storage | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

function money(t: T, value: string | null, quote: string): string {
  if (value === null) return t('Not known');
  return `${value.startsWith('-') ? '' : '+'}${displayCents(value)} ${quote}`;
}

export interface ExitLinesProps {
  host: ChartOrderHost | null;
  market: VenueMarket;
  owner: string;
  position: VenuePosition | null;
  openOrders: readonly VenueOrder[];
  basis: FeeBasis | null;
  breakeven: (symbol: string) => void;
  breakevenBusy: boolean;
  breakevenNote: BreakevenNote | null;
  onChanged: () => void;
}

export function ExitLines({
  host,
  market,
  owner,
  position,
  openOrders,
  basis,
  breakeven,
  breakevenBusy,
  breakevenNote,
  onChanged,
}: ExitLinesProps) {
  const { t } = exitLinesCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const { hideBalances } = useDeskView();
  const roomWidth = useContainerQueryWidth(host?.element.parentElement ?? null, 'room');
  const pressBoxes = roomWidth === null || roomWidth <= TOUCH_CSS_PRESS_BOX_ROOM_MAX_PX;
  const venue = useVenueApi();
  const sign = useSignPrepared(owner);
  const connected = useWhenConnected(owner);
  const exitSigner = useExitSigner(owner);
  const moveTrigger = useMoveTrigger(owner);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const counter = useRef(0);
  const [sizes, setSizes] = useState<Partial<Record<'stop' | 'target' | 'entry' | 'actions', { w: number; h: number }>>>({});
  const measure = (key: 'stop' | 'target' | 'entry' | 'actions') => (el: HTMLElement | null) => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    const read = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      setSizes((was) => (was[key]?.w === w && was[key]?.h === h ? was : { ...was, [key]: { w, h } }));
    };
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  };
  useChartOverlay(host, { onCrosshair: () => undefined, onContextMenu: () => undefined });

  const stop = position ? exitOf(position, openOrders, 'stop_loss') : null;
  const target = position ? exitOf(position, openOrders, 'take_profit') : null;
  const look = useContext(ChartLookContext);
  const drawn = (order: VenueOrder | null) => (order && drawsOrderKind(look, orderKindOf(order)) ? order : null);
  const shownStop = drawn(stop);
  const shownTarget = drawn(target);
  const opened = position ? openingStop(owner, position, stop?.trigger?.price ?? null, deviceStore()) : null;
  const riskNet = position && opened ? netAt(position, opened, basis ?? { ok: false, missing: 'fees' }) : null;
  const figures = (price: string) => {
    const net = position && basis ? netAt(position, price, basis) : null;
    return { net, r: rAt(net, riskNet) };
  };

  const liquidation = position?.liquidationPrice.known ? position.liquidationPrice.value : null;
  const inView: string[] = [];
  for (const price of [look.openPositions ? position?.entryPrice : null, shownStop?.trigger?.price, shownTarget?.trigger?.price]) {
    if (price && parseAmount(price) > 0n && !hideBalances) inView.push(price);
  }
  useChartPricesInView(host, inView.map(chartValue), inView.join(','));

  if (!host || !position || hideBalances) return null;
  const pane = pricePane(host);
  const stage = host.element.parentElement;
  const yOf = (price: string | null | undefined) => {
    const y = price ? host.main.priceToCoordinate(chartValue(price)) : null;
    return y === null ? null : pane.top + y;
  };
  const priceAt = (y: number) => {
    const at = host.main.coordinateToPrice(y - pane.top);
    return at === null ? null : snapToTick(at, market.tickSize);
  };

  const work = async (fn: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try {
      await fn();
    } catch {
      setNote({ tone: 'bad', text: t('No answer'), code: null });
    } finally {
      working.current = false;
      setBusy(false);
      onChanged();
    }
  };

  const answered = (refusal: Refusal | null, good: string) =>
    setNote(refusal ? { tone: 'bad', text: refusal.message, code: refusal.code } : { tone: 'good', text: good });

  const move = (order: VenueOrder, kind: 'stop' | 'target', to: string) =>
    void work(async () => {
      const chosen = exitSigner();
      if ('refusal' in chosen) return setNote({ tone: 'bad', text: chosen.refusal.message, code: chosen.refusal.code });
      const moved = await moveTrigger({
        owner,
        symbol: market.symbol,
        venueClientOrderId: order.venueClientOrderId!,
        triggerPrice: to,
        signer: chosen.signer,
      });
      if (moved.ok) return answered(null, t(kind === 'stop' ? 'Stop moved' : 'Target moved', { price: displayAmount(to) }));
      if (moved.by === 'unfinished') return setNote({ tone: 'bad', text: t('No answer'), code: null });
      setNote({
        tone: 'bad',
        text: t(moved.by === 'door' ? 'Not moved' : 'Venue refused move', { detail: moved.message }),
        code: moved.code,
      });
    });

  const newStop = (at: string) =>
    void work(async () => {
      const chosen = exitSigner();
      if ('refusal' in chosen) return setNote({ tone: 'bad', text: chosen.refusal.message, code: chosen.refusal.code });
      const clientOrderId = protectionClientId(Date.now(), counter.current++);
      const created = await connected(() =>
        venue.createProtection({
          owner,
          symbol: market.symbol,
          kind: 'stop_loss',
          side: closingSide(position.side),
          quantity: position.size,
          triggerPrice: at,
          triggerSource: 'mark',
          clientOrderId,
          signer: chosen.signer,
        }),
      );
      if (!created.ok) return setNote({ tone: 'bad', text: t('Not moved', { detail: created.message }), code: created.code ?? null });
      if (created.data.restsOn !== 'venue') return setNote({ tone: 'bad', text: t('Stop not on venue') });
      const result = await sign(created.data);
      answered(
        refusalOf(result, (r) => outcomeText(v, r)),
        t('Stop placed', { price: displayAmount(at) }),
      );
    });

  const onDown = (event: ReactPointerEvent<HTMLElement>, kind: LineKind) => {
    if (busy) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const y = event.clientY - host.element.getBoundingClientRect().top;
    setNote(null);
    setDrag({ kind, y, from: y });
  };
  const onMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (!drag) return;
    setDrag({ ...drag, y: event.clientY - host.element.getBoundingClientRect().top });
  };
  const onUp = (event: ReactPointerEvent<HTMLElement>) => {
    if (!drag) return;
    const y = event.clientY - host.element.getBoundingClientRect().top;
    const { kind, from } = drag;
    setDrag(null);
    if (Math.abs(y - from) < DRAG_MIN_PX) return;
    const to = priceAt(y);
    if (!to) return;
    if (kind === 'stop' && stop && !samePrice(to, stop.trigger?.price)) move(stop, 'stop', to);
    if (kind === 'target' && target && !samePrice(to, target.trigger?.price)) move(target, 'target', to);
    if (kind === 'entry' && !stop) newStop(to);
  };
  const onCancel = () => setDrag(null);

  const dragged = drag ? priceAt(drag.y) : null;
  const handlers = (kind: LineKind) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => onDown(event, kind),
    onPointerMove: onMove,
    onPointerUp: onUp,
    onPointerCancel: onCancel,
    onLostPointerCapture: onCancel,
  });

  const exitLine = (kind: 'stop' | 'target', order: VenueOrder | null, x: number) => {
    const held = order?.trigger?.price ?? null;
    if (!held) return null;
    const moving = drag?.kind === kind;
    const at = moving && dragged ? dragged : held;
    const y = moving ? drag.y : yOf(held);
    if (y === null) return null;
    const f = figures(at);
    const words = t(kind === 'stop' ? 'Stop line' : 'Target line', {
      price: displayAmount(at),
      result: money(t, f.net, market.quoteAsset),
      r: f.r === null ? t('R not known') : t('R value', { r: f.r }),
    });
    return (
      <ChartMark
        key={kind}
        as="button"
        kind="line"
        y={y}
        x={x}
        ref={measure(kind)}
        data-testid={`exit-line-${kind}`}
        data-side={kind === 'stop' ? 'sell' : 'buy'}
        data-held={held}
        data-price={at}
        data-net={f.net ?? ''}
        data-r={f.r ?? ''}
        data-dragging={moving ? 'true' : 'false'}
        disabled={busy}
        aria-label={t(kind === 'stop' ? 'Stop handle' : 'Target handle', { symbol: market.symbol, price: displayAmount(held) })}
        {...handlers(kind)}
      >
        {words}
        {moving ? ` · ${t('Not sent')}` : ''}
      </ChartMark>
    );
  };

  const entryY = drag?.kind === 'entry' ? drag.y : yOf(position.entryPrice);
  const entryFigures = drag?.kind === 'entry' && dragged ? figures(dragged) : null;
  const lineY = (kind: 'stop' | 'target', order: VenueOrder | null) => {
    const held = order?.trigger?.price ?? null;
    if (!held) return null;
    return drag?.kind === kind ? drag.y : yOf(held);
  };
  const logoBox = host.element.querySelector('#tv-attr-logo')?.getBoundingClientRect();
  const chartBox = host.element.getBoundingClientRect();
  const row = (box: DOMRect): PlacedLabel => ({
    y: (box.top + box.bottom) / 2 - chartBox.top,
    start: box.left - chartBox.left,
    end: box.right - chartBox.left,
  });
  const volumeLegend = [...(host.element.closest('.chart-body')?.querySelectorAll(VOLUME_LEGEND_PARTS) ?? [])].map((el) =>
    row(el.getBoundingClientRect()),
  );
  const placed: PlacedLabel[] = [...(logoBox ? [row(logoBox)] : []), ...volumeLegend];
  const place = (key: 'stop' | 'target' | 'entry', y: number | null) =>
    y === null ? LABEL_START_PX : placeLabel(placed, y, sizes[key]?.w ?? 0, look.stackLabels, volumeLegend);
  const stopX = place('stop', lineY('stop', shownStop));
  const targetX = place('target', lineY('target', shownTarget));
  const entryX = place('entry', look.openPositions ? entryY : null);
  const actions = { w: sizes.actions?.w ?? 0, h: sizes.actions?.h ?? 0 };
  const plotEnd = host.element.clientWidth - host.main.priceScale().width();
  const chartLabelledRows = [
    position.markPrice,
    liquidation,
    ...openOrders.filter((o) => o.symbol === market.symbol && !o.trigger).map((o) => o.price),
  ]
    .map(yOf)
    .filter((y) => y !== null);
  const touching = (sizes.entry?.h ?? 0) / 2 + actions.h / 2 + 2;
  const actionsAt = placeKey(
    [...placed.filter((p) => p.y !== entryY), ...chartLabelledRows.map((y) => chartOwnLabel(y, plotEnd))],
    { row: entryY ?? 0, start: entryX, apart: pressBoxes ? Math.max(touching, TOUCH_APART_PX) : touching },
    actions,
    { top: pane.top, bottom: pane.top + pane.height, end: plotEnd },
  );
  const edges = { top: priceAt(pane.top), bottom: priceAt(pane.top + pane.height) };
  const overlay =
    stage && pane.height > 0 && edges.top && edges.bottom
      ? createPortal(
          <ChartOverlay
            data-testid="exit-lines-overlay"
            data-pane-top={pane.top}
            data-pane-height={pane.height}
            data-price-top={edges.top}
            data-price-bottom={edges.bottom}
          >
            {exitLine('stop', shownStop, stopX)}
            {exitLine('target', shownTarget, targetX)}
            {entryY !== null && look.openPositions && (
              <ChartMark
                as="button"
                kind="line"
                y={entryY}
                x={entryX}
                ref={measure('entry')}
                data-testid="exit-line-entry"
                data-price={drag?.kind === 'entry' && dragged ? dragged : position.entryPrice}
                data-net={entryFigures?.net ?? ''}
                data-dragging={drag?.kind === 'entry' ? 'true' : 'false'}
                disabled={busy || !!stop}
                aria-label={t(stop ? 'Entry handle' : 'Entry handle drag', {
                  symbol: market.symbol,
                  price: displayAmount(position.entryPrice),
                })}
                {...(stop ? {} : handlers('entry'))}
              >
                {drag?.kind === 'entry' && dragged
                  ? `${t('New stop line', { price: displayAmount(dragged), result: money(t, entryFigures?.net ?? null, market.quoteAsset) })} · ${t('Not sent')}`
                  : t('Entry line', { price: displayAmount(position.entryPrice) })}
              </ChartMark>
            )}
            {entryY !== null && look.openPositions && drag === null && (
              <ChartMark
                kind="menu"
                y={actionsAt.y - actions.h / 2}
                x={actionsAt.x}
                ref={measure('actions')}
                data-testid="exit-line-entry-actions"
              >
                <Button
                  tone="quiet"
                  size="sm"
                  disabled={busy || breakevenBusy}
                  aria-label={t('Breakeven on chart', { symbol: market.symbol })}
                  onClick={() => breakeven(market.symbol)}
                >
                  {t('Breakeven')}
                </Button>
              </ChartMark>
            )}
          </ChartOverlay>,
          stage,
        )
      : null;

  return (
    <div className="lt-stack-tight lt-tight" data-testid="exit-lines">
      {overlay}
      <BreakevenAnswer note={breakevenNote} />
      {note && (
        <p
          className={NOTE_CLASS[note.tone]}
          role="status"
          data-testid="exit-lines-note"
          data-tone={note.tone}
          data-code={note.code ?? undefined}
        >
          {note.text}
        </p>
      )}
    </div>
  );
}
