import { memo, useCallback, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { usePreferences } from '../../shared/preferences';
import type { Candle } from '../../data/types';
import { CANDLE_POLL_MS, CHART_INTERVALS, MORE_INTERVALS, useChartCandles, type ChartInterval } from '../trade/chart/candles';
import { useChartSource } from '../trade/chart/chart-source';
import { useDeviceSetting } from '../../features/trade/hooks';
import { useSession } from '../../features/session/session';
import { dataStatus as computeStatus, tradeRefusal } from './data-status';
import { rememberLastTrade, useBookHalt, useLastTrade, useMarketLifecycle, useServerClock } from './market-state';
import { ownerValue, useChartOwnerCounts, useChartOwnerValues } from './owner-values';
import { venueStatusInputs } from './venue-charts';
import { refusalText, StatusBanner, StatusChip, SourceLine, TestLabel } from './DataStatus';
import { ChartSettingsDialog } from './ChartSettings';
import { chartSettingsKey, isStoredChartSettings, readChartSettings, type ChartSettings } from './chart-settings';
import { PriceLines } from './PriceLines';
import { isPriceLineStore, linesFor, priceLinesKey, type PriceLine, type PriceLineStore } from './price-lines';
import { zoneName } from '../trade/desk/time';
import type { DeskMarket } from '../trade/desk/market';
import type { ChartHost } from './chart-host';
import {
  BASIS_UNPUBLISHED,
  CHART_STYLES,
  COLOUR_SCHEMES,
  PRICE_BASES,
  PUBLISHED_BASES,
  type ColourScheme,
  type PriceBasis,
} from './chart-style';
import { chartsCopy } from './copy';
import { Button, Field, Menu, refusalCopy, Select, Skeleton, StateBlock } from './deps';
import { HISTORY_DEPTH, locateDate, useChartHistory, withHistory } from './history';
import { REPLAY_SPEEDS, replayBars, replayStart, useReplay, type ReplayRefusal, type ReplaySpeed } from './replay';
import { isStreamInterval, mergeLive, useCandleStream } from './live-candles';
import type { OpenSocket } from '../../shared/live-socket';
import { intervalLabel, type ChartMode } from './workbench';
import { WorkbenchChart } from './WorkbenchChart';
import { useMarkCandles } from './mark-candles';
import { ChartTrading } from './trading/ChartTrading';
import { CandleCountdown } from './CandleCountdown';
import { ChartAlerts } from './alerts/ChartAlerts';
import { CompareTools } from './CompareTools';
import { useNow } from '../trade/desk/hooks';
import { DateInput } from '@intafaced/ui/lit';
import { dateTimeFormatter } from '@intafaced/i18n/display';

/** The chart's tools start open, except on a phone-width screen (charts.css's phone width), where the chart comes first. */
function toolsOpenAtFirst(): boolean {
  return typeof window === 'undefined' || typeof window.matchMedia !== 'function' || !window.matchMedia('(max-width: 760px)').matches;
}

/** What an add-on is drawn over: the price scale or percent mode, and whether a bar replay is cut. */
export interface AddonView {
  percent: boolean;
  replaying: boolean;
  /** The main chart only: hands the object tree's indicator slot to the studies bar, which lists its studies there. */
  onTreeSlot?: (slot: HTMLElement | null) => void;
}

export interface WidgetProps {
  market: DeskMarket;
  interval: ChartInterval;
  mode: ChartMode;
  onInterval: (interval: ChartInterval) => void;
  onMode: (mode: ChartMode) => void;
  scheme?: ColourScheme;
  onScheme?: (scheme: ColourScheme) => void;
  /** Tests hand in a socket; the page uses the browser's. */
  openSocket?: OpenSocket;
  /** Add-ons drawn on the chart (studies, drawings). */
  addons?: (host: ChartHost | null, bars: readonly Candle[], view: AddonView) => ReactNode;
  /** Add-ons shown under the empty state of a market with no trades (the studies bar, whose studies say what they lack). */
  emptyAddons?: () => ReactNode;
  onHost?: (host: ChartHost | null) => void;
  /** The markets that can be compared on this chart; no compare tools without them. */
  markets?: readonly DeskMarket[];
  /** A command from the workbench's keys (open the replay panel), new each time by its nonce. */
  command?: { kind: 'replay'; nonce: number } | null;
}

const STYLE_LABEL = {
  candles: 'Candles',
  bars: 'Bars',
  line: 'Line',
  area: 'Area',
  columns: 'Columns',
  'heikin-ashi': 'Heikin Ashi',
} as const;
const SCHEME_LABEL = { standard: 'Scheme standard', inverted: 'Scheme inverted', mono: 'Scheme mono' } as const;
const BASIS_LABEL = { last: 'Basis last', bid: 'Basis bid', mark: 'Basis mark' } as const;

/**
 * The market chart widget: the polled history with the live bar laid over it, the interval and style controls,
 * and one line that says which way the chart is being fed. It holds no state of its own: the workbench does.
 */
export const MarketChartWidget = memo(function MarketChartWidget({
  market,
  interval,
  mode,
  onInterval,
  onMode,
  scheme = 'standard',
  onScheme,
  openSocket,
  addons,
  emptyAddons,
  onHost,
  command,
  markets,
}: WidgetProps) {
  const { t } = chartsCopy.useCopy();
  const { timeZone, language } = usePreferences();
  const { userId } = useSession();
  const source = useChartSource();
  const venue = source.kind === 'venue' ? source : null;
  const polled = useChartCandles(market.symbol, interval);
  const stream = useCandleStream(market.symbol, interval, openSocket, venue === null);
  const now = useNow(2_000);
  // The data status: the market's state, its newest trade and the owner's class and boundary, judged against the candles.
  const engineLifecycle = useMarketLifecycle(market.symbol, venue === null);
  const engineBookHalt = useBookHalt(market.symbol, venue === null);
  const serverClock = useServerClock();
  const engineLastTrade = useLastTrade(market.symbol, venue === null);
  const venueState = venue ? venueStatusInputs(venue, market.symbol, polled, now) : null;
  const lifecycle = venueState ? venueState.lifecycle : engineLifecycle;
  const bookHalt = venueState ? venueState.bookHalt : engineBookHalt;
  const lastTrade = venueState ? venueState.lastTrade : engineLastTrade;
  // The newest trade this tab has read for the market, kept once the tape stops answering, so a down feed names its last
  // tick even on a chart opened during the outage. Module memory, not state: keeping it never causes a render of its own.
  const lastTradeSeenMs = rememberLastTrade(market.symbol, lastTrade);
  const engineOwner = useChartOwnerValues(market.symbol, venue === null);
  const venueOwner = useChartOwnerCounts(venue !== null);
  const owner = venue !== null ? venueOwner : engineOwner;
  // Order entry on the chart: the same one rule as the status chip and the trade link (C-ops-02).
  const orderRefusal = refusalText(tradeRefusal(lifecycle, bookHalt, now), t);
  const protectionRead = ownerValue(owner, 'orderProtectionBps');
  const protection = protectionRead.ok ? protectionRead.value : null;
  const status = computeStatus({
    now,
    serverClock,
    owner,
    lifecycle,
    bookHalt,
    candles: polled,
    lastTrade,
    lastTradeSeenMs,
    pollIntervalMs: CANDLE_POLL_MS,
  });
  // Settings and price lines are this device's own display choices.
  const [storedSettings, setStoredSettings] = useDeviceSetting<ChartSettings>(
    chartSettingsKey(userId),
    readChartSettings(null),
    isStoredChartSettings,
  );
  const settings = readChartSettings(storedSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [priceLineOpen, setPriceLineOpen] = useState(false);
  const [storedLines, setStoredLines] = useDeviceSetting<PriceLineStore>(priceLinesKey(userId), {}, isPriceLineStore);
  const lines = linesFor(storedLines, market.symbol);
  const setLines = (next: PriceLine[]) => setStoredLines((store) => ({ ...store, [market.symbol]: next }));
  const recent = useMemo(
    () => (polled.status === 'ready' ? mergeLive(polled.data, stream.mode === 'stream' ? stream.live : null) : null),
    [polled, stream],
  );
  const history = useChartHistory(market.symbol, interval, recent?.[0]?.t ?? null);
  const candles = useMemo(
    () => (recent ? withHistory(recent, history.state.status === 'loaded' ? history.state.bars : []) : null),
    [recent, history.state],
  );
  const [host, setHost] = useState<ChartHost | null>(null);
  const reportHost = useCallback(
    (next: ChartHost | null) => {
      setHost(next);
      onHost?.(next);
    },
    [onHost],
  );
  const [basisRefused, setBasisRefused] = useState<PriceBasis | null>(null);
  const [basisPick, setBasisPick] = useState<{ symbol: string; basis: PriceBasis }>({ symbol: market.symbol, basis: 'last' });
  const perpetual = venue?.markets.find((m) => m.symbol === market.symbol)?.kind === 'perpetual';
  const markWanted = basisPick.symbol === market.symbol && basisPick.basis === 'mark' && perpetual;
  const mark = useMarkCandles(market.symbol, interval, markWanted);
  const markRefused = markWanted && (mark.status === 'refused' || mark.status === 'empty');
  const basis: PriceBasis = markWanted && !markRefused ? 'mark' : 'last';
  const shownRefusal: PriceBasis | null = markRefused ? 'mark' : basisRefused;
  const all = basis === 'mark' ? (mark.status === 'ready' ? mark.data : []) : (candles ?? (polled.status === 'ready' ? polled.data : []));
  const replay = useReplay();
  // The bars the chart draws: the loaded bars, or a replay's frozen copy up to its cut. Export reads this same array.
  const drawnBars = replayBars(all, replay.replay);
  const [percent, setPercent] = useState(false);
  const [replayOpen, setReplayOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(toolsOpenAtFirst);
  const [replayNote, setReplayNote] = useState<string | null>(null);
  // Each command from the workbench's keys toggles the replay panel once.
  const asked = command ?? null;
  const [seenCommand, setSeenCommand] = useState<WidgetProps['command']>(null);
  if (asked !== seenCommand) {
    setSeenCommand(asked);
    if (asked?.kind === 'replay') setReplayOpen((open) => !open);
  }
  /** The words for a replay that cannot start: each reason states its own fact, so a count is never read as a bar back. */
  const replayRefusal = (reason: ReplayRefusal, most: number, bars: number): string =>
    reason === 'whole'
      ? t('Replay whole')
      : reason === 'least'
        ? t('Replay least')
        : reason === 'few'
          ? t('Replay few', { bars: String(bars) })
          : t('Replay too deep', { most: String(most), bars: String(bars) });
  const startReplay = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const back = Number(form.get('back'));
    const speed = Number(form.get('speed')) as ReplaySpeed;
    const start = replayStart(all.length, back);
    if (!start.ok) {
      setReplayNote(replayRefusal(start.reason, start.most, all.length));
      return;
    }
    setReplayNote(null);
    replay.start(all, start.position, REPLAY_SPEEDS.includes(speed) ? speed : 1);
  };
  const [focus, setFocus] = useState<{ index: number; nonce: number } | null>(null);
  const [dateNote, setDateNote] = useState<string | null>(null);
  // A replay belongs to one market and interval, and a date asked for on one interval or style is not carried to the next
  // one: both start fresh in the render that shows the next one.
  const [shownFor, setShownFor] = useState({ symbol: market.symbol, interval, mode });
  if (shownFor.symbol !== market.symbol || shownFor.interval !== interval || shownFor.mode !== mode) {
    if (shownFor.symbol !== market.symbol || shownFor.interval !== interval) {
      replay.exit();
      setReplayNote(null);
    }
    setFocus(null);
    setDateNote(null);
    setShownFor({ symbol: market.symbol, interval, mode });
  }
  const day = useCallback(
    (ms: number) =>
      dateTimeFormatter(
        {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
          ...(zoneName(timeZone) ? { timeZone: zoneName(timeZone) } : {}),
        },
        language === 'en' ? 'en-GB' : language,
      ).format(ms),
    [language, timeZone],
  );
  const labels = useMemo(
    () => ({
      open: t('O'),
      high: t('H'),
      low: t('L'),
      close: t('C'),
      change: t('Change'),
      chart: t('Chart of {pair}', { pair: market.symbol }),
      keys: t('Chart keys'),
    }),
    [t, market.symbol],
  );

  const goToDate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const raw = new FormData(event.currentTarget).get('date');
    // A `datetime-local` value is the person's own clock time.
    const target = typeof raw === 'string' && raw !== '' ? new Date(raw).getTime() : NaN;
    if (!Number.isFinite(target) || !recent) return;
    const loaded = await history.load();
    const older = loaded.status === 'loaded' ? loaded.bars : [];
    const bars = withHistory(recent, older);
    if (loaded.status === 'error') {
      setDateNote(t('Depth error'));
      return;
    }
    const spot = locateDate(bars, target, history.oldestReachable, Date.now());
    if (spot.kind === 'show') {
      setDateNote(null);
      setFocus({ index: spot.index, nonce: Date.now() });
    } else if (spot.kind === 'no-trades-until') {
      setDateNote(t('Date before start', { earliest: day(spot.earliest) }));
      setFocus({ index: 0, nonce: Date.now() });
    } else if (spot.kind === 'beyond-depth') {
      setDateNote(t('Date beyond depth', { depth: String(HISTORY_DEPTH), oldest: day(spot.oldestReachable) }));
    } else setDateNote(t('Date in future'));
  };

  let body: React.ReactNode;
  if (basis === 'mark' && mark.status === 'error')
    body = <StateBlock kind="error" title={t('Couldn’t load the chart')} onRetry={mark.retry} retryLabel={t('Try again')} />;
  else if (polled.status === 'loading' || (basis === 'mark' && mark.status === 'loading')) body = <Skeleton shape="chart" />;
  else if (polled.status === 'empty')
    // Volume is the sum of the market's trades, so a market with no trades has none: the chart says so, as the volume
    // study does on loaded bars with no volume.
    body = (
      <>
        <StateBlock kind="empty" title={t('No trades in this period')} body={t('No volume in this period')} />
        {emptyAddons?.()}
      </>
    );
  else if (polled.status === 'error')
    body = <StateBlock kind="error" title={t('Couldn’t load the chart')} onRetry={polled.retry} retryLabel={t('Try again')} />;
  else if (polled.status === 'refused') {
    const words = refusalCopy(polled.code);
    body = <StateBlock kind="refused" title={words.title} body={words.body} action={words.action} />;
  } else
    body = (
      <WorkbenchChart
        candles={drawnBars}
        style={mode}
        scheme={scheme}
        percent={percent}
        resetKey={`${market.symbol}:${interval}`}
        symbol={market.symbol}
        tickSize={market.tickSize}
        timeZone={zoneName(timeZone)}
        labels={labels}
        onReachStart={() => void history.load()}
        focus={replay.replay ? null : focus}
        onHost={reportHost}
        settings={settings}
        priceLines={lines}
      >
        {(host, bars) => (
          <>
            {addons?.(host, bars, { percent, replaying: replay.replay !== null })}
            <ChartTrading
              host={host}
              market={market}
              refusal={orderRefusal}
              protectionBps={protection}
              protectionWhy={protectionRead.ok ? null : protectionRead.why}
              replaying={replay.replay !== null}
              orderButton={settings.orderButton}
            />
            {replay.replay === null ? (
              <CandleCountdown
                host={host}
                bars={bars}
                interval={interval}
                offsetMs={serverClock.status === 'ready' ? serverClock.data : 0}
              />
            ) : null}
            <ChartAlerts host={host} market={market} replaying={replay.replay !== null} levels={settings.alertLevels} />
          </>
        )}
      </WorkbenchChart>
    );

  const primaryIntervals = venue ? CHART_INTERVALS.filter((id) => venue.intervals.includes(id)) : CHART_INTERVALS;
  const extraIntervals = venue ? MORE_INTERVALS.filter((id) => venue.intervals.includes(id)) : MORE_INTERVALS;
  const moreActive = (extraIntervals as readonly string[]).includes(interval);
  const note = stream.mode === 'stream' ? t('Feed stream') : isStreamInterval(interval) ? t('Feed poll') : t('Feed poll interval');
  const feedText =
    status.feed === 'connected'
      ? t('Feed connected')
      : status.feed === 'stale'
        ? t('Feed stale')
        : status.feed === 'down'
          ? t('Feed down')
          : status.feed === 'empty'
            ? t('Feed empty')
            : null;
  const seconds = polled.status === 'ready' ? Math.max(0, Math.round((now - polled.asOf) / 1000)) : null;
  const depth =
    candles && history.state.status === 'loaded'
      ? t('Depth loaded', {
          bars: String(candles.length),
          from: day(candles[0]!.t),
          depth: String(HISTORY_DEPTH),
          oldest: day(history.state.since),
        })
      : history.state.status === 'loading'
        ? t('Depth loading')
        : history.state.status === 'error'
          ? t('Depth error')
          : candles
            ? t('Depth recent', { bars: String(candles.length) })
            : null;
  return (
    <section
      data-testid="cw"
      className="cw"
      aria-label={t('Chart of {pair}', { pair: market.symbol })}
      data-feed={stream.mode}
      data-basis={basis}
    >
      <div className="cw-titlerow">
        <h2 className="cw-title" data-testid="chart-title">
          {settings.showName ? `${market.symbol} · ${intervalLabel(interval)}` : intervalLabel(interval)}
        </h2>
        <TestLabel status={status} />
        <StatusChip status={status} />
      </div>
      <div className="cw-bar">
        <div className="cw-chips" role="group" aria-label={t('Chart intervals')}>
          {primaryIntervals.map((id) => (
            <Button tone="bare" key={id} type="button" aria-pressed={interval === id} onClick={() => onInterval(id)}>
              {intervalLabel(id)}
            </Button>
          ))}
          {extraIntervals.length > 0 && (
            <Menu
              testId="cw-more"
              size="sm"
              tone="quiet"
              align="start"
              active={moreActive}
              label={
                <>
                  {moreActive ? intervalLabel(interval) : t('More intervals')}
                  <span aria-hidden="true"> ▾</span>
                </>
              }
              items={extraIntervals.map((id) => ({ key: id, label: intervalLabel(id), onSelect: () => onInterval(id) }))}
            />
          )}
        </div>
        <div className="cw-chips" role="group" aria-label={t('Chart style')}>
          {CHART_STYLES.map((id) => (
            <Button tone="bare" key={id} type="button" aria-pressed={mode === id} onClick={() => onMode(id)}>
              {t(STYLE_LABEL[id])}
            </Button>
          ))}
        </div>
      </div>
      {/* On a phone the chart's own tools fold under one line, so the chart comes before them; wider, they start open. */}
      <details className="cw-tools" open={toolsOpen} onToggle={(event) => setToolsOpen(event.currentTarget.open)}>
        <summary className="cw-tools-summary">
          {t('Chart tools')}
          <span aria-hidden="true"> ▾</span>
        </summary>
        <div className="cw-bar cw-bar--options">
          {onScheme && (
            <Select
              className="cw-select cw-select--inline"
              label={t('Colours')}
              value={scheme}
              onChange={(value) => onScheme(value as ColourScheme)}
              options={COLOUR_SCHEMES.map((id) => ({ value: id, label: t(SCHEME_LABEL[id]) }))}
            />
          )}
          <Select
            className="cw-select cw-select--inline"
            label={t('Price source')}
            value={basis}
            onChange={(value) => {
              const picked = value as PriceBasis;
              const served = PUBLISHED_BASES.includes(picked) || (picked === 'mark' && perpetual);
              setBasisRefused(served ? null : picked);
              setBasisPick({ symbol: market.symbol, basis: served ? picked : 'last' });
            }}
            options={PRICE_BASES.map((id) => ({ value: id, label: t(BASIS_LABEL[id]) }))}
          />
          <Button tone="bare" type="button" className="cw-option" aria-pressed={replayOpen} onClick={() => setReplayOpen((open) => !open)}>
            {t('Bar replay')}
          </Button>
          <Button tone="bare" type="button" className="cw-option" aria-haspopup="dialog" onClick={() => setSettingsOpen(true)}>
            {t('Chart settings')}
          </Button>
          <Button
            tone="bare"
            type="button"
            className="cw-option"
            aria-pressed={priceLineOpen}
            onClick={() => setPriceLineOpen((open) => !open)}
          >
            {t('Price line')}
          </Button>
          <form className="cw-date" onSubmit={(event) => void goToDate(event)}>
            <label className="cw-select cw-select--inline">
              <span>{t('Go to date')}</span>
              <DateInput type="datetime-local" name="date" required />
            </label>
            <Button tone="bare" type="submit">
              {t('Go')}
            </Button>
          </form>
        </div>
        {markets && (
          <CompareTools
            host={host}
            market={market}
            markets={markets}
            interval={interval}
            style={mode}
            bars={drawnBars}
            percent={percent}
            onPercent={setPercent}
          />
        )}
      </details>
      {shownRefusal && (
        <p className="cw-note" role="status" data-code={BASIS_UNPUBLISHED}>
          {t('Basis refused', { basis: t(BASIS_LABEL[shownRefusal]) })}
        </p>
      )}
      {dateNote && (
        <p className="cw-note" role="status" data-testid="chart-date-note">
          {dateNote}
        </p>
      )}
      <StatusBanner status={status} format={day} />
      <div className="cw-canvas">{body}</div>
      <SourceLine />
      <PriceLines lines={lines} tickSize={market.tickSize} open={priceLineOpen} onChange={setLines} />
      <p className="cw-feed" data-testid="chart-feed">
        {feedText && <>{feedText} · </>}
        {note}
        {stream.mode === 'poll' && seconds !== null && <> {t('Feed age', { seconds: String(seconds) })}</>}
      </p>
      <ChartSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        settings={settings}
        onChange={(next) => setStoredSettings(next)}
        symbol={market.symbol}
        tick={market.tickSize}
      />
      {replayOpen && (
        <div className="cw-replay" role="group" aria-label={t('Bar replay')}>
          {replay.replay ? (
            <>
              <span data-testid="replay-position">
                {t('Replay position', { bar: String(replay.replay.position + 1), bars: String(replay.replay.bars.length) })}
              </span>
              {replay.replay.playing ? (
                <Button tone="bare" type="button" onClick={replay.pause}>
                  {t('Pause')}
                </Button>
              ) : (
                <Button tone="bare" type="button" onClick={replay.play}>
                  {t('Play')}
                </Button>
              )}
              <Button tone="bare" type="button" onClick={replay.step}>
                {t('Step')}
              </Button>
              <Select
                className="cw-select cw-select--inline"
                label={t('Replay speed')}
                value={String(replay.replay.speed)}
                onChange={(value) => replay.speed(Number(value) as ReplaySpeed)}
                options={REPLAY_SPEEDS.map((x) => ({ value: String(x), label: `${x}x` }))}
              />
              <Button tone="bare" type="button" onClick={replay.exit}>
                {t('Exit replay')}
              </Button>
            </>
          ) : (
            <form className="cw-date" onSubmit={startReplay}>
              <Field
                className="cw-select cw-select--inline"
                label={t('Bars back')}
                type="number"
                name="back"
                min={1}
                step={1}
                defaultValue={100}
                required
              />
              <Select
                className="cw-select cw-select--inline"
                label={t('Replay speed')}
                name="speed"
                defaultValue="1"
                options={REPLAY_SPEEDS.map((x) => ({ value: String(x), label: `${x}x` }))}
              />
              <Button tone="bare" type="submit">
                {t('Start replay')}
              </Button>
            </form>
          )}
          <span className="lt-muted">{t('Replay note')}</span>
          {replayNote && (
            <span role="status" data-testid="replay-note">
              {replayNote}
            </span>
          )}
        </div>
      )}
      {depth && (
        <p className="cw-feed" data-testid="chart-depth">
          {depth}
        </p>
      )}
    </section>
  );
});
