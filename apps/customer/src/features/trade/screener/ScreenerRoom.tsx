// volt-room: /trade/screener
import { TradeSubNav } from '../../../screens/trade/TradeSubNav';
import { useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import { ohlcvSchema } from '@intafaced/exchange-contract/schemas';
import { RecordListTemplate, Sparkline, type RoomState } from '@intafaced/ui/lit/templates';
import { Button, Checkbox, Select } from '@intafaced/ui/lit';
import {
  fmtAmount,
  fmtPct,
  fmtPrice,
  openSpot,
  pickSource,
  useMarkets,
  useSparklines,
  useTickers,
  useVenueDays,
  useVenueMarketStates,
  useVenueTickers,
  type TickerRow,
} from '../../../data';
import { useSession } from '../../session';
import { chartHrefFor, useWatchlists } from '../../watchlists';
import {
  BLANK_FILTERS,
  BOUNDS,
  DEFAULT_COLUMNS,
  SCREEN_STARTS,
  SCREEN_TIMEFRAMES,
  columnsFor,
  draftOf,
  isCandleTimeframe,
  kindOf,
  listSymbols,
  orderRows,
  orderedColumns,
  resultsCsv,
  resultsFileName,
  screen,
  startOf,
  timeframeChange,
  volumeOf,
  type CandleRow,
  type FilterStep,
  type Row,
  type ScreenColumn,
  type ScreenFilters,
  type ScreenKind,
  type ScreenSort,
  type ScreenStart,
  type ScreenTimeframe,
} from './model';
import { BoundFields, useFilterDraft } from './BoundFields';
import { SavedScreens, useScreenSaves } from './SavedScreens';
import { screenerCopy } from './screener-copy';

/**
 * The screener, /trade/screener (C-alerts-scan-07; J-charts-desk-12), on the record-list template. It screens the listed spot
 * markets, or the venue's perpetuals, and their tickers in the client: quote, 24 h change, 24 h volume and a last price range, over every market or one
 * of the person's watchlists. Columns and the change column's timeframe are the person's pick; a 1 h, 4 h or 1 d change is
 * read from the candle route. A screen is kept on the account (`trade.screens`) under the owner's cap; a blank cap refuses
 * the save. A view only: nothing here places an order or changes a market.
 */

type Cell = { state: 'value'; ratio: string } | { state: 'no-history' } | { state: 'not-served' } | { state: 'loading' };
const candlesSchema = z.array(ohlcvSchema);
/** How often a 1 h, 4 h or 1 d change is read again. */
const CANDLE_REFRESH_MS = 60_000;

/** The change over a candle timeframe for each symbol, read again every minute. 24 h needs no read: the ticker has it. */
function useTimeframeChanges(symbols: readonly string[], tf: ScreenTimeframe, tickers: Readonly<Record<string, TickerRow>> | undefined) {
  const { api } = useSession();
  const key = symbols.join(',');
  /** Reads by `<timeframe>:<symbol>`, so a refresh keeps the last read on screen until the next one lands. */
  const [candles, setCandles] = useState<Record<string, readonly CandleRow[] | 'not-served'>>({});
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!isCandleTimeframe(tf) || key === '') return;
    const controller = new AbortController();
    void Promise.all(
      key.split(',').map(async (symbol) => {
        const result = await api.rest(`/ohlcv/${encodeURIComponent(symbol)}`, candlesSchema, {
          query: { timeframe: tf, limit: 2 },
          signal: controller.signal,
        });
        return [`${tf}:${symbol}`, result.ok ? (result.data satisfies readonly CandleRow[]) : ('not-served' as const)] as const;
      }),
    ).then((pairs) => {
      if (!controller.signal.aborted) setCandles((before) => ({ ...before, ...Object.fromEntries(pairs) }));
    });
    const timer = setTimeout(() => setRevision((value) => value + 1), CANDLE_REFRESH_MS);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [api, key, tf, revision]);

  return (symbol: string): Cell => {
    const ticker = tickers?.[symbol];
    if (!isCandleTimeframe(tf)) return ticker?.changePct24h ? { state: 'value', ratio: ticker.changePct24h } : { state: 'no-history' };
    const read = candles[`${tf}:${symbol}`];
    if (read === undefined) return { state: 'loading' };
    if (read === 'not-served') return { state: 'not-served' };
    const ratio = timeframeChange(read, ticker?.last, tf, Date.now());
    return ratio === null ? { state: 'no-history' } : { state: 'value', ratio };
  };
}

