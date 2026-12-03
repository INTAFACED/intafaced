import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ScreenProps } from '../../app/screen-types';
import { useEventListener } from '../../shared/outside';
import { useDeviceSetting } from '../../features/trade/hooks';
import { useSession } from '../../features/session/session';
import type { ChartInterval } from '../trade/chart/candles';
import { useDeskMarkets } from '../trade/desk/data';
import { findMarket, pairOf, type DeskMarket } from '../trade/desk/market';
import '../trade/chart/chart.css';
import './charts.css';
import { chartsCopy } from './copy';
import { defaultDeskPair, navigate, normalizePair, refusalCopy, Skeleton, StateBlock } from './deps';
import { ChartGrid } from './ChartGrid';
import type { WidgetProps } from './MarketChartWidget';
import { DrawingsLayer } from './drawings/DrawingsLayer';
import { drawingsKey, readDoc, writeDoc } from './drawings/store';
import type { DrawingLimits } from './drawings/model';
import { ownerValue, useChartOwnerCounts, useChartOwnerValues } from './owner-values';
import { useBookHalt, useMarketLifecycle } from './market-state';
import { ChartSourceContext, ENGINE_CHART_SOURCE, useChartSource } from '../trade/chart/chart-source';
import { useVenueChartMarkets, venueStatusInputs } from './venue-charts';
import { refusalText } from './DataStatus';
import { tradeRefusal } from './data-status';
import {
  DEFAULT_SETTING,
  chartsHref,
  intervalFromSearch,
  isWorkbenchSetting,
  settingKey,
  workbenchId,
  unofferedInterval,
  intervalLabel,
  type ChartMode,
  type WorkbenchSetting,
} from './workbench';
import { isChartStyle, type ColourScheme } from './chart-style';
import { ChartLookContext, chartLookOf } from './chart-look';
import { useDeskSettings } from '../trade/perps/desk-settings';
import { WatchlistPanel } from '../../features/watchlists/WatchlistPanel';
import { chartHrefFor, WATCHLIST_DRAG_TYPE } from '../../features/watchlists/links';
import { TemplatesMenu } from './TemplatesMenu';
import { NewsWidget } from '../../features/trade/news/NewsWidget';
import { planTemplate, readStudies, type ChartTemplate, type TemplateRefusal } from './templates';
import { templatesCopy } from './templates-copy';
import { FEATURESETS, describeFeatureset, styleOnDesk } from './featureset';

/** The workbench's chart parts (charts-desk-embed-feed-ops-018): the full chart. */
const FEATURES = FEATURESETS.workbench;
import { storeKey } from './studies/model';

