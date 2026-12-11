import {
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import type { WatchlistsValue } from '@intafaced/contracts/watchlists-preferences';
import { Button, Field, Select } from '@intafaced/ui/lit';
import { Dialog, FileField } from '@intafaced/ui/lit/templates';
import { everyMarket, fmtAmount, fmtPct, fmtPrice, refusalCopy, useMarketCatalogue, type MarketRow, type TickerRow } from '../../data';
import { compareDecimal } from '../../data/decimal';
import { navigate } from '../../app/location';
import { useSession } from '../session';
import { useTimeout, useWhenSet } from '../../shared/outside';
import { watchlistsCopy } from './copy';
import { chartHrefFor, WATCHLIST_DRAG_TYPE } from './links';
import {
  addSection,
  addSymbol,
  createList,
  defaultSectionOf,
  hasSymbol,
  listedSymbol,
  nextSort,
  quoteState,
  removeSymbol,
  rowsOf,
  searchMarkets,
  setFlag,
  setSectionCollapsed,
  sortRows,
  WATCHLIST_COLUMNS,
  WATCHLIST_FLAG_IDS,
  type SortState,
  type WatchlistFlag,
  type WatchlistColumn,
  type WatchRow,
} from './model';
import { exportFileName, exportListCsv, importSummary, IMPORT_MAX_BYTES, readImportCsv } from './csv';
import { MAX_WIDTH, MIN_WIDTH, readWatchlistView, writeWatchlistView, type WatchlistView } from './view';
import { useWatchlists, type RecordUpdate } from './store';
import './watchlists.css';

const COLUMN_LABEL: Record<WatchlistColumn, 'Market' | 'Last' | 'Change 24h' | 'High 24h' | 'Low 24h' | 'Volume 24h'> = {
  symbol: 'Market',
  last: 'Last',
  change: 'Change 24h',
  high: 'High 24h',
  low: 'Low 24h',
  volume: 'Volume 24h',
};

/** The reason a refused write carries, as the words a person reads. */
type RefusalKey = 'Cap unset symbols' | 'Cap unset lists' | 'Cap exceeded' | 'Version conflict' | 'Not saved';
function refusalWords(code: string): RefusalKey {
  if (code === 'identity.watchlist_symbol_cap_unset') return 'Cap unset symbols';
  if (code === 'identity.watchlist_list_cap_unset') return 'Cap unset lists';
  if (code === 'identity.watchlist_cap_exceeded') return 'Cap exceeded';
  if (code === 'preferences.version_conflict') return 'Version conflict';
  return 'Not saved';
}

const FLAG_KEY: Record<WatchlistFlag, 'Flag red' | 'Flag amber' | 'Flag green' | 'Flag blue'> = {
  red: 'Flag red',
  amber: 'Flag amber',
  green: 'Flag green',
  blue: 'Flag blue',
};
const REASON_KEY: Record<'unknown symbol' | 'not a symbol', 'reason unknown symbol' | 'reason not a symbol'> = {
  'unknown symbol': 'reason unknown symbol',
  'not a symbol': 'reason not a symbol',
};

interface Notice {
  tone: 'ok' | 'warn';
  text: string;
}

type Tick = 'up' | 'down';
/** A moment's colour ending: each symbol in `moved` loses its colour then, unless it has since moved the other way. */
type TickEnd = { moved: Record<string, Tick>; at: number; wait: number };
const TICK_MS = 1500;

/** Quote cells read the live ticker; a tick that moved is coloured for a moment (up or down). */
function useTicks(tickers: Readonly<Record<string, TickerRow>> | undefined): Record<string, Tick> {
  const [memory, setMemory] = useState<{
    tickers: typeof tickers;
    seen: Record<string, string>;
    ticks: Record<string, Tick>;
    ends: TickEnd[];
  }>(() => ({ tickers: undefined, seen: {}, ticks: {}, ends: [] }));
  // Each new ticker is compared with the last price seen while rendering; the moments end in the order they began.
  if (tickers !== memory.tickers) {
    const seen = { ...memory.seen };
    const moved: Record<string, Tick> = {};
    for (const [symbol, ticker] of Object.entries(tickers ?? {})) {
      const last = ticker.last;
      if (last === null) continue;
      const before = seen[symbol];
      if (before !== undefined) {
        const order = compareDecimal(last, before);
        if (order !== null && order !== 0) moved[symbol] = order > 0 ? 'up' : 'down';
      }
      seen[symbol] = last;
    }
    if (Object.keys(moved).length === 0) setMemory({ ...memory, tickers, seen });
    else {
      const at = Date.now() + TICK_MS;
      const previous = memory.ends[memory.ends.length - 1];
      const end = { moved, at, wait: previous ? Math.max(0, at - previous.at) : TICK_MS };
      setMemory({ tickers, seen, ticks: { ...memory.ticks, ...moved }, ends: [...memory.ends, end] });
    }
  }
  const next = memory.ends[0] ?? null;
  useTimeout(
    () =>
      setMemory((now) => {
        const [ended, ...ends] = now.ends;
        if (!ended) return now;
        const ticks = { ...now.ticks };
        for (const symbol of Object.keys(ended.moved)) if (ticks[symbol] === ended.moved[symbol]) delete ticks[symbol];
        return { ...now, ticks, ends };
      }),
    next ? next.wait : null,
    next,
  );
  return memory.ticks;
}

function Quote({ row, column, tickSize }: { row: WatchRow; column: Exclude<WatchlistColumn, 'symbol'>; tickSize: string | null }) {
  const { t } = watchlistsCopy.useCopy();
  const ticker = row.ticker;
  if (quoteState(ticker) === 'no-data') return <span className="wl-nodata">{t('no data')}</span>;
  if (column === 'change') return <span>{fmtPct(ticker?.changePct24h)}</span>;
  if (column === 'volume') return <span>{fmtAmount(ticker?.baseVolume24h)}</span>;
  const value = column === 'last' ? ticker?.last : column === 'high' ? ticker?.high24h : ticker?.low24h;
  return <span>{fmtPrice(value, tickSize)}</span>;
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="wl-stat">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** The symbol's statistics and market rules. A stat the service does not serve reads 'not served', never zero. */
function Details({ row, onClose }: { row: WatchRow; onClose: () => void }) {
  const { t } = watchlistsCopy.useCopy();
  const { ticker, market } = row;
  const or = (value: string | null | undefined) => value ?? t('not served');
  return (
    <Dialog title={t('Details title', { symbol: row.symbol })} closeLabel={t('Close')} onClose={onClose}>
      <h3 className="wl-sub">{t('Statistics')}</h3>
      <dl className="wl-stats" aria-label={t('Statistics')}>
        <DetailRow label={t('Stat last')} value={or(ticker?.last)} />
        <DetailRow label={t('Stat bid')} value={or(ticker?.bid)} />
        <DetailRow label={t('Stat ask')} value={or(ticker?.ask)} />
        <DetailRow label={t('Stat open')} value={or(ticker?.open24h)} />
        <DetailRow label={t('Stat high')} value={or(ticker?.high24h)} />
        <DetailRow label={t('Stat low')} value={or(ticker?.low24h)} />
        <DetailRow label={t('Stat change')} value={ticker?.changePct24h ? fmtPct(ticker.changePct24h) : t('not served')} />
        <DetailRow label={t('Stat base volume')} value={or(ticker?.baseVolume24h)} />
        <DetailRow label={t('Stat quote volume')} value={or(ticker?.quoteVolume24h)} />
        <DetailRow label={t('Stat open interest')} value={t('Not served on spot')} />
      </dl>
      <h3 className="wl-sub">{t('Market rules')}</h3>
      <dl className="wl-stats" aria-label={t('Market rules')}>
        <DetailRow label={t('Rule price step')} value={market?.tickSize ?? t('not served')} />
        <DetailRow label={t('Rule amount step')} value={market?.lotSize ?? t('not served')} />
        <DetailRow label={t('Rule minimum amount')} value={market?.minAmount ?? t('not served')} />
        <DetailRow
          label={t('Rule trading')}
          value={market ? (market.orderable ? t('Trading open') : t('Trading closed')) : t('not served')}
        />
      </dl>
    </Dialog>
  );
}

export interface WatchlistPanelProps {
  /** The chart workbench the rows open into (`?w=`), so a row click keeps that workbench's interval. */
  workbench: string;
}

/**
 * Watchlists beside the chart: named lists kept on the account (every device sees them), with sections, a sort and column
 * widths kept on this device, live quotes, and CSV in and out. A click or a drag of a row opens its chart.
 */
export function WatchlistPanel({ workbench }: WatchlistPanelProps) {
  const { t } = watchlistsCopy.useCopy();
  const { userId } = useSession();
  const store = useWatchlists();
  const catalogue = useMarketCatalogue({ intervalMs: 5000 });
  const markets = useMemo(() => everyMarket(catalogue), [catalogue]);
  const tickers = catalogue.tickers;
  const listing: MarketRow[] = markets.status === 'ready' ? markets.data : [];
  const tickerMap = tickers.status === 'ready' ? tickers.data : undefined;
  const ticks = useTicks(tickerMap);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<WatchlistView>(() => readWatchlistView(userId));
  const [query, setQuery] = useState('');
  const [sectionId, setSectionId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [newName, setNewName] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [details, setDetails] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // A new object per pick, so the same file picked twice is read twice.
  const [pendingImport, setPendingImport] = useState<{ text: string } | null>(null);

  const list = store.value.find((item) => item.id === selectedId) ?? store.value[0] ?? null;
  const section = list ? (list.sections.find((item) => item.id === sectionId) ?? defaultSectionOf(list)) : null;
  const matches = useMemo(() => searchMarkets(listing, query), [listing, query]);
  const onList = useMemo(() => new Set(list ? list.sections.flatMap((item) => item.symbols) : []), [list]);

  const changeView = (next: WatchlistView, persist = true) => {
    setView(next);
    if (persist) writeWatchlistView(userId, next);
  };

  /**
   * Commits one change. The change is computed from the record as it stands when the write is sent (`update`), so a write queued
   * behind another never restores a stale copy. A refusal says why nothing changed.
   */
  const save = async (update: RecordUpdate<WatchlistsValue>): Promise<boolean> => {
    const result = await store.commit(update);
    if (result.ok) return true;
    setNotice({ tone: 'warn', text: t(refusalWords(result.code)) });
    return false;
  };

  /**
   * The list an add goes to, on the record being written: the selected one, or a new "Watchlist" when there is none. The section
   * is the one chosen, when it is still there, else the list's first.
   */
  const listsWithTarget = (base: WatchlistsValue): { lists: WatchlistsValue; listId: string; sectionId: string } | null => {
    const current = base.find((item) => item.id === selectedId) ?? base[0];
    if (current) {
      const chosen = current.sections.find((item) => item.id === sectionId) ?? defaultSectionOf(current);
      return { lists: base, listId: current.id, sectionId: chosen.id };
    }
    const created = createList(base, t('Watchlist name'));
    const made = created[created.length - 1]!;
    return { lists: created, listId: made.id, sectionId: made.sections[0]!.id };
  };

  const addMarket = async (market: MarketRow) => {
    if (!userId) return;
    if (list && hasSymbol(list, market.symbol)) {
      setNotice({ tone: 'warn', text: t('Already listed', { symbol: market.symbol }) });
      return;
    }
    // Set inside the updater, which runs when the write is sent (not here): the cast keeps the type after the await.
    let target = null as { listId: string; name: string } | null;
    const saved = await save((latest) => {
      const picked = listsWithTarget(latest);
      if (!picked) return latest;
      const next = addSymbol(picked.lists, picked.listId, picked.sectionId, market.symbol);
      target = { listId: picked.listId, name: next.find((item) => item.id === picked.listId)?.name ?? '' };
      return next;
    });
    if (saved && target) {
      const done: { listId: string; name: string } = target;
      setNotice({ tone: 'ok', text: t('Added to list', { symbol: market.symbol, list: done.name }) });
      setSelectedId(done.listId);
      setQuery('');
    }
  };

  const removeMarket = async (symbol: string) => {
    if (!list) return;
    const listId = list.id;
    if (await save((latest) => removeSymbol(latest, listId, symbol))) {
      setNotice({ tone: 'ok', text: t('Removed from list', { symbol }) });
      setDetails(null);
    }
  };

  const createNamed = async () => {
    const name = (newName ?? '').trim();
    if (!name) {
      setNotice({ tone: 'warn', text: t('Name needed') });
      return;
    }
    let madeId = '';
    if (
      await save((latest) => {
        const next = createList(latest, name);
        madeId = next[next.length - 1]!.id;
        return next;
      })
    ) {
      setNotice({ tone: 'ok', text: t('List created', { name }) });
      setSelectedId(madeId);
      setNewName(null);
    }
  };

  const createSection = async () => {
    const title = newTitle.trim();
    if (!list || !title) {
      setNotice({ tone: 'warn', text: t('Section needs a name') });
      return;
    }
    const listId = list.id;
    if (await save((latest) => addSection(latest, listId, title))) {
      setNotice({ tone: 'ok', text: t('Section added', { title }) });
      setNewTitle('');
    }
  };

  const toggleSection = (id: string, collapsed: boolean) => {
    if (!list) return;
    const listId = list.id;
    void save((latest) => setSectionCollapsed(latest, listId, id, collapsed));
  };

  const chooseFlag = (value: string) => {
    if (!list) return;
    const listId = list.id;
    const flag = (WATCHLIST_FLAG_IDS as readonly string[]).includes(value) ? (value as (typeof WATCHLIST_FLAG_IDS)[number]) : null;
    void save((latest) => setFlag(latest, listId, flag));
  };

  const exportCsv = () => {
    if (!list) return;
    const blob = new Blob([exportListCsv(list, tickerMap)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    const file = exportFileName(list.name);
    anchor.download = file;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice({ tone: 'ok', text: t('Export ready', { file }) });
  };

  const importCsv = async (file: File | null) => {
    if (fileInput.current) fileInput.current.value = '';
    if (!file || !userId) return;
    if (file.size > IMPORT_MAX_BYTES) {
      setNotice({ tone: 'warn', text: t('Import too large') });
      return;
    }
    // Rows are checked against the listing, so the file is read on the render that has it (the effect below): a file picked
    // before the listing arrives waits for it rather than refusing every row as unknown.
    setPendingImport({ text: await file.text() });
  };

  const runImport = async (text: string) => {
    if (markets.status === 'refused') {
      setNotice({ tone: 'warn', text: t('Import markets refused', { reason: refusalCopy(markets.code).title }) });
      return;
    }
    if (markets.status !== 'ready' && markets.status !== 'empty') {
      setNotice({ tone: 'warn', text: t('Import markets unread') });
      return;
    }
    const result = readImportCsv(text, listing, onList);
    if (result.tooMany) {
      setNotice({ tone: 'warn', text: t('Import too many rows') });
      return;
    }
    if (result.accepted.length === 0) {
      const lines = result.refused.map((row) =>
        t('Import refused row', { line: row.line, value: row.value, reason: t(REASON_KEY[row.reason]) }),
      );
      setNotice({ tone: 'warn', text: result.refused.length ? `${importSummary(result)}. ${lines.join(' ')}` : t('Import nothing') });
      return;
    }
    let importedInto = null as string | null;
    const refusedLines = result.refused.map((row) =>
      t('Import refused row', { line: row.line, value: row.value, reason: t(REASON_KEY[row.reason]) }),
    );
    const saved = await save((latest) => {
      const picked = listsWithTarget(latest);
      if (!picked) return latest;
      importedInto = picked.listId;
      let next = picked.lists;
      for (const symbol of result.accepted) next = addSymbol(next, picked.listId, picked.sectionId, symbol);
      return next;
    });
    if (saved && importedInto) {
      setSelectedId(importedInto);
      setNotice({ tone: 'ok', text: [t('Import result', { summary: importSummary(result) }), ...refusedLines].join(' ') });
    }
  };

  // A picked file is read once the listing has settled: checked against it when it arrives, refused when it cannot be read.
  const waiting = pendingImport !== null && markets.status === 'loading' ? pendingImport : null;
  const [toldWaiting, setToldWaiting] = useState<{ text: string } | null>(null);
  if (waiting !== toldWaiting) {
    setToldWaiting(waiting);
    if (waiting) setNotice({ tone: 'ok', text: t('Import waits for markets') });
  }
  // runImport reads the render it is called from: the one where the file and the settled listing are both there.
  useWhenSet(pendingImport !== null && markets.status !== 'loading' ? pendingImport : null, (picked) => {
    setPendingImport(null);
    void runImport(picked.text);
  });

  // The separator also takes the arrow keys: 8 pixels a press, kept on this device.
  const nudgeResize = (event: ReactKeyboardEvent<HTMLSpanElement>, column: WatchlistColumn) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const th = event.currentTarget.parentElement as HTMLElement;
    const current = view.widths[column] ?? Math.round(th.getBoundingClientRect().width);
    const delta = event.key === 'ArrowRight' ? 8 : -8;
    const width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, current + delta));
    const next = { ...view, widths: { ...view.widths, [column]: width } };
    setView(next);
    writeWatchlistView(userId, next);
  };

  // Column widths follow the pointer while a separator is dragged, and are kept on this device when it lets go.
  const startResize = (event: ReactPointerEvent<HTMLSpanElement>, column: WatchlistColumn) => {
    event.preventDefault();
    const th = event.currentTarget.parentElement as HTMLElement;
    const startX = event.clientX;
    const startWidth = th.getBoundingClientRect().width;
    let latest = view;
    const move = (e: PointerEvent) => {
      const width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(startWidth + e.clientX - startX)));
      latest = { ...latest, widths: { ...latest.widths, [column]: width } };
      setView(latest);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      writeWatchlistView(userId, latest);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const sortBy = (column: WatchlistColumn) => changeView({ ...view, sort: nextSort(view.sort, column) });
  const sort: SortState | null = view.sort;

  const onRowDragStart = (event: DragEvent<HTMLTableRowElement>, symbol: string) => {
    event.dataTransfer.setData(WATCHLIST_DRAG_TYPE, symbol);
    event.dataTransfer.setData('text/plain', symbol);
    event.dataTransfer.effectAllowed = 'copy';
  };

  const openRow = (event: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    navigate(href);
  };

  const detailRow = details && list ? findRow(list, details, listing, tickerMap) : null;
  const signedOut = store.status === 'signed-out';
  // Nothing that changes the lists is offered while a save is on its way, or before the lists have been read.
  const locked = store.busy || store.status !== 'ready';

  return (
    <section className="wl" aria-label={t('Watchlists')} data-status={store.status} data-workbench={workbench}>
      <header className="wl-head">
        <h2>{t('Watchlists')}</h2>
        <div className="wl-head-actions">
          {store.value.length > 0 && (
            <Select
              className="wl-field"
              label={t('List')}
              aria-label={t('List')}
              value={list?.id ?? ''}
              onChange={setSelectedId}
              options={store.value.map((item) => ({ value: item.id, label: item.name }))}
            />
          )}
          {list && (
            <Select
              className="wl-field"
              label={t('Flag')}
              aria-label={t('Flag')}
              value={list.flag ?? ''}
              disabled={locked}
              onChange={chooseFlag}
              options={[
                { value: '', label: t('No flag') },
                ...WATCHLIST_FLAG_IDS.map((flag) => ({ value: flag, label: t(FLAG_KEY[flag]) })),
              ]}
            />
          )}
          <Button tone="bare" type="button" className="wl-btn" disabled={locked} onClick={() => setNewName(newName === null ? '' : null)}>
            {t('New list')}
          </Button>
          <Button tone="bare" type="button" className="wl-btn" disabled={!list} onClick={exportCsv}>
            {t('Export CSV')}
          </Button>
          <div className="wl-btn wl-import" aria-disabled={signedOut || undefined}>
            <FileField
              ref={fileInput}
              label={t('Import CSV')}
              accept=".csv,text/csv"
              aria-label={t('Import CSV file')}
              className="wl-file"
              disabled={locked}
              onChange={(file) => void importCsv(file)}
            />
          </div>
        </div>
      </header>

      {signedOut && <p className="lt-hint">{t('Signed out')}</p>}
      {newName !== null && (
        <form
          className="wl-inline"
          onSubmit={(event) => {
            event.preventDefault();
            void createNamed();
          }}
        >
          <Field label={t('New list name')} value={newName} onChange={(event) => setNewName(event.target.value)} maxLength={40} />
          <Button tone="bare" type="submit" className="wl-btn" disabled={locked}>
            {t('Create list')}
          </Button>
        </form>
      )}

      {store.status === 'error' && (
        <p role="alert" className="lt-hint">
          {t('Could not read your lists')}{' '}
          <Button tone="bare" type="button" className="wl-btn" onClick={store.reload}>
            {t('Try again')}
          </Button>
        </p>
      )}
      {!signedOut && store.status !== 'error' && (
        <div className="wl-add">
          <Field
            className="wl-field wl-search"
            label={t('Add a market')}
            type="search"
            disabled={locked}
            placeholder={t('Search markets')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {list && list.sections.length > 1 && (
            <Select
              className="wl-field"
              label={t('Section to add to')}
              aria-label={t('Section to add to')}
              value={section?.id ?? ''}
              onChange={setSectionId}
              options={list.sections.map((item) => ({ value: item.id, label: item.title }))}
            />
          )}
          {query.trim() !== '' && (
            <ul className="wl-results" aria-label={t('Matching markets')}>
              {matches.map((market) => (
                <li key={market.symbol}>
                  <Button
                    tone="bare"
                    type="button"
                    className="wl-btn"
                    aria-label={t('Add to list', { symbol: market.symbol })}
                    disabled={locked}
                    onClick={() => void addMarket(market)}
                  >
                    {market.symbol}
                  </Button>
                </li>
              ))}
              {matches.length === 0 && (
                <li className="lt-hint">
                  {markets.status === 'loading'
                    ? t('Markets loading')
                    : markets.status === 'ready' || markets.status === 'empty'
                      ? t('No match', { query: query.trim() })
                      : t('Markets unread')}
                </li>
              )}
            </ul>
          )}
        </div>
      )}

      {notice && (
        <p role="status" className="wl-notice" data-tone={notice.tone}>
          {notice.text}
        </p>
      )}

      {list && store.status !== 'error' && (
        <div className="wl-body">
          <table className="wl-table" aria-label={t('Watchlist rows')} data-sorted={sort ? `${sort.column}:${sort.direction}` : ''}>
            <colgroup>
              {WATCHLIST_COLUMNS.map((column) => (
                <col key={column} style={view.widths[column] ? { width: view.widths[column] } : undefined} />
              ))}
              <col className="wl-col-actions" />
            </colgroup>
            <thead>
              <tr>
                {WATCHLIST_COLUMNS.map((column) => {
                  const active = sort?.column === column ? sort.direction : null;
                  const label = t(COLUMN_LABEL[column]);
                  return (
                    <th key={column} scope="col" aria-sort={active === 'asc' ? 'ascending' : active === 'desc' ? 'descending' : undefined}>
                      <Button
                        tone="bare"
                        type="button"
                        className="wl-sort"
                        aria-label={t('Sort by {column}', { column: label })}
                        onClick={() => sortBy(column)}
                      >
                        {label}
                        {active && <span aria-hidden="true">{active === 'asc' ? ' ▲' : ' ▼'}</span>}
                      </Button>
                      <span
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={t('Resize {column} column', { column: label })}
                        className="wl-grip"
                        tabIndex={0}
                        onKeyDown={(event) => nudgeResize(event, column)}
                        onPointerDown={(event) => startResize(event, column)}
                      />
                    </th>
                  );
                })}
                <th scope="col">
                  <span className="lt-sr">{t('Remove')}</span>
                </th>
              </tr>
            </thead>
            {list.sections.map((item) => {
              const rows = sortRows(rowsOf(item, listing, tickerMap), sort);
              return (
                <tbody key={item.id} data-section={item.id}>
                  <tr className="wl-section">
                    <th colSpan={WATCHLIST_COLUMNS.length + 1} scope="rowgroup">
                      <Button
                        tone="bare"
                        type="button"
                        className="wl-collapse"
                        aria-expanded={!item.collapsed}
                        aria-label={
                          item.collapsed
                            ? t('Expand section {title}', { title: item.title })
                            : t('Minimise section {title}', { title: item.title })
                        }
                        disabled={locked}
                        onClick={() => toggleSection(item.id, !item.collapsed)}
                      >
                        {item.title}
                      </Button>
                      <span className="wl-count">{t('{count} markets', { count: item.symbols.length })}</span>
                    </th>
                  </tr>
                  {!item.collapsed &&
                    rows.map((row) => {
                      const href = chartHrefFor(row.symbol, workbench);
                      return (
                        <tr key={row.symbol} data-symbol={row.symbol} draggable onDragStart={(event) => onRowDragStart(event, row.symbol)}>
                          <th scope="row">
                            <a href={href} onClick={(event) => openRow(event, href)} className="wl-symbol">
                              {row.symbol}
                            </a>
                          </th>
                          {(['last', 'change', 'high', 'low', 'volume'] as const).map((column) => (
                            <td
                              key={column}
                              className={column === 'last' || column === 'change' ? 'wl-quote' : undefined}
                              data-column={column}
                              data-tick={column === 'last' || column === 'change' ? (ticks[row.symbol] ?? '') : undefined}
                              data-state={quoteState(row.ticker)}
                            >
                              <Quote row={row} column={column} tickSize={row.market?.tickSize ?? null} />
                            </td>
                          ))}
                          <td className="wl-actions">
                            <Button
                              tone="bare"
                              type="button"
                              className="wl-btn"
                              aria-label={t('Details for {symbol}', { symbol: row.symbol })}
                              onClick={() => setDetails(row.symbol)}
                            >
                              {t('Details')}
                            </Button>
                            <Button
                              tone="bare"
                              type="button"
                              className="wl-btn"
                              aria-label={t('Remove {symbol}', { symbol: row.symbol })}
                              disabled={locked}
                              onClick={() => void removeMarket(row.symbol)}
                            >
                              {t('Remove')}
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  {!item.collapsed && item.symbols.length === 0 && (
                    <tr className="wl-empty">
                      <td colSpan={WATCHLIST_COLUMNS.length + 1}>{t('Empty list')}</td>
                    </tr>
                  )}
                </tbody>
              );
            })}
          </table>
          <form
            className="wl-inline"
            onSubmit={(event) => {
              event.preventDefault();
              void createSection();
            }}
          >
            <Field label={t('New section name')} value={newTitle} onChange={(event) => setNewTitle(event.target.value)} maxLength={40} />
            <Button tone="bare" type="submit" className="wl-btn" disabled={locked}>
              {t('Add section')}
            </Button>
          </form>
        </div>
      )}

      {!list && store.status === 'ready' && <p className="lt-hint">{t('No lists')}</p>}
      {store.status === 'loading' && (
        <p className="lt-hint" role="status">
          {t('Prices have not arrived')}
        </p>
      )}
      {detailRow && <Details row={detailRow} onClose={() => setDetails(null)} />}
    </section>
  );
}

function findRow(
  list: { sections: { symbols: string[] }[] },
  symbol: string,
  listing: readonly MarketRow[],
  tickers: Readonly<Record<string, TickerRow>> | undefined,
): WatchRow {
  return { symbol, market: listedSymbol(listing, symbol), ticker: tickers?.[symbol] };
}