/**
 * The markets of one kind, their prices and, for perpetuals, their funding, from the one market catalogue: the spot markets
 * that take an order (the venue's while its door is on here, our own book's where it is off; intafaced issue 13383), or the
 * venue's own contracts.
 */
function useScreenMarkets(kind: ScreenKind) {
  const own = useMarkets();
  const ownTickers = useTickers({ intervalMs: 5000 });
  const states = useVenueMarketStates();
  const prices = useVenueTickers();
  return useMemo(() => {
    const catalogue = pickSource(states, own, ownTickers, prices);
    if (kind === 'spot') return { ...openSpot(catalogue), funding: undefined };
    const listed = states.status === 'ready' ? states.data.value.markets : [];
    return {
      markets: catalogue.perpetuals,
      tickers: catalogue.tickers,
      funding: Object.fromEntries(listed.map((m) => [m.symbol, m.funding1h ?? null])),
    };
  }, [kind, states, own, ownTickers, prices]);
}

export function ScreenerRoom() {
  const { t } = screenerCopy.useCopy();
  const { userId } = useSession();
  const lists = useWatchlists();

  const [applied, setApplied] = useState<ScreenFilters>(BLANK_FILTERS);
  const { draft, setDraft, bad, submit } = useFilterDraft(BLANK_FILTERS, setApplied);
  const [columns, setColumns] = useState<ScreenColumn[]>([...DEFAULT_COLUMNS]);
  const [pickedTf, setTf] = useState<ScreenTimeframe>('24h');
  const [sort, setSort] = useState<ScreenSort | undefined>();
  const [view, setView] = useState<'table' | 'chart'>('table');
  const kind = kindOf(applied);
  const tf = kind === 'spot' ? pickedTf : '24h';
  const { markets, tickers, funding } = useScreenMarkets(kind);
  const saves = useScreenSaves(() => ({
    filters: applied,
    columns: orderedColumns(columns),
    changeTimeframe: tf,
    ...(sort ? { sort } : {}),
  }));
  const { screens, openScreen } = saves;

  const marketRows = useMemo(() => (markets.status === 'ready' ? markets.data : []), [markets]);
  const tickerMap = tickers.status === 'ready' ? tickers.data : undefined;
  const quotes = useMemo(() => [...new Set(marketRows.map((market) => market.quote))].sort(), [marketRows]);
  const universe = useMemo(
    () => (applied.universe === 'list' ? listSymbols(lists.value, applied.listId) : null),
    [applied.universe, applied.listId, lists.value],
  );
  const listGone = applied.universe === 'list' && universe === null;
  const screened = useMemo(() => {
    const { rows, removedBy } = screen(marketRows, tickerMap, applied, listGone ? [] : universe, funding);
    return { rows: orderRows(rows, sort, kindOf(applied)), removedBy };
  }, [marketRows, tickerMap, applied, universe, listGone, funding, sort]);
  const symbols = screened.rows.map((row) => row.market.symbol);
  const changeOf = useTimeframeChanges(symbols, tf, tickerMap);
  const sparks = useSparklines(view === 'chart' && kind === 'spot' ? symbols : []);
  const days = useVenueDays(view === 'chart' && kind === 'perpetual' ? symbols : []);
  const offered = columnsFor(kind);
  const shown = offered.filter((column) => columns.includes(column));
  const signedIn = userId != null;

  const listsRead = !signedIn || lists.status === 'ready' || lists.status === 'error';
  const screensRead = !signedIn || screens.status === 'ready' || screens.status === 'error';
  const status =
    markets.status === 'error' || markets.status === 'refused'
      ? 'error'
      : markets.status === 'loading' || tickers.status === 'loading' || !listsRead || !screensRead
        ? 'loading'
        : 'ready';

  const open = (id: string) => {
    const saved = saves.open(id);
    if (!saved) return;
    setDraft(draftOf(saved.filters));
    setApplied(saved.filters);
    setColumns(orderedColumns(saved.columns));
    setTf(saved.changeTimeframe);
    setSort(saved.sort);
  };

  const onExport = () => {
    const csv = resultsCsv(
      screened.rows,
      shown,
      tf,
      (row) => {
        const cell = changeOf(row.market.symbol);
        return cell.state === 'value' ? cell.ratio : null;
      },
      kind,
    );
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = resultsFileName(openScreen?.name ?? null);
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };

  /** One filter as the person reads it: "Change 24h above 5%", or "Change 24h above not set" for a blank bound. */
  const named = (step: Exclude<FilterStep, 'universe'>): string => {
    const value = applied[step];
    if (value === null) return t('appliedNotSet', { label: t(`label_${step}`) });
    return t(`applied_${step}`, { value });
  };
  const stepWords = (step: FilterStep): string => (step === 'universe' ? t('removedByList') : t('removedBy', { filter: named(step) }));

  const state: RoomState =
    status === 'loading'
      ? { kind: 'loading' }
      : markets.status === 'error' || markets.status === 'refused'
        ? {
            kind: 'refused',
            refusal: {
              variant: 'unreachable',
              title: t('marketsFailedTitle'),
              body: t('marketsFailedBody'),
              reference: markets.status === 'refused' ? markets.code : undefined,
            },
          }
        : markets.status === 'empty'
          ? { kind: 'empty', title: t('noMarketsTitle'), body: t('noMarketsBody') }
          : screened.rows.length === 0
            ? { kind: 'empty', title: t('emptyTitle'), body: listGone ? t('listGone') : stepWords(screened.removedBy ?? 'universe') }
            : { kind: 'ready' };

  const listName = (id: string | null) => lists.value.find((item) => item.id === id)?.name ?? id ?? '';
  const appliedLine = [
    openScreen ? t('appliedScreen', { name: openScreen.name }) : null,
    kind === 'perpetual' ? t('appliedPerpetuals') : null,
    applied.universe === 'list' ? t('appliedOverList', { name: listName(applied.listId) }) : t('appliedOverAll'),
    ...(['quote', ...BOUNDS] as const).map(named),
  ]
    .filter(Boolean)
    .join(' · ');

  const filtersSlot = (
    <form aria-label={t('filters')} onSubmit={submit}>
      <Select
        label={t('kind')}
        value={draft.kind}
        onChange={(value) => setDraft({ ...draft, kind: value as ScreenKind, quote: '' })}
        options={[
          { value: 'spot', label: t('kind_spot') },
          { value: 'perpetual', label: t('kind_perpetual') },
        ]}
      />
      <Select
        label={t('over')}
        value={draft.over}
        onChange={(value) => setDraft({ ...draft, over: value })}
        options={[
          { value: 'all', label: t('overAll') },
          ...lists.value.map((list) => ({ value: `list:${list.id}`, label: t('overList', { name: list.name }) })),
        ]}
      />
      <Select
        label={t('quote')}
        value={draft.quote}
        onChange={(value) => setDraft({ ...draft, quote: value })}
        options={[{ value: '', label: t('anyQuote') }, ...(draft.kind === kind ? quotes : [])]}
      />
      <BoundFields draft={draft} setDraft={setDraft} />
      <Button type="submit" tone="primary">
        {t('apply')}
      </Button>
      {bad ? <p role="alert">{bad}</p> : null}
      <p data-testid="screener-applied">{appliedLine}</p>
      {!signedIn ? <p>{t('signInToSave')}</p> : null}
    </form>
  );

  const columnLabel = (column: ScreenColumn) =>
    column === 'change'
      ? t('col_change', { tf: t(`tfShort_${tf}`) })
      : t(column === 'volume' && kind === 'perpetual' ? 'col_volume_perpetual' : `col_${column}`);

  const toolsSlot = (
    <div className="lt-stack">
      <div className="lt-stack" role="group" aria-labelledby="screener-columns">
        <span id="screener-columns" className="lt-hint">
          {t('columns')}
        </span>
        {offered.map((column) => (
          <Checkbox
            key={column}
            checked={columns.includes(column)}
            onCheckedChange={(on) => setColumns(on ? orderedColumns([...columns, column]) : columns.filter((item) => item !== column))}
          >
            {columnLabel(column)}
          </Checkbox>
        ))}
      </div>
      <Select
        label={t('timeframe')}
        value={tf}
        onChange={(value) => setTf(value as ScreenTimeframe)}
        options={(kind === 'spot' ? SCREEN_TIMEFRAMES : (['24h'] as const)).map((item) => ({ value: item, label: t(`tf_${item}`) }))}
      />
      {kind === 'spot' ? <p>{t('timeframeNote')}</p> : null}
      <Select
        label={t('sort')}
        value={startOf(sort) ?? ''}
        onChange={(value) => setSort(value === '' ? undefined : SCREEN_STARTS[value as ScreenStart])}
        options={[
          { value: '', label: t('sort_listing') },
          ...(['gainers', 'losers', 'volume', ...(kind === 'perpetual' ? (['funding'] as const) : [])] as const).map((start) => ({
            value: start,
            label: t(`sort_${start}`),
          })),
        ]}
      />
      <div role="group" aria-label={t('view')}>
        <Button type="button" tone="secondary" aria-pressed={view === 'table'} onClick={() => setView('table')}>
          {t('viewTable')}
        </Button>
        <Button type="button" tone="secondary" aria-pressed={view === 'chart'} onClick={() => setView('chart')}>
          {t('viewChart')}
        </Button>
      </div>
      {signedIn ? <SavedScreens saves={saves} open={open} /> : null}
    </div>
  );

  const changeCell = (row: Row) => {
    const cell = changeOf(row.market.symbol);
    const text =
      cell.state === 'value'
        ? fmtPct(cell.ratio)
        : cell.state === 'loading'
          ? t('loadingCell')
          : cell.state === 'not-served'
            ? t('notServed')
            : t(kind === 'spot' ? 'noHistory' : 'notPublished');
    return (
      <td key="change" data-column="change" data-align="end" data-state={cell.state} data-label={columnLabel('change')}>
        {text}
      </td>
    );
  };

  const valueCell = (row: Row, column: Exclude<ScreenColumn, 'change'>) => {
    const ticker = row.ticker;
    const value =
      { last: ticker?.last, volume: volumeOf(row, kind), high: ticker?.high24h, low: ticker?.low24h, funding: row.funding }[column] ?? null;
    const known = (figure: string) =>
      column === 'funding'
        ? fmtPct(figure, { places: 4 })
        : column === 'volume'
          ? fmtAmount(figure, { compact: kind === 'perpetual' })
          : fmtPrice(figure, row.market.tickSize);
    const text = value === null ? t(kind === 'spot' ? 'noHistory' : 'notPublished') : known(value);
    return (
      <td key={column} data-column={column} data-align="end" data-label={columnLabel(column)}>
        {text}
      </td>
    );
  };

  const table = (
    <table className="lt-table" aria-label={t('results')}>
      <thead>
        <tr>
          <th scope="col">{t('col_symbol')}</th>
          {shown.map((column) => (
            <th key={column} scope="col" data-align="end">
              {columnLabel(column)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {screened.rows.map((row) => (
          <tr key={row.market.symbol} data-symbol={row.market.symbol}>
            <th scope="row">
              <a href={chartHrefFor(row.market.symbol)}>{row.market.symbol}</a>
            </th>
            {shown.map((column) => (column === 'change' ? changeCell(row) : valueCell(row, column)))}
          </tr>
        ))}
      </tbody>
    </table>
  );

  const sparkData = sparks.status === 'ready' ? sparks.data : {};
  const dayData = days.status === 'ready' ? days.data : {};
  const grid = (
    <ul aria-label={t('charts')}>
      {screened.rows.map((row) => {
        const points = sparkData[row.market.symbol] ?? dayData[row.market.symbol]?.closes ?? [];
        const cell = changeOf(row.market.symbol);
        return (
          <li key={row.market.symbol} data-symbol={row.market.symbol}>
            <h3>
              <a href={chartHrefFor(row.market.symbol)}>{row.market.symbol}</a>
            </h3>
            {points.length > 1 ? (
              <div data-chart="drawn">
                <Sparkline values={points} label={t('chartLabel', { symbol: row.market.symbol })} />
              </div>
            ) : (
              <p data-chart={sparks.status === 'loading' || days.status === 'loading' ? 'loading' : 'no-history'}>{t('chartNone')}</p>
            )}
            <p>
              {fmtPrice(row.ticker?.last ?? null, row.market.tickSize)} · {cell.state === 'value' ? fmtPct(cell.ratio) : t('noHistory')}
            </p>
          </li>
        );
      })}
    </ul>
  );

  const total = screened.rows.length;
  return (
    <div data-testid="screener-room" data-status={status}>
      <RecordListTemplate
        section={<TradeSubNav />}
        title={t('title')}
        description={t('description')}
        mode="pro"
        state={state}
        filters={filtersSlot}
        tools={toolsSlot}
        export={
          <Button type="button" tone="secondary" onClick={onExport}>
            {t('exportCsv')}
          </Button>
        }
        summary={
          <div>
            <p data-testid="screener-count">{t(total === 1 ? 'count_one' : 'count_other', { count: String(total) })}</p>
            {tickers.status === 'error' || tickers.status === 'refused' ? <p role="alert">{t('pricesFailed')}</p> : null}
          </div>
        }
        list={view === 'table' ? table : grid}
      />
    </div>
  );
}
