import { useSummit } from '../summit/summit-context';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { z } from 'zod';
import { savedScreenSchema } from '@intafaced/contracts/watchlists-preferences';
import {
  Button,
  ButtonLink,
  Checkbox,
  MarketTable,
  Pct,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Segmented,
  Select,
  type MarketRow,
} from '@intafaced/ui/lit';
import { Sparkline } from '@intafaced/ui/lit/templates';
import {
  fmtAmount,
  fmtPct,
  fmtPrice,
  useSparklines,
  useVenueDays,
  useVenueTickers,
  venuePrices,
  type MarketRow as ListedMarket,
  type TickerRow,
} from '../../../../data';
import { navigate } from '../../../../app/location';
import { useSession } from '../../../session';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { BoundFields, useFilterDraft } from '../../screener/BoundFields';
import { SavedScreens, useScreenSaves } from '../../screener/SavedScreens';
import {
  BLANK_FILTERS,
  BOUNDS,
  SCREEN_STARTS,
  SCREEN_TIMEFRAMES,
  columnsFor,
  draftOf,
  kindOf,
  listSymbols,
  orderRows,
  orderedColumns,
  resultsCsv,
  resultsFileName,
  screen,
  startOf,
  volumeOf,
  type Row,
  type ScreenColumn,
  type ScreenFilters,
  type ScreenKind,
  type ScreenSort,
  type ScreenStart,
  type ScreenTimeframe,
} from '../../screener/model';
import { useScreenMarkets, useTimeframeChanges, type Cell } from '../../screener/reads';
import { screenerCopy } from '../../screener/screener-copy';
import { useWatchlists } from '../../../watchlists';
import { pairOf } from '../desk/market';
import { DeskIcon } from './desk-icons';
import { hourlyFunding } from './markets-logic';
import { scannerCopy } from './scanner-copy';
import './redesign-panels.css';
import './scanner.css';

const EVERY_PERPETUAL: ScreenFilters = { ...BLANK_FILTERS, kind: 'perpetual' };
const COLUMNS: ScreenColumn[] = ['last', 'change', 'volume', 'funding'];
const STARTS: readonly ScreenStart[] = ['gainers', 'losers', 'volume', 'funding'];
const VIEWS = ['table', 'chart'] as const;
type ScanView = (typeof VIEWS)[number];

const listed = (m: VenueMarket): ListedMarket => ({
  symbol: m.symbol,
  base: m.baseAsset,
  quote: m.quoteAsset,
  orderable: true,
  tickSize: m.tickSize,
  lotSize: m.lotSize,
  minAmount: null,
  listedAt: null,
});

const UNPRICED: Omit<TickerRow, 'symbol'> = {
  last: null,
  bid: null,
  ask: null,
  open24h: null,
  high24h: null,
  low24h: null,
  change24h: null,
  changePct24h: null,
  baseVolume24h: null,
  quoteVolume24h: null,
  windowStart: null,
  source: 'server',
};
const priced = (perps: readonly VenueMarket[], read: Readonly<Record<string, TickerRow>>): Record<string, TickerRow> =>
  Object.fromEntries(
    perps.map((m) => {
      const ticker = read[m.symbol] ?? { symbol: m.symbol, ...UNPRICED };
      return [m.symbol, m.mark.known ? { ...ticker, last: m.mark.value } : ticker];
    }),
  );

const scanKeptSchema = savedScreenSchema
  .pick({ filters: true })
  .extend({
    sort: savedScreenSchema.shape.sort.unwrap().nullable(),
    screen: z.string().nullable(),
    columns: savedScreenSchema.shape.columns.optional(),
    changeTimeframe: savedScreenSchema.shape.changeTimeframe.optional(),
    view: z.enum(VIEWS).optional(),
  })
  .strict();
export type ScanKept = z.infer<typeof scanKeptSchema>;
const keptScan = (value: unknown): ScanKept | null => {
  const read = scanKeptSchema.safeParse(value);
  return read.success ? read.data : null;
};

interface Universe {
  markets: readonly ListedMarket[];
  tickers: Readonly<Record<string, TickerRow>> | undefined;
  funding: Readonly<Record<string, string | null>> | undefined;
  marketsRead: 'loading' | 'ready' | 'empty' | 'failed';
  pricesRead: 'loading' | 'ready' | 'failed';
  source: 'own' | 'venue';
}

