import { useCallback, useId, useImperativeHandle, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Minimize } from 'lucide-react';
import { Button, Field, Menu, PortalContainer, Segmented, SplitBorder, SplitCell, SplitGrid, ToastProvider } from '@intafaced/ui/lit';
import { Dialog, RoomFrame } from '@intafaced/ui/lit/templates';
import {
  DESK_GRID_COLUMNS,
  DESK_LINK_COLOURS,
  type DeskLinkColour,
  type DeskLinkContext,
  type DeskPanel,
  type DeskWorkspaceV2,
} from '@intafaced/contracts/desk-layouts-preferences';
import { TestMark } from '../../../features/trade/venue/VenueKit';
import type { TableViews } from '../../../features/trade/venue/table-view';
import { readTableView, withTableView } from './table-views';
import { useUnverified } from '../../../features/trade/venue/public-reads';
import { useRunning } from '../../../shared/running';
import { layoutsCopy, refusalKey } from '../desk/saved-layouts-copy';
import { useSession } from '../../../features/session/session';
import { navigate, useLocation } from '../../../app/location';
import { barSlot } from '../../../shared/bar-slots';
import { useEventListener, useMediaQuery, useWhenSet } from '../../../shared/outside';
import { useVenueOrdersTitle, VenueOrdersPanel } from '../../../features/trade/orders/VenueOrders';
import { useWhenNear } from '../../../shared/when-near';
import { WithLayers, type DeskParts } from '../futures/VenueFuturesDesk';
import { perpsCopy, presetNames } from './copy';
import { DeskSettingsKey } from './DeskSettings';
import { DeskNews } from './DeskNews';
import { useNewsUnseen } from './desk-news';
import { collateralOf } from './day-results';
import { DeskAlerts, type AlertDialogState } from './DeskAlerts';
import { AccountDailyLoss, AccountInfo, AccountPrivacy, AccountSheet } from './DeskAccount';
import { accountSheetAsked } from './account-sheet-address';
import { DeskIcon, type DeskIconName } from './desk-icons';
import { DeskMarkets } from './DeskMarkets';
import { AccountPnl, ClosedTrades } from './DeskPnl';
import { DeskAsset } from './DeskAsset';
import { ContractChart } from './ContractChart';
import { OptionChain, OptionPayoff, useDeskOptions, type DeskOptions } from './DeskOptions';
import { DeskScanner } from './DeskScanner';
import { FloatingTicket, useFloatingTicket } from './FloatingTicket';
import { Panel, type PanelHead } from './Panel';
import { PANEL_WORDS, PanelGallery } from './PanelGallery';
import { useLayoutsDesk } from './layouts-book';
import { dropBox, measurePanels, settlePanels } from './desk-settle';
import { BookColumn, PerpsChart, settingsOfView, useChartView, viewOfSettings, type ChartViewState } from './PerpsChart';
import { useLeaving } from './leaving';
import { newChartId, type ChartOwn } from './desk-chart-record';
import { askedToOpen, usePopover } from './popover';
import { PLACE_PANEL, layoutHref, layoutOf, useDeskPlace } from './places';
import { PanelKeysProvider } from './panel-keys';
import { dialogOpen, useSearchKey, useTradingKeys } from './trading-keys';
import { holdsOrders, leavingOrders, ordersPlaceOf, showingOrders } from './orders-place';
import {
  activeLayout,
  addPanel,
  belowOf,
  canRemove,
  chooseIn,
  createLayout,
  cycle,
  deleteLayout,
  firstLayouts,
  firstTab,
  joinColour,
  jump,
  LAYOUT_NAME_MAX,
  marketOf,
  MIN_CELLS,
  moveBorder,
  movePanel,
  moveTo,
  onAccount,
  neighbour,
  panelTypesOf,
  phoneTabOf,
  phoneTabs,
  presetIdsOf,
  removePanel,
  renameLayout,
  resetBorder,
  resetLayout,
  resetStateOf,
  sharesOf,
  showing,
  startFrom,
  switchTo,
  leavesBookShut,
  treeOf,
  unlink,
  withDesk,
  withSettings,
  type DeskPerpPresetId,
  type LinkChange,
  type Markets,
  type PerpLayout,
  type PerpLayouts,
  type PerpPanelType,
  type PhoneTab,
  type Place,
  type Refusal,
  type Tree,
  holdsOptions,
} from './layouts';

/**
 * The perp desk's frame, the redesign's: one slim top bar with the layouts, then the shown layout's panels in docked
 * columns (`layouts.ts`). The presets are Trade (the account over the markets, the chart over the positions, the order
 * ticket over the recent orders), Chart focus, Two charts (a second chart in its own link group), Scanner, P&L and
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
  const oneChart = parts.chartPanel !== undefined;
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
  useWhenSet<PerpPanelType>(place === 'journal' || place === 'whos-trading' ? PLACE_PANEL[place] : null, (wanted) =>
    showHolding(
      wanted,
      desk,
      (update) => move(update, 'replace'),
      (held) => {
        const preset = wanted === 'asset' ? 'scanner' : 'pnl';
        const next = createLayout(held, preset, names[preset], markets);
        return typeof next === 'string' ? held : next;
      },
      deskMarket,
    ),
  );
  const setDesk = (next: DeskWorkspaceV2) => setState((held) => withDesk(held, next));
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
  const tabs = useMemo(() => phoneTabs(desk, stepFirst), [desk, stepFirst]);
  const [picked, setPicked] = useState<PhoneTab | null>(null);
  const tab = picked && tabs.some((one) => one.tab === picked) ? picked : firstTab(tabs);
  const showTab = (next: PhoneTab) => {
    if (next === tab) return;
    setPicked(next);
    window.scrollTo({ top: 0 });
  };
  const [symbolSeen, setSymbolSeen] = useState(parts.market.symbol);
  if (symbolSeen !== parts.market.symbol) {
    setSymbolSeen(parts.market.symbol);
    if (!wide && tab === 'markets' && tabs.some((one) => one.tab === 'chart')) setPicked('chart');
  }
  useImperativeHandle(parts.openTicket, () => () => {
    if (!wide && order) return void setPicked('order');
    ticket.show();
  });
  const chartPair = parts.chartPanel === undefined && !(options.contract !== null && holdsOptions(desk));
  const ownPair =
    tab === 'order' || (tab === 'chart' && chartPair) || (tab === 'book' && desk.panels.some((panel) => panel.type === 'depth'));
  const footPair = !wide && tree !== null && parts.kind === 'perpetual' && !ownPair && !ticket.open;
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
  useEventListener<KeyboardEvent>(typeof window === 'undefined' ? null : window, 'keydown', (e) =>
    layoutKey(e, move, () => {
      const now = keyed.current;
      if (!adding) now.back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (adding && now.first) return now.first.focus();
      now.focusFirst = true;
      setAdding(true);
    }),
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
  };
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
        <div className="pd-room rd" ref={fit}>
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
          {tree && !wide && parts.ticker ? <div className="pd-phone-ticker">{parts.ticker}</div> : null}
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

/** Each phone part's name on the bar that switches between them. */
const TAB_WORDS = {
  chart: 'Part chart',
  order: 'Part order',
  book: 'Part book',
  positions: 'Part positions',
  markets: 'Part markets',
  options: 'Part options',
} as const satisfies Record<PhoneTab, string>;

