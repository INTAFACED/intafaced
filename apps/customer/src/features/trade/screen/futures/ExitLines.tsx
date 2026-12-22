import { useSummit } from '../summit/summit-context';
import type { ChartOrderLine } from '../chart/PriceChart';
import { useContext, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Button, ChartMark, ChartOverlay } from '@intafaced/ui/lit';
import { displayAmount, parseAmount } from '../../../../shared/money';
import { clearTopOf, useChartOverlay, useChartPricesInView } from '../../../../shared/chart-overlay';
import { chartValue } from '../../../../shared/chart-value';
import { observeResize, useContainerQueryWidth, useWhenSet } from '../../../../shared/outside';
import type { VenueMarket, VenueOrder, VenuePosition } from '../../venue-api';
import { useSendReview, type ReviewCheck, type ReviewRead } from '../../venue/use-send-review';
import { useVenueApi } from '../../venue/VenueKit';
import { ExitLineReview, type ExitReview, type LineKind } from './ExitLineReview';
import { useHeldExit, type HeldExit } from './use-held-exit';
import { useMoveTrigger } from './use-move-trigger';
import { useNewStop } from './use-new-stop';
import type { ChartOrderHost } from '../../../charts';
import { pricePane } from '../../../charts';
import { BreakevenAnswer } from './BreakevenAnswer';
import type { BreakevenNote } from './use-breakeven';
import { closableSize, exitOf, netAt, openingStop, rAt, samePrice, stopPricesOf, type FeeBasis } from './exit-figures';
import { resultWords, rWords } from './exit-line-words';
import { exitLinesCopy } from './exit-lines-copy';
import { venuePriceAt } from './chart-price';
import { useDeskView } from './desk-view';
import { ChartLookContext, drawsOrderKind, orderKindOf } from '../../../charts';
import { chartOwnLabel, LABEL_START_PX, placeKey, placeLabel, type PlacedLabel } from './label-rows';
import { useExitSigner } from './VenueProtect';
import { closingSide, protectionClientId } from './venue-protect-logic';

type Draft = { symbol: string; kind: LineKind; to: string; venueClientOrderId: string | null };
type Waiting = { symbol: string; kind: LineKind; to: string };
type Drag = { kind: LineKind; y: number; from: number };
type Note = { symbol: string; tone: 'good' | 'bad'; text: string; code?: string | null; held?: HeldExit };

const DRAG_MIN_PX = 4;
const ROOM_FOR_RESULTS_PX = 560;
const TOUCH_APART_PX = 46;
const TOUCH_CSS_PRESS_BOX_ROOM_MAX_PX = 1023;
const VOLUME_LEGEND_PARTS = '[data-testid="perps-chart-volume"] > *';
const SENT_WORDS = { stop: 'Stop moved', target: 'Target moved', entry: 'Stop placed' } as const;
const ROLE = { stop: 'stop_loss', entry: 'stop_loss', target: 'take_profit' } as const;
const KIND_WORDS = { stop: 'kind_stop_loss', target: 'kind_take_profit' } as const;
const NOTE_CLASS = { good: 'lt-note lt-note-good', bad: 'lt-note lt-note-bad' } as const;

const deviceStore = (): Storage | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

