import { useCallback, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Button, Segmented, ToastProvider } from '@intafaced/ui/lit';
import { RoomFrame } from '@intafaced/ui/lit/templates';
import type { DeskLinkContext, DeskPanel, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { useUnverified } from '../../venue/public-reads';
import { useRunning } from '../../../../shared/running';
import { useSyncedCharts, type SyncChartHost } from '../../../../shared/chart-sync';
import { layoutsCopy, refusalKey } from '../desk/saved-layouts-copy';
import { navigate, useLocation } from '../../../../app/location';
import { useEventListener, useMediaQuery, useWhenSet } from '../../../../shared/outside';
import { useVenueOrdersTitle } from '../../orders/venue-orders-address';
import type { DeskParts } from '../futures/VenueFuturesDesk';
import type { ChartInterval } from '../chart/candles';
import { perpsCopy, presetNames } from './copy';
import { DeskAlerts, type AlertDialogState } from './DeskAlerts';
import { AccountSheet } from './DeskAccount';
import { accountSheetAsked } from './account-sheet-address';
import { drawsContract, useDeskOptions } from './options-state';
import { FloatingTicket, useFloatingTicket } from './FloatingTicket';
import { PanelGallery } from './PanelGallery';
import { useLayoutsDesk } from './layouts-book';
import { measurePanels, settlePanels } from './desk-settle';
import { askedToOpen } from './popover';
import { PLACE_PANEL, chartIntervalOf, layoutHref, layoutOf, useDeskPlace } from './places';
import { useSearchKey, useTradingKeys } from './trading-keys';
import { useBoundKeys } from './desk-keys';
import { holdsOrders, leavingOrders, ordersPlaceOf, showingOrders } from './orders-place';
import { withWhosTradingLayout } from './whos-trading-place';
import {
  activeLayout,
  addPanel,
  belowOf,
  chartSyncOf,
  createLayout,
  firstLayouts,
  shownTab,
  type PickedPart,
  moveTo,
  panelTypesOf,
  phoneTabOf,
  phoneTabs,
  presetIdsOf,
  showing,
  switchTo,
  treeOf,
  withDesk,
  withSettings,
  holdsOptions,
  marketOf,
  type DeskPerpPresetId,
  type LinkChange,
  type Markets,
  type PerpLayouts,
  type PerpPanelType,
  type PhoneTab,
} from './layouts';
import { Node, usePanelBoxes } from './frame/DeskGrid';
import { WIDE, fitToWindow, noticesBelowHead } from './frame/frame-fit';
import { layoutKey, panelKey, type Keyed } from './frame/frame-keys';
import { LayoutPanel } from './frame/LayoutPanel';
import { LayoutTabs } from './frame/LayoutTabs';
import { PerpStrip } from './PerpStrip';
import type { Drag } from './frame/panel-drag';
import { TopBar } from './frame/TopBar';

/**
 * The perp desk's frame, the redesign's: one slim top bar with the layouts, then the shown layout's panels in docked
 * columns (`layouts.ts`). The presets are Trade (the redesign's S01: the account over the markets, the chart the whole
 * height, the recent orders over the positions, the order ticket below them, opened over the desk), Chart focus, Two charts (a second chart in its own link group), Scanner, P&L and
 * Options (the chain, payoff and ticket, DeskOptions.tsx).
 * Every border between panels is dragged (or moved with the arrow keys) a grid step at a time; a double click puts it back
 * where the layout's preset has it. Add panel opens the gallery; a panel is dragged by its head onto another, or moved and
 * removed from its ⋮ menu. Each change is kept with the account, or on this device signed out (`layouts-book.ts`).
 *
 * On a computer the frame is the whole window: the app's own bar gives way, its links, notifications and account drawn in
 * this one (`bar-slots.ts`), each panel scrolls on its own and the page never does. On a phone the bar is one row: the app's
 * links and the layouts, the rest in its menu. Under it a second bar shows one part of the layout at a time (the chart, the
 * order ticket, the book, the positions and orders, the markets, the options: those the layout has), the chart first, and
 * one Long and Short is always in reach: the chart's own, the ticket's, or a bar at the window's foot.
 */
/** The chart ids the person's layouts name (each chart panel's `settings.chartId`). */
function liveChartIds(state: PerpLayouts): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const layout of state.layouts)
    for (const panel of layout.desk.panels) if (typeof panel.settings.chartId === 'string') ids.add(panel.settings.chartId);
  return ids;
}