/** A window whose panels sit side by side; narrower, they stack (the stylesheets' `room` container has the same edge). */
const WIDE = '(min-width: 1024px)';

/**
 * A box for each panel, which its place in the columns takes in: the panel is drawn once into it, so it keeps what it holds
 * (an order half typed, a chart's drawings) when a panel is added, moved or removed beside it.
 * The order ticket has one box on every layout, so an order half typed or being signed stays.
 */
function usePanelBoxes() {
  const [boxes] = useState(() => new Map<string, HTMLDivElement>());
  return (key: string) => {
    const box = boxes.get(key) ?? document.createElement('div');
    box.className = 'pd-box';
    box.dataset.box = key;
    boxes.set(key, box);
    return box;
  };
}

/**
 * The layout keys (S08): Option or Alt with ← and → for the previous and next layout, 1 to 8 to jump to one, N for a
 * new one. Not while the person is typing in a field, nor while a dialog is open over the desk: an order review open
 * would otherwise lose its place as the layout moved the order panel under it, and with it its modality.
 */
function layoutKey(e: KeyboardEvent, move: (update: (held: PerpLayouts) => PerpLayouts) => void, openAdding: () => void) {
  if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || typing(e.target) || dialogOpen(e.target, document)) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    move((held) => cycle(held, e.key === 'ArrowRight' ? 1 : -1));
    return;
  }
  const digit = /^Digit([1-8])$/.exec(e.code);
  if (digit) {
    e.preventDefault();
    move((held) => jump(held, Number(digit[1])));
    return;
  }
  if (e.code === 'KeyN') {
    e.preventDefault();
    openAdding();
  }
}

/**
 * The new-layout choices opened by Alt+N: the element focus was on when they opened (to take it back to when they close),
 * whether the first choice is still to take the focus, and that first choice once drawn.
 */
type Keyed = { back: HTMLElement | null; focusFirst: boolean; first: HTMLButtonElement | null };

/**
 * The widget keys (S08): Shift with an arrow moves the focus to the next panel on the desk (↓ or →) or the one before
 * (↑ or ←), in reading order, round from the last to the first. It only moves the focus and presses nothing; not with
 * Alt, Ctrl or ⌘ held, nor while the person is typing in a field.
 *
 * The focus lands on the panel itself (its labelled section), never on a control inside it: a panel whose first control
 * was a text field (the chart's market search) kept every later press, since a key in a field is the field's, and one
 * whose first control was a menu key (the account panel's ⋮) opened its menu on the next press (issue 13363). Tab goes on
 * from the panel into its controls. The order is each panel's place with its column unscrolled, since moving to the panel
 * below a column's window scrolls that column.
 */
export function panelKey(e: KeyboardEvent, room: HTMLElement | null) {
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
  if (!step || !e.shiftKey || e.altKey || e.metaKey || e.ctrlKey || typing(e.target) || !room) return;
  const panels = [...room.querySelectorAll<HTMLElement>('[data-panel]')]
    .map((el) => ({
      el,
      at: el.getBoundingClientRect(),
      unscrolledTop: el.getBoundingClientRect().top + (el.closest('.pd-column')?.scrollTop ?? 0),
    }))
    .sort((a, b) => a.unscrolledTop - b.unscrolledTop || a.at.left - b.at.left)
    .map(({ el }) => el);
  if (panels.length === 0) return;
  e.preventDefault();
  const now = panels.findIndex((el) => el.contains(document.activeElement));
  const slot = panels[now === -1 ? (step > 0 ? 0 : panels.length - 1) : (now + step + panels.length) % panels.length]!;
  const next = slot.querySelector<HTMLElement>('section[aria-label]') ?? slot;
  next.tabIndex = -1;
  next.focus();
}

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

/**
 * Sets the room's own height to the window below the point it starts at, less the space the page keeps under the room
 * (the desk template's gutter, inside the app's main), so the frame fills the screen and the page doesn't scroll; on a
 * phone the stylesheet lets it grow with its panels instead.
 */
function fitToWindow(el: HTMLDivElement | null) {
  if (!el || typeof window === 'undefined') return;
  const fit = () => {
    const box = el.getBoundingClientRect();
    const end = el.closest('main')?.getBoundingClientRect().bottom ?? box.bottom;
    el.style.setProperty('--pd-top', `${Math.max(0, box.top + window.scrollY)}px`);
    el.style.setProperty('--pd-below', `${Math.max(0, end - box.bottom)}px`);
  };
  fit();
  if (typeof ResizeObserver === 'undefined') return;
  const watch = new ResizeObserver(fit);
  watch.observe(document.documentElement);
  return () => watch.disconnect();
}

/**
 * On a phone the desk's head (its top bar and the bar of its parts) stays at the top, and its order notices come in just
 * under it, never over the keys a trader presses next (issue 13316): the head's foot, in the window, is set as the kit's
 * --toasts-start on the box the notices' region shares with the room.
 */
function noticesBelowHead(head: HTMLDivElement | null) {
  const shared = head?.parentElement?.parentElement;
  if (!head || !shared || typeof window === 'undefined') return;
  const place = () => shared.style.setProperty('--toasts-start', `${Math.max(0, head.getBoundingClientRect().bottom)}px`);
  place();
  if (typeof ResizeObserver === 'undefined') return;
  const watch = new ResizeObserver(place);
  watch.observe(head);
  return () => {
    watch.disconnect();
    shared.style.removeProperty('--toasts-start');
  };
}

/**
 * The layout strip uses the bar's free room before it hides a tab, and a mouse wheel reaches the hidden ones (issue
 * 13360). The bar centres the venue's name between two equal columns while the tabs and the bar's keys each fit their
 * half; when either needs more, `data-tabs-first` gives the tabs every pixel the name and the keys leave (frame.css).
 * Centred, the tabs need more when the strip runs past its edge; given the room first, they take their whole width (a
 * fit-content column) plus whatever still runs past, so the choice never flips back and forth. A wheel turned up or down
 * over a strip that runs past its edge moves it sideways.
 */
