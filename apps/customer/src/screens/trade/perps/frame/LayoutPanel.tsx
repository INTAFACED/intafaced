import { Suspense, useId, useRef, useState } from 'react';
import {
  DESK_GRID_COLUMNS,
  DESK_LINK_COLOURS,
  type DeskLinkColour,
  type DeskLinkContext,
  type DeskPanel,
  type DeskWorkspaceV2,
} from '@intafaced/contracts/desk-layouts-preferences';
import { TestMark } from '../../../../features/trade/venue/VenueKit';
import { usePublicStep } from '../../../../features/trade/venue/public-reads';
import type { TableViews } from '../../../../features/trade/venue/table-view';
import { useMediaQuery } from '../../../../shared/outside';
import { WIDE } from './frame-fit';
import { WithLayers, type DeskParts } from '../../futures/VenueFuturesDesk';
import { readTableView, withTableView } from '../table-views';
import { perpsCopy } from '../copy';
import { AccountPrivacy } from '../DeskAccount';
import { drawsContract, type DeskOptions } from '../options-state';
// The option contract's chart's styles (with the options panel's it read), where its import put them in the cascade: it
// loads when first drawn, its styles with the desk
import '../redesign-panels.css';
import '../options.css';
import '../scanner.css';
import { Panel, type PanelHead } from '../Panel';
import { PerpsChart, settingsOfView, useChartView, viewOfSettings, type ChartViewState } from '../PerpsChart';
import {
  CHART_SYNC_PARTS,
  canRemove,
  chartSyncOf,
  chooseIn,
  holdsOptions,
  joinColour,
  leavesBookShut,
  marketOf,
  movePanel,
  neighbour,
  onAccount,
  removePanel,
  resetLayout,
  resetStateOf,
  unlink,
  withChartSync,
  withChartView,
  withSettings,
  type ChartSyncPart,
  type LinkChange,
} from '../layouts';
import { dropAt, type Drag } from './panel-drag';
import { isRecent, usePanelName, wordsOf } from './panel-names';
import { ContractChart, PanelBody, totalsHost } from './PanelBody';
import { WhenNear } from './WhenNear';
import { newChartId, type ChartOwn } from '../desk-chart-record';
import type { SyncChartHost } from '../../../../shared/chart-sync';
import { SocialInfo } from '../DeskSocial';

export type PanelProps = {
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
  /** Tells the desk a chart panel's drawn chart (null when it goes), so the charts of a link group can follow each other. */
  onChartHost: (panelId: string, host: SyncChartHost | null) => void;
};

/** The least chart panel, in pixels, that holds the candles and the book side by side. */
const BOOK_BESIDE = 760;

/** The colours' spoken names: the link colours by number, as the squares draw them from the kit's link roles. */
const COLOUR_NUMBER: Record<DeskLinkColour, 1 | 2 | 3 | 4> = { green: 1, blue: 2, amber: 3, red: 4 };

/**
 * One panel of the layout, in the shared chrome (`Panel`, the chart's `PerpsChart`): its link group's square, its
 * name, a search field on the market it shows (a market chosen there travels through its link group), and a ⋮ menu that
 * joins a group, unlinks a chart and puts the borders back.
 */
