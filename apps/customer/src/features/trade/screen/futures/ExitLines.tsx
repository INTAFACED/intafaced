import { useSummit } from '../summit/summit-context';
import { useAppProduct } from '@intafaced/ui/product';
import type { ChartOrderLine } from '../chart/PriceChart';
import { useContext, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Button, ChartMark, ChartOverlay } from '@intafaced/ui/lit';
import { displayAmount, parseAmount } from '../../../../shared/money';
import { priceAtTick } from '../../venue/own-step';
import { clearTopOf, useChartOverlay, useChartPricesInView } from '../../../../shared/chart-overlay';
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
import { closableSize, exitOf, netAt, openingStop, rAt, restingExits, samePrice, stopPricesOf, type FeeBasis } from './exit-figures';
import { resultWords, rWords } from './exit-line-words';
import { exitLinesCopy } from './exit-lines-copy';
import { venuePriceAt } from './chart-price';
import { useDeskView } from './desk-view';
import { ChartLookContext, drawsOrderKind, orderKindOf } from '../../../charts';
import { clearOfBar, useOpenBar } from '../perps/drawing-bar-room';
import { chartOwnLabel, LABEL_START_PX, placeKey, placeLabel, type PlacedLabel } from './label-rows';
import { PointedPrice, type PointedAnswer } from './PointedPrice';
import type { StartTrade } from './PointedTrade';
import { useRiskAmount } from './risk-amount';
import { pointedExit, sideAt, targetSize } from './point-price';
import { useExitSigner } from './VenueProtect';
import { closingSide } from './venue-protect-logic';
import { deskName } from '../../venue/desk-name';

type Draft = ExitDraft;
type Waiting = { symbol: string; kind: LineKind; to: string };
type Drag = { kind: LineKind; y: number; from: number };
type Note = { symbol: string; tone: 'good' | 'bad'; text: string; code?: string | null; held?: HeldExit };

const DRAG_MIN_PX = 4;
const ROOM_FOR_RESULTS_PX = 560;
const TOUCH_APART_PX = 46;
const TOUCH_CSS_PRESS_BOX_ROOM_MAX_PX = 1023;
const VOLUME_LEGEND_PARTS = '[data-testid="perps-chart-volume"] > *';
const SENT_WORDS = { stop: 'Stop moved', target: 'Target moved', entry: 'Stop placed', take: 'Target placed' } as const;
const ROLE = { stop: 'stop_loss', entry: 'stop_loss', target: 'take_profit', take: 'take_profit' } as const;
const EARLIER_WORDS = { stop_loss: 'Stop earlier', take_profit: 'Target earlier' } as const;
const UNKNOWN_WORDS = { stop_loss: 'Stop unknown', take_profit: 'Target unknown' } as const;
const NOTE_CLASS = { good: 'lt-note lt-note-good', bad: 'lt-note lt-note-bad' } as const;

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
  basis: FeeBasis | null;
  breakeven: (symbol: string) => void;
  breakevenBusy: boolean;
  breakevenNote: BreakevenNote | null;
  /** A price on the chart answers for the position: null while what the account holds is only what was last known. */
  startTrade?: StartTrade | null;
  onChanged: () => void;
}

