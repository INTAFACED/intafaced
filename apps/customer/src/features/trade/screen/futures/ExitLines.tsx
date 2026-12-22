import { useOnDesk } from '../summit/on-desk';
import type { ChartOrderLine } from '../chart/PriceChart';
import { useContext, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Button, ChartMark, ChartOverlay } from '@intafaced/ui/lit';
import { displayAmount, parseAmount } from '../../../../shared/money';
import { priceAtTick } from '../../venue/own-step';
import { clearTopOf, scaleWidthOf, useChartOverlay, useChartPricesInView } from '../../../../shared/chart-overlay';
import { chartValue } from '../../../../shared/chart-value';
import { observeResize, useContainerQueryWidth, useWhenSet } from '../../../../shared/outside';
import type { VenueMarket, VenueOrder, VenuePosition } from '../../venue-api';
import { useSendReview } from '../../venue/use-send-review';
import { useExitFacts, type ExitDraft } from './use-exit-facts';
import { ExitLineReview, type ExitReview, type LineKind } from './ExitLineReview';
import { useHeldExit, type HeldExit } from './use-held-exit';
import { useMoveTrigger } from './use-move-trigger';
import { exitMoved, withAcceptedMoves } from './accepted-moves';
import { useNewStop } from './use-new-stop';
import type { ChartOrderHost } from '../../../charts';
import { pricePane } from '../../../charts';
import { AtMark } from './at-mark';
import { BreakevenAnswer } from './BreakevenAnswer';
import type { BreakevenNote } from './use-breakeven';
import { closableSize, exitOf, netAt, openingStop, rAt, samePrice, stopPricesOf, type FeeBasis } from './exit-figures';
import { resultWords, rWords } from './exit-line-words';
import { exitLinesCopy, useEntryStopName } from './exit-lines-copy';
import { venuePriceAt } from './chart-price';
import { useDeskView } from './desk-view';
import { ChartLookContext, drawsOrderKind, orderKindOf, useTagRail, type ExitTags } from '../../../charts';
import { chartTagsCopy } from '../perps/chart-tags-copy';
import { clearOfBar, useOpenBar } from '../perps/drawing-bar-room';
import { chartOwnLabel, LABEL_START_PX, placeKey, placeLabel, type PlacedLabel } from './label-rows';
import { useExitSigner } from './VenueProtect';
import { closingSide } from './venue-protect-logic';
import { VENUE_POLL_MS } from '../../venue/poll';
import { useVenueRead } from '../../venue/shared-read';
import { useVenueApi } from '../../venue/venue-words';
import { coverNow } from './stop-cover';
import { useCoverWords } from './StopCover';

type Draft = ExitDraft;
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

const LABEL_TALL_PX = 18;

function barsUnder({ chart, main }: ChartOrderHost, box: { left: number; right: number; top: number; bottom: number }): boolean {
  const time = chart.timeScale();
  const first = time.coordinateToLogical(box.left);
  const last = time.coordinateToLogical(box.right);
  if (first === null || last === null) return false;
  const y = (price: number | undefined) => (price === undefined ? null : main.priceToCoordinate(price));
  for (let n = Math.max(0, Math.floor(first)); n <= last; n += 1) {
    const bar = main.dataByIndex(n) as { high?: number; low?: number; value?: number } | null;
    const top = y(bar?.high ?? bar?.value);
    const bottom = y(bar?.low ?? bar?.value);
    if (top !== null && bottom !== null && top < box.bottom && bottom > box.top) return true;
  }
  return false;
}

const deviceStore = (): Storage | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

export interface ExitLinesProps {
  entryOf?: (held: VenuePosition) => ChartOrderLine['entry'];
  host: ChartOrderHost | null;
  market: VenueMarket;
  owner: string;
  position: VenuePosition | null;
  openOrders: readonly VenueOrder[];
  lastKnown?: boolean;
  basis: FeeBasis | null;
  breakeven: (symbol: string) => void;
  breakevenBusy: boolean;
  breakevenNote: BreakevenNote | null;
  onChanged: () => void;
}