export function PerpsFrame(parts: DeskParts) {
  const { t } = perpsCopy.useCopy();
  const options = useDeskOptions();
  const { t: l } = layoutsCopy.useCopy();
  const [alertsOpen, setAlertsOpen] = useState(() => askedToOpen('alerts'));
  const [alertDialog, setAlertDialog] = useState<AlertDialogState | null>(null);
  const deskMarket: DeskLinkContext = { symbol: parts.market.symbol, venue: parts.status.venue.id, kind: parts.kind };
  const other = parts.perps.find((m) => m.symbol !== parts.market.symbol) ?? parts.market;
  const markets: Markets = { desk: deskMarket, other: { ...deskMarket, symbol: other.symbol } };
  const names = presetNames(t);
  const presets = presetIdsOf(parts.kind);
  const oneChart = parts.kind === 'spot';
  const { book, layouts: held, unkept, problem, hidden, drawnAs } = useLayoutsDesk();
  const [first] = useState(() => book.firstOf(firstLayouts(names, markets, presets)));
  const state: PerpLayouts = held ?? first;
  const setState = (next: PerpLayouts | ((held: PerpLayouts) => PerpLayouts)) =>
    book.change(typeof next === 'function' ? next : () => next, first);
  const { symbol, venue, kind } = deskMarket;
  useRunning(
    useMemo(
      () => ({
        start: () => book.change((now) => showing(now, { symbol, venue, kind }), first),
        stop: () => undefined,
      }),
      [book, first, symbol, venue, kind],
    ),
  );
  const layout = activeLayout(state);
  const address = useLocation();
  const accountAsked = accountSheetAsked(address);
  const shown = accountAsked ? withAccountPanel(layout.desk, deskMarket) : layout.desk;
  const place = useDeskPlace();
  const path = useLocation();
  const ordersPlace = ordersPlaceOf(path);
  const ordersTitle = useVenueOrdersTitle(path);
  const beforeOrders = useRef<string | null>(null);
  useWhenSet(ordersPlace ? 'orders' : place === null ? 'desk' : null, (where) => {
    setState((held) => {
      if (where === 'orders' && !holdsOrders(activeLayout(held).desk)) beforeOrders.current = held.active;
      const next = where === 'orders' ? showingOrders(held, t('Orders layout'), markets) : leavingOrders(held, beforeOrders.current);
      return next.active === held.active ? next : showing(moveTo(held, next, deskMarket).state, deskMarket);
    });
    const here = location.pathname + location.search + location.hash;
    const shownId = book.view().layouts?.active;
    if (where === 'orders' && shownId && layoutOf(here) !== null && layoutOf(here) !== shownId) navigate(layoutHref(here, shownId), true);
  });
  const [positionsAsked] = useState(() => place === 'positions');
  const desk =
    positionsAsked && !shown.panels.some((panel) => panel.type === 'positions') ? addPanel(shown, 'positions', deskMarket) : shown;
  useWhenSet<PerpPanelType>(place === 'journal' || place === 'whos-trading' || place === 'scanner' ? PLACE_PANEL[place] : null, (wanted) =>
    showHolding(
      wanted,
      desk,
      (update) => move(update, 'replace'),
      (held) => {
        // A spot desk has no Scanner preset: its Who's trading opens on a layout of its own (whos-trading-place.ts).
        if (parts.kind === 'spot') return wanted === 'asset' ? withWhosTradingLayout(held, t('Whos trading layout'), markets) : held;
        const preset = wanted === 'asset' || wanted === 'scanner' ? 'scanner' : 'pnl';
        const next = createLayout(held, preset, names[preset], markets);
        return typeof next === 'string' ? held : next;
      },
      deskMarket,
    ),
  );
  // `?open=chart`: the Chart focus layout on the address's market, the person's own if they have one, else one made from
  // the preset (where `/charts/:symbol` is to forward, issue 13043). With `&interval=`, its chart shows that interval.
  const chartInterval = chartIntervalOf(path);
  useWhenSet(place === 'chart' ? `chart-focus:${chartInterval ?? ''}` : null, () => {
    if (isChartFocus(desk) && chartInterval === null) return;
    move((held) => {
      const shownNow = activeLayout(held);
      const there = isChartFocus(shownNow.desk) ? shownNow : held.layouts.find((one) => isChartFocus(one.desk));
      const made = there ? null : createLayout(held, 'chart-focus', names['chart-focus'], markets);
      if (typeof made === 'string') return held;
      const focus = made ?? (there && there.id !== held.active ? switchTo(held, there.id) : held);
      return showing(chartInterval === null ? focus : atInterval(focus, chartInterval), deskMarket);
    }, 'replace');
  });
  const setDesk = (next: DeskWorkspaceV2) => setState((held) => withDesk(held, next));
  const [chartHosts, setChartHosts] = useState<Readonly<Record<string, SyncChartHost | null>>>({});
  const onChartHost = useCallback(
    (panelId: string, host: SyncChartHost | null) => setChartHosts((now) => (now[panelId] === host ? now : { ...now, [panelId]: host })),
    [],
  );
  const updateDesk = (change: (now: DeskWorkspaceV2) => DeskWorkspaceV2) =>
    setState((held) => withDesk(held, change(activeLayout(held).desk)));
  const applyLink = (change: LinkChange) => {
    setDesk(change.desk);
    if (change.order && change.order.symbol !== parts.market.symbol) parts.choose(change.order.symbol);
  };
  const move = (update: (held: PerpLayouts) => PerpLayouts, how: 'push' | 'replace' = 'push') => {
    const left = state.active;
    const { state: moved, order } = moveTo(state, update(state), deskMarket);
    setState(moved);
    const shownId = book.view().layouts?.active ?? moved.active;
    const here = () => location.pathname + location.search + location.hash;
    if (shownId !== left && how === 'push' && layoutOf(here()) === null) navigate(layoutHref(here(), left), true);
    const chosen = order !== null && parts.perps.some((m) => m.symbol === order.symbol);
    if (chosen) parts.choose(order.symbol);
    if (shownId === left) return;
    setLost(false);
    navigate(layoutHref(here(), shownId), how === 'replace' || chosen);
  };
  const [lost, setLost] = useState(false);
  const asked = layoutOf(address);
  useWhenSet(asked !== null && asked !== state.active ? asked : null, () => {
    const here = location.pathname + location.search + location.hash;
    const id = layoutOf(here);
    const now = book.view().layouts ?? state;
    if (id === null || id === now.active) return;
    setLost(false);
    if (now.layouts.some((one) => one.id === id))
      return setState((held) => showing(moveTo(held, switchTo(held, id), deskMarket).state, deskMarket));
    setLost(!Object.values(drawnAs).includes(id));
    navigate(layoutHref(here, now.active), true);
  });
  const [adding, setAdding] = useState(false);
  const keyed = useRef<Keyed>({ back: null, focusFirst: false, first: null });
  const [gallery, setGallery] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const boxOf = usePanelBoxes();
  const boxKey = (panel: DeskPanel) => (panel.type === 'order-entry' ? panel.type : `${drawnAs[layout.id] ?? layout.id}:${panel.id}`);
  const layer = useRef<HTMLDivElement | null>(null);
  const bell = useRef<HTMLButtonElement | null>(null);
  const order = desk.panels.find((panel) => panel.type === 'order-entry');
  const ticket = useFloatingTicket(layer, order?.id);
  const wide = useMediaQuery(WIDE);
  const stepFirst = useUnverified() || !parts.owner;
  const tree = treeOf(desk);
  // Every phone part names its market: the spot desk's own ticker, else the perpetual's strip (issue 14858).
  const phoneStrip = parts.ticker ?? (parts.kind === 'perpetual' ? <PerpStrip market={parts.market} /> : null);
  const tabs = useMemo(() => phoneTabs(desk, stepFirst), [desk, stepFirst]);
  // The part picked belongs to the layout it was picked in: another layout opens on its own part (issue 14541).
  const [pickedIn, setPickedIn] = useState<PickedPart | null>(null);
  const setPicked = (next: PhoneTab) => setPickedIn({ layout: layout.id, tab: next });
  const tab = shownTab(pickedIn, layout.id, tabs, desk);
  const showTab = (next: PhoneTab) => {
    if (next === tab) return;
    setPicked(next);
    window.scrollTo({ top: 0 });
  };
  // Another layout opens on its own first part (the Scanner layout on its scanner), not on the part picked in the last one.
  const [layoutSeen, setLayoutSeen] = useState(layout.id);
  if (layoutSeen !== layout.id) {
    setLayoutSeen(layout.id);
    setPickedIn(null);
  }
  const [symbolSeen, setSymbolSeen] = useState(parts.market.symbol);
  if (symbolSeen !== parts.market.symbol) {
    setSymbolSeen(parts.market.symbol);
    if (!wide && tab === 'markets' && tabs.some((one) => one.tab === 'chart')) setPicked('chart');
  }
  useImperativeHandle(parts.openTicket, () => () => {
    if (!wide && order) return void setPicked('order');
    ticket.show();
  });
  const chartPair = !(drawsContract(options) && holdsOptions(desk));
  const ownPair =
    tab === 'order' || (tab === 'chart' && chartPair) || (tab === 'book' && desk.panels.some((panel) => panel.type === 'depth'));
  // The option ticket keeps its own foot (Review order, Cancel): the perpetual's Long/Short bar is not drawn over it.
  const footPair = !wide && tree !== null && parts.kind === 'perpetual' && !ownPair && !ticket.open && !options.ticket;
  const ticketBox = boxOf('order-entry');
  const fit = useCallback((el: HTMLDivElement | null) => {
    layer.current = el;
    return fitToWindow(el);
  }, []);
  const create = (from: DeskPerpPresetId | 'scratch') => {
    keyed.current.back = null;
    setAdding(false);
    move((held) => {
      const next = createLayout(held, from, from === 'scratch' ? t('New layout') : names[from], markets);
      return typeof next === 'string' ? held : next;
    });
    if (from === 'scratch') setGallery(true);
  };
  const boundKeys = useBoundKeys();
  useEventListener<KeyboardEvent>(typeof window === 'undefined' ? null : window, 'keydown', (e) =>
    layoutKey(
      e,
      move,
      () => {
        const now = keyed.current;
        if (!adding) now.back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        if (adding && now.first) return now.first.focus();
        now.focusFirst = true;
        setAdding(true);
      },
      boundKeys,
    ),
  );
  useEventListener<KeyboardEvent>(typeof window === 'undefined' ? null : window, 'keydown', (e) => panelKey(e, layer.current));
  const [inUse, setInUse] = useState<string | null>(null);
  const markInUse = (e: Event) => {
    const box = e.target instanceof Element ? e.target.closest<HTMLElement>('.pd-box[data-box]') : null;
    const panel = box ? desk.panels.find((one) => boxKey(one) === box.dataset.box) : undefined;
    if (panel && KEY_PANELS.includes(panel.type)) setInUse(boxKey(panel));
  };
  useEventListener(typeof window === 'undefined' ? null : window, 'pointerover', markInUse);
  useEventListener(typeof window === 'undefined' ? null : window, 'focusin', markInUse);
  const inUsePanel = desk.panels.find((one) => boxKey(one) === inUse && KEY_PANELS.includes(one.type));
  const keyMarket = inUsePanel
    ? (parts.perps.find((m) => m.symbol === marketOf(desk, inUsePanel, deskMarket).symbol) ?? parts.market)
    : parts.market;
  useTradingKeys({
    ...parts.keys,
    trade: (side, type) => parts.keys.trade(side, type, keyMarket),
    holdFlatten: () => parts.keys.holdFlatten(keyMarket.symbol),
  });
  useSearchKey(layer);
  const placeOf = (panel: DeskPanel) => boxOf(ticket.drawn && panel === order ? 'ticket-away' : boxKey(panel));
  const settle = (next: DeskWorkspaceV2) => {
    const before = measurePanels(layer.current);
    flushSync(() => setDesk(next));
    settlePanels(layer.current, before);
  };
  const panelProps = {
    parts,
    options,
    desk,
    deskMarket,
    layer,
    setDesk,
    settle,
    updateDesk,
    applyLink,
    drag,
    setDrag,
    openAlert: (symbol: string, price?: string) => setAlertDialog({ mode: 'create', symbol, price }),
    ordersAt: ordersPlace ? path : null,
    orderShown: ordersPlace?.order ?? null,
    liveCharts: () => liveChartIds(state),
    onChartHost,
  };
  // A link group's charts follow each other's crosshair and dates in view, each where its menu switches it on.
  useSyncedCharts(
    desk.panels
      .filter((panel) => panel.type === 'chart')
      .map((panel) => {
        const sync = chartSyncOf(panel);
        return { id: panel.id, host: chartHosts[panel.id] ?? null, group: desk.links?.members[panel.id] ?? null, ...sync };
      }),
  );
  return (
    <RoomFrame
      template="desk"
      mode="pro"
      title={
        ordersPlace
          ? ordersTitle
          : t(place === 'journal' ? 'Place journal' : place === 'rules' ? 'Place rules' : parts.kind === 'spot' ? 'Spot' : 'Perpetuals')
      }
      state={{ kind: 'ready' }}
    >
      <ToastProvider stack closeLabel={t('Dismiss notice')}>
        <div className="pd-room rd" data-desk={parts.kind} ref={fit}>
          <div className="pd-aura" aria-hidden="true">
            <div className="pd-aura-in">
              <div className="pd-aura-glow" />
            </div>
          </div>
          <div className="pd-head" data-obscures={wide ? undefined : 'top'} ref={wide ? undefined : noticesBelowHead}>
            <TopBar
              parts={parts}
              alertsOpen={alertsOpen}
              galleryOpen={gallery}
              toggleAlerts={() => setAlertsOpen((open) => !open)}
              bell={bell}
              tabs={
                <LayoutTabs
                  state={state}
                  setState={setState}
                  move={move}
                  adding={adding}
                  setAdding={setAdding}
                  keyed={keyed}
                  create={create}
                  presets={presets}
                  names={names}
                  markets={markets}
                  layer={layer}
                />
              }
              gallery={
                <PanelGallery
                  desk={desk}
                  open={gallery}
                  setOpen={setGallery}
                  types={panelTypesOf(parts.kind)}
                  oneChart={oneChart}
                  add={(type: PerpPanelType) => {
                    const next = addPanel(desk, type, deskMarket, oneChart);
                    setDesk(next);
                    if (!wide) setPicked(phoneTabOf(next, type, stepFirst));
                  }}
                />
              }
              layer={layer}
              keyMarket={keyMarket.symbol}
            />
            {!wide && tree ? (
              <div className="pd-phone-tabs" data-lit-segmented="tabs">
                <Segmented
                  label={t('Desk parts')}
                  options={tabs.map((one) => ({ value: one.tab, label: t(TAB_WORDS[one.tab]) }))}
                  value={tab}
                  onChange={showTab}
                  marks={{ 'data-testid': 'perps-phone-tabs' }}
                />
              </div>
            ) : null}
          </div>
          <DeskAlerts
            market={parts.market}
            perps={parts.perps}
            listing={parts.listing}
            venue={parts.status.venue.displayName}
            panel={alertsOpen}
            closePanel={() => setAlertsOpen(false)}
            dialog={alertDialog}
            setDialog={setAlertDialog}
            bell={bell}
          />
          <FloatingTicket float={ticket} room={layer} market={parts.market} box={ticketBox} />
          <AccountSheet status={parts.status} owner={parts.owner} />
          {!order && ticket.spot
            ? createPortal(
                <section
                  className="pd-panel"
                  aria-label={t('Order')}
                  data-testid="perps-ticket"
                  data-type="order-entry"
                  data-lit-ticket="dense"
                >
                  <div className="pd-panel-body">{parts.ticket}</div>
                </section>,
                ticketBox,
                'floating-ticket',
              )
            : null}
          {parts.alerts}
          {parts.question}
          {lost ? (
            <p className="pd-unkept" role="status" data-testid="perps-layout-lost">
              {t('Layout not found')}
            </p>
          ) : null}
          {unkept ? (
            <p className="pd-unkept" role="status" data-testid="perps-layouts-unkept">
              {t('Layouts not kept')}
            </p>
          ) : null}
          {hidden > 0 ? (
            <p className="pd-unkept" role="status" data-testid="perps-layouts-hidden" data-count={hidden}>
              {t('Layouts hidden', { count: String(hidden) })}
            </p>
          ) : null}
          {problem ? (
            <p className="pd-unkept" role="status" data-testid="perps-layouts-problem">
              {problem.kind === 'unread' ? t('Layouts not read') : `${t('Layouts not saved')} ${l(refusalKey(problem.code))}`}{' '}
              <Button tone="quiet" size="sm" onClick={book.retry}>
                {t('Try again')}
              </Button>
            </p>
          ) : null}
          {tree && !wide && phoneStrip ? <div className="pd-phone-ticker">{phoneStrip}</div> : null}
          {tree && !wide ? (
            <div className="pd-frame pd-phone" data-testid="perps-frame" data-tab={tab}>
              {tabs.map((one) => (
                <div key={one.tab} className="pd-phone-part" data-tab={one.tab} hidden={one.tab !== tab}>
                  {one.panels.map((panel) => (
                    <Node
                      key={panel.id}
                      tree={{ kind: 'panel', panel }}
                      box={placeOf}
                      drag={drag}
                      desk={desk}
                      setDesk={setDesk}
                      settle={settle}
                    />
                  ))}
                </div>
              ))}
            </div>
          ) : tree ? (
            <Node tree={tree} root below={belowOf(desk)} box={placeOf} drag={drag} desk={desk} setDesk={setDesk} settle={settle} />
          ) : (
            <p role="alert">{t('Layout not drawable')}</p>
          )}
          {tree
            ? desk.panels.map((panel) => createPortal(<LayoutPanel {...panelProps} panel={panel} />, boxOf(boxKey(panel)), boxKey(panel)))
            : null}
          {footPair ? (
            <div className="pd-foot-pair" role="group" aria-label={t('Ticket')} data-testid="venue-phone-bar" data-obscures="bottom">
              <Button tone="up" onClick={() => parts.toTicketOn(parts.market)('buy')}>
                {t('Long')}
              </Button>
              <Button tone="down" onClick={() => parts.toTicketOn(parts.market)('sell')}>
                {t('Short')}
              </Button>
            </div>
          ) : null}
          {drag?.over ? <DropTarget over={drag.over} /> : null}
        </div>
      </ToastProvider>
    </RoomFrame>
  );
}