export function LayoutPanel({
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
  onChartHost,
  panel,
}: PanelProps & { panel: DeskPanel }) {
  const { t } = perpsCopy.useCopy();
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
      // The charts that follow this one's interval take it too (J-charts-desk-08 #3).
      setDesk(withChartView(desk, panel.id, settingsOfView(next)));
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
  const wide = useMediaQuery(WIDE);
  const roomForBook = useMediaQuery(`(min-width: ${Math.ceil((BOOK_BESIDE * DESK_GRID_COLUMNS) / panel.grid.w)}px)`);
  // A visitor's first screen at a desk's width is the venue's chart and its order book (J-cex-spot-01 #1): their chart
  // opens with its book however narrow the panel, the candles narrower. A phone keeps the chart alone in its tab.
  const visitor = usePublicStep() === 'sign-in' && wide;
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
  const free = isChart || panel.type === 'depth' || panel.type === 'tape';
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
  // A chart's sync switches: on for the chart and its whole link group at once; refused, with why, while it is in none.
  const sync = chartSyncOf(panel);
  const syncItems = isChart
    ? CHART_SYNC_PARTS.map((part) => ({
        key: `sync-${part}`,
        label:
          colour === undefined ? (
            <>
              {t(SYNC_WORD[part])}
              <br />
              {t('Sync needs group')}
            </>
          ) : (
            t(SYNC_WORD[part])
          ),
        checked: colour !== undefined && sync[part],
        disabled: colour === undefined,
        onSelect: (on?: boolean) => setDesk(withChartSync(desk, panel.id, part, on ?? !sync[part])),
        testId: `${testId}-sync-${part}`,
      }))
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
    items: [...(onAccount(panel) ? [] : [...linkItems, ...unlinkItem]), ...syncItems, ...moveItems, removeItem],
    linkItems: onAccount(panel) ? [] : [...linkItems, ...unlinkItem].map((item) => ({ ...item, testId: `${item.testId}-square` })),
    moves: Object.fromEntries(
      SIDES.flatMap(([side]) => {
        const next = neighbour(desk, panel.id, side);
        return next ? [[side, () => settle(movePanel(desk, panel.id, next.id, 'swap'))]] : [];
      }),
    ),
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
  if (isChart && drawsContract(options) && holdsOptions(desk) && same[0] === panel)
    return (
      <Panel name={name} head={head} testId={testId} type={panel.type}>
        <Suspense fallback={<div className="pd-later" data-tall aria-busy="true" />}>
          <ContractChart options={options} base={shown.baseAsset} />
        </Suspense>
      </Panel>
    );
  if (isChart)
    return (
      <WhenNear always={false} tall>
        <WithLayers key={shown.symbol} parts={parts} shown={shown}>
          {(layers) => (
            <PerpsChart
              view={chartView}
              chartOf={holdsOptions(desk) && same[0] === panel ? options : undefined}
              own={own}
              onHost={(host) => onChartHost(panel.id, host)}
              market={shown}
              test={parts.status.test}
              venueId={parts.status.venue.id}
              venueName={parts.status.venue.displayName}
              layers={layers}
              head={head}
              name={name}
              testId={testId}
              bookStartsOpen={parts.kind === 'spot' || ((roomForBook || visitor) && same.length === 1 && !leavesBookShut(desk))}
              spot={parts.kind === 'spot' ? (shown.symbol === parts.market.symbol ? parts.spotChart : {}) : undefined}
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
      mark={
        panel.type === 'social' ? <SocialInfo /> : isRecent(desk, panel) || ordersHere ? <TestMark test={parts.status.test} /> : undefined
      }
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
        <PanelBody
          parts={parts}
          options={options}
          desk={desk}
          panel={panel}
          shown={shown}
          layer={layer}
          setDesk={setDesk}
          keys={keys}
          bar={bar}
          choose={head.choose}
          bookId={bookId}
          totals={totals}
          totalsHere={totalsHere}
          ordersAt={ordersHere ? ordersAt : null}
          orderShown={orderShown}
        />
      </WhenNear>
    </Panel>
  );
}

/** The panels whose name is drawn as their title; the others' bodies open with a heading of their own, or none, as the
    ladder's opens on its P&L lines under its head (the redesign's ladder, S18). */
const TITLED: readonly string[] = ['orders', 'order-entry', 'tape', 'pnl', 'closed-trades', 'option-payoff', 'social'];

const SYNC_WORD: Record<ChartSyncPart, 'Sync interval' | 'Sync crosshair' | 'Sync range'> = {
  interval: 'Sync interval',
  crosshair: 'Sync crosshair',
  range: 'Sync range',
};

const SIDES = [
  ['start', 'Move to start'],
  ['end', 'Move to end'],
  ['top', 'Move up'],
  ['bottom', 'Move down'],
] as const;
