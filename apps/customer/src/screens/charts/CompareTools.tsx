/**
 * Compare, snapshot and export for one chart. Compared markets are lines read at the chart's own interval, on a scale
 * of their own (left) or, in percent mode, rebased with the chart to the same start. On the perp desk, which draws
 * prices only, they share the candles' scale, read as percent change since the first bar in view, as the desk's percent
 * switch reads it with nothing compared. How many may be added is the
 * owner's compare cap: a blank cap refuses every add. Snapshot is a PNG of the chart at its size; the link names the
 * market, interval and style only; a public page is refused because no publishing store exists.
 */
import { useCallback, useContext, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Candle } from '../../data/types';
import { usePreferences } from '../../shared/preferences';
import { useChartCandles, type ChartInterval } from '../trade/chart/candles';
import { priceFormat, toLinePoint, toSeconds } from '../trade/chart/chart-data';
import { useChartOptionsInPlace } from '../../shared/chart-stage';
import { chartValue } from '../../shared/chart-value';
import { useChartPart } from '../../shared/chart-part';
import type { DeskMarket } from '../trade/desk/market';
import { zoneName } from '../trade/desk/time';
import { barsCsv, chartLink, fileStem, visibleBars } from './chart-files';
import { barNumber, type ChartHost, type ChartSeries } from './chart-host';
import { firstHeldValue, PERCENT_PRICE_FORMAT, percentBase, rebasePoints, type ChartStyle, type DrawnPoint } from './chart-style';
import { chartsCopy } from './copy';
import { ChartLookContext, compareSeriesLook } from './chart-look';
import { OWNER_VALUE_UNSET, ownerValue, useChartOwnerCounts, useChartOwnerValues } from './owner-values';
import { useChartSource } from '../trade/chart/chart-source';
import { boxColours } from '../../shared/box-colours';
import { dateTimeFormatter } from '@intafaced/i18n/display';
import { Button, Checkbox, Select } from './deps';

const COMPARE_TOKENS = ['--lit-study-1', '--lit-study-2', '--lit-study-3'] as const;
const PUBLISH_UNAVAILABLE = 'trade.chart.publish_unavailable' as const;

/** What a compared line reports: how it went, and in percent mode its base and first drawn value (0.00 when rebased). */
export interface LineReport {
  state: 'loading' | 'ready' | 'empty' | 'error';
  base: string;
  first: string;
}

/** The candles' price scale read as percent change since the first bar in view, with compared lines drawn on it. */
interface SharedScale {
  /** The first time in view, epoch seconds. */
  from: number;
  /** The main market's close there: 0%. */
  base: number;
  priceFormat: Record<string, unknown>;
}

const firstInView = <T,>(items: readonly T[], time: (item: T) => number, from: number): T | undefined =>
  items.find((item) => time(item) >= from) ?? items[items.length - 1];

/**
 * The scale the perp desk's compared lines share with its candles, null while nothing is compared and percent mode is
 * off. The candles keep their prices, so the indicators, drawings and orders on them stay in place; only what the scale
 * says is percent.
 */
function useSharedScale(host: ChartHost | null, bars: readonly Candle[], desk: boolean, percent: boolean): SharedScale | null {
  const { language } = usePreferences();
  const on = desk && percent;
  const scrolled = useCallback(
    (changed: () => void) => {
      if (!host || !on) return () => undefined;
      const time = host.chart.timeScale();
      time.subscribeVisibleLogicalRangeChange(changed);
      return () => time.unsubscribeVisibleLogicalRangeChange(changed);
    },
    [host, on],
  );
  const from = useSyncExternalStore(scrolled, () => (host && on ? (host.chart.timeScale().getVisibleRange()?.from ?? 0) : 0));
  const first = on ? firstInView(bars, (bar) => toSeconds(bar.t), from) : undefined;
  const zero = first ? chartValue(first.c) : 0;
  const tickSize = host?.tickSize;
  const scale = useMemo<SharedScale | null>(
    () =>
      tickSize && zero > 0
        ? {
            from,
            base: zero,
            priceFormat: {
              ...priceFormat(tickSize),
              formatter: (price: number) => PERCENT_PRICE_FORMAT.formatter((price / zero - 1) * 100),
            },
          }
        : null,
    [from, zero, tickSize],
  );
  const main = useMemo(() => ({ current: host?.main ?? null }), [host]);
  useChartOptionsInPlace(
    main,
    desk && host !== null,
    () => ({ priceFormat: scale?.priceFormat ?? priceFormat(host!.tickSize, language) }),
    JSON.stringify([scale?.base, tickSize, language]),
  );
  return scale;
}