/**
 * Where a dragged panel would land, lit: one box over the desk that glides from place to place as the pointer moves
 * (perps.css, .pd-drop), drawn only while the panel is over a place.
 */
function DropTarget({ over }: { over: NonNullable<Drag['over']> }) {
  const box = over.box;
  return (
    <div
      className="pd-drop"
      aria-hidden="true"
      data-testid="perps-drop"
      style={{ '--pd-drop-x': box.x, '--pd-drop-y': box.y, '--pd-drop-w': box.w, '--pd-drop-h': box.h } as React.CSSProperties}
    />
  );
}

/**
 * An address that opens a page of the desk (places.ts) shows a layout holding its panel, as pressing that layout's tab
 * does: the one shown when it holds it, else the first that does, else the preset it lives in, made again. Once for each
 * place the address asks for: the person may then move to any layout.
 */
function showHolding(
  wanted: PerpPanelType,
  desk: DeskWorkspaceV2,
  move: (update: (held: PerpLayouts) => PerpLayouts) => void,
  made: (held: PerpLayouts) => PerpLayouts,
  deskMarket: DeskLinkContext,
) {
  if (desk.panels.some((panel) => panel.type === wanted)) return;
  move((held) => {
    const there = held.layouts.find((one) => one.desk.panels.some((panel) => panel.type === wanted));
    return showing(there ? switchTo(held, there.id) : made(held), deskMarket);
  });
}