export function ExitLines({
  entryOf,
  host,
  market,
  owner,
  position,
  openOrders: listed,
  basis,
  breakeven,
  breakevenBusy,
  breakevenNote,
  startTrade = null,
  onChanged,
}: ExitLinesProps) {
  const { t } = exitLinesCopy.useCopy();
  const openOrders = withAcceptedMoves(listed);
  const { hideBalances } = useDeskView();
  const summit = useSummit();
  const [risk] = useRiskAmount();
  const onComputer = useAppProduct() === 'desktop';
  const tag = onComputer && position ? entryOf?.(position) : undefined;
  const bar = useOpenBar(summit ? host : null);
  const roomWidth = useContainerQueryWidth(host?.element.parentElement ?? null, 'room');
  const pressBoxes = roomWidth === null || roomWidth <= TOUCH_CSS_PRESS_BOX_ROOM_MAX_PX;
  const facts = useExitFacts(owner, market);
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
  useChartOverlay(host, { onCrosshair: () => undefined, onContextMenu: () => undefined });

  const stop = position ? exitOf(position, openOrders, 'stop_loss') : null;
  const target = position ? exitOf(position, openOrders, 'take_profit') : null;
  const look = useContext(ChartLookContext);
  const drawn = (order: VenueOrder | null) => (order && drawsOrderKind(look, orderKindOf(order)) ? order : null);
  const shownStop = drawn(stop);
  const shownTarget = drawn(target);
  const trade = basis?.ok ? basis.trade : null;
  const opened = position ? openingStop(owner, position, trade, stopPricesOf(position, openOrders), deviceStore()) : null;
  const figures = (price: string, exit: VenueOrder | null, of: VenuePosition | null = position, part: string | null = null) => {
    const size = of ? (part ?? closableSize(exit, of)) : null;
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

  async function sendReviewed({ kind, to, size, order, position: held, clientOrderId }: ExitReview): Promise<void> {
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
            kind: ROLE[kind],
            side: closingSide(held.side),
            quantity: size,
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
      if (answer.by === 'earlier') return bad(t(EARLIER_WORDS[ROLE[kind]], { price: displayAmount(answer.at) }));
      if (answer.by === 'unknown') {
        setWaiting({ symbol: held.symbol, kind, to: answer.at });
        const price = displayAmount(answer.at);
        return bad(order ? t('Move unknown', { kind: t(`kind_${ROLE[kind]}`), price }) : t(UNKNOWN_WORDS[ROLE[kind]], { price }));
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
  const heldNow =
    asked !== null &&
    position !== null &&
    (asked.kind === 'take'
      ? restingExits(position, openOrders, 'take_profit').some((order) => samePrice(order.trigger?.price, asked.to))
      : samePrice((asked.kind === 'target' ? target : stop)?.trigger?.price, asked.to));
  useWhenSet(heldNow ? asked : null, ({ symbol, kind, to }) => {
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
      figures={figures(review.shown.to, review.shown.order, review.shown.position, review.shown.size)}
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
        : summit && f.r === null
          ? t(kind === 'stop' ? 'Stop line no r' : 'Target line no r', said)
          : t(kind === 'stop' ? 'Stop line' : 'Target line', { ...said, r: rWords(t, f.r) });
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
        disabled={busy}
        aria-label={t(kind === 'stop' ? 'Stop handle' : 'Target handle', { symbol: deskName(market.symbol), price: displayAmount(held) })}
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
    ...(summit ? [shownStop?.trigger?.price, shownTarget?.trigger?.price] : []),
    ...openOrders.filter((o) => o.symbol === market.symbol && !o.trigger).map((o) => o.price),
  ]
    .map(yOf)
    .filter((y) => y !== null);
  const touching = (sizes.entry?.h ?? 0) / 2 + actions.h / 2 + 2;
  const pressedRows = pressBoxes ? [lineY('stop', shownStop), lineY('target', shownTarget)] : [];
  const besideKey = placed
    .filter((p) => p.y !== entryAt.y)
    .map((p) => (pressedRows.includes(p.y) ? { ...p, keyKeepsPx: TOUCH_APART_PX } : p));
  const actionsAt = placeKey(
    [...besideKey, ...chartLabelledRows.map((y) => chartOwnLabel(y, plotEnd))],
    { row: entryAt.y ?? 0, start: entryAt.x, apart: pressBoxes ? Math.max(touching, TOUCH_APART_PX) : touching },
    actions,
    { top: pane.top, bottom: pane.top + pane.height, end: plotEnd },
  );
  const ask = (next: Pick<Draft, 'kind' | 'to' | 'share'>, order: VenueOrder | null = null) => {
    if (busy) return;
    if (!asked) setNote(null);
    const draftNow = { symbol: market.symbol, venueClientOrderId: order?.venueClientOrderId ?? null, ...next };
    setDraft(draftNow);
    void review.open(draftNow);
  };
  const pointedAt = (price: string, mark: string | null): PointedAnswer | null => {
    const side = sideAt(position, price, mark);
    if (side === null) return null;
    const at = { price, lot: market.lotSize };
    const now = pointedExit(position, openOrders, side, at);
    const tone = side === 'target' ? 'buy' : 'sell';
    const add =
      side === 'stop' && startTrade
        ? {
            words: t('Point add', { risk: displayAmount(risk), asset: market.quoteAsset }),
            act: () => startTrade(position.side === 'long' ? 'buy' : 'sell', { risk, stop: price }),
          }
        : null;
    const half = side === 'target' ? targetSize(position, openOrders, { ...at, share: 'half' }) : null;
    const also = half === null ? add : { words: t('Point half'), act: () => ask({ kind: 'take', to: price, share: 'half' }) };
    if (now.does === 'nothing')
      return {
        tone,
        words: t(side === 'target' ? 'Point targets set' : 'Point stops set', { count: now.set }),
        net: null,
        act: null,
        also,
      };
    const order = now.does === 'move' ? now.order : null;
    if (order && samePrice(order.trigger?.price, price)) return null;
    const { net } = figures(price, order, position, now.does === 'place' ? now.size : null);
    const caption = side === 'stop' ? 'Point stop' : net !== null && parseAmount(net) <= 0n ? 'Point close' : 'Point target';
    return {
      tone,
      words: t(caption, { price: displayAmount(price), result: resultWords(t, net, market.quoteAsset) }),
      net,
      act: () => ask(order ? { kind: side, to: price } : { kind: side === 'stop' ? 'entry' : 'take', to: price }, order),
      also,
    };
  };
  const rowsTaken = [
    ...placed,
    ...chartLabelledRows.map((y) => chartOwnLabel(y, plotEnd)),
    ...(entryAt.y !== null && actionsAt.free ? [{ y: actionsAt.y, start: actionsAt.x, end: actionsAt.x + actions.w }] : []),
  ];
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
                disabled={busy || !!stop}
                aria-label={t(stop ? 'Entry handle' : 'Entry handle drag', {
                  symbol: deskName(market.symbol),
                  price: priceAtTick(position.entryPrice, market.tickSize),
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
              >
                <Button
                  tone="quiet"
                  size="sm"
                  disabled={busy || breakevenBusy || (asked !== null && ROLE[asked.kind] === 'stop_loss')}
                  aria-label={t('Breakeven on chart', { symbol: deskName(market.symbol) })}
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
      {startTrade ? (
        <PointedPrice
          host={host}
          market={market}
          mark={position.markPrice}
          off={busy || review.shown !== null || drag !== null || asked !== null}
          taken={rowsTaken}
          answer={pointedAt}
        />
      ) : null}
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
