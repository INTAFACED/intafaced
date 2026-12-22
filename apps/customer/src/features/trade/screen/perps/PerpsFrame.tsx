import { PERPS_LIST } from './markets-logic';
import { useBothKinds } from '../desk/both-kinds';
import { useBusiestFirst } from './busy-markets';
import { mixedMarketNamed } from '../desk/mixed-markets';
import { spotSummitDesk, widePanelTypesOf } from '../desk/spot-summit';
import { withTableView } from './table-views';
import { SummitMode } from '../summit/summit-context';
import { BLANK_FILTERS, SCREEN_STARTS } from '../../screener/model';
import { DeskSurface } from '../summit/DeskSurface';
import { addIndependent, summitDesk, summitPlanOf, ULTRAWIDE_PX, type FirstMarkets, type Plan } from '../summit/desk-plan';
import { FirstMarketsRead } from '../summit/FirstMarketsRead';
import './summit.css';
import { useCallback, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { useAppProduct } from '@intafaced/ui/product';
import { Button, Segmented, ToastProvider } from '@intafaced/ui/lit';
import { RoomFrame } from '@intafaced/ui/lit/templates';
import { useTabMarkets } from './tab-markets';
import type { DeskLinkColour, DeskLinkContext, DeskPanel, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { useUnverified } from '../../venue/public-reads';
import { useRunning } from '../../../../shared/running';
import { useSyncedCharts, type SyncChartHost } from '../../../../shared/chart-sync';
import { layoutsCopy, refusalKey } from '../desk/saved-layouts-copy';
import { navigate, useLocation } from '../../../../app/location';
import { useEventListener, useWhenSet } from '../../../../shared/outside';
import { OutageSlotContext } from '../../venue/venue-outage';
import { useVenueOrdersTitle } from '../../orders/venue-orders-address';
import type { DeskParts } from '../futures/VenueFuturesDesk';
import type { ChartInterval } from '../chart/candles';
import { perpsCopy, presetNames } from './copy';
import { DeskAlerts } from './DeskAlerts';
import { alertAskedInAddress, pressedInPanel, type AlertDialogState } from './alerts-open';
import { AccountSheet } from './DeskAccount';
import { DeskAsks } from './DeskAsks';
import { accountSheetAsked } from './account-sheet-address';
import { drawsContract, useDeskOptions } from './options-state';
import { FloatingTicket, useFloatingTicket } from './FloatingTicket';
import { PanelGallery } from './PanelGallery';
import { useLayoutsDesk } from './layouts-book';
import { measurePanels, settlePanels } from './desk-settle';
import { askedToOpen } from './popover';
import { PLACE_PANEL, chartIntervalOf, layoutHref, layoutOf, useDeskPlace } from './places';
import { useSearchKey, useTradingKeys } from './trading-keys';
import { keyMarketOf, useBoundKeys } from './desk-keys';
import { watchRowsForTheNextMarket } from './market-expected';
import { holdsOrders, leavingOrders, ordersPlaceOf, showingOrders } from './orders-place';
import { withWhosTradingLayout } from './whos-trading-place';
import {
  activeLayout,
  addPanel,
  belowOf,
  chartSyncOf,
  chooseIn,
  orderColour,
  createLayout,
  firstLayouts,
  shownTab,
  type PickedPart,
  moveTo,
  panelTypesOf,
  phoneChartOf,
  phoneTabOf,
  phoneTabs,
  unshownChart,
  presetIdsOf,
  presetOf,
  presetOn,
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
import { fitToWindow, noticesBelowHead } from './frame/frame-fit';
import { layoutKey, panelKey, type Keyed } from './frame/frame-keys';
import { LayoutPanel } from './frame/LayoutPanel';
import { ChartComing } from './frame/WhenNear';
import { useDeskCopies } from './frame/desk-copies';
import { LayoutTabs } from './frame/LayoutTabs';
import { PerpStrip } from './PerpStrip';
import { DragLayer } from './frame/DragLayer';
import { widgetAdder } from './frame/widget-adder';
import { measureRoom } from './layouts-room';
import { TopBar } from './frame/TopBar';

function liveChartIds(state: PerpLayouts): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const layout of state.layouts)
    for (const panel of layout.desk.panels) if (typeof panel.settings.chartId === 'string') ids.add(panel.settings.chartId);
  return ids;
}

export function PerpsFrame(given: DeskParts & { starter?: 'summit' | 'trade' }) {
  const parts = useBothKinds(given);
  const { t } = perpsCopy.useCopy();
  const options = useDeskOptions();
  const { t: l } = layoutsCopy.useCopy();
  const [alertsOpen, setAlertsOpen] = useState(() => askedToOpen('alerts'));
  const [outageSlot, setOutageSlot] = useState<HTMLElement | null>(null);
  const [alertDialog, setAlertDialog] = useState<AlertDialogState | null>(alertAskedInAddress);
  const deskMarket = useMemo<DeskLinkContext>(
    () => ({ symbol: parts.market.symbol, venue: parts.status.venue.id, kind: parts.kind }),
    [parts.market.symbol, parts.status.venue.id, parts.kind],
  );
  const wide = useAppProduct() === 'desktop';
  const listed = parts.perps;
  const busiest = useBusiestFirst(listed);
  const others = useMemo(() => busiest.symbols.filter((one) => one !== deskMarket.symbol), [busiest.symbols, deskMarket.symbol]);
  const other = (wide ? others[0] : undefined) ?? listed.find((m) => m.symbol !== deskMarket.symbol)?.symbol ?? deskMarket.symbol;
  const computerWidth = wide ? window.innerWidth : undefined;
  const markets: Markets = { desk: deskMarket, other: { ...deskMarket, symbol: other }, computerWidth };
  const names = presetNames(t);
  const presets = presetIdsOf(parts.kind);
  const { book, layouts: held, unkept, problem, hidden, drawnAs, waiting } = useLayoutsDesk();
  const oneChart = parts.kind === 'spot' && !wide;
  const publicDesk = useUnverified();
  const width = window.innerWidth;
  const [firstMarkets, setFirstMarkets] = useState<FirstMarkets | null>(
    wide && width >= ULTRAWIDE_PX && parts.kind === 'perpetual' && held === null ? null : { own: [], held: [] },
  );
  const buildPlan = useCallback(
    (plan: Plan) => {
      const next = summitDesk({ market: deskMarket, others, first: firstMarkets ?? undefined, width, plan, publicDesk });
      for (const panel of next.panels) {
        if (panel.type === 'watchlist') {
          panel.settings.tables = withTableView(panel.settings, `watchlist:${PERPS_LIST}`, {
            order: ['price', 'dayChangePct', 'dayChange', 'dayVolume'],
            hide: width < 3000 ? ['dayChange', 'dayVolume', 'averageVolume', 'bid', 'ask', 'range', 'funding', 'openInterest'] : undefined,
          });
        }
        if (panel.type === 'positions' && width < 1240) {
          panel.settings.tables = withTableView(panel.settings, 'positions', {
            hide: ['value', 'last', 'margin', 'leverage', 'unrealised-pct'],
          });
        }
        if (panel.type === 'scanner') {
          const sort = panel.settings.summitView === 'losers' ? SCREEN_STARTS.losers : SCREEN_STARTS.gainers;
          panel.settings.scan = { filters: { ...BLANK_FILTERS, kind: 'perpetual' }, sort, screen: null };
        }
        if (panel.settings.summitView === 'exposure' || panel.settings.summitView === 'protection') panel.type = 'asset';
      }
      return deskMarket.kind === 'spot' ? spotSummitDesk(next) : next;
    },
    [deskMarket, others, firstMarkets, width, publicDesk],
  );
  const path = useLocation();
  const asked = layoutOf(path);
  const [opened] = useState(() => ({ at: Date.now(), on: asked }));
  const starters = () => {
    const initial = firstLayouts(names, markets, presets);
    if (!wide || parts.starter !== 'summit' || opened.on === 'trade') return book.firstOf(initial, opened.at);
    const starter = { id: 'summit', name: t('Summit'), desk: buildPlan('trade') };
    const rest = initial.layouts.filter((one) => one.id !== 'trade');
    return book.firstOf({ active: starter.id, layouts: [starter, ...rest] }, opened.at);
  };
  const settled = busiest.settled && firstMarkets !== null;
  const [start, setStart] = useState(() => ({ layouts: starters(), settled: !wide || settled }));
  if (!start.settled && settled) setStart({ layouts: held ? start.layouts : starters(), settled: true });
  const first = start.layouts;
  const state: PerpLayouts = held ?? first;
  const choosing = held === null && !start.settled;
  const setState = (next: PerpLayouts | ((held: PerpLayouts) => PerpLayouts)) =>
    book.change(typeof next === 'function' ? next : () => next, first);
  const [keepsFirst] = useState(firstMarkets === null);
  useWhenSet(keepsFirst && start.settled && !waiting && held === null ? 'first' : null, () => setState({ ...first }));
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
  const accountAsked = accountSheetAsked(path);
  const shown = accountAsked ? withAccountPanel(layout.desk, deskMarket) : layout.desk;
  const place = useDeskPlace();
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
  const withPositions =
    positionsAsked && !shown.panels.some((panel) => panel.type === 'positions') ? addPanel(shown, 'positions', deskMarket) : shown;
  const phoneChart = !wide && parts.kind === 'perpetual' && place === null && !ordersPlace ? phoneChartOf(withPositions, deskMarket) : null;
  const desk = phoneChart?.desk ?? withPositions;
  useWhenSet<PerpPanelType>(place === 'journal' || place === 'whos-trading' || place === 'scanner' ? PLACE_PANEL[place] : null, (wanted) =>
    showHolding(
      wanted,
      desk,
      (update) => move(update, 'replace'),
      (held) => {
        if (parts.kind === 'spot') return wanted === 'asset' ? withWhosTradingLayout(held, t('Whos trading layout'), markets) : held;
        const preset = wanted === 'asset' || wanted === 'scanner' ? 'scanner' : 'pnl';
        const next = createLayout(held, preset, names[preset], markets);
        return typeof next === 'string' ? held : next;
      },
      deskMarket,
    ),
  );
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
  const plan = wide ? summitPlanOf(desk) : undefined;
  const summit = plan !== undefined;
  const template = useMemo(() => (plan === undefined ? undefined : buildPlan(plan)), [plan, buildPlan]);
  const preset = presetOf(desk);
  const startsAs = useMemo(
    () => (template || !preset || computerWidth === undefined ? template : presetOn(preset, computerWidth)),
    [template, preset, computerWidth],
  );
  const stage = useRef<HTMLDivElement>(null);
  function createSummit(plan: Plan) {
    keyed.current.back = null;
    setAdding(false);
    const name =
      plan === 'trade'
        ? t('Summit')
        : plan === 'focus'
          ? t('Linked charts')
          : plan === 'timeframes'
            ? t('Summit timeframes')
            : t('Summit charts', { count: plan });
    const next = buildPlan(plan);
    move((held) => {
      const made = createLayout(held, 'scratch', name, markets);
      return typeof made === 'string' ? held : withDesk(made, next);
    });
  }
  const setDesk = (next: DeskWorkspaceV2) => setState((held) => withDesk(held, unshownChart(next, phoneChart, deskMarket)));
  const [chartHosts, setChartHosts] = useState<Readonly<Record<string, SyncChartHost | null>>>({});
  const onChartHost = useCallback(
    (panelId: string, host: SyncChartHost | null) => setChartHosts((now) => (now[panelId] === host ? now : { ...now, [panelId]: host })),
    [],
  );
  const updateDesk = (change: (now: DeskWorkspaceV2) => DeskWorkspaceV2) =>
    setState((held) => withDesk(held, change(activeLayout(held).desk)));
  const receive = (colour: DeskLinkColour, symbol: string) => {
    const panel = desk.panels.find((one) => desk.links?.members[one.id] === colour);
    if (!panel || !listed.some((one) => one.symbol === symbol) || marketOf(desk, panel, deskMarket).symbol === symbol) return true;
    const change = chooseIn(desk, panel.id, { ...deskMarket, symbol }, deskMarket);
    if (
      document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]') ||
      (change.order && document.querySelector('[data-market-held="true"]'))
    )
      return false;
    applyLink(change);
    return true;
  };
  const tabsLink = useTabMarkets(wide, state, deskMarket, receive, () => {
    if (!held) setState({ ...first });
  });
  const chooseMarket = (symbol: string) => {
    parts.choose(symbol);
    tabsLink.send(orderColour(desk), symbol);
  };
  const applyLink = (change: LinkChange, selection?: { colour: DeskLinkColour; symbol: string }) => {
    if (change.order && change.order.kind !== parts.kind) return parts.choose(change.order.symbol);
    if (selection) tabsLink.send(selection.colour, selection.symbol);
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
  useWhenSet(asked !== null && asked !== state.active ? asked : null, () => {
    const here = location.pathname + location.search + location.hash;
    const id = layoutOf(here);
    const now = book.view().layouts ?? state;
    if (id === null || id === now.active) return;
    setLost(false);
    if (now.layouts.some((one) => one.id === id))
      return setState((held) => showing(moveTo(held, switchTo(held, id), deskMarket).state, deskMarket));
    const openedTrade = id === 'trade' && now.active === first.active && activeLayout(now).desk.preset === 'trade';
    setLost(!openedTrade && !Object.values(drawnAs).includes(id));
    navigate(layoutHref(here, now.active), true);
  });
  const [adding, setAdding] = useState(false);
  const keyed = useRef<Keyed>({ back: null, focusFirst: false, first: null });
  const [gallery, setGallery] = useState(false);
  const boxOf = usePanelBoxes();
  const boxKey = (panel: DeskPanel) => (panel.type === 'order-entry' ? panel.type : `${drawnAs[layout.id] ?? layout.id}:${panel.id}`);
  const layer = useRef<HTMLDivElement | null>(null);
  const bell = useRef<HTMLButtonElement | null>(null);
  const order = desk.panels.find((panel) => panel.type === 'order-entry');
  const ticket = useFloatingTicket(layer, order?.id);
  const panels = !order && template ? [...desk.panels, ...template.panels.filter((panel) => panel.type === 'order-entry')] : desk.panels;
  const stepFirst = publicDesk || !parts.owner;
  const tree = treeOf(desk);
  const phoneStrip =
    parts.ticker ??
    (parts.kind === 'perpetual' ? <PerpStrip market={parts.market} perps={parts.perps} choose={chooseMarket} layer={layer} /> : null);
  const tabs = useMemo(() => phoneTabs(desk, stepFirst), [desk, stepFirst]);
  const [pickedIn, setPickedIn] = useState<PickedPart | null>(null);
  const setPicked = (next: PhoneTab) => setPickedIn({ layout: layout.id, tab: next });
  const tab = shownTab(pickedIn, layout.id, tabs, desk);
  const showTab = (next: PhoneTab) => {
    if (next === tab) return;
    setPicked(next);
    window.scrollTo({ top: 0 });
  };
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
  const footPair = !wide && tree !== null && parts.kind === 'perpetual' && !ownPair && !ticket.open && !options.ticket;
  const ticketBox = boxOf('order-entry');
  const fit = useCallback((el: HTMLDivElement | null) => {
    layer.current = el;
    const letGo = [fitToWindow(el), el ? watchRowsForTheNextMarket(el) : undefined];
    return () => letGo.forEach((stop) => stop?.());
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
  const keyMarket = inUsePanel ? mixedMarketNamed(parts, marketOf(desk, inUsePanel, deskMarket).symbol) : parts.market;
  useTradingKeys({
    ...parts.keys,
    trade: (side, type) => parts.keys.trade(side, type, keyMarket),
    holdFlatten: () => parts.keys.holdFlatten(keyMarket.symbol),
    closePosition: () => parts.keys.closePosition(keyMarket.symbol),
    cancelOrders: () => parts.keys.cancelOrders(keyMarket.symbol),
  });
  useSearchKey(layer);
  const placeOf = (panel: DeskPanel) => boxOf(ticket.drawn && panel.type === 'order-entry' ? 'ticket-away' : boxKey(panel));
  const settle = (next: DeskWorkspaceV2) => {
    const before = measurePanels(layer.current);
    flushSync(() => setDesk(next));
    settlePanels(layer.current, before);
  };
  const adder = widgetAdder({
    summit,
    wide,
    desk,
    market: deskMarket,
    symbols: [...new Set([...busiest.symbols, ...listed.map((m) => m.symbol)])],
    template,
    layout: layout.id,
    oneChart,
    layer,
    show: (next, type) => {
      if (wide) return settle(next);
      setDesk(next);
      setPicked(phoneTabOf(next, type, stepFirst));
    },
  });
  const copies = useDeskCopies(state, path, layer);
  const duplicateChart = (panel: DeskPanel) => {
    const next = addIndependent(desk, 'chart', deskMarket, [], panel, measureRoom(stage.current));
    if (next === desk) return copies.setProblem('Panel limit');
    void copies.copy(next, settle, next.panels.at(-1)!.id);
  };
  const panelProps = {
    duplicateChart: summit && wide && !oneChart ? duplicateChart : undefined,
    template: startsAs,
    parts,
    options,
    desk,
    deskMarket,
    layer,
    setDesk,
    settle,
    updateDesk,
    applyLink,
    layoutId: layout.id,
    openAlert: (symbol: string, price?: string) => setAlertDialog({ mode: 'create', symbol, price, near: pressedInPanel() }),
    ordersAt: ordersPlace ? path : null,
    orderShown: ordersPlace?.order ?? null,
    liveCharts: () => liveChartIds(state),
    onChartHost,
    unsavedChart: phoneChart?.added ?? null,
  };
  useSyncedCharts(
    desk.panels
      .filter((panel) => panel.type === 'chart')
      .map((panel) => {
        const sync = chartSyncOf(panel);
        return { id: panel.id, host: chartHosts[panel.id] ?? null, group: desk.links?.members[panel.id] ?? null, ...sync };
      }),
  );
  const frame = (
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
      <ToastProvider stack clearOfKeys={wide} closeLabel={t('Dismiss notice')}>
        <div
          className={summit ? 'pd-room rd summit-room' : 'pd-room rd'}
          data-desk={parts.kind}
          data-ticket-first={(wide && order?.settings.ticketFirst === true) || undefined}
          ref={fit}
        >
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
                  duplicate={
                    wide && !oneChart
                      ? (source) => {
                          const next = createLayout(state, 'scratch', source.name, markets);
                          if (typeof next === 'string') return copies.setProblem('Layout limit');
                          void copies.copy(source.desk, (desk) => move(() => withDesk(next, desk)));
                        }
                      : undefined
                  }
                  summit={wide ? createSummit : undefined}
                  presets={presets}
                  names={names}
                  markets={markets}
                  windows={tabsLink.menu}
                  layer={layer}
                />
              }
              gallery={
                <PanelGallery
                  open={gallery}
                  setOpen={setGallery}
                  types={wide ? widePanelTypesOf(parts.kind) : panelTypesOf(parts.kind)}
                  views={summit && parts.kind === 'perpetual'}
                  adder={adder}
                  added={(panelId) => wide && focusGrip(layer.current, panelId)}
                />
              }
              layer={layer}
              keyMarket={keyMarketOf(parts.kind, keyMarket)}
              keyMarketKind={keyMarket.kind}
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
          {firstMarkets === null ? <FirstMarketsRead owner={parts.owner} onRead={setFirstMarkets} /> : null}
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
          {parts.kind === 'perpetual' ? <DeskAsks parts={parts} /> : null}
          <FloatingTicket float={ticket} room={layer} market={parts.market} box={ticketBox} />
          <AccountSheet status={parts.status} owner={parts.owner} />
          {!order && !template && ticket.spot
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
          {copies.problem ? (
            <p className="pd-unkept" role="alert">
              {t(copies.problem)}{' '}
              <Button tone="bare" onClick={() => copies.setProblem(null)}>
                {t('Close')}
              </Button>
            </p>
          ) : null}
          {tabsLink.skipped ? (
            <p className="pd-unkept" role="status" data-testid="perps-tab-kept">
              {t('Tab kept market')}{' '}
              <Button tone="quiet" size="sm" onClick={tabsLink.dismiss}>
                {t('Dismiss tab notice')}
              </Button>
            </p>
          ) : null}
          {lost ? (
            <p className="pd-unkept" role="status" data-testid="perps-layout-lost">
              {t('Layout not found')}
            </p>
          ) : null}
          {unkept && !wide ? (
            <p className="pd-unkept" role="status" data-testid="perps-layouts-unkept">
              {t('Layouts not kept')}
            </p>
          ) : null}
          {hidden > 0 && !wide ? (
            <p className="pd-unkept" role="status" data-testid="perps-layouts-hidden" data-count={hidden}>
              {t('Layouts hidden', { count: String(hidden) })}
            </p>
          ) : null}
          {problem && !wide ? (
            <p className="pd-unkept" role="status" data-testid="perps-layouts-problem">
              {problem.kind === 'unread' ? t('Layouts not read') : `${t('Layouts not saved')} ${l(refusalKey(problem.code))}`}{' '}
              <Button tone="quiet" size="sm" onClick={book.retry}>
                {t('Try again')}
              </Button>
            </p>
          ) : null}
          {summit && (
            <div className="sm-market">
              {parts.strip?.({ layer, choose: chooseMarket }) ?? (
                <PerpStrip market={parts.market} perps={parts.perps} choose={chooseMarket} layer={layer} />
              )}
              {wide ? <div className="sm-outage" ref={setOutageSlot} /> : null}
            </div>
          )}
          {tree && !wide && phoneStrip ? <div className="pd-phone-ticker">{phoneStrip}</div> : null}
          {tree && !wide ? (
            <div className="pd-frame pd-phone" data-testid="perps-frame" data-tab={tab}>
              {tabs.map((one) => (
                <div key={one.tab} className="pd-phone-part" data-tab={one.tab} hidden={one.tab !== tab}>
                  {one.panels.map((panel) => (
                    <Node key={panel.id} tree={{ kind: 'panel', panel }} box={placeOf} desk={desk} setDesk={setDesk} settle={settle} />
                  ))}
                </div>
              ))}
            </div>
          ) : tree && summit ? (
            <DeskSurface template={template} stage={stage} key={layout.id} desk={desk} commit={setDesk} className="pd-frame">
              {(panel, style) => (
                <div key={panel.id} className="sm-cell" data-kind={panel.type} style={style}>
                  <Node tree={{ kind: 'panel', panel }} box={placeOf} desk={desk} setDesk={setDesk} settle={settle} />
                </div>
              )}
            </DeskSurface>
          ) : tree ? (
            <Node tree={tree} root below={belowOf(desk)} box={placeOf} desk={desk} setDesk={setDesk} settle={settle} />
          ) : (
            <p role="alert">{t('Layout not drawable')}</p>
          )}
          {tree
            ? panels.map((panel) =>
                createPortal(
                  choosing && summit && isPinnedChart(panel) ? <ChartComing /> : <LayoutPanel {...panelProps} panel={panel} />,
                  boxOf(boxKey(panel)),
                  boxKey(panel),
                ),
              )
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
          {wide ? <DragLayer /> : null}
        </div>
      </ToastProvider>
    </RoomFrame>
  );
  return (
    <SummitMode.Provider value={summit}>
      <OutageSlotContext.Provider value={outageSlot}>{frame}</OutageSlotContext.Provider>
    </SummitMode.Provider>
  );
}

function focusGrip(room: HTMLElement | null, panelId: string) {
  const slot = room?.querySelector<HTMLElement>(`.pd-slot[data-panel="${CSS.escape(panelId)}"]`);
  slot?.querySelector<HTMLElement>('.pd-panel-grip[role="button"]')?.focus({ preventScroll: true });
}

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

function atInterval(held: PerpLayouts, interval: ChartInterval): PerpLayouts {
  const { desk } = activeLayout(held);
  const chart = desk.panels.find((panel) => panel.type === 'chart');
  if (!chart || (chart.settings.interval === interval && (chart.settings.range ?? null) === null)) return held;
  return withDesk(held, withSettings(desk, chart.id, { interval, range: null }));
}

const isChartFocus = (desk: DeskWorkspaceV2) =>
  (desk.preset === 'chart-focus' || desk.panels.some((p) => p.type === 'order-entry' && p.settings.summitPlan === 'focus')) &&
  desk.panels.some((panel) => panel.type === 'chart');

const TAB_WORDS = {
  chart: 'Part chart',
  order: 'Part order',
  book: 'Part book',
  positions: 'Part positions',
  markets: 'Part markets',
  options: 'Part options',
} as const satisfies Record<PhoneTab, string>;

const isPinnedChart = (panel: DeskPanel) => panel.type === 'chart' && typeof panel.settings.symbol === 'string';

const KEY_PANELS: readonly string[] = ['chart', 'depth', 'asset'];

const withAccountPanel = (desk: DeskWorkspaceV2, deskMarket: DeskLinkContext): DeskWorkspaceV2 =>
  desk.panels.some((panel) => panel.type === 'account') ? desk : addPanel(desk, 'account', deskMarket);