/** The shown layout with its first chart at this interval, over the whole of its history (no range). */
function atInterval(held: PerpLayouts, interval: ChartInterval): PerpLayouts {
  const { desk } = activeLayout(held);
  const chart = desk.panels.find((panel) => panel.type === 'chart');
  if (!chart || (chart.settings.interval === interval && (chart.settings.range ?? null) === null)) return held;
  return withDesk(held, withSettings(desk, chart.id, { interval, range: null }));
}

/** A layout made from the Chart focus preset that still holds a chart. */
const isChartFocus = (desk: DeskWorkspaceV2) => desk.preset === 'chart-focus' && desk.panels.some((panel) => panel.type === 'chart');

/** Each phone part's name on the bar that switches between them. */
const TAB_WORDS = {
  chart: 'Part chart',
  order: 'Part order',
  book: 'Part book',
  positions: 'Part positions',
  markets: 'Part markets',
  options: 'Part options',
} as const satisfies Record<PhoneTab, string>;

/** The panels whose market the trading keys act on while one is in use: the chart, the ladder and the asset panel. */
const KEY_PANELS: readonly string[] = ['chart', 'depth', 'asset'];

/**
 * The desk with an Account panel, for an address that asks for the trading account (`?open=account`, where `/trade/account`
 * forwards): as it is when it has one, else with one added where Add panel puts it, kept once the person changes the layout.
 */
const withAccountPanel = (desk: DeskWorkspaceV2, deskMarket: DeskLinkContext): DeskWorkspaceV2 =>
  desk.panels.some((panel) => panel.type === 'account') ? desk : addPanel(desk, 'account', deskMarket);