function usePerpUniverse(perps: readonly VenueMarket[]): Universe {
  const read = useVenueTickers();
  return useMemo(() => {
    const tickers = venuePrices(read);
    return {
      markets: perps.map(listed),
      tickers: priced(perps, tickers.status === 'ready' ? tickers.data : {}),
      funding: Object.fromEntries(perps.map((m) => [m.symbol, hourlyFunding(m)])),
      marketsRead: perps.length === 0 ? 'empty' : 'ready',
      pricesRead: tickers.status === 'loading' ? 'loading' : tickers.status === 'ready' ? 'ready' : 'failed',
      source: 'venue',
    };
  }, [read, perps]);
}

function useSpotUniverse(): Universe {
  const { markets, tickers, source } = useScreenMarkets('spot');
  return useMemo(
    (): Universe => ({
      markets: markets.status === 'ready' ? markets.data : [],
      tickers: tickers.status === 'ready' ? tickers.data : undefined,
      funding: undefined,
      marketsRead:
        markets.status === 'ready' ? 'ready' : markets.status === 'empty' ? 'empty' : markets.status === 'loading' ? 'loading' : 'failed',
      pricesRead: tickers.status === 'loading' ? 'loading' : tickers.status === 'ready' || tickers.status === 'empty' ? 'ready' : 'failed',
      source,
    }),
    [markets, tickers, source],
  );
}

function SpotScan(props: Omit<ScanResultsProps, 'universe'>) {
  return <ScanResults {...props} universe={useSpotUniverse()} />;
}
function PerpScan({ perps, ...props }: Omit<ScanResultsProps, 'universe'> & { perps: readonly VenueMarket[] }) {
  return <ScanResults {...props} universe={usePerpUniverse(perps)} />;
}

interface ScanRow extends MarketRow {
  row: Row;
  cell: Cell;
}

interface ScanResultsProps {
  universe: Universe;
  kind: ScreenKind;
  filters: ScreenFilters;
  sort: ScreenSort | undefined;
  columns: readonly ScreenColumn[];
  tf: ScreenTimeframe;
  view: ScanView;
  universeList: readonly string[] | null;
  listGone: boolean;
  screenName: string | null;
  selected: string;
  pick: (symbol: string) => void;
  applied: ReactNode;
  status: VenueUp;
}

const ratioOf = (cell: Cell) => (cell.state === 'value' ? cell.ratio : null);