function MarketSelect({
  label,
  value,
  markets,
  onChoose,
}: {
  label: string;
  value: string;
  markets: readonly DeskMarket[];
  onChoose: (symbol: string) => void;
}) {
  return (
    <label className="cw-select">
      <span>{label}</span>
      <select data-testid="cw-market" value={value} onChange={(event) => onChoose(event.target.value)}>
        {markets.map((market) => (
          <option key={market.symbol} value={market.symbol}>
            {market.symbol}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * The chart's way to the desk for its market. While the market's state is halted, not open or unreadable, the control is
 * disabled and names the reason: the chart never offers an order into a market that cannot take one.
 */
function TradeLink({ symbol }: { symbol: string }) {
  const { t } = chartsCopy.useCopy();
  const source = useChartSource();
  const venue = source.kind === 'venue' ? source : null;
  // The link is disabled until the state and the book are read, and while either is refused: one rule, the chart's own.
  const engineLifecycle = useMarketLifecycle(symbol, venue === null);
  const engineBookHalt = useBookHalt(symbol, venue === null);
  const now = Date.now();
  const venueState = venue ? venueStatusInputs(venue, symbol, { status: 'empty' }, now) : null;
  const lifecycle = venueState ? venueState.lifecycle : engineLifecycle;
  const bookHalt = venueState ? venueState.bookHalt : engineBookHalt;
  const refusal = refusalText(tradeRefusal(lifecycle, bookHalt, now), t);
  if (refusal !== null)
    return (
      <span className="cw-link-refused">
        <button
          type="button"
          data-testid="cw-link"
          className="cw-link"
          disabled
          aria-describedby="cw-trade-refusal"
          data-code="trade.chart.order_entry_refused"
        >
          {t('Trade this market')}
        </button>
        <span id="cw-trade-refusal" role="status">
          {refusal}
        </span>
      </span>
    );
  const venueMarket = venue?.markets.find((m) => m.symbol === symbol);
  const href = venueMarket?.kind === 'perpetual' ? `/trade/futures/${pairOf(symbol)}` : `/trade/spot/${pairOf(symbol)}`;
  return (
    <a data-testid="cw-link" className="cw-link" href={href}>
      {t('Trade this market')}
    </a>
  );
}

function Page({
  market,
  markets,
  search,
  openSocket,
}: {
  market: DeskMarket;
  markets: readonly DeskMarket[];
  search: string;
  openSocket?: WidgetProps['openSocket'];
}) {
  const { t } = chartsCopy.useCopy();
  const { userId } = useSession();
  const source = useChartSource();
  const offeredIntervals = source.kind === 'venue' ? source.intervals : undefined;
  const id = workbenchId(search);
  const [setting, setSetting] = useDeviceSetting<WorkbenchSetting>(settingKey(userId, id), DEFAULT_SETTING, isWorkbenchSetting);
  // An interval in the address opens the workbench at that interval, once; after that the person's choice stands.
  // A shared link also names the style (`?style=line`), applied the same way.
  const fromAddress = useRef(intervalFromSearch(search, offeredIntervals));
  const styleFromAddress = useRef(new URLSearchParams(search).get('style'));
  useEffect(() => {
    const wanted = fromAddress.current;
    const style = styleFromAddress.current;
    fromAddress.current = undefined;
    styleFromAddress.current = null;
    const next = { ...setting };
    if (wanted) next.interval = wanted;
    if (isChartStyle(style)) next.mode = style;
    if (next.interval !== setting.interval || next.mode !== setting.mode) setSetting(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const setInterval = useCallback((interval: ChartInterval) => setSetting((now) => ({ ...now, interval })), [setSetting]);
  const setMode = useCallback((mode: ChartMode) => setSetting((now) => ({ ...now, mode })), [setSetting]);
  const setScheme = useCallback((scheme: ColourScheme) => setSetting((now) => ({ ...now, scheme })), [setSetting]);
  const unoffered = useMemo(() => unofferedInterval(search, offeredIntervals), [search, offeredIntervals]);
  const chooseMarket = useCallback((symbol: string) => navigate(chartsHref(pairOf(symbol), { workbench: id })), [id]);
  // The owner's drawing caps. A blank, loading or failed read is null, and the drawing tools refuse with the typed reason.
  const engineOwner = useChartOwnerValues(market.symbol, source.kind === 'engine');
  const venueOwner = useChartOwnerCounts(source.kind === 'venue');
  const owner = source.kind === 'venue' ? venueOwner : engineOwner;
  const drawingCap = ownerValue(owner, 'drawingCap');
  const brushCap = ownerValue(owner, 'brushPointCap');
  const limits: DrawingLimits = {
    drawingCap: drawingCap.ok ? drawingCap.value : null,
    drawingWhy: drawingCap.ok ? undefined : drawingCap.why,
    brushPointCap: brushCap.ok ? brushCap.value : null,
    brushWhy: brushCap.ok ? undefined : brushCap.why,
  };
  // Chart templates (C-embed-feed-ops-03): applying one replaces this workbench's study set and style and adds its drawings
  // on the market they were drawn on, then draws the grid again so every chart reads them; the interval and symbol stay.
  const { t: tt } = templatesCopy.useCopy();
  type Applied =
    | { name: string; count: number; placed: number; keptFor: string | null; kept: number; nonce: number }
    | { refused: TemplateRefusal; nonce: number };
  const [applied, setApplied] = useState<Applied | null>(null);
  const [draggingSymbol, setDraggingSymbol] = useState(false);
  const dragWindow = draggingSymbol && typeof window !== 'undefined' ? window : null;
  const stopSymbolDrag = useCallback(() => setDraggingSymbol(false), []);
  useEventListener(dragWindow, 'dragend', stopSymbolDrag);
  useEventListener(dragWindow, 'drop', stopSymbolDrag);
  useEventListener(dragWindow, 'pointerdown', stopSymbolDrag);
  const studiesKey = storeKey(userId, id);
  const drawingKey = drawingsKey(userId, id, market.symbol);
  const currentChart = useCallback(
    () => ({
      studies: readStudies(studiesKey),
      style: setting.mode,
      scheme: setting.scheme ?? 'standard',
      drawings: FEATURES.drawings ? { symbol: market.symbol, doc: readDoc(localStorage, drawingKey) } : undefined,
    }),
    [studiesKey, setting.mode, setting.scheme, market.symbol, drawingKey],
  );
  const applyTemplate = useCallback(
    (template: ChartTemplate) => {
      const nonce = (applied?.nonce ?? 0) + 1;
      const plan = planTemplate(template, {
        features: FEATURES,
        studies: readStudies(studiesKey),
        symbol: market.symbol,
        drawings: readDoc(localStorage, drawingKey),
        drawingCap: limits.drawingCap,
      });
      if ('refused' in plan) return setApplied({ refused: plan.refused, nonce });
      // Only the parts this desk turns on: studies where it draws them, a style it draws (else it keeps its own).
      try {
        if (FEATURES.studies) localStorage.setItem(studiesKey, JSON.stringify(plan.studies));
        if (plan.placing && !writeDoc(localStorage, drawingKey, plan.placing.doc)) return setApplied({ refused: 'Not drawable', nonce });
      } catch {
        return setApplied({ refused: 'Not drawable', nonce });
      }
      setSetting((now) => ({ ...now, mode: styleOnDesk(FEATURES, plan.style.mode, now.mode), scheme: plan.style.scheme }));
      setApplied({
        name: template.name,
        count: plan.count,
        placed: plan.placing?.placed ?? 0,
        keptFor: plan.keptFor,
        kept: plan.kept,
        nonce,
      });
    },
    [studiesKey, drawingKey, market.symbol, limits.drawingCap, setSetting, applied?.nonce],
  );
  return (
    <div className="cw-page" data-market={market.symbol} data-workbench={id} data-featureset={describeFeatureset(FEATURES)}>
      <header className="cw-head">
        <div>
          <h1>{t('Charts')}</h1>
          <p>{t('Charts lead')}</p>
        </div>
        <div className="cw-head-actions">
          <MarketSelect label={t('Choose a market')} value={market.symbol} markets={markets} onChoose={chooseMarket} />
          <TradeLink symbol={market.symbol} />
          {FEATURES.templates ? <TemplatesMenu current={currentChart} onApply={applyTemplate} /> : null}
          <NewsWidget key={market.symbol} symbol={market.symbol} />
        </div>
      </header>
      {applied && 'refused' in applied ? (
        <p role="status" className="cw-note" data-testid="cw-template-refused" data-why={applied.refused}>
          {applied.refused === 'Drawings over cap'
            ? tt('Drawings over cap', { cap: String(limits.drawingCap ?? '') })
            : tt(applied.refused)}
        </p>
      ) : applied ? (
        <p
          role="status"
          className="cw-note"
          data-testid="cw-template"
          data-template={applied.name}
          data-drawings-placed={applied.placed}
          data-drawings-kept-for={applied.keptFor ?? undefined}
        >
          {tt('Applied', { name: applied.name, count: applied.count })}
          {applied.placed > 0 ? ` ${tt('Drawings placed', { count: applied.placed })}` : ''}
          {applied.keptFor ? ` ${tt('Drawings kept for', { count: applied.kept, symbol: applied.keptFor })}` : ''}
        </p>
      ) : null}
      {unoffered && (
        <div role="status" className="cw-note" data-code="trade.datafeed.interval_unsupported">
          <b>{t('Interval not offered title', { interval: unoffered })}</b>{' '}
          {t('Interval not offered body', { current: intervalLabel(setting.interval) })}
        </div>
      )}
      <div
        className="cw-split"
        onDragStart={(event) => {
          if (event.dataTransfer.types.includes(WATCHLIST_DRAG_TYPE)) setDraggingSymbol(true);
        }}
        onDragEnd={() => setDraggingSymbol(false)}
      >
        {/* A watchlist row dragged here opens its market on this chart, at the interval the workbench already has. */}
        <div
          data-testid="cw-split-chart"
          className="cw-split-chart"
          data-watchlist-drag={draggingSymbol ? 'true' : undefined}
          onDragEnter={(event) => {
            if (event.dataTransfer.types.includes(WATCHLIST_DRAG_TYPE)) {
              event.preventDefault();
              setDraggingSymbol(true);
            }
          }}
          onDragOver={(event) => {
            if (event.dataTransfer.types.includes(WATCHLIST_DRAG_TYPE)) event.preventDefault();
          }}
          onDrop={(event) => {
            setDraggingSymbol(false);
            const symbol = event.dataTransfer.getData(WATCHLIST_DRAG_TYPE);
            if (!symbol) return;
            event.preventDefault();
            navigate(chartHrefFor(symbol, id));
          }}
        >
          <ChartGrid
            key={applied && !('refused' in applied) ? `template-${applied.nonce}` : 'grid'}
            market={market}
            markets={markets}
            workbench={id}
            setting={setting}
            setInterval={setInterval}
            setMode={setMode}
            setScheme={setScheme}
            openSocket={openSocket}
            mainAddons={(host, bars, view) => (
              <DrawingsLayer
                key={id}
                host={host}
                bars={bars}
                onIndicatorsSlot={view.onTreeSlot}
                workbench={id}
                symbol={market.symbol}
                tickSize={market.tickSize}
                limits={limits}
              />
            )}
          />
        </div>
        <WatchlistPanel workbench={id} />
      </div>
    </div>
  );
}

/** The workbench, `/charts/:symbol`: a chart for the market in the address, with the interval and style shared by every chart on the page. */
export default function ChartsScreen({ params, search, openSocket }: ScreenProps & { openSocket?: WidgetProps['openSocket'] }) {
  const { t } = chartsCopy.useCopy();
  const venueMarkets = useVenueChartMarkets();
  const engineMarkets = useDeskMarkets(venueMarkets.status === 'off');
  const deskSettings = useDeskSettings();
  const kept = deskSettings.record.status === 'ready' ? deskSettings.record.value : null;
  const look = useMemo(() => chartLookOf(kept ?? {}), [kept]);
  if (venueMarkets.status === 'loading')
    return (
      <div className="cw-page" role="status" aria-busy="true">
        <Skeleton shape="chart" />
      </div>
    );
  if (venueMarkets.status === 'error')
    return (
      <div className="cw-page cw-page--state">
        <StateBlock kind="error" title={t('Couldn’t load this market')} onRetry={venueMarkets.retry} retryLabel={t('Try again')} />
      </div>
    );
  if (venueMarkets.status === 'ready') {
    const list = venueMarkets.data.deskMarkets;
    const defaultPair = list.find((m) => m.symbol === 'BTC-USDC')?.symbol ?? list[0]?.symbol ?? 'BTC-USDC';
    const pair = normalizePair(params.symbol ?? defaultPair);
    const market = findMarket(list, pair);
    if (!market)
      return (
        <div className="cw-page cw-page--state">
          <StateBlock
            kind="empty"
            title={t('Market not found title')}
            body={t('Market not found body')}
            action={{ label: t('See all markets'), href: '/trade' }}
          />
        </div>
      );
    return (
      <ChartLookContext.Provider value={look}>
        <ChartSourceContext.Provider value={venueMarkets.data}>
          <Page key={market.symbol} market={market} markets={list} search={search} openSocket={openSocket} />
        </ChartSourceContext.Provider>
      </ChartLookContext.Provider>
    );
  }
  const pair = normalizePair(params.symbol ?? defaultDeskPair);
  if (engineMarkets.status === 'loading')
    return (
      <div className="cw-page" role="status" aria-busy="true">
        <Skeleton shape="chart" />
      </div>
    );
  if (engineMarkets.status === 'error')
    return (
      <div className="cw-page cw-page--state">
        <StateBlock kind="error" title={t('Couldn’t load this market')} onRetry={engineMarkets.retry} retryLabel={t('Try again')} />
      </div>
    );
  if (engineMarkets.status === 'refused') {
    const words = refusalCopy(engineMarkets.code, { pair });
    return (
      <div className="cw-page cw-page--state">
        <StateBlock kind="refused" title={words.title} body={words.body} action={words.action} />
      </div>
    );
  }
  const market = engineMarkets.status === 'ready' ? findMarket(engineMarkets.data, pair) : undefined;
  if (!market || engineMarkets.status !== 'ready')
    return (
      <div className="cw-page cw-page--state">
        <StateBlock
          kind="empty"
          title={t('Market not found title')}
          body={t('Market not found body')}
          action={{ label: t('See all markets'), href: '/trade' }}
        />
      </div>
    );
  return (
    <ChartLookContext.Provider value={look}>
      <ChartSourceContext.Provider value={ENGINE_CHART_SOURCE}>
        <Page key={market.symbol} market={market} markets={engineMarkets.data} search={search} openSocket={openSocket} />
      </ChartSourceContext.Provider>
    </ChartLookContext.Provider>
  );
}