function fitLayoutStrip(strip: HTMLElement | null) {
  const bar = strip?.closest<HTMLElement>('.topbar');
  const left = strip?.closest<HTMLElement>('.topbar-left');
  if (!strip || !bar || !left || typeof window === 'undefined') return;
  const spanOfParts = (box: Element) => {
    const parts = [...box.children].filter((part) => part.getClientRects().length > 0).map((part) => part.getBoundingClientRect());
    return parts.length ? Math.max(...parts.map((one) => one.right)) - Math.min(...parts.map((one) => one.left)) : 0;
  };
  const fit = () => {
    const style = getComputedStyle(bar);
    if (style.display !== 'grid') return void bar.removeAttribute('data-tabs-first');
    const name = bar.querySelector<HTMLElement>('.market-closed')?.offsetWidth ?? 0;
    const keys = bar.querySelector<HTMLElement>('.topbar-right');
    const gap = parseFloat(style.columnGap) || 0;
    const half = (bar.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd) - name - 2 * gap) / 2;
    const past = strip.scrollWidth - strip.clientWidth;
    const tabs = bar.hasAttribute('data-tabs-first') ? left.getBoundingClientRect().width + past > half + 0.5 : past > 0.5;
    bar.toggleAttribute('data-tabs-first', tabs || (keys ? spanOfParts(keys) : 0) > half + 0.5);
  };
  const wheel = (e: WheelEvent) => {
    if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY) || strip.scrollWidth <= strip.clientWidth) return;
    const unit = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? strip.clientWidth : 1;
    const before = strip.scrollLeft;
    strip.scrollLeft += e.deltaY * unit * (getComputedStyle(strip).direction === 'rtl' ? -1 : 1);
    if (strip.scrollLeft !== before) e.preventDefault();
  };
  fit();
  strip.addEventListener('wheel', wheel, { passive: false });
  const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
  resized?.observe(bar);
  const changed = typeof MutationObserver === 'undefined' ? null : new MutationObserver(fit);
  changed?.observe(bar, { childList: true, subtree: true, characterData: true });
  document.fonts?.addEventListener?.('loadingdone', fit);
  return () => {
    strip.removeEventListener('wheel', wheel);
    resized?.disconnect();
    changed?.disconnect();
    document.fonts?.removeEventListener?.('loadingdone', fit);
    bar.removeAttribute('data-tabs-first');
  };
}

function scrollShownTabIntoStrip(key: HTMLButtonElement | null) {
  const tab = key?.parentElement;
  const strip = tab?.parentElement;
  if (!tab || !strip) return;
  const reveal = () => {
    const t = tab.getBoundingClientRect();
    const s = strip.getBoundingClientRect();
    const past = t.right > s.right ? Math.ceil(t.right - s.right) : t.left < s.left ? Math.floor(t.left - s.left) : 0;
    if (past !== 0) strip.scrollBy({ left: past });
  };
  reveal();
  if (typeof ResizeObserver === 'undefined') return;
  const watch = new ResizeObserver(reveal);
  watch.observe(strip);
  return () => watch.disconnect();
}

/**
 * The column with a panel below the window rests on its docked panels or on that panel, never between them with a strip
 * of it at the window's edge: a scroll that ends between them goes on the way it was going.
 */
function restWhole(column: HTMLDivElement | null) {
  if (!column) return;
  let rested = column.scrollTop;
  const settle = () => {
    const end = column.scrollHeight - column.clientHeight;
    const at = column.scrollTop;
    if (at > 1 && at < end - 1) column.scrollTo({ top: at > rested ? end : 0 });
    else rested = at;
  };
  column.addEventListener('scrollend', settle);
  return () => column.removeEventListener('scrollend', settle);
}

/**
 * The layout tabs at the start of the top bar (S10): one per layout, the shown one lit, each with its own menu (rename,
 * delete); then + opens the new-layout popover: start from scratch, or from one of the presets. + sits after the
 * tabs, outside their scrolling strip, so the popover it opens is drawn whole over the desk instead of clipped by it.
 */
