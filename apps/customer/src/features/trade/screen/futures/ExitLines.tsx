import { useSummit } from '../summit/summit-context';
import { useAppProduct } from '@intafaced/ui/product';
import type { ChartOrderLine } from '../chart/PriceChart';
import { useContext, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Button, ChartMark, ChartOverlay } from '@intafaced/ui/lit';
import { displayAmount, displayCents, parseAmount } from '../../../../shared/money';
import { priceAtTick } from '../../venue/own-step';
import { clearTopOf, useChartOverlay, useChartPriceLines, useChartPricesInView } from '../../../../shared/chart-overlay';
import { chartValue } from '../../../../shared/chart-value';
import { observeResize, useContainerQueryWidth } from '../../../../shared/outside';
import { useRunning } from '../../../../shared/running';
import type { VenueMarket, VenueOrder, VenuePosition } from '../../venue-api';
import { useSendReview } from '../../venue/use-send-review';
import { useExitFacts, type ExitDraft } from './use-exit-facts';
import { ROLE, useExitSend } from './use-exit-send';
import { OldExitKey } from './use-old-exit';
import { usePickedStop } from './picked-stop';
import { ExitLineReview, type ExitReview, type LineKind } from './ExitLineReview';
import { withAcceptedMoves } from './accepted-moves';
import type { ChartOrderHost } from '../../../charts';
import { pricePane } from '../../../charts';
import { AtMark } from './at-mark';
import { BreakevenAnswer } from './BreakevenAnswer';
import type { BreakevenNote } from './use-breakeven';
import { liquidationNow, liquidationTakes, type LiquidationAccount } from './pointed-liquidation';
import {
  closableSize,
  exitOf,
  lateStop,
  liquidatedFirst,
  netAt,
  openingStop,
  rAt,
  restingExits,
  samePrice,
  stopPricesOf,
  type FeeBasis,
} from './exit-figures';
import { isPositive } from '../../../../data/decimal';
import { countedWords, coversWords, firstWords, otherOrders, resultWords, rWords } from './exit-line-words';
import { onTheWay, wholeOnTheWay, type PathResult } from './pointed-path';
import { exitLinesCopy } from './exit-lines-copy';
import { venuePriceAt } from './chart-price';
import { useDeskView } from './desk-view';
import { ChartLookContext, drawsOrderKind, orderKindOf } from '../../../charts';
import { clearOfBar, useOpenBar } from '../perps/drawing-bar-room';
import { chartOwnLabel, LABEL_START_PX, placeKey, placeLabel, type PlacedLabel } from './label-rows';
import { PointedPrice, type PointedAnswer } from './PointedPrice';
import type { StartTrade } from './PointedTrade';
import { useStartAt } from './use-start-at';
import { firstExit, pointedExit, sideAt, targetSize } from './point-price';
import { deskName } from '../../venue/desk-name';

type Draft = ExitDraft;
type Drag = { kind: LineKind; y: number; from: number };
type FiguresFrom = {
  of?: VenuePosition | null;
  part?: string | null;
  mark?: string | null;
  orders?: readonly VenueOrder[];
};

const NOTHING_KNOWN = { net: null, met: [] } as const;
const DRAG_MIN_PX = 4;
const ROOM_FOR_RESULTS_PX = 560;
const TOUCH_APART_PX = 46;
const TOUCH_CSS_PRESS_BOX_ROOM_MAX_PX = 1023;
const VOLUME_LEGEND_PARTS = '[data-testid="perps-chart-volume"] > *';
const VOLUME_LEGEND = '[data-testid="perps-chart-volume"]';
const NOTE_CLASS = { good: 'lt-note lt-note-good', bad: 'lt-note lt-note-bad' } as const;

type ChartGeom = {
  readonly host: ChartOrderHost;
  readonly clientWidth: number;
  readonly logo: PlacedLabel | null;
  readonly volumeLegend: readonly PlacedLabel[];
  readonly key: string;
};

