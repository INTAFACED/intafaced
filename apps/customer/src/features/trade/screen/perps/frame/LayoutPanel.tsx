import { AccountViews } from '../../summit/AccountViews';
import { Suspense, useId, useRef, useState } from 'react';
import { useAppProduct } from '@intafaced/ui/product';
import {
  DESK_GRID_COLUMNS,
  DESK_LINK_COLOURS,
  type DeskLinkColour,
  type DeskLinkContext,
  type DeskPanel,
  type DeskWorkspaceV2,
} from '@intafaced/contracts/desk-layouts-preferences';
import { usePublicStep } from '../../../venue/public-reads';
import type { TableViews } from '../../../venue/table-view';
import { useMediaQuery } from '../../../../../shared/outside';
import type { VenueMarket } from '../../../venue-api';
import { WithLayers, type DeskParts, type SpotChart } from '../../futures/VenueFuturesDesk';
import { readTableView, withTableView } from '../table-views';
import { perpsCopy } from '../copy';
import { AccountPrivacy } from '../DeskAccount';
import { drawsContract, type DeskOptions } from '../options-state';
import { deskOptionsCopy } from '../options-copy';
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
  swapPanels,
  withGrids,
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
import { liftByKeys, liftByPointer, type Lift } from './desk-drag';
import { inRoom, measureRoom } from '../layouts-room';
import { rememberRemoved } from '../../summit/desk-plan';
import { usePanelName, wordsOf } from './panel-names';
import { ContractChart, PanelBody, totalsHost } from './PanelBody';
import { WhenNear } from './WhenNear';
import { newChartId, type ChartOwn } from '../desk-chart-record';
import type { SyncChartHost } from '../../../../../shared/chart-sync';
import { SocialInfo } from '../DeskSocial';
import { ROW_SCOPED, rowScopeOf } from '../link-rows';
import { linkCopy } from '../link-copy';
import { deskMarketsCopy } from '../markets-copy';
import { savePreferences, usePreferences } from '../../../../../shared/preferences';
import { useSummit } from '../../summit/summit-context';
import { mixedMarketNamed, mixedMarkets } from '../../desk/mixed-markets';
import { drawingPeers, sharesDrawings, withDrawingShare } from '../desk-drawing-share';

export type PanelProps = {
  template?: DeskWorkspaceV2 | undefined;
  parts: DeskParts;
  options: DeskOptions;
  desk: DeskWorkspaceV2;
  deskMarket: DeskLinkContext;
  layer: React.RefObject<HTMLDivElement | null>;
  setDesk: (next: DeskWorkspaceV2) => void;
  settle: (next: DeskWorkspaceV2) => void;
  updateDesk: (change: (now: DeskWorkspaceV2) => DeskWorkspaceV2) => void;
  applyLink: (change: LinkChange, selection?: { colour: DeskLinkColour; symbol: string }) => void;
  layoutId: string;
  openAlert: (symbol: string, price?: string) => void;
  ordersAt: string | null;
  orderShown: string | null;
  liveCharts: () => ReadonlySet<string>;
  duplicateChart?: ((panel: DeskPanel) => void) | undefined;
  onChartHost: (panelId: string, host: SyncChartHost | null) => void;
  unsavedChart: string | null;
};

const BOOK_BESIDE = 760;