function LayoutTabs({
  state,
  setState,
  move,
  adding,
  setAdding,
  keyed,
  create,
  presets,
  names,
  markets,
  layer,
}: {
  state: PerpLayouts;
  setState: (update: PerpLayouts | ((held: PerpLayouts) => PerpLayouts)) => void;
  move: (update: (held: PerpLayouts) => PerpLayouts, how?: 'push' | 'replace') => void;
  adding: boolean;
  setAdding: (open: boolean) => void;
  keyed: React.RefObject<Keyed>;
  create: (from: DeskPerpPresetId | 'scratch') => void;
  /** The presets the desk's kind offers (`presetIdsOf`). */
  presets: readonly DeskPerpPresetId[];
  names: Record<DeskPerpPresetId, string>;
  markets: Markets;
  layer: React.RefObject<HTMLDivElement | null>;
}) {
  const { t } = perpsCopy.useCopy();
  const { userId } = useSession();
  const [renaming, setRenaming] = useState<PerpLayout | null>(null);
  const [deleting, setDeleting] = useState<PerpLayout | null>(null);
  const { id: popover, key: add } = usePopover(adding, () => {
    const { back } = keyed.current;
    keyed.current.back = null;
    setAdding(false);
    if (back === null) return;
    if (back === document.body || !back.isConnected) (document.activeElement as HTMLElement | null)?.blur();
    else back.focus();
  });
  const presetsLeave = useLeaving(adding || null);
  return (
    <div className="pd-layouts">
      <nav className="workspace-tabs lt-scroll-row" aria-label={t('Layouts')} data-testid="perps-layouts" ref={fitLayoutStrip}>
        {state.layouts.map((one, i) => {
          const shown = one.id === state.active;
          return (
            <div key={one.id} className={shown ? 'tab-pill tab-pill--active' : 'tab-pill'} data-testid={`perps-layout-${one.id}`}>
              <Button
                tone="bare"
                className="tab-main"
                aria-current={shown ? 'true' : undefined}
                ref={shown ? scrollShownTabIntoStrip : undefined}
                title={i < 8 ? t('Layout key', { n: i + 1 }) : undefined}
                onClick={() => move((held) => switchTo(held, one.id))}
              >
                <DeskIcon name={LAYOUT_ICON[one.desk.preset ?? ''] ?? 'layout'} />
                <span>{one.name}</span>
              </Button>
              <span className="tab-sep" aria-hidden="true" />
              <Menu
                tone="bare"
                className="tab-glyph"
                align="start"
                triggerLabel={t('Layout menu', { name: one.name })}
                label={<DeskIcon name="layout" />}
                container={layer}
                items={[
                  { key: 'rename', label: t('Rename layout'), onSelect: () => setRenaming(one), testId: `perps-rename-${one.id}` },
                  {
                    key: 'delete',
                    label: state.layouts.length > 1 ? t('Delete layout') : t('Delete layout last'),
                    disabled: state.layouts.length === 1,
                    onSelect: () => setDeleting(one),
                    testId: `perps-delete-${one.id}`,
                  },
                ]}
              />
            </div>
          );
        })}
      </nav>
      <div className="pd-add">
        <Button
          ref={add}
          tone="bare"
          className="plus-btn"
          aria-label={t('New layout key')}
          title={t('New layout key')}
          aria-expanded={adding}
          aria-controls={adding ? popover : undefined}
          onClick={() => {
            keyed.current.back = null;
            setAdding(!adding);
          }}
          data-testid="perps-layout-add"
        >
          <DeskIcon name="plus" />
        </Button>
        {presetsLeave.shown ? (
          <div
            id={popover}
            className="lo-panel lo-menu lo-presets"
            role="dialog"
            aria-label={t('New layout')}
            data-testid="perps-presets"
            ref={presetsLeave.ref}
            {...presetsLeave.marks}
          >
            <Button
              ref={(el) => {
                keyed.current.first = el;
                if (el && keyed.current.focusFirst) {
                  keyed.current.focusFirst = false;
                  el.focus();
                }
              }}
              tone="bare"
              className="lo-preset-card"
              onClick={() => create('scratch')}
              data-testid="perps-preset-scratch"
            >
              <span className="lo-preset-title">{t('Start from scratch')}</span>
              <span className="lo-preset-art">
                <ScratchArt />
              </span>
            </Button>
            {presets.map((preset) => (
              <Button
                key={preset}
                tone="bare"
                className="lo-preset-card"
                onClick={() => create(preset)}
                data-testid={`perps-preset-${preset}`}
              >
                <span className="lo-preset-title">{names[preset]}</span>
                <PresetArt desk={startFrom(preset, markets)} />
              </Button>
            ))}
          </div>
        ) : null}
      </div>
      {renaming ? (
        <RenameDialog
          layout={renaming}
          close={() => setRenaming(null)}
          rename={(name) => {
            const next = renameLayout(state, renaming.id, name);
            if (typeof next === 'string') return next;
            setState(next);
            setRenaming(null);
            return null;
          }}
        />
      ) : null}
      {deleting ? (
        <Dialog title={t('Delete title', { name: deleting.name })} closeLabel={t('Close')} alert onClose={() => setDeleting(null)}>
          <p>{t(userId ? 'Delete body account' : 'Delete body')}</p>
          <div className="pd-dialog-keys">
            <Button tone="secondary" onClick={() => setDeleting(null)}>
              {t('Cancel')}
            </Button>
            <Button
              tone="down"
              onClick={() => {
                const next = deleteLayout(state, deleting.id);
                if (typeof next !== 'string') move(() => next, 'replace');
                setDeleting(null);
              }}
              data-testid="perps-delete-confirm"
            >
              {t('Delete')}
            </Button>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}

/** Each preset's icon on its tab; a layout started from scratch has the plain one. */
const LAYOUT_ICON: Partial<Record<string, DeskIconName>> = {
  trade: 'grid',
  'chart-focus': 'market',
  'two-charts': 'list',
  scanner: 'scan',
};

const REFUSAL_WORDS: Record<Exclude<Refusal, 'too-many' | 'last'>, 'Name blank' | 'Name too long' | 'Name taken'> = {
  blank: 'Name blank',
  'too-long': 'Name too long',
  taken: 'Name taken',
};

/** Rename: one field, its refusal said under it; nothing changes until it is accepted. */
function RenameDialog({ layout, close, rename }: { layout: PerpLayout; close: () => void; rename: (name: string) => Refusal | null }) {
  const { t } = perpsCopy.useCopy();
  const [name, setName] = useState(layout.name);
  const [refused, setRefused] = useState<Refusal | null>(null);
  const words =
    refused && refused in REFUSAL_WORDS ? t(REFUSAL_WORDS[refused as keyof typeof REFUSAL_WORDS], { count: LAYOUT_NAME_MAX }) : undefined;
  return (
    <Dialog title={t('Rename title', { name: layout.name })} closeLabel={t('Close')} onClose={close} data-testid="perps-rename">
      <form
        className="pd-rename"
        onSubmit={(e) => {
          e.preventDefault();
          setRefused(rename(name));
        }}
      >
        <Field
          label={t('Layout name')}
          value={name}
          autoComplete="off"
          data-autofocus
          error={words}
          onChange={(e) => {
            setName(e.target.value);
            setRefused(null);
          }}
        />
        <div className="pd-dialog-keys">
          <Button tone="secondary" onClick={close}>
            {t('Cancel')}
          </Button>
          <Button tone="primary" type="submit">
            {t('Save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** An empty desk: a dotted page with a plus. */
function ScratchArt() {
  const dots = useId();
  return (
    <svg viewBox="0 0 152 76" aria-hidden="true">
      <defs>
        <pattern id={dots} width="10" height="10" patternUnits="userSpaceOnUse">
          <circle cx="1.5" cy="1.5" r="1" fill="var(--lit-text-3)" />
        </pattern>
      </defs>
      <rect x="0" y="0" width="152" height="76" fill={`url(#${dots})`} />
      <rect x="64" y="26" width="24" height="24" rx="4" fill="var(--lit-page)" stroke="var(--lit-text-3)" />
      <path d="M76 32v12M70 38h12" stroke="var(--lit-text-1)" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** A small drawing of a layout's panels, from its own grid: the chart panels marked, the rest plain. */
function PresetArt({ desk }: { desk: DeskWorkspaceV2 }) {
  return (
    <span className="pd-preset-art" aria-hidden="true">
      {desk.panels
        .filter((panel) => panel !== belowOf(desk))
        .map((panel) => (
          <span
            key={panel.id}
            data-type={panel.type}
            style={{
              gridColumn: `${panel.grid.x + 1} / span ${panel.grid.w}`,
              gridRow: `${panel.grid.y + 1} / span ${panel.grid.h}`,
            }}
          >
            <svg viewBox="0 0 46 48" preserveAspectRatio="xMidYMid meet">
              {panel.type === 'chart' ? (
                <path d="M5 35l6-8 5 4 7-12 6 7 5-5 6 8" fill="none" stroke="var(--lit-up)" strokeWidth="1.4" />
              ) : panel.type === 'order-entry' ? (
                <path d="M12 15v20M19 11v28M26 19v12M33 13v24" stroke="var(--lit-down)" strokeOpacity=".55" strokeWidth="2" />
              ) : (
                <path d="M16 11v28M23 11v28M30 11v28" stroke="var(--lit-up)" strokeOpacity=".6" strokeWidth="2" />
              )}
            </svg>
          </span>
        ))}
    </span>
  );
}

type PanelProps = {
  parts: DeskParts;
  options: DeskOptions;
  desk: DeskWorkspaceV2;
  deskMarket: DeskLinkContext;
  /** The room's root inside the palette scope, where the menus' lists are drawn so they keep Lime A. */
  layer: React.RefObject<HTMLDivElement | null>;
  setDesk: (next: DeskWorkspaceV2) => void;
  /** Keeps a layout a panel was moved or resized to, then settles each panel from its old place and size. */
  settle: (next: DeskWorkspaceV2) => void;
  updateDesk: (change: (now: DeskWorkspaceV2) => DeskWorkspaceV2) => void;
  applyLink: (change: LinkChange) => void;
  drag: Drag | null;
  setDrag: (next: Drag | null) => void;
  /** Opens the alert dialog on the market of the chart whose alert control was pressed, at a price when one was named. */
  openAlert: (symbol: string, price?: string) => void;
  /** The address, where it is the desk's Orders place (orders-place.ts): the Orders panel then holds every view and filter. */
  ordersAt: string | null;
  /** The venue order whose side sheet the address opens over the Orders panel. */
  orderShown: string | null;
  /** Every chart id a layout still names, so a full record of charts' own settings drops only the ones nobody uses. */
  liveCharts: () => ReadonlySet<string>;
};

/** The chart ids the person's layouts name (each chart panel's `settings.chartId`). */
function liveChartIds(state: PerpLayouts): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const layout of state.layouts)
    for (const panel of layout.desk.panels) if (typeof panel.settings.chartId === 'string') ids.add(panel.settings.chartId);
  return ids;
}

/** A panel held by its name: the panel it is over, and where on it it would land. */
type Drag = { id: string; over: { id: string; to: Place; box: { x: number; y: number; w: number; h: number } } | null };

/** Where a point lands on the panel under it: against a side when it is near one, else in the panel's place. */
function dropAt(x: number, y: number, moved: string): Drag['over'] {
  const slot = document
    .elementsFromPoint(x, y)
    .map((el) => el.closest<HTMLElement>('.pd-slot'))
    .find((el) => el !== null);
  const id = slot?.dataset.panel;
  if (!slot || !id || id === moved) return null;
  const box = slot.getBoundingClientRect();
  const across = (x - box.left) / box.width;
  const down = (y - box.top) / box.height;
  const rtl = getComputedStyle(slot).direction === 'rtl';
  const near = rtl ? 1 - across : across;
  const sides = [
    ['start', near],
    ['end', 1 - near],
    ['top', down],
    ['bottom', 1 - down],
  ] as const;
  const [side, gap] = sides.reduce((least, one) => (one[1] < least[1] ? one : least));
  const to = gap < 0.25 ? side : 'swap';
  return { id, to, box: dropBox(box, to, rtl) };
}

/** One part of the tree: a panel's place, or two parts with the border between them. */
function Node({
  tree,
  root = false,
  below = null,
  box,
  drag,
  desk,
  setDesk,
  settle,
}: {
  tree: Tree;
  root?: boolean;
  /** The panel below the window: this part's last column scrolls down to it. */
  below?: DeskPanel | null;
  /** The box a panel is drawn in. */
  box: (panel: DeskPanel) => HTMLDivElement;
  drag: Drag | null;
  desk: DeskWorkspaceV2;
  setDesk: (next: DeskWorkspaceV2) => void;
  settle: (next: DeskWorkspaceV2) => void;
}) {
  const part = (inner: Tree) => <Node tree={inner} box={box} drag={drag} desk={desk} setDesk={setDesk} settle={settle} />;
  if (below && !(tree.kind === 'split' && tree.axis === 'cols'))
    return (
      <div className={root ? 'pd-column pd-frame' : 'pd-column'} data-testid={root ? 'perps-frame' : undefined} ref={restWhole}>
        <div className="pd-column-window">{part(tree)}</div>
        <div className="pd-column-window">{part({ kind: 'panel', panel: below })}</div>
      </div>
    );
  if (tree.kind === 'panel') {
    const held = box(tree.panel);
    return (
      <div
        className={root ? 'pd-slot pd-frame' : 'pd-slot'}
        data-testid={root ? 'perps-frame' : undefined}
        data-panel={tree.panel.id}
        data-drop={drag?.over?.id === tree.panel.id ? drag.over.to : undefined}
        ref={(el) => {
          if (el && held.parentNode !== el) el.replaceChildren(held);
        }}
      />
    );
  }
  const shares = sharesOf(tree);
  const cols = tree.axis === 'cols';
  return (
    <SplitGrid
      hairline
      className={root ? 'pd-frame' : 'pd-split'}
      cols={cols ? shares : [1]}
      rows={cols ? [1] : shares}
      data-testid={root ? 'perps-frame' : undefined}
      data-split={tree.path}
    >
      <SplitCell col={0} row={0}>
        {part(tree.a)}
      </SplitCell>
      <Border split={tree} desk={desk} setDesk={setDesk} settle={settle} />
      <SplitCell col={cols ? 1 : 0} row={cols ? 0 : 1}>
        <Node tree={tree.b} below={below} box={box} drag={drag} desk={desk} setDesk={setDesk} settle={settle} />
      </SplitCell>
    </SplitGrid>
  );
}

/** The least chart panel, in pixels, that holds the candles and the book side by side. */
const BOOK_BESIDE = 760;

const wordsOf = (panel: DeskPanel) => PANEL_WORDS[panel.type as PerpPanelType];

/** Beside the positions, whose tabs hold the open orders, the orders panel is the recent ones; alone, the open ones to act on. */
const isRecent = (desk: DeskWorkspaceV2, panel: DeskPanel) =>
  panel.type === 'orders' && desk.panels.some((one) => one.type === 'positions');

/** The panel's spoken name: its type's, numbered when the desk has two of that type. */
function usePanelName(desk: DeskWorkspaceV2, panel: DeskPanel): string {
  const { t } = perpsCopy.useCopy();
  const same = desk.panels.filter((one) => one.type === panel.type);
  const base = t(isRecent(desk, panel) ? 'Recent orders' : wordsOf(panel).name);
  return same.length > 1 ? t('Panel numbered', { name: base, n: same.indexOf(panel) + 1 }) : base;
}

/** The colours' spoken names: the link colours by number, as the squares draw them from the kit's link roles. */
const COLOUR_NUMBER: Record<DeskLinkColour, 1 | 2 | 3 | 4> = { green: 1, blue: 2, amber: 3, red: 4 };

/**
 * One panel of the layout, in the shared chrome (`Panel`, the chart's `PerpsChart`): its link group's square, its
 * name, a search field on the market it shows (a market chosen there travels through its link group), and a ⋮ menu that
 * joins a group, unlinks a chart and puts the borders back.
 */
function LayoutPanel({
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
  openAlert,
  ordersAt,
  orderShown,
  liveCharts,
  panel,
}: PanelProps & { panel: DeskPanel }) {
  const { t } = perpsCopy.useCopy();
  const wide = useMediaQuery(WIDE);
  const tables = panel.settings.tables;
  const views: TableViews = {
    of: (table) => readTableView(tables, table),
    keep: (table, view) =>
      updateDesk((now) => {
        const held = now.panels.find((one) => one.id === panel.id);
        return held ? withSettings(now, panel.id, { tables: withTableView(held.settings, table, view) }) : now;
      }),
  };
  const [deviceView, setDeviceView] = useChartView(panel.id);
  const chartView: ChartViewState = [
    viewOfSettings(panel.settings) ?? deviceView,
    (next) => {
      setDeviceView(next);
      setDesk(withSettings(desk, panel.id, settingsOfView(next)));
    },
  ];
  // The chart's own id: none until it first keeps an indicator, a comparison or a drawing of its own, then made once and
  // written into this panel's settings, so it follows the layout to every device. Two writes before the layout redraws
  // take the same id.
  const pendingChart = useRef<string | null>(null);
  const keptChart = typeof panel.settings.chartId === 'string' ? panel.settings.chartId : null;
  if (keptChart !== null) pendingChart.current = null;
  const chartId = keptChart ?? pendingChart.current;
  const live = () => new Set([...liveCharts(), ...(chartId === null ? [] : [chartId])]);
  const own: ChartOwn = {
    id: chartId,
    claim: () => {
      if (chartId !== null) return { id: chartId, live: live() };
      const made = (pendingChart.current ??= newChartId(panel.id, Date.now()));
      updateDesk((now) => {
        const held = now.panels.find((one) => one.id === panel.id);
        return held && typeof held.settings.chartId !== 'string' ? withSettings(now, panel.id, { chartId: made }) : now;
      });
      return { id: made, live: new Set([...live(), made]) };
    },
  };
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const [keys, setKeys] = useState<HTMLElement | null>(null);
  const placeName = usePanelName(desk, panel);
  const ordersHere = panel.type === 'orders' && ordersAt !== null;
  const name = ordersHere ? t('Orders panel') : placeName;
  const shownContext = marketOf(desk, panel, deskMarket);
  const shown = parts.perps.find((m) => m.symbol === shownContext.symbol) ?? parts.market;
  const colour = desk.links?.members[panel.id];
  const isChart = panel.type === 'chart';
  const roomForBook = useMediaQuery(`(min-width: ${Math.ceil((BOOK_BESIDE * DESK_GRID_COLUMNS) / panel.grid.w)}px)`);
  const same = desk.panels.filter((one) => one.type === panel.type);
  const testId = same[0] !== panel ? `perps-${panel.id}` : wordsOf(panel).testId;
  const bookId = useId();
  const linkItems = DESK_LINK_COLOURS.map((each) => ({
    key: `link-${each}`,
    label: t(each === colour ? 'Link group in use' : 'Link group join', { n: COLOUR_NUMBER[each] }),
    disabled: each === colour,
    onSelect: () => applyLink(joinColour(desk, panel.id, each, deskMarket)),
    testId: `${testId}-link-${each}`,
  }));
  const bound = isChart && parts.chartPanel !== undefined;
  const free = (isChart && !bound) || panel.type === 'depth' || panel.type === 'tape';
  const unlinkItem =
    free && colour !== undefined
      ? [
          {
            key: 'unlink',
            label: t('Unlink panel'),
            onSelect: () => setDesk(unlink(desk, panel.id, deskMarket)),
            testId: `${testId}-unlink`,
          },
        ]
      : [];
  const moveItems = SIDES.flatMap(([side, word]) => {
    const next = neighbour(desk, panel.id, side);
    return next
      ? [
          {
            key: `move-${side}`,
            label: t(word),
            onSelect: () => settle(movePanel(desk, panel.id, next.id, 'swap')),
            testId: `${testId}-move-${side}`,
          },
        ]
      : [];
  });
  const removable = canRemove(desk, panel.id);
  const removeItem = {
    key: 'remove',
    label: t(removable ? 'Remove panel' : 'Remove panel kept'),
    disabled: !removable,
    onSelect: () => setDesk(removePanel(desk, panel.id, deskMarket)),
    testId: `${testId}-remove`,
  };
  const head: PanelHead = {
    market: shown,
    perps: parts.perps,
    listing: parts.listing,
    choose: (symbol) => applyLink(chooseIn(desk, panel.id, { ...deskMarket, symbol }, deskMarket)),
    restore: () => setDesk(resetLayout(desk, deskMarket)),
    reset: resetStateOf(desk),
    layer,
    link: colour
      ? { group: String(COLOUR_NUMBER[colour]), label: t('Link group', { symbol: shown.symbol, n: COLOUR_NUMBER[colour] }) }
      : { group: 'none', label: t('Not linked', { symbol: shown.symbol }) },
    items: [...(onAccount(panel) || bound ? [] : [...linkItems, ...unlinkItem]), ...moveItems, removeItem],
    grip: {
      title: t('Drag panel'),
      onPointerDown: (e) => {
        if (e.pointerType === 'touch' || e.button !== 0) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        setDrag({ id: panel.id, over: null });
      },
      onPointerMove: (e) => {
        if (drag?.id === panel.id) setDrag({ id: panel.id, over: dropAt(e.clientX, e.clientY, panel.id) });
      },
      onPointerUp: () => {
        setDrag(null);
        if (drag?.id === panel.id && drag.over) settle(movePanel(desk, panel.id, drag.over.id, drag.over.to));
      },
      onPointerCancel: () => setDrag(null),
    },
  };
  const hostsTotals = panel === totalsHost(desk);
  const totals = hostsTotals ? <div data-testid="perps-totals">{parts.totals}</div> : null;
  const totalsHere = hostsTotals && parts.account && panel.type !== 'account' ? parts.account(totals) : totals;
  if (isChart && options.contract !== null && holdsOptions(desk) && same[0] === panel)
    return (
      <Panel name={name} head={head} testId={testId} type={panel.type}>
        <ContractChart options={options} base={shown.baseAsset} />
      </Panel>
    );
  if (bound)
    return (
      <Panel name={name} head={head} testId={testId} type={panel.type}>
        {parts.chartPanel}
      </Panel>
    );
  if (isChart)
    return (
      <WhenNear always={false} tall>
        <WithLayers key={shown.symbol} parts={parts} shown={shown}>
          {(layers) => (
            <PerpsChart
              view={chartView}
              own={own}
              market={shown}
              test={parts.status.test}
              venueId={parts.status.venue.id}
              venueName={parts.status.venue.displayName}
              layers={layers}
              head={head}
              name={name}
              testId={testId}
              bookStartsOpen={roomForBook && same.length === 1 && !leavesBookShut(desk)}
              onAlertAt={(price) => openAlert(shown.symbol, price)}
              alertItems={[
                {
                  key: 'alert',
                  label: t('Chart alert', { symbol: shown.symbol }),
                  onSelect: () => openAlert(shown.symbol),
                  testId: `${testId}-alert`,
                },
              ]}
            />
          )}
        </WithLayers>
      </WhenNear>
    );
  return (
    <Panel
      name={name}
      head={head}
      testId={testId}
      type={panel.type}
      views={views}
      account={onAccount(panel)}
      title={TITLED.includes(panel.type) ? name : undefined}
      mark={isRecent(desk, panel) || ordersHere ? <TestMark test={parts.status.test} /> : undefined}
      figures={panel.type === 'option-chain' ? <span ref={setBar} /> : undefined}
      tools={
        panel.type === 'account' ? (
          <AccountPrivacy />
        ) : panel.type === 'watchlist' || panel.type === 'scanner' || panel.type === 'option-chain' || panel.type === 'positions' ? (
          <span ref={setKeys} />
        ) : undefined
      }
    >
      <WhenNear always={panel.type === 'order-entry' || ordersHere || panel === totalsHost(desk)}>
        {panel.type === 'watchlist' ? (
          <PortalContainer container={layer}>
            <DeskMarkets
              status={parts.status}
              listing={parts.listing}
              perps={parts.perps}
              market={parts.market}
              choose={parts.choose}
              kind={parts.kind}
              keys={keys}
              list={typeof panel.settings.list === 'string' ? panel.settings.list : undefined}
              showList={(list) => setDesk(withSettings(desk, panel.id, { list }))}
            />
          </PortalContainer>
        ) : panel.type === 'scanner' ? (
          <PortalContainer container={layer}>
            <DeskScanner
              status={parts.status}
              perps={parts.perps}
              market={parts.market}
              choose={head.choose}
              keys={keys}
              kept={panel.settings.scan}
              keep={(scan) => setDesk(withSettings(desk, panel.id, { scan }))}
            />
          </PortalContainer>
        ) : panel.type === 'asset' ? (
          <DeskAsset test={parts.status.test} market={shown} toTicket={parts.toTicketOn(shown)} />
        ) : panel.type === 'positions' ? (
          <PanelKeysProvider value={keys}>
            {parts.blotter}
            {totalsHere}
            {parts.header}
            {wide ? parts.ticker : null}
            {parts.specs}
          </PanelKeysProvider>
        ) : panel.type === 'pnl' ? (
          <AccountPnl
            status={parts.status}
            owner={parts.owner}
            asset={collateralOf(parts.listing)}
            view={panel.settings.view === 'calendar' ? 'calendar' : 'lines'}
            showView={(view) => setDesk(withSettings(desk, panel.id, { view }))}
          />
        ) : panel.type === 'closed-trades' ? (
          <ClosedTrades status={parts.status} owner={parts.owner} />
        ) : panel.type === 'option-chain' ? (
          <OptionChain
            options={options}
            under={shown}
            choose={(base) => {
              const next = parts.perps.find((m) => m.baseAsset === base);
              if (next) head.choose(next.symbol);
            }}
            bar={bar}
            layer={layer}
            kept={panel.settings.chain}
            keep={(chain) => setDesk(withSettings(desk, panel.id, { chain }))}
          />
        ) : panel.type === 'option-payoff' ? (
          <OptionPayoff options={options} />
        ) : ordersHere ? (
          <>
            <VenueOrdersPanel path={ordersAt} owner={parts.owner} status={parts.status} order={orderShown} />
            {totals}
          </>
        ) : panel.type === 'orders' ? (
          <>
            {(isRecent(desk, panel) ? parts.recentOrders : parts.orders) ?? <p className="lt-note">{t('Orders no wallet')}</p>}
            {totalsHere}
          </>
        ) : panel.type === 'account' ? (
          parts.account ? (
            parts.account(totals)
          ) : (
            <AccountInfo
              status={parts.status}
              owner={parts.owner}
              nextStep={parts.nextStep}
              figures={totals}
              warning={<AccountDailyLoss owner={parts.owner} />}
            />
          )
        ) : panel.type === 'depth' || panel.type === 'tape' ? (
          <WithLayers parts={parts} shown={shown}>
            {(layers) => (
              <BookColumn
                id={bookId}
                market={shown}
                venueName={parts.status.venue.displayName}
                layers={layers}
                only={panel.type === 'depth' ? 'book' : 'tape'}
              />
            )}
          </WithLayers>
        ) : (
          <>
            {parts.ticket}
            {totalsHere}
          </>
        )}
      </WhenNear>
    </Panel>
  );
}

/** The panels whose market the trading keys act on while one is in use: the chart, the ladder and the asset panel. */
const KEY_PANELS: readonly string[] = ['chart', 'depth', 'asset'];

/**
 * The desk with an Account panel, for an address that asks for the trading account (`?open=account`, where `/trade/account`
 * forwards): as it is when it has one, else with one added where Add panel puts it, kept once the person changes the layout.
 */
const withAccountPanel = (desk: DeskWorkspaceV2, deskMarket: DeskLinkContext): DeskWorkspaceV2 =>
  desk.panels.some((panel) => panel.type === 'account') ? desk : addPanel(desk, 'account', deskMarket);

/**
 * On a stacked desk (a phone, a narrow window) a panel's body is drawn once it comes within a screen of view, or when the
 * page is next idle, and is never undrawn; until then it holds its place at a panel's height. `always` draws it at once
 * (the order ticket, which every key that brings it up fills, and the risk totals with the flatten hold). On a computer
 * every panel is drawn at once.
 */
function WhenNear({ always, tall = false, children }: { always: boolean; tall?: boolean; children: React.ReactNode }) {
  const stacked = !useMediaQuery(WIDE);
  const [drawn, setDrawn] = useState(!stacked);
  if (!stacked && !drawn) setDrawn(true);
  const [place, setPlace] = useState<HTMLDivElement | null>(null);
  const waiting = !always && !drawn;
  useWhenNear(place, waiting, () => setDrawn(true));
  return waiting ? <div ref={setPlace} className="pd-later" data-tall={tall || undefined} aria-busy="true" /> : <>{children}</>;
}

/** The panel that holds the risk totals and the flatten hold: the account's, else the first of these the desk has. */
const totalsHost = (desk: DeskWorkspaceV2) =>
  ['account', 'positions', 'order-entry', 'orders'].flatMap((type) => desk.panels.filter((panel) => panel.type === type))[0];

/** The panels whose name is drawn as their title; the others' bodies open with a heading of their own, or none, as the
    ladder's opens on its P&L lines under its head (the redesign's ladder, S18). */
const TITLED: readonly string[] = ['orders', 'order-entry', 'tape', 'pnl', 'closed-trades', 'option-payoff'];

const SIDES = [
  ['start', 'Move to start'],
  ['end', 'Move to end'],
  ['top', 'Move up'],
  ['bottom', 'Move down'],
] as const;

/** The border's spoken name: the order column, the markets column, the chart over the positions, else its two panels'. */
function useBorderLabel(desk: DeskWorkspaceV2, split: Extract<Tree, { kind: 'split' }>): string {
  const { t } = perpsCopy.useCopy();
  const first = (tree: Tree, end: boolean): DeskPanel => (tree.kind === 'panel' ? tree.panel : first(end ? tree.b : tree.a, end));
  const before = first(split.a, true);
  const after = first(split.b, false);
  const nameBefore = usePanelName(desk, before);
  const nameAfter = usePanelName(desk, after);
  const only = (tree: Tree, types: readonly string[]): boolean =>
    tree.kind === 'panel' ? types.includes(tree.panel.type) : only(tree.a, types) && only(tree.b, types);
  if (split.axis === 'cols' && only(split.b, ['order-entry', 'orders', 'positions'])) return t('Ticket border');
  if (split.axis === 'cols' && only(split.a, ['account', 'watchlist'])) return t('Markets border');
  if (split.axis === 'rows' && before.type === 'chart' && after.type === 'positions' && split.a.kind === 'panel') return t('Chart border');
  return t('Border between', { before: nameBefore, after: nameAfter });
}

/**
 * Draws each split of `desk` onto its grid in `room` as Node's hairline SplitGrid draws it (b2-controls.tsx `tracks`,
 * a 1px border), without a render; false when a split has no grid there (the tree changed shape).
 */
function drawSplits(room: HTMLElement | null, desk: DeskWorkspaceV2): boolean {
  let drawn = true;
  const walk = (tree: Tree | null) => {
    if (!tree || tree.kind !== 'split') return;
    const grid = room?.querySelector<HTMLElement>(`[data-split="${CSS.escape(tree.path)}"]`);
    if (!grid) drawn = false;
    else {
      const tracks = sharesOf(tree)
        .map((share) => `${share}fr`)
        .join(' 1px ');
      const prop = tree.axis === 'cols' ? 'gridTemplateColumns' : 'gridTemplateRows';
      if (grid.style[prop] !== tracks) grid.style[prop] = tracks;
    }
    walk(tree.a);
    walk(tree.b);
  };
  walk(treeOf(desk));
  return drawn;
}

/** A border's drag: where it was pressed, the split's place then, the grid's size, the desk it draws and the room it draws in. */
type BorderDrag = {
  from: number;
  at: number;
  size: number;
  start: DeskWorkspaceV2;
  desk: DeskWorkspaceV2;
  moved: boolean;
  kept: boolean;
  room: HTMLElement | null;
};

/**
 * A border between two parts: dragged with the pointer or moved with the arrow keys, a grid step at a time, as far as
 * each panel keeps its least size; a double click puts it back where the layout's preset has it. A drag draws the panels'
 * sizes straight onto their grids as the pointer moves and keeps the layout once, when it is let go; a drag cancelled puts
 * back what was there.
 */
function Border({
  split,
  desk,
  setDesk,
  settle,
}: {
  split: Extract<Tree, { kind: 'split' }>;
  desk: DeskWorkspaceV2;
  setDesk: (next: DeskWorkspaceV2) => void;
  /** A border let go, put back or moved by a key: the panels settle into their new sizes (never while the pointer is down). */
  settle: (next: DeskWorkspaceV2) => void;
}) {
  const label = useBorderLabel(desk, split);
  const held = useRef<BorderDrag | null>(null);
  const axis = split.axis;
  const along = (e: React.PointerEvent) => (axis === 'cols' ? e.clientX : e.clientY);
  const [a, b] = sharesOf(split);
  const span = a + b;
  return (
    <SplitBorder
      axis={axis}
      aria-label={label}
      aria-valuenow={Math.round((a / span) * 100)}
      aria-valuemin={Math.round((MIN_CELLS / span) * 100)}
      aria-valuemax={Math.round(((span - MIN_CELLS) / span) * 100)}
      tabIndex={0}
      data-path={split.path}
      onPointerDown={(e) => {
        const box = e.currentTarget.parentElement?.getBoundingClientRect();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        held.current = {
          from: along(e),
          at: split.at,
          size: box ? (axis === 'cols' ? box.width : box.height) : 0,
          start: desk,
          desk,
          moved: false,
          kept: false,
          room: e.currentTarget.closest<HTMLElement>('.pd-room'),
        };
      }}
      onPointerMove={(e) => {
        const d = held.current;
        if (!d || !(d.size > 0)) return;
        const next = moveBorder(desk, split.path, d.at + ((along(e) - d.from) / d.size) * span);
        if (next === d.desk) return;
        d.desk = next;
        d.moved = true;
        if (drawSplits(d.room, next)) return;
        d.kept = true;
        setDesk(next);
      }}
      onPointerUp={() => {
        const d = held.current;
        held.current = null;
        if (d?.moved) settle(d.desk);
      }}
      onPointerCancel={() => {
        const d = held.current;
        held.current = null;
        if (d?.kept) setDesk(d.start);
        else if (d?.moved) drawSplits(d.room, desk);
      }}
      onDoubleClick={() => settle(resetBorder(desk, split.path))}
      onKeyDown={(e) => {
        const back = axis === 'cols' ? 'ArrowLeft' : 'ArrowUp';
        const on = axis === 'cols' ? 'ArrowRight' : 'ArrowDown';
        const shortcut = e.altKey || e.ctrlKey || e.metaKey;
        if ((e.key !== back && e.key !== on) || shortcut) return;
        e.preventDefault();
        settle(moveBorder(desk, split.path, split.at + (e.key === on ? 1 : -1)));
      }}
    />
  );
}

/**
 * The desk's top bar, the redesign's: the logo with the app's links behind it, the layout tabs, the venue and its network
 * in the middle (the venue's own name, TEST on a test stack), and at the end Add panel, the price alerts, what's new (DeskNews.tsx), the
 * app's notifications, the settings (DeskSettings.tsx), full screen and the account. On a phone all but the links and the
 * layouts is in the bar's menu, whose key carries what's new's dot until the list is opened.
 */
function TopBar({
  parts,
  alertsOpen,
  galleryOpen,
  toggleAlerts,
  bell,
  tabs,
  gallery,
  layer,
  keyMarket,
}: {
  /** The market the trading keys act on now, which the shortcuts sheet names. */
  keyMarket: string;
  parts: DeskParts;
  alertsOpen: boolean;
  galleryOpen: boolean;
  toggleAlerts: () => void;
  bell: React.RefObject<HTMLButtonElement | null>;
  tabs: React.ReactNode;
  gallery: React.ReactNode;
  layer: React.RefObject<HTMLDivElement | null>;
}) {
  const { t } = perpsCopy.useCopy();
  const wide = useMediaQuery(WIDE);
  const [more, setMore] = useState(false);
  const [newsOpen, setNewsOpen] = useState(false);
  const newsUnseen = useNewsUnseen();
  const partOverMenu = alertsOpen || galleryOpen || newsOpen;
  const { id: menu, key: menuKey } = usePopover(more && !partOverMenu, () => setMore(false), '[role="menu"]');
  const full = useSyncExternalStore(onFullscreen, isFullscreen, () => false);
  const toggle = useCallback(() => {
    if (typeof document === 'undefined') return;
    if (document.fullscreenElement) void document.exitFullscreen?.();
    else void document.documentElement.requestFullscreen?.();
  }, []);
  return (
    <header className="topbar" data-testid="perps-bar">
      <div className="topbar-left">
        <span className="topbar-place" ref={barSlot.links} />
        {tabs}
      </div>
      {wide ? null : (
        <Button
          ref={menuKey}
          tone="bare"
          className={newsUnseen ? 'topbar-icon topbar-more has-dot' : 'topbar-icon topbar-more'}
          aria-label={t('Desk menu')}
          title={t('Desk menu')}
          aria-expanded={more}
          aria-controls={menu}
          onClick={() => setMore(!more)}
          data-testid="perps-bar-more"
        >
          <DeskIcon name="kebab" size={18} />
        </Button>
      )}
      <div className="topbar-rest" id={menu} hidden={!wide && !more}>
        <p className="market-closed" role="status" aria-label={t('Market status')} data-testid="perps-market-status">
          <DeskIcon name="market" />
          <span>{t('Venue live', { venue: parts.status.venue.displayName })}</span> <TestMark test={parts.status.test} />
        </p>
        <div className="topbar-right">
          {gallery}
          <Button
            ref={bell}
            tone="bare"
            className="topbar-icon"
            aria-label={t('Alerts')}
            title={t('Alerts')}
            aria-expanded={alertsOpen}
            aria-pressed={alertsOpen}
            onClick={toggleAlerts}
            data-testid="perps-alerts-bell"
          >
            <DeskIcon name="bell" size={18} />
          </Button>
          <DeskNews open={newsOpen} setOpen={setNewsOpen} />
          <span className="topbar-place" ref={barSlot.notices} />
          <DeskSettingsKey container={layer} owner={parts.owner} keyMarket={keyMarket} />
          <Button
            tone="bare"
            className="topbar-icon"
            aria-label={full ? t('Leave full screen') : t('Full screen')}
            title={full ? t('Leave full screen') : t('Full screen')}
            onClick={toggle}
          >
            {full ? <Minimize aria-hidden="true" /> : <DeskIcon name="fullscreen" size={18} />}
          </Button>
          <span className="topbar-place topbar-account" ref={barSlot.account} />
        </div>
      </div>
    </header>
  );
}

const onFullscreen = (change: () => void) => {
  if (typeof document === 'undefined') return () => undefined;
  document.addEventListener('fullscreenchange', change);
  return () => document.removeEventListener('fullscreenchange', change);
};
const isFullscreen = () =>
  typeof document !== 'undefined' && document.fullscreenElement !== null && document.fullscreenElement !== undefined;