/** A compared line as drawn: its chart, its series, and what its look and points were drawn from. */
interface DrawnLine {
  host: ChartHost;
  line: ChartSeries;
  read: unknown;
  percent: boolean;
  shared: SharedScale | null;
  look: unknown;
}

const addLine = (host: ChartHost, symbol: string, token: string): ChartSeries =>
  host.chart.addSeries(
    host.lib.LineSeries,
    { color: boxColours(host.element)(token), lineWidth: 2, priceLineVisible: false, title: symbol },
    0,
  );

function removeLine({ host, line }: DrawnLine): void {
  try {
    host.chart.removeSeries(line);
  } catch {
    /* the chart was already removed with its series */
  }
}

/**
 * One compared market: its candles at the chart's interval, drawn as a line. The parent keys it by symbol and colour
 * token, so a line that moves to another slot is made again with its own colour, scale and data. In percent mode the
 * line is rebased to its own first bar, on the same right-hand scale as the main series. On a shared scale it is drawn
 * from the main market's price at the first bar in view, so both move by the same height for the same percent.
 */
function CompareLine({
  host,
  symbol,
  interval,
  token,
  percent,
  shared,
  onReport,
}: {
  host: ChartHost;
  symbol: string;
  interval: ChartInterval;
  token: string;
  percent: boolean;
  shared: SharedScale | null;
  onReport: (symbol: string, report: LineReport) => void;
}) {
  const read = useChartCandles(symbol, interval);
  const look = useContext(ChartLookContext);
  /** The points drawn and what is told about them: rebased in percent mode, from the main market's price on a shared scale. */
  const fill = (line: ChartSeries) => {
    if (read.status !== 'ready') {
      line.setData([]);
      onReport(symbol, { state: read.status === 'empty' ? 'empty' : read.status === 'loading' ? 'loading' : 'error', base: '', first: '' });
      return;
    }
    const points = read.data.map(toLinePoint) as DrawnPoint[];
    const start = shared ? firstInView(points, (point) => point.time, shared.from) : undefined;
    const base = percentBase(start ? [start] : points);
    if ((percent || shared) && base === null) {
      line.setData([]);
      onReport(symbol, { state: 'error', base: '', first: '' });
      return;
    }
    if (shared && base !== null) line.setData(points.map((point) => ({ ...point, value: (Number(point.value) / base) * shared.base })));
    else line.setData(percent && base !== null ? rebasePoints(points, base) : points);
    const first = firstHeldValue(line);
    onReport(symbol, {
      state: 'ready',
      base: percent && base !== null ? String(base) : '',
      first: percent && first !== undefined ? first.toFixed(2) : '',
    });
  };
  // The line is added once per chart; its look is applied again when the scale or the chart's look changes, and its points
  // drawn again when the candles or the scale change.
  const scene = useMemo(() => ({ read, percent, shared, look }), [read, percent, shared, look]);
  useChartPart<ChartHost, DrawnLine>(host, scene, {
    draw: (now, before) => {
      const fresh = !before || before.host !== now;
      if (before && fresh) removeLine(before);
      if (!now) return null;
      const line = fresh ? addLine(now, symbol, token) : before.line;
      if (fresh || before.percent !== percent || before.shared !== shared || before.look !== look)
        line.applyOptions({
          priceScaleId: percent || shared ? 'right' : 'left',
          ...(shared ? { priceFormat: shared.priceFormat } : {}),
          ...compareSeriesLook(look, symbol),
        });
      if (fresh || before.read !== read || before.percent !== percent || before.shared !== shared) fill(line);
      return { host: now, line, read, percent, shared, look };
    },
    erase: removeLine,
  });
  return null;
}

/** A compared market as a menu lists it: its name, how its line went, in words when it drew none, and its removal. */
export interface ComparedMarket {
  symbol: string;
  problem: string | null;
  removeLabel: string;
  remove: () => void;
}

