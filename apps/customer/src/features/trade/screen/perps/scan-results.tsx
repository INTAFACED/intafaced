import { useMemo, useState, type ReactNode } from 'react';
import { Button, MarketTable, Pct, Price, type MarketRow } from '@intafaced/ui/lit';
import {
  Sparkline,
  encodeSort,
  sortRowsBy,
  type Column,
  type SortableColumn,
  type TableView,
  type TableViewControl,
} from '@intafaced/ui/lit/templates';
import { useAppProduct } from '@intafaced/ui/product';
import { fmtAmount, fmtPct, fmtPrice, marksHeardAt, useSparklines, useVenueDays, withDayRanges } from '../../../../data';
import { useNow } from '../../../../shared/outside';
import { usePreferences } from '../../../../shared/preferences';
import { clockTime } from '../../../../shared/time';
import type { VenueMarket } from '../../venue-api';
import { useTableViewWords } from '../../venue/table-view';
import {
  columnsFor,
  partsSet,
  resultsCsv,
  resultsFileName,
  scannedRows,
  isCandleTimeframe,
  screen,
  volumeOf,
  withoutPart,
  type Row,
  type ScreenColumn,
  type ScreenFilters,
  type ScreenKind,
  type ScreenTimeframe,
} from '../../screener/model';
import { useTimeframeChanges, type Cell } from '../../screener/reads';
import { screenerCopy } from '../../screener/screener-copy';
import { LiveMark } from './live-price';
import { priceStepOf } from './price-step';
import { useSteadyOrder } from './scan-steady';
import { KEY_OF_COLUMN, shownInOrder, type ScanTable } from './scan-table';
import { usePerpUniverse, useSpotUniverse, type Universe } from './scan-universe';
import { ageOf, useFilterWords } from './scan-words';
import { scannerCopy } from './scanner-copy';
import { SinceClose } from './SinceClose';
import { deskName } from '../../venue/desk-name';

export type ScanView = 'table' | 'chart';

interface ScanRow extends MarketRow {
  row: Row;
  cell: Cell;
}

export interface ScanResultsProps {
  kind: ScreenKind;
  filters: ScreenFilters;
  setFilters: (next: ScreenFilters) => void;
  clear: () => void;
  table: ScanTable;
  onTable: (next: TableView) => void;
  keyAt: HTMLElement | null | undefined;
  columns: readonly ScreenColumn[];
  tf: ScreenTimeframe;
  view: ScanView;
  universeList: readonly string[] | null;
  listGone: boolean;
  listName: string | null;
  screenName: string | null;
  selected: string;
  pick: (symbol: string) => void;
  tools: ReactNode;
}

export function SpotScan(props: ScanResultsProps) {
  return <ScanResults {...props} universe={useSpotUniverse()} />;
}
export function PerpScan({ perps, ...props }: ScanResultsProps & { perps: readonly VenueMarket[] }) {
  return <ScanResults {...props} universe={usePerpUniverse(perps)} />;
}

interface PreviewProps {
  filters: ScreenFilters;
  universeList: readonly string[] | null;
}
export function SpotPreview(props: PreviewProps) {
  return <WouldMatch {...props} universe={useSpotUniverse()} />;
}
export function PerpPreview({ perps, ...props }: PreviewProps & { perps: readonly VenueMarket[] }) {
  return <WouldMatch {...props} universe={usePerpUniverse(perps)} />;
}
function WouldMatch({ universe, filters, universeList }: PreviewProps & { universe: Universe }) {
  const { t } = scannerCopy.useCopy();
  if (universe.marketsRead !== 'ready' || universe.pricesRead !== 'ready') return null;
  const { rows } = screen(universe.markets, universe.tickers, filters, universeList, universe.figures);
  return (
    <p className="pds-note" role="status" data-testid="perps-scan-preview">
      {t('Would match', { count: String(rows.length) })}
    </p>
  );
}

const ratioOf = (cell: Cell) => (cell.state === 'value' ? cell.ratio : null);
const CHARTS = 36;