function ScanResults({
  universe,
  kind,
  filters,
  sort,
  columns,
  tf,
  view,
  universeList,
  listGone,
  screenName,
  selected,
  pick,
  applied,
}: ScanResultsProps) {
  const { t } = scannerCopy.useCopy();
  const s = screenerCopy.useCopy().t;
  const screened = useMemo(() => {
    const { rows, removedBy } = screen(universe.markets, universe.tickers, filters, listGone ? [] : universeList, universe.funding);
    return { rows: orderRows(rows, sort, kind), removedBy };
  }, [universe, filters, listGone, universeList, sort, kind]);
  const symbols = screened.rows.map((row) => row.market.symbol);
  const changeOf = useTimeframeChanges(symbols, tf, universe.tickers, universe.source);
  const fromVenue = kind === 'perpetual' || universe.source === 'venue';
  const sparks = useSparklines(view === 'chart' && !fromVenue ? symbols : []);
  const days = useVenueDays(view === 'chart' && fromVenue ? symbols : []);
  const shown = columnsFor(kind).filter((column) => columns.includes(column));
  const has = (column: ScreenColumn) => shown.includes(column);
  const unknown = kind === 'spot' ? s('noHistory') : '—';

  const rows: ScanRow[] = screened.rows.map((row) => {
    const { market, ticker } = row;
    const volume = volumeOf(row, kind);
    return {
      id: market.symbol,
      symbol: market.base,
      ...(kind === 'spot' ? { name: market.symbol } : {}),
      price: ticker?.last ? fmtPrice(ticker.last, market.tickSize) : null,
      change: ticker?.changePct24h ? fmtPct(ticker.changePct24h) : null,
      ...(has('volume') ? { volume: volume === null ? null : fmtAmount(volume, { compact: kind === 'perpetual' }) } : {}),
      row,
      cell: changeOf(market.symbol),
    };
  });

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
  const extra = [
    ...(has('change')
      ? [
          {
            key: 'change',
            label: changeLabel,
            align: 'end' as const,
            cell: (r: ScanRow) =>
              r.cell.state === 'value' ? <Pct value={fmtPct(r.cell.ratio)} /> : <span className="lt-num">{changeText(r.cell)}</span>,
            cellMarks: (r: ScanRow) => ({ 'data-column': 'change', 'data-state': r.cell.state }),
          },
        ]
      : []),
    ...(['high', 'low'] as const).filter(has).map((column) => ({
      key: column,
      label: s(`col_${column}`),
      align: 'end' as const,
      cell: (r: ScanRow) =>
        figure(column === 'high' ? r.row.ticker?.high24h : r.row.ticker?.low24h, (v) => fmtPrice(v, r.row.market.tickSize)),
      cellMarks: () => ({ 'data-column': column }),
    })),
    ...(has('funding')
      ? [
          {
            key: 'funding',
            label: t('Funding'),
            align: 'end' as const,
            cell: (r: ScanRow) => figure(r.row.funding, (v) => fmtPct(v, { places: 4 })),
            cellMarks: () => ({ 'data-column': 'funding' }),
          },
        ]
      : []),
  ];

  const loading = universe.marketsRead === 'loading' || universe.pricesRead === 'loading';
  const empty =
    universe.marketsRead === 'failed' ? (
      <p className="pds-note" role="alert">
        {s('marketsFailedTitle')}. {s('marketsFailedBody')}
      </p>
    ) : universe.marketsRead === 'empty' ? (
      <p className="pds-note">{s('noMarketsBody')}</p>
    ) : (
      <p className="pds-note">
        {s('emptyTitle')}.{' '}
        {listGone
          ? s('listGone')
          : screened.removedBy === null || screened.removedBy === 'universe'
            ? s('removedByList')
            : s('removedBy', {
                filter:
                  screened.removedBy === 'quote'
                    ? s('applied_quote', { value: filters.quote ?? '' })
                    : s(`applied_${screened.removedBy}`, { value: filters[screened.removedBy] ?? '' }),
              })}
      </p>
    );

  const onExport = () => {
    const csv = resultsCsv(screened.rows, orderedColumns(shown), tf, (row) => ratioOf(changeOf(row.market.symbol)), kind);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = resultsFileName(screenName);
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };

  const sparkData = sparks.status === 'ready' ? sparks.data : {};
  const dayData = days.status === 'ready' ? days.data : {};
  const chartsLoading = sparks.status === 'loading' || days.status === 'loading';
  const charts = (
    <ul className="pds-charts" aria-label={s('charts')}>
      {screened.rows.map((row) => {
        const symbol = row.market.symbol;
        const points = sparkData[symbol] ?? dayData[symbol]?.closes ?? [];
        const cell = changeOf(symbol);
        return (
          <li key={symbol} data-symbol={symbol} data-selected={symbol === selected || undefined}>
            <h3>
              <Button tone="bare" className="pds-chart-pick" aria-label={t('Open market', { symbol })} onClick={() => pick(symbol)}>
                {symbol}
              </Button>
            </h3>
            {points.length > 1 ? (
              <div data-chart="drawn">
                <Sparkline values={points} label={s('chartLabel', { symbol })} />
              </div>
            ) : (
              <p className="pds-note" data-chart={chartsLoading ? 'loading' : 'no-history'}>
                {s('chartNone')}
              </p>
            )}
            <p className="pds-note">
              <span className="lt-num">{fmtPrice(row.ticker?.last ?? null, row.market.tickSize)}</span> ·{' '}
              <span className="lt-num">{changeText(cell)}</span>
            </p>
          </li>
        );
      })}
    </ul>
  );

  return (
    <>
      <div className="pds-summary">
        <p className="pds-note" data-testid="screener-count" aria-live="polite">
          {loading ? s('loadingCell') : s('count', { count: String(screened.rows.length) })}
        </p>
        <Button tone="quiet" size="sm" onClick={onExport} disabled={loading || screened.rows.length === 0}>
          {s('exportCsv')}
        </Button>
      </div>
      {applied}
      {universe.pricesRead === 'failed' ? (
        <p className="pds-note" role="alert">
          {t('Prices failed')}
        </p>
      ) : null}
      <div className="pds-table">
        {view === 'chart' && !loading && screened.rows.length > 0 ? (
          charts
        ) : (
          <MarketTable<ScanRow>
            labels={{
              caption: s('results'),
              market: s('col_symbol'),
              ...(has('last') ? { price: kind === 'spot' ? s('col_last') : t('Mark') } : {}),
              ...(has('volume') ? { volume: kind === 'spot' ? s('col_volume') : t('Volume') } : {}),
            }}
            rows={loading ? [] : rows}
            loadingRows={loading ? 8 : undefined}
            columns={extra}
            selected={selected}
            onSelect={pick}
            pickLabel={(r) => t('Open market', { symbol: r.id })}
            rowMarks={(r) => ({ 'data-symbol': r.id })}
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

export function DeskScanner({
  status,
  perps,
  market,
  choose,
  keys,
  kept,
  keep,
}: {
  status: VenueUp;
  perps: readonly VenueMarket[];
  market: VenueMarket;
  choose: (symbol: string) => void;
  keys?: HTMLElement | null;
  kept?: unknown;
  keep?: (scan: ScanKept) => void;
}) {
  const { t } = scannerCopy.useCopy();
  const s = screenerCopy.useCopy().t;
  const { userId } = useSession();
  const lists = useWatchlists();
  const head = useRef<HTMLButtonElement>(null);
  const [held] = useState(() => keptScan(kept));
  const [filters, setFilters] = useState<ScreenFilters>(held?.filters ?? EVERY_PERPETUAL);
  const [sort, setSort] = useState<ScreenSort | undefined>(held?.sort ?? undefined);
  const [columns, setColumns] = useState<ScreenColumn[]>(orderedColumns(held?.columns ?? COLUMNS));
  const [pickedTf, setTf] = useState<ScreenTimeframe>(held?.changeTimeframe ?? '24h');
  const [view, setView] = useState<ScanView>(held?.view ?? 'table');
  const [filtering, setFiltering] = useState(false);
  const kind = kindOf(filters);
  const tf = kind === 'spot' ? pickedTf : '24h';
  const saves = useScreenSaves(
    () => ({
      filters,
      columns: columnsFor(kind).filter((column) => columns.includes(column)),
      changeTimeframe: tf,
      ...(sort ? { sort } : {}),
    }),
    {
      openId: held?.screen ?? null,
      opened: (screen) => keep?.({ filters, sort: sort ?? null, screen, columns, changeTimeframe: pickedTf, view }),
    },
  );
  type Scan = {
    filters: ScreenFilters;
    sort: ScreenSort | undefined;
    screen: string | null;
    columns: ScreenColumn[];
    tf: ScreenTimeframe;
    view: ScanView;
  };
  const scan = (next: Partial<Scan>) => {
    const shown: Scan = { filters, sort, screen: saves.openId, columns, tf: pickedTf, view, ...next };
    if ('filters' in next) setFilters(shown.filters);
    if ('sort' in next) setSort(shown.sort);
    if ('columns' in next) setColumns(shown.columns);
    if ('tf' in next) setTf(shown.tf);
    if ('view' in next) setView(shown.view);
    keep?.({
      filters: shown.filters,
      sort: shown.sort ?? null,
      screen: shown.screen,
      columns: shown.columns,
      changeTimeframe: shown.tf,
      view: shown.view,
    });
  };
  const { draft, setDraft, bad, submit } = useFilterDraft(filters, (next) => {
    scan({ filters: next });
    setFiltering(false);
  });

  const universeList = useMemo(
    () => (filters.universe === 'list' ? listSymbols(lists.value, filters.listId) : null),
    [filters.universe, filters.listId, lists.value],
  );
  const listGone = filters.universe === 'list' && universeList === null;
  const set = BOUNDS.flatMap((key) => (filters[key] === null ? [] : [s(`applied_${key}`, { value: filters[key] })]));
  const only = filters.quote === null ? set : [s('applied_quote', { value: filters.quote }), ...set];
  const list = lists.value.find((item) => item.id === filters.listId);
  const over = filters.universe === 'list' ? [list ? s('appliedOverList', { name: list.name }) : s('listGone'), ...only] : only;
  const narrowed = kind === 'spot' ? [s('kind_spot'), ...over] : over;
  const open = (id: string) => {
    const saved = saves.open(id);
    if (!saved) return scan({ screen: null });
    setDraft(draftOf(saved.filters));
    scan({
      filters: saved.filters,
      sort: saved.sort,
      screen: saved.id,
      columns: orderedColumns(saved.columns),
      tf: saved.changeTimeframe,
    });
  };
  const clear = () => {
    scan({ filters: EVERY_PERPETUAL });
    setDraft(draftOf(EVERY_PERPETUAL));
  };
  const summit = useSummit();
  const start = startOf(sort);
  const idle = sort === undefined && narrowed.length === 0;
  const pick = (symbol: string) => (kind === 'spot' ? navigate(`/trade/spot/${encodeURIComponent(pairOf(symbol))}`) : choose(symbol));
  const quotes = useMemo(() => [...new Set(perps.map((m) => m.quoteAsset))].sort(), [perps]);
  const offered = columnsFor(kind);
  const chips = (
    <div className="scan-chips" role="group" aria-label={t('Scan for')}>
      {STARTS.filter((one) => kind === 'perpetual' || one !== 'funding').map((one) => (
        <Button
          key={one}
          tone="bare"
          className="scan-chip"
          aria-pressed={start === one}
          onClick={() => scan({ sort: start === one ? undefined : SCREEN_STARTS[one] })}
        >
          {t(`Top ${one}`)}
        </Button>
      ))}
      <Button
        tone="bare"
        className="scan-chip scan-add"
        aria-haspopup="dialog"
        onClick={() => setFiltering(true)}
        data-testid="perps-scan-filter"
      >
        {t('Add filter')}
      </Button>
    </div>
  );
  const tools = (
    <div className="pds-tools">
      <Popover>
        <PopoverTrigger render={<Button tone="quiet" size="sm" />} data-testid="perps-scan-columns">
          {s('columns')}
        </PopoverTrigger>
        <PopoverContent align="start" sideOffset={2} className="pds-form" aria-label={s('columns')}>
          <div>
            <div className="lt-stack" role="group" aria-label={s('columns')}>
              {offered.map((column) => (
                <Checkbox
                  key={column}
                  checked={columns.includes(column)}
                  onCheckedChange={(on) =>
                    scan({ columns: on ? orderedColumns([...columns, column]) : columns.filter((item) => item !== column) })
                  }
                >
                  {column === 'change'
                    ? kind === 'spot'
                      ? s('col_change', { tf: s(`tfShort_${tf}`) })
                      : s('col_change', { tf: s('tfShort_24h') })
                    : column === 'last' && kind === 'perpetual'
                      ? t('Mark')
                      : s(column === 'volume' && kind === 'perpetual' ? 'col_volume_perpetual' : `col_${column}`)}
                </Checkbox>
              ))}
            </div>
            <Select
              label={s('timeframe')}
              value={tf}
              onChange={(value) => scan({ tf: value as ScreenTimeframe })}
              options={(kind === 'spot' ? SCREEN_TIMEFRAMES : (['24h'] as const)).map((item) => ({ value: item, label: s(`tf_${item}`) }))}
            />
            {kind === 'spot' ? <p className="pds-note">{s('timeframeNote')}</p> : null}
          </div>
        </PopoverContent>
      </Popover>
      <Segmented<ScanView>
        label={s('view')}
        value={view}
        onChange={(next) => scan({ view: next })}
        options={[
          { value: 'table', label: s('viewTable'), name: s('viewTable') },
          { value: 'chart', label: s('viewChart'), name: s('viewChart') },
        ]}
      />
    </div>
  );
  const applied =
    narrowed.length > 0 ? (
      <p className="pds-note" data-testid="perps-scan-applied">
        {narrowed.join(' · ')}{' '}
        <Button tone="quiet" size="sm" onClick={clear}>
          {t('Clear filters')}
        </Button>
      </p>
    ) : null;
  const here = typeof location === 'undefined' ? '/trade/perps' : location.pathname + location.search;
  const results: Omit<ScanResultsProps, 'universe'> = {
    kind,
    filters,
    sort,
    columns,
    tf,
    view,
    universeList,
    listGone,
    screenName: saves.openScreen?.name ?? null,
    selected: market.symbol,
    pick,
    applied,
    status,
  };

  return (
    <div className="rd pd-own pds" data-testid="perps-scan" data-kind={kind}>
      <Popover open={filtering} onOpenChange={setFiltering}>
        {keys
          ? createPortal(
              <PopoverTrigger render={<Button tone="bare" className="chrome-btn" />} aria-label={t('Filter menu')} title={t('Filter menu')}>
                <DeskIcon name="filter" />
              </PopoverTrigger>,
              keys,
            )
          : null}
        <PopoverContent anchor={head} align="start" sideOffset={2} className="pds-form" aria-label={s('filters')}>
          <form aria-label={s('filters')} onSubmit={submit}>
            <Select
              label={s('kind')}
              value={draft.kind}
              onChange={(value) => setDraft({ ...draft, kind: value as ScreenKind, quote: '' })}
              options={[
                { value: 'perpetual', label: s('kind_perpetual') },
                { value: 'spot', label: s('kind_spot') },
              ]}
            />
            {userId === null ? null : (
              <Select
                label={s('over')}
                value={draft.over}
                onChange={(value) => setDraft({ ...draft, over: value })}
                options={[
                  { value: 'all', label: s('overAll') },
                  ...lists.value.map((item) => ({ value: `list:${item.id}`, label: s('overList', { name: item.name }) })),
                ]}
              />
            )}
            <QuoteField kind={draft.kind} value={draft.quote} quotes={quotes} onChange={(quote) => setDraft({ ...draft, quote })} />
            <BoundFields draft={draft} setDraft={setDraft} />
            {bad ? <p role="alert">{bad}</p> : null}
            <Button type="submit" tone="primary">
              {s('apply')}
            </Button>
          </form>
        </PopoverContent>
      </Popover>
      <Popover>
        <PopoverTrigger ref={head} render={<Button tone="bare" className="scan-title" />} title={s('saved')} data-testid="perps-scan-saved">
          <span>{saves.openScreen?.name ?? (summit && start ? t(`Top ${start}`) : t('Untitled scan'))}</span>
          <span className="scan-sort" aria-hidden="true">
            <DeskIcon name="upDown" />
          </span>
        </PopoverTrigger>
        <PopoverContent align="start" sideOffset={2} className="pds-form" aria-label={s('saved')}>
          {userId === null ? (
            <p>
              {s('signInToSave')}{' '}
              <ButtonLink size="sm" tone="quiet" href={`/login?redirect=${encodeURIComponent(here)}`}>
                {t('Sign in')}
              </ButtonLink>
            </p>
          ) : (
            <SavedScreens saves={saves} open={open} />
          )}
        </PopoverContent>
      </Popover>
      {idle ? (
        <div className="scan-empty">
          <span className="empty-icon">
            <DeskIcon name="clipboard" />
          </span>
          <p>{t('No scan')}</p>
          {chips}
        </div>
      ) : (
        <>
          {chips}
          {tools}
          {kind === 'spot' ? <SpotScan {...results} /> : <PerpScan {...results} perps={perps} />}
        </>
      )}
    </div>
  );
}

function QuoteField({
  kind,
  value,
  quotes,
  onChange,
}: {
  kind: ScreenKind;
  value: string;
  quotes: readonly string[];
  onChange: (quote: string) => void;
}) {
  return kind === 'spot' ? (
    <SpotQuotes value={value} onChange={onChange} />
  ) : (
    <QuoteSelect value={value} quotes={quotes} onChange={onChange} />
  );
}
function SpotQuotes({ value, onChange }: { value: string; onChange: (quote: string) => void }) {
  const { markets } = useScreenMarkets('spot');
  const quotes = useMemo(() => (markets.status === 'ready' ? [...new Set(markets.data.map((m) => m.quote))].sort() : []), [markets]);
  return <QuoteSelect value={value} quotes={quotes} onChange={onChange} />;
}
function QuoteSelect({ value, quotes, onChange }: { value: string; quotes: readonly string[]; onChange: (quote: string) => void }) {
  const s = screenerCopy.useCopy().t;
  return (
    <Select
      label={s('quote')}
      value={value}
      onChange={onChange}
      options={[{ value: '', label: s('anyQuote') }, ...quotes.map((quote) => ({ value: quote, label: quote }))]}
    />
  );
}