function readChartGeom(host: ChartOrderHost): ChartGeom {
  const clientWidth = host.element.clientWidth;
  const chartBox = host.element.getBoundingClientRect();
  const toRow = (box: DOMRect): PlacedLabel => ({
    y: (box.top + box.bottom) / 2 - chartBox.top,
    start: box.left - chartBox.left,
    end: box.right - chartBox.left,
  });
  const logoRect = host.element.querySelector('#tv-attr-logo')?.getBoundingClientRect();
  const logo = logoRect ? toRow(logoRect) : null;
  const volumeLegend = [...(host.element.closest('.chart-body')?.querySelectorAll(VOLUME_LEGEND_PARTS) ?? [])].map((el) =>
    toRow(el.getBoundingClientRect()),
  );
  const rowKey = (r: PlacedLabel | null) => (r ? `${Math.round(r.y)},${Math.round(r.start)},${Math.round(r.end)}` : '');
  const key = `${clientWidth}|${rowKey(logo)}|${volumeLegend.map(rowKey).join(';')}`;
  return { host, clientWidth, logo, volumeLegend, key };
}

const touchesLegendOrLogo = (nodes: NodeList): boolean => {
  for (const node of nodes) {
    if (
      node instanceof Element &&
      (node.id === 'tv-attr-logo' ||
        node.matches(VOLUME_LEGEND) ||
        node.querySelector('#tv-attr-logo, [data-testid="perps-chart-volume"]') !== null)
    )
      return true;
  }
  return false;
};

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
  /** Where the ticket keeps the order typed for this market. */
  ticketPlace?: string;
  position: VenuePosition | null;
  openOrders: readonly VenueOrder[];
  /** Everything held and every market: positions that share a margin are liquidated together. */
  account: LiquidationAccount;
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
  ticketPlace = '',
  position,
  openOrders: listed,
  account,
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
  const startAt = useStartAt(owner, ticketPlace, market, startTrade);
  const onComputer = useAppProduct() === 'desktop';
  const tag = onComputer && position ? entryOf?.(position) : undefined;
  const bar = useOpenBar(summit ? host : null);
  const roomWidth = useContainerQueryWidth(host?.element.parentElement ?? null, 'room');
  const pressBoxes = roomWidth === null || roomWidth <= TOUCH_CSS_PRESS_BOX_ROOM_MAX_PX;
  const facts = useExitFacts(owner, market, { counts: true });
  const { send, note, setNote, waiting, takeOldOff } = useExitSend(owner, openOrders, onChanged);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [sizes, setSizes] = useState<Partial<Record<'stop' | 'target' | 'entry' | 'actions', { w: number; h: number }>>>({});
  const measureRefs = useMemo(() => {
    const make = (key: 'stop' | 'target' | 'entry' | 'actions') => (el: HTMLElement | null) => {
      if (!el || typeof ResizeObserver === 'undefined') return;
      const read = () => {
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        setSizes((was) => (was[key]?.w === w && was[key]?.h === h ? was : { ...was, [key]: { w, h } }));
      };
      read();
      return observeResize(el, read);
    };
    return { stop: make('stop'), target: make('target'), entry: make('entry'), actions: make('actions') };
  }, []);
  const geomCache = useRef<ChartGeom | null>(null);
  const [, setGeomVersion] = useState(0);
  const geomWatcher = useMemo(() => {
    let stopAll: (() => void) | null = null;
    return {
      start() {
        if (!host) return;
        const sync = () => {
          const next = readChartGeom(host);
          if (geomCache.current?.host === host && geomCache.current.key === next.key) return;
          geomCache.current = next;
          setGeomVersion((v) => v + 1);
        };
        const stopPlot = observeResize(host.element, sync);
        let watchedVol: Element | null = null;
        let stopVol: (() => void) | null = null;
        const syncVol = () => {
          const vol = host.element.closest('.chart-body')?.querySelector(VOLUME_LEGEND) ?? null;
          if (vol === watchedVol) return;
          stopVol?.();
          watchedVol = vol;
          stopVol = vol ? observeResize(vol, sync) : null;
        };
        syncVol();
        const body = host.element.closest('.chart-body');
        let obs: MutationObserver | null = null;
        if (body && typeof MutationObserver !== 'undefined') {
          obs = new MutationObserver((changes) => {
            for (const change of changes) {
              if (change.type === 'childList') {
                if (touchesLegendOrLogo(change.addedNodes) || touchesLegendOrLogo(change.removedNodes)) {
                  syncVol();
                  sync();
                  return;
                }
                if (change.target instanceof Element && change.target.closest(VOLUME_LEGEND) !== null) {
                  sync();
                  return;
                }
              }
            }
          });
          obs.observe(body, { subtree: true, childList: true });
        }
        stopAll = () => {
          stopPlot();
          stopVol?.();
          obs?.disconnect();
        };
      },
      stop() {
        stopAll?.();
        stopAll = null;
      },
    };
  }, [host]);
  useRunning(geomWatcher);
  useChartOverlay(host, {});

  const onRow = usePickedStop();
  const picked = onRow?.owner === owner && onRow.symbol === market.symbol && onRow.side === position?.side ? onRow : null;
  const pickedOrder = picked?.orderId ? openOrders.find((o) => o.venueClientOrderId === picked.orderId) : undefined;
  const stop = position ? (pickedOrder ?? exitOf(position, openOrders, 'stop_loss')) : null;
  const target = position ? exitOf(position, openOrders, 'take_profit') : null;
  const look = useContext(ChartLookContext);
  const drawn = (order: VenueOrder | null) => (order && drawsOrderKind(look, orderKindOf(order)) ? order : null);
  const shownStop = pickedOrder ?? drawn(stop);
  const shownTarget = drawn(target);
  const trade = basis?.ok ? basis.trade : null;
  const counting = (price: string | null) => position !== null && price !== null && !lateStop(position, price);
  const firstStop = position
    ? openingStop(owner, position, trade, stopPricesOf(position, openOrders).filter(counting), deviceStore())
    : null;
  /** The stop that R counts from. One behind the liquidation never set what could be lost. */
  const opened = counting(firstStop) ? firstStop : null;
  /** The result at a price, with every order that fills before the market gets there. `exit` is the order that stands there then. */
  const figures = (
    price: string,
    exit: VenueOrder | null,
    { of = position, part = null, mark = of?.markPrice ?? null, orders = openOrders }: FiguresFrom = {},
  ) => {
    const size = of ? (part ?? closableSize(exit, of)) : null;
    if (!of || !basis || size === null) return { net: null, r: null, met: [], left: null };
    const others = orders.filter(
      (one) => one !== exit && !(exit?.venueClientOrderId && one.venueClientOrderId === exit.venueClientOrderId),
    );
    const path = onTheWay({ position: of, mark, to: price, orders: others, basis, size, rests: exit?.remaining ?? null });
    return { ...path, r: rAt(path.net, opened ? netAt(of, opened, basis, { size: path.closes ?? size, before: '0' }) : null) };
  };
  const saidAt = (f: Pick<ReturnType<typeof figures>, 'net' | 'met'>) => countedWords(t, resultWords(t, f.net, market.quoteAsset), f.met);
  const without = (order: VenueOrder | null, orders: readonly VenueOrder[]) => orders.filter((one) => one !== order);

  const review = useSendReview<Draft, ExitReview>({
    scope: `${owner}:${market.symbol}`,
    read: facts.read,
    check: facts.check,
    send,
    noAnswer: t('Line not read'),
  });
  const busy = review.stage !== 'idle';
  const kept = (busy || review.shown) && draft?.symbol === market.symbol ? draft : null;
  const asked = waiting?.symbol === market.symbol ? waiting : null;

  const liquidation = position?.liquidationPrice.known ? position.liquidationPrice.value : null;
  const inView: string[] = [];
  for (const price of [look.openPositions ? position?.entryPrice : null, shownStop?.trigger?.price, shownTarget?.trigger?.price]) {
    if (price && parseAmount(price) > 0n && !hideBalances) inView.push(price);
  }
  useChartPricesInView(host, inView.map(chartValue), inView.join(','));
  const moved = picked && picked.to !== picked.from ? picked : null;
  const goesTo = moved && !hideBalances ? moved.to : null;
  useChartPriceLines(
    host,
    goesTo ? [{ price: chartValue(goesTo), token: '--market-down', lineWidth: 1, lineStyle: 2, title: t('New stop') }] : [],
    goesTo ?? '',
  );

  /** An exit that takes less than all of it shows its own result, so the review also says what the tag said of the whole position. */
  const reviewed = ({ to, order, position: of, size: part, orders, share }: ExitReview) => {
    const own = figures(to, order, { of, part, orders: withAcceptedMoves(orders) });
    if (share === 'half') return own;
    const rest = without(order, orders);
    const { net } = wholeOnTheWay({ position: of, mark: of.markPrice, to, orders: withAcceptedMoves(rest), basis });
    return { ...own, whole: net === own.net ? null : net };
  };
  const sheet = review.shown ? (
    <ExitLineReview owner={owner} review={review} shown={review.shown} market={market} figures={reviewed(review.shown)} />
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
    if (busy || picked) return;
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

  const geom = geomCache.current?.host === host ? geomCache.current : (geomCache.current = readChartGeom(host));
  const dragged = drag ? priceAt(drag.y) : null;
  const plotEnd = geom.clientWidth - host.main.priceScale().width();
  const brief = !pressBoxes && plotEnd < ROOM_FOR_RESULTS_PX;
  const viewTop = pressBoxes ? pane.top : pane.top + clearTopOf(host.element);
  const wholeInView = (key: 'stop' | 'target' | 'entry', y: number) => {
    const half = pressBoxes ? 0 : (sizes[key]?.h ?? 0) / 2;
    return half === 0 ? y : Math.min(Math.max(y, viewTop + half), pane.top + pane.height - half);
  };
  const beyondView = (y: number, pull: unknown) => !pressBoxes && !pull && (y < viewTop || y > pane.top + pane.height);
  const pulled = (kind: LineKind): { y: number | null; price: string | null } | null =>
    drag?.kind === kind
      ? { y: drag.y, price: dragged }
      : kept?.kind === kind
        ? { y: yOf(kept.to), price: kept.to }
        : moved && kind === (moved.orderId === null ? 'entry' : 'stop')
          ? { y: yOf(moved.to), price: moved.to }
          : null;
  const draftWords = review.stage === 'sending' || picked?.sending ? t('Sending') : t('Not sent');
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
    const late = kind === 'stop' && lateStop(position, at);
    const said = { price: displayAmount(at), result: saidAt(f) };
    const words = late
      ? t('Stop line late', said)
      : brief && !pull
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
        ref={measureRefs[kind]}
        data-testid={`exit-line-${kind}`}
        data-side={kind === 'stop' ? 'sell' : 'buy'}
        data-held={held}
        data-price={at}
        data-net={f.net ?? ''}
        data-r={f.r ?? ''}
        data-dragging={drag?.kind === kind ? 'true' : 'false'}
        data-draft={pull ? 'true' : undefined}
        disabled={busy}
        aria-disabled={picked !== null || undefined}
        aria-label={t(kind === 'stop' ? 'Stop handle' : 'Target handle', { symbol: deskName(market.symbol), price: displayAmount(held) })}
        {...handlers(kind)}
      >
        {words}
        {pull ? ` · ${draftWords}` : ''}
      </ChartMark>
    );
  };

  const entryPull = pulled('entry');
  const showsEntry = look.openPositions || entryPull !== null;
  const entryY = entryPull ? entryPull.y : yOf(position.entryPrice);
  const entryFigures = entryPull?.price ? figures(entryPull.price, null) : null;
  const lineY = (kind: 'stop' | 'target', order: VenueOrder | null) => {
    const held = order?.trigger?.price ?? null;
    if (!held) return null;
    const pull = pulled(kind);
    return pull ? pull.y : yOf(held);
  };
  const volumeLegend = geom.volumeLegend;
  const placed: PlacedLabel[] = [...(geom.logo ? [geom.logo] : []), ...volumeLegend];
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
  const entryAt = place('entry', showsEntry ? entryY : null);
  const actions = { w: sizes.actions?.w ?? 0, h: sizes.actions?.h ?? 0 };
  const chartLabelledRows = [
    position.markPrice,
    liquidation,
    ...(summit ? [shownStop?.trigger?.price, shownTarget?.trigger?.price] : []),
    ...openOrders.filter((o) => o.symbol === market.symbol && o !== shownStop && o !== shownTarget).map((o) => o.trigger?.price ?? o.price),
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
  const wholeAt = (to: string, mark: string | null, orders = openOrders) => wholeOnTheWay({ position, mark, to, orders, basis });
  const resultOf = ({ net, met }: PathResult) => countedWords(t, resultWords(t, net, market.quoteAsset), otherOrders(met));
  const comesBefore = (price: string | null | undefined, end: string) =>
    liquidatedFirst({ side: position.side, liquidationPrice: { known: true, value: end } }, price) === false;
  /** What the exchange does before the price gets here, with what the stops close before that: null where the position still stands. */
  const liquidatedAt = (price: string, mark: string | null): PointedAnswer | null => {
    if (liquidation === null || !lateStop(position, price)) return null;
    const said = { tone: 'sell', net: null, act: null, also: null } as const;
    const stops = restingExits(position, openOrders, 'stop_loss');
    // A stop that closes a part first moves the liquidation of the rest.
    const rest = stops.some((order) => comesBefore(order.trigger?.price, liquidation))
      ? liquidationNow(position, account, stops)
      : { at: liquidation };
    const end = rest?.at ?? liquidation;
    const inTime = stops.filter((order) => comesBefore(order.trigger?.price, end));
    const counted = openOrders.filter((order) => !stops.includes(order) || inTime.includes(order));
    const path = wholeAt(end, mark, counted);
    const others = otherOrders(path.met);
    const now = { price: priceAtTick(liquidation, market.tickSize), asset: market.quoteAsset };
    const at = { ...now, price: priceAtTick(end, market.tickSize) };
    const moves = others.length > 0 ? t('Point liquidation moves', { ...now, result: countedWords(t, t('Not known'), others) }) : null;
    const stands = rest !== null && isPositive(path.open) && (rest.at === null || comesBefore(price, end));
    if (moves === null && stands) {
      const here = wholeAt(price, mark, counted);
      const result = resultOf(here);
      const words = firstWords(t, 'stop', here, { result, rest: t('Point there', { price: displayAmount(price), result }) });
      return { ...said, words, net: here.net };
    }
    const takes = moves === null && rest !== null ? liquidationTakes(position, account, price, inTime) : null;
    if (others.length < path.met.length) {
      const result = takes === null ? null : resultWords(t, `-${takes}`, market.quoteAsset);
      const then =
        rest === null
          ? t('Point then not known')
          : result === null
            ? t('Point then liquidated', at)
            : t('Point then liquidated costs', { ...at, result });
      const words = firstWords(t, 'stop', path, { result: resultOf(path), rest: moves ?? then });
      return { ...said, words, net: isPositive(path.open) ? null : path.net };
    }
    if (moves !== null) return { ...said, words: moves };
    if (takes === null) return { ...said, words: t('Point liquidated', at) };
    const key = position.marginMode === 'isolated' ? 'Point liquidated own' : 'Point liquidated shared';
    return { ...said, words: t(key, { ...at, amount: displayCents(takes) }) };
  };
  const pointedAt = (price: string, mark: string | null): PointedAnswer | null => {
    const side = sideAt(position, price, mark);
    if (side === null) return null;
    const at = { price, lot: market.lotSize };
    const now = pointedExit(position, openOrders, side, at);
    const tone = side === 'target' ? 'buy' : 'sell';
    const adds = side === 'stop' && mark ? startAt('add', position.side === 'long' ? 'buy' : 'sell', price, mark) : null;
    const add = adds?.act ? { words: adds.words, act: adds.act } : null;
    const half = side === 'target' ? targetSize(position, openOrders, { ...at, share: 'half' }) : null;
    const also = half === null ? add : { words: t('Point half'), act: () => ask({ kind: 'take', to: price, share: 'half' }) };
    const order = now.does === 'move' ? now.order : null;
    const press = () => ask(order ? { kind: side, to: price } : { kind: side === 'stop' ? 'entry' : 'take', to: price }, order);
    const out = side === 'stop' ? liquidatedAt(price, mark) : null;
    if (out) return out;
    const there = (result: string) => t('Point there', { price: displayAmount(price), result });
    const first = now.does === 'place' ? null : firstExit(position, openOrders, side, { price, mark });
    const stands = order !== null && samePrice(order.trigger?.price, price);
    if (first || stands) {
      const path = wholeAt(price, mark);
      if (stands && !isPositive(path.open)) return null;
      return {
        tone,
        words: firstWords(t, side, path, { result: resultOf(path), rest: there(resultOf(path)) }),
        net: path.net,
        act: null,
        also: stands ? null : order ? { words: t('Point move'), act: press } : also,
      };
    }
    const path = wholeAt(price, mark, without(order, openOrders));
    const { net } = path;
    if (now.does === 'nothing') {
      const set = t(side === 'target' ? 'Point targets set' : 'Point stops set', { count: now.set });
      return { tone, words: `${set} · ${there(saidAt(path))}`, net, act: null, also };
    }
    const caption = side === 'stop' ? 'Point stop' : net !== null && parseAmount(net) <= 0n ? 'Point close' : 'Point target';
    const words = t(caption, { price: displayAmount(price), result: saidAt(path) });
    const part = coversWords(t, side, now.does === 'place' ? now.size : now.order.remaining, path.open);
    return { tone, words: part === null ? words : `${words} · ${part}`, net, act: press, also };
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
            {entryAt.y !== null && showsEntry && (
              <ChartMark
                as="button"
                kind="line"
                y={entryAt.y}
                x={entryAt.x}
                ref={measureRefs.entry}
                data-testid="exit-line-entry"
                data-entry-side={tag && !entryPull ? position.side : undefined}
                data-price={entryPull?.price ?? position.entryPrice}
                data-net={entryFigures?.net ?? ''}
                data-dragging={drag?.kind === 'entry' ? 'true' : 'false'}
                data-draft={entryPull ? 'true' : undefined}
                disabled={busy || !!stop}
                aria-disabled={picked !== null || undefined}
                aria-label={t(stop ? 'Entry handle' : 'Entry handle drag', {
                  symbol: deskName(market.symbol),
                  price: priceAtTick(position.entryPrice, market.tickSize),
                })}
                {...(stop ? {} : handlers('entry'))}
              >
                {entryPull?.price ? (
                  `${t(lateStop(position, entryPull.price) ? 'New stop line late' : 'New stop line', { price: displayAmount(entryPull.price), result: saidAt(entryFigures ?? NOTHING_KNOWN) })} · ${draftWords}`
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
            {entryAt.y !== null &&
              look.openPositions &&
              drag === null &&
              kept === null &&
              picked === null &&
              (actionsAt.free || pressBoxes) && (
                <ChartMark
                  kind="menu"
                  y={actionsAt.y - actions.h / 2}
                  x={actionsAt.x}
                  ref={measureRefs.actions}
                  data-testid="exit-line-entry-actions"
                >
                  <Button
                    tone="quiet"
                    size="sm"
                    disabled={busy || picked !== null || breakevenBusy || (asked !== null && ROLE[asked.kind] === 'stop_loss')}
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
          off={busy || review.shown !== null || drag !== null || asked !== null || picked !== null}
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
          {note.old ? <OldExitKey old={note.old} takeOff={takeOldOff} /> : null}
        </p>
      )}
    </div>
  );
}