/** The high and low columns, for every market at once so that they sort and export too. */
function useRanged(universe: Universe): Universe {
  const { tickers, source } = universe;
  const read = useVenueDays(source === 'venue' && tickers ? Object.keys(tickers) : [], CHARTS);
  const days = read.status === 'ready' ? read.data : null;
  return useMemo(() => (tickers && days ? { ...universe, tickers: withDayRanges(tickers, days) } : universe), [universe, tickers, days]);
}

function ScanResults({
  universe: read,
  kind,
  filters,
  setFilters,
  clear,
  table,
  onTable,
  keyAt,
  columns,
  tf,
  view,
  universeList,
  listGone,
  listName,
  screenName,
  selected,
  pick,
  tools,
}: ScanResultsProps & { universe: Universe }) {
  const universe = useRanged(read);
  const { t } = scannerCopy.useCopy();
  const s = screenerCopy.useCopy().t;
  const words = useTableViewWords();
  const said = useFilterWords(filters, listName);
  const desktop = useAppProduct() === 'desktop';
  const [charted, setCharted] = useState(CHARTS);
  const priced = ({ market }: Row, price: string | null) => fmtPrice(price, desktop ? priceStepOf(market, price) : market.tickSize);
  const found = useMemo(
    () => screen(universe.markets, universe.tickers, filters, listGone ? [] : universeList, universe.figures),
    [universe, filters, listGone, universeList],
  );
  const all = useMemo(
    () => new Map(scannedRows(universe.markets, universe.tickers, universe.figures).map((row) => [row.market.symbol, row])),
    [universe],
  );
  const changeOf = useTimeframeChanges(
    found.rows.map((row) => row.market.symbol),
    tf,
    universe.tickers,
    universe.source,
  );
  const sortable: SortableColumn<Row>[] = [
    { id: 'market', sortType: 'text', value: (row) => row.market.symbol },
    { id: 'price', sortType: 'decimal', value: (row) => row.ticker?.last ?? null },
    { id: 'change', sortType: 'decimal', value: (row) => ratioOf(changeOf(row.market.symbol)) },
    { id: 'volume', sortType: 'decimal', value: (row) => volumeOf(row, kind) },
    { id: 'high', sortType: 'decimal', value: (row) => row.ticker?.high24h ?? null },
    { id: 'low', sortType: 'decimal', value: (row) => row.ticker?.low24h ?? null },
    { id: 'funding', sortType: 'decimal', value: (row) => row.funding ?? null },
    { id: 'openInterest', sortType: 'decimal', value: (row) => row.openInterest ?? null },
  ];
  const matching = sortRowsBy(found.rows, sortable, table.sorts);
  const live = matching.map((row) => row.market.symbol);
  const steady = useSteadyOrder(live, all, JSON.stringify([filters, table.sorts, tf, universeList]));
  const matches = new Set(live);
  const drawn = steady.order.flatMap((symbol) => all.get(symbol) ?? []);
  const left = drawn.length - matches.size;
  const chartedRows = desktop ? drawn.slice(0, charted) : drawn;
  const chartSymbols = view === 'chart' ? chartedRows.map((row) => row.market.symbol) : [];
  const fromVenue = kind === 'perpetual' || universe.source === 'venue';
  const sparks = useSparklines(fromVenue ? [] : chartSymbols);
  const days = useVenueDays(fromVenue ? chartSymbols : []);
  const offered = columnsFor(kind).filter((column) => desktop || column !== 'openInterest');
  const shown = shownInOrder(offered, columns, table.order);
  const has = (column: ScreenColumn) => shown.includes(column);
  const unknown = kind === 'spot' ? s('noHistory') : fmtAmount(null);

  const rows: ScanRow[] = drawn.map((row) => {
    const { market, ticker } = row;
    const volume = volumeOf(row, kind);
    return {
      id: market.symbol,
      symbol: desktop ? market.symbol : market.base,
      ...(kind === 'spot' && !desktop ? { name: market.symbol } : {}),
      price: ticker?.last ? priced(row, ticker.last) : null,
      change: ticker?.changePct24h ? fmtPct(ticker.changePct24h) : null,
      volume: volume === null ? null : fmtAmount(volume, { compact: kind === 'perpetual' }),
      row,
      cell: changeOf(market.symbol),
    };
  });

  const closedAt = (row: Row) => (isCandleTimeframe(tf) ? null : row.ticker?.sinceClose?.at);
  const changeLabel = kind === 'spot' ? s('col_change', { tf: s(`tfShort_${tf}`) }) : t('Change');
  const changeText = (cell: Cell) =>
    cell.state === 'value'
      ? fmtPct(cell.ratio)
      : cell.state === 'loading'
        ? s('loadingCell')
        : cell.state === 'not-served'
          ? s('notServed')
          : unknown;
  const figure = (value: string | null | undefined, text: (value: string) => string) =>
    value == null ? unknown : <span className="lt-num">{text(value)}</span>;
  const volumeLabel = kind === 'spot' ? s('col_volume') : t('Volume');
  const figures: Partial<Record<ScreenColumn, { label: string; cell: (r: ScanRow) => ReactNode; state?: (r: ScanRow) => string }>> = {
    change: {
      label: changeLabel,
      cell: (r) =>
        r.cell.state === 'value' ? (
          <>
            <LiveMark symbol={r.id} read={r.row.ticker?.last ?? null}>
              {(price) => <Pct value={changeText(changeOf(r.id, price))} />}
            </LiveMark>
            <SinceClose at={closedAt(r.row)} />
          </>
        ) : (
          <>
            <span className="lt-num">{changeText(r.cell)}</span>
            <SinceClose at={closedAt(r.row)} />
          </>
        ),
      state: (r) => r.cell.state,
    },
    ...(desktop
      ? {
          volume: {
            label: volumeLabel,
            cell: (r: ScanRow) => (r.volume == null ? unknown : <span className="lt-num">{r.volume}</span>),
          },
        }
      : {}),
    high: { label: s('col_high'), cell: (r) => figure(r.row.ticker?.high24h, (v) => priced(r.row, v)) },
    low: { label: s('col_low'), cell: (r) => figure(r.row.ticker?.low24h, (v) => priced(r.row, v)) },
    funding: { label: t('Funding'), cell: (r) => figure(r.row.funding, (v) => fmtPct(v, { places: 4 })) },
    openInterest: { label: t('Open interest'), cell: (r) => figure(r.row.openInterest, (v) => fmtAmount(v, { compact: true })) },
  };
  const extra = offered.flatMap((column): Column<ScanRow>[] => {
    const drawnAs = figures[column];
    if (!drawnAs || !(desktop || has(column))) return [];
    return [
      {
        key: KEY_OF_COLUMN[column],
        label: drawnAs.label,
        align: 'end',
        sortType: 'decimal',
        cell: drawnAs.cell,
        cellMarks: (r) => ({ 'data-column': column, ...(drawnAs.state ? { 'data-state': drawnAs.state(r) } : {}) }),
      },
    ];
  });
  const priceLabel = kind === 'spot' ? s('col_last') : t('Mark');
  const livePrice: Column<ScanRow> = {
    key: 'price',
    label: priceLabel,
    align: 'end',
    sortType: 'decimal',
    cell: (r) => (
      <LiveMark symbol={r.id} read={r.row.ticker?.last ?? null}>
        {(price) => <Price value={price === null ? null : priced(r.row, price)} />}
      </LiveMark>
    ),
  };
  const hide = offered.filter((column) => !columns.includes(column)).map((column) => KEY_OF_COLUMN[column]);
  const control: TableViewControl = {
    value: {
      sort: table.sorts.map(encodeSort),
      ...(table.order ? { order: table.order } : {}),
      ...(hide.length > 0 ? { hide } : {}),
      ...(table.w ? { w: table.w } : {}),
    },
    sorts: table.sorts,
    filters: {},
    total: rows.length,
    words,
    ...(keyAt === undefined ? {} : { keyAt }),
    onChange: onTable,
  };

  const loading = universe.marketsRead === 'loading' || universe.pricesRead === 'loading';
  const parts = partsSet(filters);
  const removedBy = found.removedBy;
  const blocked = universe.pricesRead === 'failed' && found.noFigure > 0;
  const retryKey = universe.retry ? (
    <Button tone="quiet" size="sm" onClick={universe.retry}>
      {t('Try again')}
    </Button>
  ) : null;
  const clearKey = (
    <Button tone="quiet" size="sm" onClick={clear}>
      {t('Clear filters')}
    </Button>
  );
  const reason = blocked
    ? s('pricesFailed')
    : listGone
      ? s('listGone')
      : removedBy === null || removedBy === 'universe'
        ? s('removedByList')
        : s('removedBy', { filter: said(removedBy) });
  const empty =
    universe.marketsRead === 'failed' ? (
      <div className="scan-none">
        <p className="pds-note" role="alert">
          {s('marketsFailedTitle')}. {s('marketsFailedBody')}
        </p>
        {desktop ? retryKey : null}
      </div>
    ) : universe.marketsRead === 'empty' ? (
      <p className="pds-note">{s('noMarketsBody')}</p>
    ) : (
      <div className="scan-none">
        <p className="pds-note">
          {s('emptyTitle')}. {reason}
          {found.noFigure > 0 && !blocked && desktop ? ` ${t('No figure', { count: String(found.noFigure) })}.` : null}
        </p>
        {desktop && removedBy !== null && parts.includes(removedBy) ? (
          <Button tone="secondary" size="sm" onClick={() => setFilters(withoutPart(filters, removedBy))}>
            {removedBy === 'universe' ? t('Every market') : t('Remove named', { filter: said(removedBy) })}
          </Button>
        ) : null}
      </div>
    );

  const onExport = () => {
    const csv = resultsCsv(matching, shown, tf, (row) => ratioOf(changeOf(row.market.symbol)), kind);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = resultsFileName(screenName);
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };
  const exportKey = (
    <Button tone="quiet" size="sm" onClick={onExport} disabled={loading || matching.length === 0}>
      {s('exportCsv')}
    </Button>
  );

  const sparkData = sparks.status === 'ready' ? sparks.data : {};
  const dayData = days.status === 'ready' ? days.data : {};
  const chartsLoading = sparks.status === 'loading' || days.status === 'loading';
  const charts = (
    <>
      <ul className="pds-charts" aria-label={s('charts')}>
        {chartedRows.map((row) => {
          const symbol = row.market.symbol;
          const points = sparkData[symbol] ?? dayData[symbol]?.closes ?? [];
          const cell = changeOf(symbol);
          return (
            <li key={symbol} data-symbol={symbol} data-selected={symbol === selected || undefined}>
              <h3>
                <Button
                  tone="bare"
                  className="pds-chart-pick"
                  aria-label={t('Open market', { symbol: deskName(symbol) })}
                  onClick={() => pick(symbol)}
                >
                  {deskName(symbol)}
                </Button>
              </h3>
              {points.length > 1 ? (
                <div data-chart="drawn">
                  <Sparkline values={points} label={s('chartLabel', { symbol: deskName(symbol) })} />
                </div>
              ) : (
                <p className="pds-note" data-chart={chartsLoading ? 'loading' : 'no-history'}>
                  {chartsLoading && desktop ? s('loadingCell') : s('chartNone')}
                </p>
              )}
              <p className="pds-note">
                <LiveMark symbol={symbol} read={row.ticker?.last ?? null}>
                  {(price) => (
                    <>
                      <span className="lt-num">{priced(row, price)}</span> ·{' '}
                      <span className="lt-num">{changeText(cell.state === 'value' ? changeOf(symbol, price) : cell)}</span>{' '}
                      <SinceClose at={closedAt(row)} />
                    </>
                  )}
                </LiveMark>
              </p>
            </li>
          );
        })}
      </ul>
      {drawn.length > chartedRows.length ? (
        <Button tone="quiet" size="sm" onClick={() => setCharted(charted + CHARTS)}>
          {t('More charts', { count: String(Math.min(CHARTS, drawn.length - chartedRows.length)) })}
        </Button>
      ) : null}
    </>
  );

  const count = (
    <p className="pds-note" data-testid="screener-count" aria-live="polite">
      {loading ? s('loadingCell') : s('count', { count: String(matching.length) })}
    </p>
  );
  const applied =
    parts.length === 0 ? null : desktop ? (
      <div className="scan-on" role="group" aria-label={t('Filters on')} data-testid="perps-scan-applied">
        <ul className="lt-table-chips">
          {parts.map((part) => (
            <li key={part}>
              <Button
                tone="bare"
                aria-label={t('Remove filter', { filter: said(part) })}
                onClick={() => setFilters(withoutPart(filters, part))}
              >
                {said(part)}
                <span className="lt-table-chip-x" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
        {clearKey}
      </div>
    ) : (
      <p className="pds-note" data-testid="perps-scan-applied">
        {parts.map(said).join(' · ')} {clearKey}
      </p>
    );

  return (
    <>
      {desktop ? (
        <>
          {applied}
          <div className="pds-summary">
            {count}
            {loading ? null : (
              <p className="pds-note scan-facts">
                {steady.waiting ? (
                  <span data-testid="perps-scan-held">
                    {t('Order held')}
                    {left > 0 ? `, ${t('Left the scan', { count: String(left) })}` : null}
                  </span>
                ) : null}
                <FiguresAge universe={universe} />
                <span>{t('Scanned', { count: String(universe.markets.length) })}</span>
                {found.noFigure > 0 ? <span>{t('No figure', { count: String(found.noFigure) })}</span> : null}
              </p>
            )}
            <div className="scan-tools">
              {tools}
              {exportKey}
            </div>
          </div>
        </>
      ) : (
        <>
          {tools}
          <div className="pds-summary">
            {count}
            {loading ? null : <FiguresClock at={universe.volumesAt} />}
            {exportKey}
          </div>
          {applied}
        </>
      )}
      {universe.pricesRead === 'failed' ? (
        <p className="pds-note" role="alert">
          {t('Prices failed')} {desktop ? retryKey : null}
        </p>
      ) : null}
      <div className="pds-table" {...(desktop ? steady.rowsArea : {})}>
        {view === 'chart' && !loading && drawn.length > 0 ? (
          charts
        ) : (
          <MarketTable<ScanRow>
            labels={{
              caption: s('results'),
              market: s('col_symbol'),
              ...(!desktop && has('last') ? { price: priceLabel } : {}),
              ...(!desktop && has('volume') ? { volume: volumeLabel } : {}),
            }}
            rows={loading ? [] : rows}
            loadingRows={loading ? 8 : undefined}
            lead={desktop ? [livePrice] : undefined}
            columns={extra}
            view={desktop ? control : undefined}
            selected={selected}
            onSelect={pick}
            pickLabel={(r) => t('Open market', { symbol: deskName(r.id) })}
            rowMarks={(r) => ({
              'data-symbol': r.id,
              'data-left': matches.has(r.id) ? undefined : '',
              'data-since': closedAt(r.row) ? '' : undefined,
            })}
            empty={empty}
            dense
            scroll
            mode="pro"
          />
        )}
        <p className="pds-note"></p>
      </div>
    </>
  );
}

const TICK_MS = 1_000;

function FiguresAge({ universe }: { universe: Universe }) {
  const { t } = scannerCopy.useCopy();
  const { volumesAt } = universe;
  const now = useNow(universe.pricesAt === null ? null : TICK_MS);
  const pricesAt = universe.streams ? Math.max(universe.pricesAt ?? 0, marksHeardAt() ?? 0) || null : universe.pricesAt;
  if (pricesAt === null) return null;
  const old = (at: number) => {
    const age = ageOf(at, now);
    return t(`Age ${age.key}`, { count: age.count });
  };
  const apart = volumesAt !== null && Math.abs(pricesAt - volumesAt) >= TICK_MS;
  return (
    <time dateTime={new Date(pricesAt).toISOString()} data-testid="perps-scan-as-of">
      {apart
        ? `${t('Prices age', { age: old(pricesAt) })}, ${t('Volume age', { age: old(volumesAt) })}`
        : t('Figures age', { age: old(pricesAt) })}
    </time>
  );
}

function FiguresClock({ at }: { at: number | null }) {
  const { t } = scannerCopy.useCopy();
  const { timeZone } = usePreferences();
  if (at === null) return null;
  return (
    <p className="pds-note" data-testid="perps-scan-as-of">
      <time dateTime={new Date(at).toISOString()}>{t('Figures as of', { time: clockTime(at, timeZone, { seconds: true }) })}</time>
    </p>
  );
}