export function CompareTools({
  host,
  market,
  markets,
  interval,
  style,
  bars,
  percent,
  onPercent,
  compared,
  onCompared,
  menu,
}: {
  host: ChartHost | null;
  market: DeskMarket;
  markets: readonly DeskMarket[];
  interval: ChartInterval;
  style: ChartStyle;
  /** The bars the chart draws now, in the order its visible range counts them. */
  bars: readonly Candle[];
  /**
   * Percent mode. On the perp desk (no `onPercent`) it reads the candles' scale as percent change since the first bar in
   * view with nothing compared too; while markets are compared that scale reads percent whatever it says.
   */
  percent: boolean;
  /** Absent on the perp desk: the desk keeps its own percent switch, and compared lines share the candles' scale, read as percent. */
  onPercent?: (percent: boolean) => void;
  /** The compared markets, when the caller keeps them (the perp desk keeps them with the account); else kept here. */
  compared?: readonly string[];
  onCompared?: (next: string[]) => void;
  /** The perp desk's Comparisons menu: its own rows in place of the picker; the share keys show while sharing. */
  menu?: {
    sharing: boolean;
    rows: (compared: readonly ComparedMarket[], others: readonly DeskMarket[], add: (symbol: string) => void) => ReactNode;
  };
}) {
  const { t } = chartsCopy.useCopy();
  const { timeZone } = usePreferences();
  const venue = useChartSource().kind === 'venue';
  const engineOwner = useChartOwnerValues(market.symbol, !venue);
  const venueOwner = useChartOwnerCounts(venue);
  const owner = venue ? venueOwner : engineOwner;
  const cap = ownerValue(owner, 'compareCap');
  const capLoading = !cap.ok && cap.why === 'loading';
  const [own, setOwn] = useState<string[]>([]);
  const added = compared ?? own;
  const setAdded = (update: (now: readonly string[]) => string[]) =>
    onCompared ? onCompared(update(added)) : setOwn((now) => update(now));
  const [states, setStates] = useState<Record<string, LineReport>>({});
  const [pick, setPick] = useState('');
  const [note, setNote] = useState<{ code?: string; text: string } | null>(null);
  const others = useMemo(
    () => markets.filter((m) => m.symbol !== market.symbol && !added.includes(m.symbol)),
    [markets, market.symbol, added],
  );
  const onReport = useMemo(
    () => (symbol: string, report: LineReport) =>
      setStates((now) => {
        const old = now[symbol];
        return old && old.state === report.state && old.base === report.base && old.first === report.first
          ? now
          : { ...now, [symbol]: report };
      }),
    [],
  );

  const shares = !onPercent;
  const shared = useSharedScale(host, bars, shares, added.length > 0 || percent);

  // Percent mode is drawn by the series themselves (rebased to their own first bar), so the library's own percent mode
  // stays off. Lines keep their own scale only while prices are shown.
  const chart = useMemo(() => ({ current: host?.chart ?? null }), [host]);
  useChartOptionsInPlace(
    chart,
    host !== null,
    { leftPriceScale: { visible: !percent && !shares && added.length > 0, mode: 0 } },
    JSON.stringify([percent, shares, added.length]),
  );

  const add = (symbol: string | undefined) => {
    if (!symbol) return;
    if (!cap.ok) {
      setNote({
        code: OWNER_VALUE_UNSET,
        text:
          cap.why === 'unset' ? t('Compare cap unset') : cap.why === 'loading' ? t('Compare cap loading') : t('Compare cap unavailable'),
      });
      return;
    }
    if (added.length >= cap.value) {
      setNote({ code: 'trade.chart.compare_cap_reached', text: t('Compare cap reached', { cap: String(cap.value) }) });
      return;
    }
    setNote(null);
    setAdded((now) => [...now, symbol]);
    setPick('');
  };

  const download = (name: string, href: string, blob = false) => {
    const a = document.createElement('a');
    a.href = href;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    // A blob address is released once the browser has taken the file.
    if (blob) window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  };
  const snapshot = () => {
    if (!host) return;
    download(`${fileStem(market.symbol, interval)}.png`, host.chart.takeScreenshot().toDataURL('image/png'));
  };
  const link = chartLink(window.location.origin, market.symbol, interval, style);
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setNote({ text: t('Link copied', { link }) });
    } catch {
      setNote({ text: t('Link to copy', { link }) });
    }
  };
  // The bars the chart draws (a replay's frozen bars while it runs) that are in view.
  const exportBars = () => {
    const range = host?.chart.timeScale().getVisibleLogicalRange() ?? null;
    const shown = visibleBars(bars, range, (bar) => (host ? barNumber(host.chart, bar) : null));
    const csv = barsCsv(shown, market.symbol, interval, zoneName(timeZone) ?? dateTimeFormatter().resolvedOptions().timeZone);
    download(`${fileStem(market.symbol, interval)}.csv`, URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), true);
  };

  const remove = (symbol: string) => setAdded((now) => now.filter((s) => s !== symbol));
  const lines = host
    ? added.map((symbol, i) => (
        <CompareLine
          key={`${symbol}:${COMPARE_TOKENS[i % COMPARE_TOKENS.length]!}`}
          host={host}
          symbol={symbol}
          interval={interval}
          token={COMPARE_TOKENS[i % COMPARE_TOKENS.length]!}
          percent={percent && !shares}
          shared={shared}
          onReport={onReport}
        />
      ))
    : null;
  const share = (
    <span className="cw-compare-actions">
      <Button tone="bare" type="button" className="cw-option" onClick={snapshot} disabled={!host}>
        {t('Snapshot')}
      </Button>
      <Button tone="bare" type="button" className="cw-option" onClick={() => void copyLink()}>
        {t('Copy link')}
      </Button>
      <Button tone="bare" type="button" className="cw-option" onClick={() => window.print()}>
        {t('Print')}
      </Button>
      <Button
        tone="bare"
        type="button"
        className="cw-option"
        onClick={exportBars}
        disabled={bars.length === 0}
        title={bars.length === 0 ? t('Export no bars') : undefined}
      >
        {t('Export bars')}
      </Button>
      <Button
        tone="bare"
        type="button"
        className="cw-option"
        onClick={() => setNote({ code: PUBLISH_UNAVAILABLE, text: t('Publish refused') })}
      >
        {t('Public page')}
      </Button>
    </span>
  );
  const refusal = note && (
    <p className="cw-note" role="status" data-testid="compare-note" data-code={note.code}>
      {note.text}
    </p>
  );
  if (menu)
    return (
      <div role="group" aria-label={t('Compare and share')}>
        {menu.rows(
          added.map((symbol) => {
            const state = states[symbol]?.state;
            return {
              symbol,
              problem: state === 'empty' ? t('Compare no candles') : state === 'error' ? t('Compare error') : null,
              removeLabel: t('Remove {symbol}', { symbol }),
              remove: () => remove(symbol),
            };
          }),
          others,
          add,
        )}
        {lines}
        <div hidden={!menu.sharing}>{share}</div>
        {refusal}
      </div>
    );

  return (
    <div className="cw-bar cw-bar--options cw-compare" role="group" aria-label={t('Compare and share')}>
      <Select
        className="cw-select cw-select--inline"
        label={t('Compare with')}
        value={pick || others[0]?.symbol || ''}
        onChange={setPick}
        options={others.map((m) => m.symbol)}
      />
      {/* While the owner's cap is still being read, Add waits for it rather than refusing a press it would take a moment later. */}
      <Button
        tone="bare"
        type="button"
        className="cw-option"
        onClick={() => add(pick || others[0]?.symbol)}
        disabled={others.length === 0 || capLoading}
        title={capLoading ? t('Compare cap loading') : undefined}
      >
        {t('Add to chart')}
      </Button>
      {onPercent && (
        <Checkbox className="cw-check" checked={percent} onCheckedChange={onPercent}>
          {t('Percent')}
        </Checkbox>
      )}
      {added.length > 0 && (
        <ul className="cw-compare-list" aria-label={t('Compared markets')}>
          {added.map((symbol) => (
            <li
              key={symbol}
              data-state={states[symbol]?.state ?? 'loading'}
              data-base={states[symbol]?.base ?? ''}
              data-first-percent={states[symbol]?.first ?? ''}
            >
              <span>{symbol}</span>
              {states[symbol]?.state === 'empty' && <span>{t('Compare no candles')}</span>}
              {states[symbol]?.state === 'error' && <span>{t('Compare error')}</span>}
              <Button tone="bare" type="button" onClick={() => remove(symbol)} aria-label={t('Remove {symbol}', { symbol })}>
                {t('Remove')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {lines}
      {share}
      {refusal}
    </div>
  );
}