export function ExitLines({
  entryOf,
  host,
  market,
  owner,
  position,
  openOrders: listed,
  lastKnown = false,
  basis,
  breakeven,
  breakevenBusy,
  breakevenNote,
  onChanged,
}: ExitLinesProps) {
  const { t } = exitLinesCopy.useCopy();
  const move = useEntryStopName();
  const openOrders = withAcceptedMoves(listed);
  const { hideBalances } = useDeskView();
  const onDesk = useOnDesk();
  const tag = onDesk && position ? entryOf?.(position) : undefined;
  const venue = useVenueApi();
  const protections = useVenueRead((signal) => venue.protections(owner, signal), onDesk ? `protections:${owner}` : null, VENUE_POLL_MS);
  const stopReads = { orders: openOrders, protections: protections.data?.protections ?? null };
  const coverWords = useCoverWords(market.baseAsset);
  const bar = useOpenBar(onDesk ? host : null);
  const roomWidth = useContainerQueryWidth(host?.element.parentElement ?? null, 'room');
  const pressBoxes = roomWidth === null || roomWidth <= TOUCH_CSS_PRESS_BOX_ROOM_MAX_PX;
  const facts = useExitFacts(owner, market.tickSize);
  const exitSigner = useExitSigner(owner);
  const moveTrigger = useMoveTrigger(owner);
  const placeStop = useNewStop(owner);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [note, setNote] = useState<Note | null>(null);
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
  const rail = useTagRail();
  const { t: tagWords } = chartTagsCopy.useCopy();
  useChartOverlay(host, rail ? { onContextMenu: () => undefined } : { onCrosshair: () => undefined, onContextMenu: () => undefined });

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
      if (answer.ok) {
        if (order?.trigger) exitMoved(order.venueClientOrderId!, order.trigger.price, to);
        return setNote(heldNote(held.symbol, kind, to));
      }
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
    read: facts.read,
    check: facts.check,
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
  const plotEnd = host.element.clientWidth - scaleWidthOf(host.main);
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

  const underBars = (x: number, y: number, size: { w: number; h: number } | undefined) =>
    size !== undefined &&
    barsUnder(host, { left: x, right: x + size.w, top: y - pane.top - LABEL_TALL_PX / 2, bottom: y - pane.top + LABEL_TALL_PX / 2 });
  const exitLine = (kind: 'stop' | 'target', order: VenueOrder | null, { x, y }: { x: number; y: number | null }) => {
    const held = order?.trigger?.price ?? null;
    if (!held) return null;
    const pull = pulled(kind);
    const at = pull?.price ?? held;
    if (y === null) return null;
    const f = figures(at, order);
    const said = { price: displayAmount(at), result: resultWords(t, f.net, market.quoteAsset) };
    const words =
      brief && !pull
        ? t(kind === 'stop' ? 'Stop line brief' : 'Target line brief', said)
        : onDesk && f.r === null
          ? t(kind === 'stop' ? 'Stop line no r' : 'Target line no r', said)
          : t(kind === 'stop' ? 'Stop line' : 'Target line', { ...said, r: rWords(t, f.r) });
    const quiet =
      rail && !pull ? (
        <span className="exit-label">
          <span>{tagWords(kind === 'stop' ? 'Tag stop' : 'Tag target')}</span>
          <b data-sign={f.net === null ? undefined : f.net.startsWith('-') ? 'down' : 'up'}>{resultWords(t, f.net, market.quoteAsset)}</b>
          {f.r === null ? null : <span>{rWords(t, f.r)}</span>}
        </span>
      ) : null;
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
        data-dragging={drag?.kind === kind ? 'true' : 'false'}
        data-draft={pull ? 'true' : undefined}
        data-quiet={(rail && !pull && underBars(x, y, sizes[kind])) || undefined}
        disabled={busy}
        aria-label={t(kind === 'stop' ? 'Stop handle' : 'Target handle', { symbol: market.symbol, price: displayAmount(held) })}
        title={onDesk && kind === 'stop' ? coverWords(coverNow(lastKnown ? 'unread' : position, stopReads)) : undefined}
        {...handlers(kind)}
      >
        {quiet ?? words}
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
  const place = (key: 'stop' | 'target' | 'entry', lineAt: number | null) => {
    if (lineAt === null || beyondView(lineAt, pulled(key))) return { x: LABEL_START_PX, y: null };
    const size = sizes[key] ?? { w: 0, h: 0 };
    const beside = (y: number, among: PlacedLabel[]) => placeLabel(among, y, size.w, look.stackLabels, volumeLegend);
    const whole = wholeInView(key, lineAt);
    const y = pulled(key) ? lineAt : clearOfBar(bar, whole, beside(whole, [...placed]), size);
    return { x: beside(y, placed), y };
  };
  const stopAt = place('stop', lineY('stop', shownStop));
  const targetAt = place('target', lineY('target', shownTarget));
  const entryAt = place('entry', look.openPositions ? entryY : null);
  const actions = { w: sizes.actions?.w ?? 0, h: sizes.actions?.h ?? 0 };
  const chartLabelledRows = [
    position.markPrice,
    liquidation,
    ...(onDesk ? [shownStop?.trigger?.price, shownTarget?.trigger?.price] : []),
    ...openOrders.filter((o) => o.symbol === market.symbol && !o.trigger).map((o) => o.price),
  ]
    .map(yOf)
    .filter((y) => y !== null);
  const touching = (sizes.entry?.h ?? 0) / 2 + actions.h / 2 + 2;
  const pressedRows = pressBoxes ? [lineY('stop', shownStop), lineY('target', shownTarget)] : [];
  const besideKey = placed
    .filter((p) => p.y !== entryAt.y)
    .map((p) => (pressedRows.includes(p.y) ? { ...p, keyKeepsPx: TOUCH_APART_PX } : p));
  const entryWide = sizes.entry?.w ?? 0;
  const besideEntry = { x: entryAt.x + entryWide, y: entryAt.y ?? 0, free: entryWide > 0 && entryAt.x + entryWide + actions.w < plotEnd };
  const underEntry = placeKey(
    [...besideKey, ...chartLabelledRows.map((y) => chartOwnLabel(y, plotEnd))],
    { row: entryAt.y ?? 0, start: entryAt.x, apart: pressBoxes ? Math.max(touching, TOUCH_APART_PX) : touching },
    actions,
    { top: pane.top, bottom: pane.top + pane.height, end: plotEnd },
  );
  const actionsAt = rail ? besideEntry : underEntry;
  const entryQuiet =
    !!rail && !entryPull && entryAt.y !== null && underBars(entryAt.x, entryAt.y, { w: entryWide + actions.w, h: LABEL_TALL_PX });
  const edges = { top: priceAt(pane.top), bottom: priceAt(pane.top + pane.height) };
  const moving = drag && Math.abs(drag.y - drag.from) >= DRAG_MIN_PX ? drag : null;
  const grip = (kind: LineKind, price: string | null | undefined) => (busy || !price ? {} : { [kind]: { price, hands: handlers(kind) } });
  const exits: ExitTags = {
    grips: {
      ...grip('stop', shownStop?.trigger?.price),
      ...grip('target', shownTarget?.trigger?.price),
      ...(look.openPositions && !stop ? grip('entry', position.entryPrice) : {}),
    },
    draft: moving
      ? { kind: moving.kind, price: dragged ?? '', y: moving.y, sending: false }
      : kept
        ? { kind: kept.kind, price: kept.to, y: null, sending: review.stage === 'sending' }
        : null,
  };
  const overlay =
    stage && pane.height > 0 && edges.top && edges.bottom
      ? createPortal(
          <ChartOverlay
            data-testid="exit-lines-overlay"
            ref={rail ? (el) => (el ? rail.holdExits(exits) : undefined) : undefined}
            data-pane-top={pane.top}
            data-pane-height={pane.height}
            data-price-top={edges.top}
            data-price-bottom={edges.bottom}
          >
            {exitLine('stop', shownStop, stopAt)}
            {exitLine('target', shownTarget, targetAt)}
            {entryAt.y !== null && look.openPositions && (
              <ChartMark
                as="button"
                kind="line"
                y={entryAt.y}
                x={entryAt.x}
                ref={measure('entry')}
                data-testid="exit-line-entry"
                data-entry-side={tag && !entryPull ? position.side : undefined}
                data-price={entryPull?.price ?? position.entryPrice}
                data-net={entryFigures?.net ?? ''}
                data-dragging={drag?.kind === 'entry' ? 'true' : 'false'}
                data-draft={entryPull ? 'true' : undefined}
                data-quiet={entryQuiet || undefined}
                disabled={busy || !!stop}
                aria-label={t(stop ? 'Entry handle' : 'Entry handle drag', {
                  symbol: market.symbol,
                  price: priceAtTick(position.entryPrice, market.tickSize),
                })}
                {...(stop ? {} : handlers('entry'))}
              >
                {entryPull?.price ? (
                  `${t('New stop line', { price: displayAmount(entryPull.price), result: resultWords(t, entryFigures?.net ?? null, market.quoteAsset) })} · ${draftWords}`
                ) : tag ? (
                  <span className="sm-position-tag">
                    <span>{tag.words ?? `${tag.side} ${tag.size}`}</span>
                    {tag.result && (
                      <AtMark position={position}>
                        {(at) => {
                          const result = entryOf?.(at)?.result;
                          return <span data-sign={result?.startsWith('-') ? 'down' : 'up'}>{result}</span>;
                        }}
                      </AtMark>
                    )}
                  </span>
                ) : (
                  t('Entry line', { price: priceAtTick(position.entryPrice, market.tickSize) })
                )}
              </ChartMark>
            )}
            {entryAt.y !== null && look.openPositions && drag === null && kept === null && (actionsAt.free || pressBoxes) && (
              <ChartMark
                kind="menu"
                y={actionsAt.y - actions.h / 2}
                x={actionsAt.x}
                ref={measure('actions')}
                data-testid="exit-line-entry-actions"
                data-quiet={entryQuiet || undefined}
              >
                <Button
                  tone="quiet"
                  size="sm"
                  disabled={busy || breakevenBusy || (asked !== null && asked.kind !== 'target')}
                  aria-label={t(`${move} on chart`, { symbol: market.symbol })}
                  onClick={() => breakeven(market.symbol)}
                >
                  {t(move)}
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
      <BreakevenAnswer note={breakevenNote} openOrders={openOrders} again={() => breakeven(market.symbol)} />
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