export interface ExitLinesProps {
  entry?: ChartOrderLine['entry'];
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
  entry,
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
  const { hideBalances } = useDeskView();
  const tag = useSummit() ? entry : undefined;
  const roomWidth = useContainerQueryWidth(host?.element.parentElement ?? null, 'room');
  const pressBoxes = roomWidth === null || roomWidth <= TOUCH_CSS_PRESS_BOX_ROOM_MAX_PX;
  const venue = useVenueApi();
  const exitSigner = useExitSigner(owner);
  const moveTrigger = useMoveTrigger(owner);
  const placeStop = useNewStop(owner);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [note, setNote] = useState<Note | null>(null);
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
    return observeResize(el, read);
  };
  useChartOverlay(host, { onCrosshair: () => undefined, onContextMenu: () => undefined });

  const stop = position ? exitOf(position, openOrders, 'stop_loss') : null;
  const target = position ? exitOf(position, openOrders, 'take_profit') : null;
  const look = useContext(ChartLookContext);
  const drawn = (order: VenueOrder | null) => (order && drawsOrderKind(look, orderKindOf(order)) ? order : null);
  const shownStop = drawn(stop);
  const shownTarget = drawn(target);
  const trade = basis?.ok ? basis.trade : null;
  const opened = position ? openingStop(owner, position, trade, stopPricesOf(position, openOrders), deviceStore()) : null;
  const figures = (price: string, exit: VenueOrder | null, of: VenuePosition | null = position) => {
    const size = of ? closableSize(exit, of) : null;
    if (!of || !basis || size === null) return { net: null, r: null };
    const slice = { size, before: '0' };
    const net = netAt(of, price, basis, slice);
    return { net, r: rAt(net, opened ? netAt(of, opened, basis, slice) : null) };
  };

  async function readReview(ask: Draft): Promise<ReviewRead<ExitReview>> {
    const [p, o] = await Promise.all([venue.positions(owner), venue.openOrders(owner)]);
    if (!p.ok || !o.ok) return { ok: false, why: t('Line not read') };
    const { symbol } = ask;
    const held = p.data.value.find((x) => x.symbol === symbol && parseAmount(x.size) > 0n);
    if (!held) return { ok: false, why: t('Line position gone', { symbol }) };
    const facts = { kind: ask.kind, to: ask.to, position: held, readAt: o.data.asOf };
    if (ask.kind === 'entry') {
      const resting = exitOf(held, o.data.value, 'stop_loss')?.trigger;
      if (resting) return { ok: false, why: t('Line stop exists', { symbol, price: displayAmount(resting.price) }) };
      return { ok: true, value: { ...facts, order: null, clientOrderId: protectionClientId(Date.now(), counter.current++) } };
    }
    const order = o.data.value.find((x) => x.venueClientOrderId === ask.venueClientOrderId && x.trigger?.state === 'waiting');
    if (!order) return { ok: false, why: t('Line order gone') };
    return { ok: true, value: { ...facts, order, clientOrderId: null } };
  }

  async function checkReview(reviewed: ExitReview): Promise<ReviewCheck> {
    const { kind, to, position: was, order: wasOrder } = reviewed;
    const now = await readReview({ symbol: was.symbol, kind, to, venueClientOrderId: wasOrder?.venueClientOrderId ?? null });
    if (!now.ok) return { why: now.why };
    if (!now.value) return 'changed';
    const { position: is, order: isOrder } = now.value;
    const same =
      was.side === is.side &&
      samePrice(was.size, is.size) &&
      samePrice(was.entryPrice, is.entryPrice) &&
      (wasOrder === null ||
        (samePrice(wasOrder.trigger?.price, isOrder?.trigger?.price) &&
          samePrice(wasOrder.price, isOrder?.price) &&
          wasOrder.remaining === isOrder?.remaining));
    return same ? 'same' : 'changed';
  }

  const heldNote = (symbol: string, kind: LineKind, to: string): Note => ({
    symbol,
    tone: 'good',
    text: t(SENT_WORDS[kind], { price: displayAmount(to) }),
    held: { symbol, role: ROLE[kind], price: to },
  });

  async function sendReviewed({ kind, to, order, position: held, clientOrderId }: ExitReview): Promise<void> {
    const bad = (text: string, code: string | null = null) => setNote({ symbol: held.symbol, tone: 'bad', text, code });
    setWaiting(null);
    try {
      const chosen = exitSigner();
      if ('refusal' in chosen) return bad(chosen.refusal.message, chosen.refusal.code);
      const request = { owner, symbol: held.symbol, triggerPrice: to, signer: chosen.signer };
      const answer = order
        ? await moveTrigger({ ...request, venueClientOrderId: order.venueClientOrderId! })
        : await placeStop({
            ...request,
            kind: 'stop_loss',
            side: closingSide(held.side),
            quantity: held.size,
            triggerSource: 'mark',
            clientOrderId: clientOrderId!,
          });
      if (answer.ok) return setNote(heldNote(held.symbol, kind, to));
      if (answer.by === 'unfinished') return bad(t('No answer'));
      if (answer.by === 'both') {
        const at = { kind: t(`kind_${ROLE[kind]}`), price: displayAmount(to), from: displayAmount(order?.trigger?.price ?? '') };
        return bad(t('Both rest', { ...at, detail: answer.message }), answer.code);
      }
      if (answer.by === 'earlier') return bad(t('Stop earlier', { price: displayAmount(answer.at) }));
      if (answer.by === 'unknown') {
        setWaiting({ symbol: held.symbol, kind, to: answer.at });
        const price = displayAmount(answer.at);
        return bad(kind === 'entry' ? t('Stop unknown', { price }) : t('Move unknown', { kind: t(KIND_WORDS[kind]), price }));
      }
      bad(t(answer.by === 'venue' && order ? 'Venue refused move' : 'Not moved', { detail: answer.message }), answer.code);
    } catch {
      bad(t('No answer'));
    } finally {
      onChanged();
    }
  }

  const review = useSendReview<Draft, ExitReview>({
    scope: `${owner}:${market.symbol}`,
    read: readReview,
    check: checkReview,
    send: sendReviewed,
    noAnswer: t('Line not read'),
  });
  const busy = review.stage !== 'idle';
  const kept = (busy || review.shown) && draft?.symbol === market.symbol ? draft : null;
  const asked = waiting?.symbol === market.symbol ? waiting : null;
  const heldNow = asked && (asked.kind === 'target' ? target : stop)?.trigger?.price;
  useWhenSet(asked && heldNow && samePrice(heldNow, asked.to) ? asked : null, ({ symbol, kind, to }) => {
    setWaiting(null);
    setNote(heldNote(symbol, kind, to));
  });
  useHeldExit(note?.held ?? null, openOrders, () => setNote(null));

  const liquidation = position?.liquidationPrice.known ? position.liquidationPrice.value : null;
  const inView: string[] = [];
  for (const price of [look.openPositions ? position?.entryPrice : null, shownStop?.trigger?.price, shownTarget?.trigger?.price]) {
    if (price && parseAmount(price) > 0n && !hideBalances) inView.push(price);
  }
  useChartPricesInView(host, inView.map(chartValue), inView.join(','));

  const sheet = review.shown ? (
    <ExitLineReview
      review={review}
      shown={review.shown}
      market={market}
      figures={figures(review.shown.to, review.shown.order, review.shown.position)}
    />
  ) : null;
  if (!host || !position || hideBalances) return sheet;
  const pane = pricePane(host);
  const stage = host.element.parentElement;
  const yOf = (price: string | null | undefined) => {
    const y = price ? host.main.priceToCoordinate(chartValue(price)) : null;
    return y === null ? null : pane.top + y;
  };
  const priceAt = (y: number) => venuePriceAt(host.main.coordinateToPrice(y - pane.top), market);

  const onDown = (event: ReactPointerEvent<HTMLElement>, kind: LineKind) => {
    if (busy) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const y = event.clientY - host.element.getBoundingClientRect().top;
    if (!asked) setNote(null);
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
    const order = kind === 'stop' ? stop : kind === 'target' ? target : null;
    if (!to || (kind === 'entry' ? stop : !order || samePrice(to, order.trigger?.price))) return;
    const next = { symbol: market.symbol, kind, to, venueClientOrderId: order?.venueClientOrderId ?? null };
    setDraft(next);
    void review.open(next);
  };
  const onCancel = () => setDrag(null);

  const dragged = drag ? priceAt(drag.y) : null;
  const plotEnd = host.element.clientWidth - host.main.priceScale().width();
  const brief = !pressBoxes && plotEnd < ROOM_FOR_RESULTS_PX;
  const viewTop = pressBoxes ? pane.top : pane.top + clearTopOf(host.element);
  const wholeInView = (key: 'stop' | 'target' | 'entry', y: number) => {
    const half = pressBoxes ? 0 : (sizes[key]?.h ?? 0) / 2;
    return half === 0 ? y : Math.min(Math.max(y, viewTop + half), pane.top + pane.height - half);
  };
  const beyondView = (y: number, pull: unknown) => !pressBoxes && !pull && (y < viewTop || y > pane.top + pane.height);
  const pulled = (kind: LineKind): { y: number | null; price: string | null } | null =>
    drag?.kind === kind ? { y: drag.y, price: dragged } : kept?.kind === kind ? { y: yOf(kept.to), price: kept.to } : null;
  const draftWords = review.stage === 'sending' ? t('Sending') : t('Not sent');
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
    const pull = pulled(kind);
    const at = pull?.price ?? held;
    const y = pull ? pull.y : yOf(held);
    if (y === null || beyondView(y, pull)) return null;
    const f = figures(at, order);
    const price = displayAmount(at);
    const words =
      brief && !pull
        ? t(kind === 'stop' ? 'Stop line brief' : 'Target line brief', { price })
        : t(kind === 'stop' ? 'Stop line' : 'Target line', {
            price,
            result: resultWords(t, f.net, market.quoteAsset),
            r: rWords(t, f.r),
          });
    return (
      <ChartMark
        key={kind}
        as="button"
        kind="line"
        y={pull ? y : wholeInView(kind, y)}
        x={x}
        ref={measure(kind)}
        data-testid={`exit-line-${kind}`}
        data-side={kind === 'stop' ? 'sell' : 'buy'}
        data-held={held}
        data-price={at}
        data-net={f.net ?? ''}
        data-r={f.r ?? ''}
        data-dragging={drag?.kind === kind ? 'true' : 'false'}
        data-draft={pull ? 'true' : undefined}
        disabled={busy}
        aria-label={t(kind === 'stop' ? 'Stop handle' : 'Target handle', { symbol: market.symbol, price: displayAmount(held) })}
        {...handlers(kind)}
      >
        {words}
        {pull ? ` · ${draftWords}` : ''}
      </ChartMark>
    );
  };

  const entryPull = pulled('entry');
  const entryY = entryPull ? entryPull.y : yOf(position.entryPrice);
  const entryFigures = entryPull?.price ? figures(entryPull.price, null) : null;
  const lineY = (kind: 'stop' | 'target', order: VenueOrder | null) => {
    const held = order?.trigger?.price ?? null;
    if (!held) return null;
    const pull = pulled(kind);
    return pull ? pull.y : yOf(held);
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
  const chartLabelledRows = [
    position.markPrice,
    liquidation,
    ...openOrders.filter((o) => o.symbol === market.symbol && !o.trigger).map((o) => o.price),
  ]
    .map(yOf)
    .filter((y) => y !== null);
  const touching = (sizes.entry?.h ?? 0) / 2 + actions.h / 2 + 2;
  const pressedRows = pressBoxes ? [lineY('stop', shownStop), lineY('target', shownTarget)] : [];
  const besideKey = placed.filter((p) => p.y !== entryY).map((p) => (pressedRows.includes(p.y) ? { ...p, keyKeepsPx: TOUCH_APART_PX } : p));
  const actionsAt = placeKey(
    [...besideKey, ...chartLabelledRows.map((y) => chartOwnLabel(y, plotEnd))],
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
            {entryY !== null && look.openPositions && !beyondView(entryY, entryPull) && (
              <ChartMark
                as="button"
                kind="line"
                y={entryPull ? entryY : wholeInView('entry', entryY)}
                x={entryX}
                ref={measure('entry')}
                data-testid="exit-line-entry"
                data-entry-side={tag && !entryPull ? position.side : undefined}
                data-price={entryPull?.price ?? position.entryPrice}
                data-net={entryFigures?.net ?? ''}
                data-dragging={drag?.kind === 'entry' ? 'true' : 'false'}
                data-draft={entryPull ? 'true' : undefined}
                disabled={busy || !!stop}
                aria-label={t(stop ? 'Entry handle' : 'Entry handle drag', {
                  symbol: market.symbol,
                  price: displayAmount(position.entryPrice),
                })}
                {...(stop ? {} : handlers('entry'))}
              >
                {entryPull?.price ? (
                  `${t('New stop line', { price: displayAmount(entryPull.price), result: resultWords(t, entryFigures?.net ?? null, market.quoteAsset) })} · ${draftWords}`
                ) : tag ? (
                  <span className="sm-position-tag">
                    <span>
                      {tag.side} {tag.size}
                    </span>
                    {tag.result && <span data-sign={tag.result.startsWith('-') ? 'down' : 'up'}>{tag.result}</span>}
                  </span>
                ) : (
                  t('Entry line', { price: displayAmount(position.entryPrice) })
                )}
              </ChartMark>
            )}
            {entryY !== null && look.openPositions && drag === null && kept === null && (actionsAt.free || pressBoxes) && (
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
                  disabled={busy || breakevenBusy || (asked !== null && asked.kind !== 'target')}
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
      {sheet}
      {review.problem && !review.shown ? (
        <p className={NOTE_CLASS.bad} role="alert" data-testid="exit-lines-problem">
          {review.problem}
        </p>
      ) : null}
      <BreakevenAnswer note={breakevenNote} openOrders={openOrders} />
      {note?.symbol === market.symbol && (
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