const COLOUR_NUMBER: Record<DeskLinkColour, 1 | 2 | 3 | 4> = { green: 1, blue: 2, amber: 3, red: 4 };
const BY_NUMBER = DESK_LINK_COLOURS.toSorted((a, b) => COLOUR_NUMBER[a] - COLOUR_NUMBER[b]);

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
  layoutId,
  openAlert,
  ordersAt,
  orderShown,
  liveCharts,
  duplicateChart,
  onChartHost,
  unsavedChart,
  template,
  panel,
}: PanelProps & { panel: DeskPanel }) {
  const { t } = perpsCopy.useCopy();
  const { t: l } = linkCopy.useCopy();
  const { t: m } = deskMarketsCopy.useCopy();
  const { t: c } = deskOptionsCopy.useCopy();
  const { hideBalances } = usePreferences();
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
      setDesk(withChartView(desk, panel.id, settingsOfView(next)));
    },
  ];
  const pendingChart = useRef<string | null>(null);
  const keptChart = typeof panel.settings.chartId === 'string' ? panel.settings.chartId : null;
  if (keptChart !== null) pendingChart.current = null;
  const chartId = keptChart ?? pendingChart.current;
  const live = () => new Set([...liveCharts(), ...(chartId === null ? [] : [chartId])]);
  const own: ChartOwn = {
    id: chartId,
    shares: drawingPeers(desk, panel.id),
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
  const view = panel.type === 'asset' ? panel.settings.summitView : null;
  const figures = view === 'exposure' || view === 'protection';
  const name = figures ? t(view === 'exposure' ? 'Portfolio exposure' : 'Waiting exits') : ordersHere ? t('Orders panel') : placeName;
  const shownContext = marketOf(desk, panel, deskMarket);
  const shown = mixedMarketNamed(parts, shownContext.symbol);
  const summit = useSummit();
  const colour = desk.links?.members[panel.id];
  const isChart = panel.type === 'chart';
  const wide = useAppProduct() === 'desktop';
  const roomForBook = useMediaQuery(`(min-width: ${Math.ceil((BOOK_BESIDE * DESK_GRID_COLUMNS) / panel.grid.w)}px)`);
  const visitor = usePublicStep() === 'sign-in' && wide;
  const linkedBook = wide && isChart && colour && desk.panels.some((one) => one.type === 'depth' && desk.links?.members[one.id] === colour);
  const same = desk.panels.filter((one) => one.type === panel.type);
  const testId = same.length && same[0] !== panel ? `perps-${panel.id}` : wordsOf(panel).testId;
  const bookId = useId();
  const linkItems = (wide ? BY_NUMBER : DESK_LINK_COLOURS).map((each) => {
    const n = COLOUR_NUMBER[each];
    const here = each === colour;
    return {
      key: `link-${each}`,
      label: t(!here ? 'Link group join' : wide ? 'Link group chosen' : 'Link group in use', { n }),
      ...(wide
        ? { icon: <span className="color-chip" data-group={n} />, hint: desk.links?.groups[each]?.symbol, chosen: here }
        : { disabled: here }),
      onSelect: () => (here ? undefined : applyLink(joinColour(desk, panel.id, each, deskMarket))),
      testId: `${testId}-link-${each}`,
    };
  });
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
  const shareItems = isChart
    ? [
        {
          key: 'sync-drawings',
          label:
            colour === undefined ? (
              <>
                {l('Share drawings')}
                <br />
                {t('Sync needs group')}
              </>
            ) : (
              l('Share drawings')
            ),
          checked: colour !== undefined && sharesDrawings(panel),
          disabled: colour === undefined,
          onSelect: (on?: boolean) => setDesk(withDrawingShare(desk, panel.id, on ?? !sharesDrawings(panel))),
          testId: `${testId}-sync-drawings`,
        },
      ]
    : [];
  const swapWith = (next: DeskPanel) => {
    const canvas = layer.current?.querySelector<HTMLElement>('.sm-canvas');
    if (!canvas) return settle(movePanel(desk, panel.id, next.id, 'swap'));
    settle(inRoom(desk, measureRoom(canvas), (rules) => swapPanels(desk, panel.id, next.id, rules)) ?? desk);
  };
  const lift = (): Lift | null =>
    layer.current && {
      room: layer.current,
      desk,
      panel,
      name,
      drop: (next) => updateDesk((now) => (now.panels.length === next.panels.length ? withGrids(now, next.panels) : now)),
    };
  const moveItems = SIDES.flatMap(([side, word]) => {
    const next = neighbour(desk, panel.id, side);
    return next
      ? [
          {
            key: `move-${side}`,
            label: t(word),
            onSelect: () => swapWith(next),
            testId: `${testId}-move-${side}`,
          },
        ]
      : [];
  });
  const firstOnMarket = same.find((one) => marketOf(desk, one, deskMarket).symbol === shown.symbol) === panel;
  const spotChart = isChart && shown.kind === 'spot' ? spotChartOf(parts, shown, firstOnMarket) : undefined;
  const headItems =
    panel.type === 'watchlist'
      ? [
          {
            key: 'columns',
            label: t('Customise view'),
            onSelect: () => layer.current?.querySelector<HTMLElement>(`[data-testid="${testId}"] [data-table-key]`)?.click(),
            testId: `${testId}-columns`,
          },
        ]
      : panel.type === 'account'
        ? [
            ...(parts.kind === 'spot'
              ? [
                  {
                    key: 'withdraw',
                    label: t('Withdraw key'),
                    onSelect: () =>
                      layer.current?.querySelector<HTMLElement>(`[data-testid="${testId}"] .ac-head-keys > :last-child`)?.click(),
                    testId: `${testId}-withdraw`,
                  },
                ]
              : []),
            {
              key: 'figures',
              label: m(hideBalances ? 'Show figures' : 'Hide figures'),
              onSelect: () => savePreferences({ hideBalances: !hideBalances }),
              testId: `${testId}-figures`,
            },
          ]
        : panel.type === 'positions' && parts.kind === 'perpetual'
          ? [
              {
                key: 'venues',
                label: t('Every venue key'),
                onSelect: () =>
                  layer.current?.querySelector<HTMLElement>(`[data-testid="${testId}"] [data-testid="perps-blotter-venues"]`)?.click(),
                testId: `${testId}-venues`,
              },
            ]
          : panel.type === 'scanner'
            ? (['columns', 'export'] as const).map((part) => ({
                key: part,
                label: t(`Scan ${part}`),
                onSelect: () =>
                  layer.current?.querySelector<HTMLElement>(`[data-testid="${testId}"] [data-testid="perps-scan-${part}"]`)?.click(),
                testId: `${testId}-${part}`,
              }))
            : [];
  const removable = canRemove(desk, panel.id);
  const removeItem = {
    key: 'remove',
    label: t(removable ? 'Remove panel' : 'Remove panel kept'),
    disabled: !removable,
    onSelect: () => {
      rememberRemoved(layoutId, desk, panel);
      const left = removePanel(desk, panel.id, deskMarket);
      if (!wide) return setDesk(left);
      settle(left);
      layer.current?.querySelector<HTMLElement>('[data-testid="perps-panel-add"]')?.focus({ preventScroll: true });
    },
    testId: `${testId}-remove`,
  };
  const head: PanelHead = {
    market: shown,
    perps: ROW_SCOPED.includes(panel.type) ? parts.perps : mixedMarkets(parts),
    listing: parts.listing,
    choose: (symbol) => {
      const kind = mixedMarkets(parts).find((one) => one.symbol === symbol)?.kind === 'spot' ? 'spot' : 'perpetual';
      applyLink(chooseIn(desk, panel.id, { ...deskMarket, symbol, kind }, deskMarket), colour ? { colour, symbol } : undefined);
    },
    restore: () => setDesk(resetLayout(desk, deskMarket, template)),
    reset: resetStateOf(desk, template),
    rows: ROW_SCOPED.includes(panel.type)
      ? { value: rowScopeOf(panel.settings), set: (next) => updateDesk((now) => withSettings(now, panel.id, { rows: next })) }
      : undefined,
    layer,
    link: colour
      ? { group: String(COLOUR_NUMBER[colour]), label: t('Link group', { symbol: shown.symbol, n: COLOUR_NUMBER[colour] }) }
      : { group: 'none', label: t('Not linked', { symbol: shown.symbol }) },
    items: [
      ...(wide && !summit ? (spotChart?.items ?? []) : []),
      ...(onAccount(panel) ? [] : [...linkItems, ...unlinkItem]),
      ...syncItems,
      ...shareItems,
      ...(isChart && duplicateChart
        ? [
            {
              key: 'duplicate',
              label: t('Duplicate chart'),
              onSelect: () => duplicateChart({ ...panel, settings: { ...panel.settings, ...settingsOfView(chartView[0]) } }),
              testId: `${testId}-duplicate`,
            },
          ]
        : []),
      ...(wide ? headItems : []),
      ...moveItems,
      removeItem,
    ],
    linkItems: onAccount(panel) ? [] : [...linkItems, ...unlinkItem].map((item) => ({ ...item, testId: `${item.testId}-square` })),
    moves: Object.fromEntries(
      SIDES.flatMap(([side]) => {
        const next = neighbour(desk, panel.id, side);
        return next ? [[side, () => swapWith(next)]] : [];
      }),
    ),
    grip: {
      title: t('Drag panel'),
      onPointerDown: (e) => liftByPointer(e, lift),
    },
    lift: () => {
      const lifted = lift();
      if (lifted) liftByKeys(lifted);
    },
  };
  const besideOptions =
    !wide || !holdsOptions(desk)
      ? null
      : panel.type === 'option-chain'
        ? c('Base options', { base: shown.baseAsset })
        : panel.type === 'order-entry' && shown.kind === 'perpetual'
          ? c('Perp order')
          : null;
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
        <WithLayers parts={parts} shown={shown}>
          {(layers) => (
            <PerpsChart
              view={chartView}
              chartOf={holdsOptions(desk) && same[0] === panel ? options : undefined}
              own={panel.id === unsavedChart ? undefined : own}
              onHost={(host) => onChartHost(panel.id, host)}
              market={shown}
              followsRows={colour !== undefined || same.length === 1}
              test={parts.status.test}
              venueId={parts.status.venue.id}
              venueName={parts.status.venue.displayName}
              layers={layers}
              head={head}
              name={name}
              testId={testId}
              bookStartsOpen={
                (parts.kind === 'spot' && !wide) || ((roomForBook || visitor) && same.length === 1 && !linkedBook && !leavesBookShut(desk))
              }
              spot={spotChart}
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
      everyMarket={figures}
      title={besideOptions ?? (figures || TITLED.includes(panel.type) ? name : undefined)}
      mark={panel.type === 'social' ? <SocialInfo /> : undefined}
      figures={panel.type === 'option-chain' ? <span ref={setBar} /> : undefined}
      tools={
        panel.type === 'account' ? (
          <AccountPrivacy />
        ) : panel.type === 'watchlist' || panel.type === 'scanner' || panel.type === 'option-chain' || panel.type === 'positions' ? (
          <span ref={setKeys} />
        ) : undefined
      }
      strip={wide && !summit && panel.type === 'positions' ? parts.ticker : undefined}
    >
      <WhenNear always={panel.type === 'order-entry' || ordersHere || panel === totalsHost(desk)}>
        {figures ? (
          <AccountViews owner={parts.owner} stops={view === 'protection'} markets={parts.listing} />
        ) : (
          <PanelBody
            parts={parts}
            options={options}
            layoutId={layoutId}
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
        )}
      </WhenNear>
    </Panel>
  );
}

const spotChartOf = (parts: DeskParts, shown: VenueMarket, first: boolean): SpotChart =>
  first && shown.symbol === parts.market.symbol ? (parts.spotChart ?? {}) : {};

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
