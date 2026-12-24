import { useCallback, useMemo, useReducer, useRef, useState } from 'react';
import { useAppProduct } from '@intafaced/ui/product';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, ListRestart, Plus, X } from 'lucide-react';
import { Button, MarketTable, Menu, Pct, Popover, type MenuItemSpec } from '@intafaced/ui/lit';
import type { Column } from '@intafaced/ui/lit/templates';
import { navigate } from '../../../../app/location';
import { deskPrices, fmtPct, moveSince, useDataEnv, useMarksOldSince, useVenueMarketStates, useVenueTickers } from '../../../../data';
import { useSession } from '../../../session';
import { useTimeout } from '../../../../shared/outside';
import { usePreferences } from '../../../../shared/preferences';
import { clockTime } from '../../../../shared/time';
import { typing } from '../../../../shared/typing';
import { displayAmount } from '../../../../shared/money';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { liveMarket } from '../../venue/live-market';
import { useLiveMarketWatch } from '../../../../shared/live-market-watch';
import { useDeskTable } from '../../venue/table-view';
import {
  addSymbol,
  createList,
  defaultSectionOf,
  deleteList,
  hasSymbol,
  moveSymbol,
  placeOf,
  placeSymbol,
  putListBack,
  putSymbolBack,
  removeSymbol,
  renameList,
  symbolsOf,
  useWatchlists,
} from '../../../watchlists';
import { useSummit } from '../summit/summit-context';
import { DeskIcon } from './desk-icons';
import { deskKeysOn } from './desk-keys';
import { LiveMark } from './live-price';
import { DailyFigure, shownValue, TickPrice } from './market-figures';
import { deskQuotesBackend, quotesFromVenue, watchDeskQuotes, type DeskQuotes } from './quotes/desk-quotes-adapter';
import { liveReducer, quoteRows, type LiveAction } from './quotes/desk-quotes-state';
import { SinceClose } from './SinceClose';
import { deskMarketsCopy } from './markets-copy';
import { MarketSearch } from './market-search';
import { calmly, useHeldOrder, useRowDrag, useShortPanel } from './markets-hands';
import { WatchlistMenu } from './markets-menu';
import { useHeadTitleAt } from './panel-market';
import { usePopover } from './popover';
import {
  DESK_ROW_KEYS,
  drawnAlike,
  FAVOURITES_LIST,
  listOfTab,
  moversOf,
  moversOpening,
  PERPS_LIST,
  SPOT_LIST,
  deskPathOf,
  isOffered,
  isVenueList,
  readRecent,
  rememberRecent,
  rowInDirection,
  rowOf,
  rowsOf,
  type DeskRow,
  tabOf,
  type Tickers,
} from './markets-logic';
import type { DeskKind } from './layouts';
import './markets.css';
import { deskName } from '../../venue/desk-name';

type Lists = ReturnType<typeof useWatchlists>;
type Notice = { text: string; undo?: Parameters<Lists['commit']>[0]; show?: string };

const FRAMES_EVERY_MS = 250;
const PICK_WHILE_HELD_MS = 90;
const NOTICE_MS = 8_000;

const NO_TICKERS: Tickers = {};
const NO_LISTS: Lists['value'] = [];
function quotesOf(
  tickers: Parameters<typeof quotesFromVenue>[0] | null,
  states: Parameters<typeof quotesFromVenue>[1],
  symbols: readonly string[],
): DeskQuotes | null {
  if (tickers === null) return null;
  try {
    return quotesFromVenue(tickers, states, symbols);
  } catch {
    return null;
  }
}
const pctText = (ratio: string | null) => (ratio === null ? null : fmtPct(ratio));
const signed = (change: string | null) =>
  change === null ? null : change.startsWith('-') ? `−${displayAmount(change.slice(1))}` : `+${displayAmount(change)}`;

export function DeskMarkets({
  status,
  listing,
  perps,
  market,
  choose,
  keys = null,
  kind = 'perpetual',
  list,
  showList: setListId,
}: {
  status: VenueUp;
  listing: VenueMarket[];
  perps: readonly VenueMarket[];
  market: VenueMarket;
  choose: (symbol: string) => void;
  keys?: HTMLElement | null;
  kind?: DeskKind;
  list?: string;
  showList: (id: string) => void;
}) {
  const { t } = deskMarketsCopy.useCopy();
  const wide = useAppProduct() === 'desktop';
  const summit = useSummit();
  const titleAt = useHeadTitleAt();
  const short = useShortPanel(titleAt);
  const nameInHead = short === 'name in head';
  const builtIn = kind === 'spot' ? SPOT_LIST : PERPS_LIST;
  const builtInName = kind === 'spot' ? t('Spot') : t('Perpetuals');
  const listId = list === undefined || isVenueList(list) ? builtIn : list;
  const { userId } = useSession();
  const lists = useWatchlists();
  const [searching, setSearching] = useState<'add' | 'find' | null>(null);
  const head = useRef<HTMLDivElement>(null);
  const table = useRef<HTMLDivElement>(null);
  const [switching, setSwitching] = useState(false);
  const { id: listMenu, key: listKey } = usePopover(switching, () => setSwitching(false));
  const [notice, setNotice] = useState<Notice | null>(null);
  useTimeout(() => setNotice(null), notice?.undo ? NOTICE_MS : null, notice);
  const [said, say] = useState('');
  const [recent, setRecent] = useState<string[]>(() => readRecent());
  const venue = status.venue.displayName;
  const oldSince = useMarksOldSince();
  const { timeZone } = usePreferences();

  const saved = lists.status === 'ready' ? lists.value : NO_LISTS;
  const tab = tabOf(listId);
  const movers = tab === 'gainers' || tab === 'losers' ? tab : null;
  const noOwnList = listId === FAVOURITES_LIST;
  const shown = saved.find((l) => l.id === listId) ?? null;
  const opening = tab === 'favourites' && !noOwnList && lists.status === 'loading';
  const title =
    shown?.name ??
    (opening
      ? t('New list name')
      : movers === 'gainers'
        ? t('Gainers')
        : movers === 'losers'
          ? t('Losers')
          : noOwnList
            ? t('Favourites')
            : builtInName);
  const symbols = useMemo(
    () => (shown ? symbolsOf(shown) : opening || noOwnList ? [] : perps.filter(isOffered).map((m) => m.symbol)),
    [shown, opening, noOwnList, perps],
  );
  const [sortWantsMarks, setSortWantsMarks] = useState(false);
  const read = useVenueTickers({ withMarks: movers !== null || sortWantsMarks });
  const states = useVenueMarketStates();
  const tickers = useMemo(() => {
    const prices = deskPrices(read);
    return prices.status === 'ready' ? prices.data : NO_TICKERS;
  }, [read]);
  const snapshot = useMemo(
    () => quotesOf(read.status === 'ready' ? read.data : null, states.status === 'ready' ? states.data : null, symbols),
    [read, states, symbols],
  );
  const env = useDataEnv();
  const backend = useMemo(() => deskQuotesBackend(env.api, liveMarket), [env]);
  const [live, tell] = useReducer(liveReducer, {});
  const quotes = useMemo(() => quoteRows(symbols, snapshot, live), [symbols, snapshot, live]);
  const listed = useMemo(() => {
    const all = rowsOf(symbols, listing, tickers, quotes).map((r) => {
      const name = r.name ?? r.id;
      if (r.halted) return { ...r, name: t('Halted name', { symbol: name }) };
      if (!wide || r.kind === kind) return r;
      return { ...r, name: t(r.kind === 'unlisted' ? 'Unlisted name' : r.kind === 'spot' ? 'Spot name' : 'Perp name', { symbol: name }) };
    });
    return movers ? moversOf(all, movers) : all;
  }, [symbols, listing, tickers, quotes, movers, t, wide, kind]);
  const tableId = `watchlist:${shown?.id ?? (movers ? listId : builtIn)}`;
  const arranged = useDeskTable(
    tableId,
    listed,
    DESK_ROW_KEYS,
    true,
    movers ? moversOpening(movers) : null,
    [],
    wide ? `watchlist:${PERPS_LIST}` : null,
  );
  const needsSortMarks = arranged.sorts.length > 0;
  if (needsSortMarks !== sortWantsMarks) setSortWantsMarks(needsSortMarks);
  const view = arranged.tableProps.view;
  const hiddenCols = view?.value.hide;
  const showsBookQuote = kind === 'spot' || !hiddenCols?.includes('bid') || !hiddenCols?.includes('ask');
  const streamed = showsBookQuote && symbols.includes(market.symbol) ? [market.symbol] : [];
  useLiveMarketWatch(() => {
    if (streamed.length === 0) return () => undefined;
    const calm = calmly<LiveAction>(tell, (action) => (action.kind === 'frame' ? action.frame.kind : action.kind), FRAMES_EVERY_MS);
    const stop = watchDeskQuotes(
      backend,
      streamed,
      (frame) => calm.hear({ kind: 'frame', frame }),
      (symbol) => calm.hear({ kind: 'down', symbol }),
    );
    return () => {
      stop();
      calm.stop();
    };
  }, streamed.join(','));
  const order = useHeldOrder(arranged.rows, JSON.stringify([tableId, arranged.sorts, view?.value.filter]), arranged.sorts.length > 0);
  const rows = order.rows;
  const ownOrder = arranged.sorts.length === 0 && rows.length === listed.length;
  const backToOwnOrder = () => {
    if (!view) return;
    const { filter: _shown, ...kept } = view.value;
    view.onChange({ ...kept, sort: [] });
  };
  const emptyNote =
    movers === 'gainers'
      ? t(kind === 'spot' ? 'No spot gainers' : 'No gainers')
      : movers === 'losers'
        ? t(kind === 'spot' ? 'No spot losers' : 'No losers')
        : noOwnList
          ? userId === null
            ? t('Favourites signed out')
            : t('No favourites')
          : t('Empty list');
  const addTarget = shown ?? saved[0] ?? null;
  const targetName = addTarget?.name ?? t('New list name');

  const pick = (symbol: string) => {
    const row = rows.find((r) => r.id === symbol) ?? rowsOf([symbol], listing)[0]!;
    if (row.kind === kind) {
      choose(symbol);
      setRecent(rememberRecent(symbol));
    } else if (row.kind !== 'unlisted') navigate(deskPathOf(row.kind, symbol));
    else setNotice({ text: t('Not listed', { symbol: deskName(symbol), venue }) });
  };

  const save = async (update: Parameters<Lists['commit']>[0], done: Notice | null = null) => {
    setNotice(done);
    const outcome = await lists.commit(update);
    if (!outcome.ok) setNotice({ text: t('Not saved') });
    return outcome.ok;
  };
  const undo = async (from: Notice) => {
    if (from.undo && (await save(from.undo)) && from.show) setListId(from.show);
  };
  const removeFrom = (from: (typeof saved)[number], symbol: string) => {
    const was = placeOf(from, symbol);
    if (!was) return;
    void save((latest) => removeSymbol(latest, from.id, symbol), {
      text: t('Removed symbol', { symbol: deskName(symbol), list: from.name }),
      undo: (latest) => putSymbolBack(latest, from.id, symbol, was),
    });
  };
  const moveBy = (symbol: string, by: 1 | -1) => {
    if (!shown) return;
    if (!ownOrder) return setNotice({ text: t('Sorted, not moved', { list: shown.name }) });
    const to = symbols.indexOf(symbol) + by;
    if (to < 0 || to >= symbols.length) return;
    say(t('Moved to', { symbol: deskName(symbol), place: String(to + 1), count: String(symbols.length) }));
    void save((latest) => moveSymbol(latest, shown.id, symbol, by));
  };
  const placeAt = (symbol: string, target: string, after: boolean) => {
    if (shown) void save((latest) => placeSymbol(latest, shown.id, { symbol, target, after }));
  };
  const drag = useRowDrag({
    on: wide && shown !== null,
    blocked: ownOrder ? null : () => shown && setNotice({ text: t('Sorted, not moved', { list: shown.name }) }),
    drop: placeAt,
  });
  const walking = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onListKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || !(e.target instanceof Element) || typing(e.target)) return;
    if (e.target.closest('[role="menu"], .pdm-row-keys, thead, .lt-table-tools')) return;
    const here = e.target.closest<HTMLElement>('tr[data-symbol]')?.dataset.symbol;
    const step = { ArrowDown: 1 as const, ArrowUp: -1 as const }[e.key];
    const taken = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.altKey) {
      if (!step || !here || !shown) return;
      taken();
      return moveBy(here, step);
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && here && shown) {
      taken();
      const at = rows.findIndex((r) => r.id === here);
      const next = rows[at + 1] ?? rows[at - 1];
      if (next) pickKeyOf(table.current, next.id)?.focus();
      return removeFrom(shown, here);
    }
    if (!step || !deskKeysOn()) return;
    taken();
    const next = rowInDirection(rows, here ?? market.symbol, step, kind);
    if (!next) return;
    pickKeyOf(table.current, next.id)?.focus();
    clearTimeout(walking.current);
    if (e.repeat) walking.current = setTimeout(() => pick(next.id), PICK_WHILE_HELD_MS);
    else pick(next.id);
  };
  const add = async (symbol: string) => {
    const name = targetName;
    const id = addTarget?.id ?? null;
    let added = id;
    const saved = await save((latest) => {
      const into = (id && latest.find((l) => l.id === id)) || latest.find((l) => l.name === name);
      const all = into ? latest : createList(latest, name);
      const list = into ?? all[all.length - 1]!;
      added = list.id;
      return addSymbol(all, list.id, defaultSectionOf(list).id, symbol);
    });
    if (saved && added) setListId(added);
  };

  const canAdd = userId !== null && lists.status === 'ready';
  const addTo = (symbol: string, listId: string) =>
    void save((latest) => {
      const into = latest.find((l) => l.id === listId);
      return into ? addSymbol(latest, into.id, defaultSectionOf(into).id, symbol) : latest;
    });
  const createNamed = async (name: string) => {
    let made: string | null = null;
    const ok = await save((latest) => {
      const all = createList(latest, name);
      made = all[all.length - 1]!.id;
      return all;
    });
    if (ok && made) {
      setListId(made);
      setSwitching(false);
    }
    return ok;
  };
  const renameShown = async (name: string) => {
    if (!shown) return false;
    const ok = await save((latest) => renameList(latest, shown.id, name));
    if (ok) setSwitching(false);
    return ok;
  };
  const removeShown = () => {
    if (!shown) return;
    const at = saved.findIndex((l) => l.id === shown.id);
    setSwitching(false);
    setListId(builtIn);
    void save((latest) => deleteList(latest, shown.id), {
      text: t('Deleted list', { list: shown.name }),
      undo: (latest) => putListBack(latest, shown, at),
      show: shown.id,
    });
  };
  // A kept row was drawn earlier, so what its keys do goes through here to the lists and the order as they are now.
  const hands = useRef({ pick, moveBy, placeAt, removeFrom, add, addTo });
  hands.current = { pick, moveBy, placeAt, removeFrom, add, addTo };
  const pickNow = useCallback((symbol: string) => hands.current.pick(symbol), []);
  const moveItems = (symbol: string): MenuItemSpec[] => {
    if (!shown || !summit) return [];
    const first = symbols[0];
    const at = symbols.indexOf(symbol);
    return [
      {
        key: 'top',
        label: t('Move to top'),
        disabled: !ownOrder || at <= 0,
        onSelect: () => first !== undefined && hands.current.placeAt(symbol, first, false),
      },
      { key: 'up', label: t('Move one up'), hint: '⌥ ↑', disabled: !ownOrder || at <= 0, onSelect: () => hands.current.moveBy(symbol, -1) },
      {
        key: 'down',
        label: t('Move one down'),
        hint: '⌥ ↓',
        disabled: !ownOrder || at === symbols.length - 1,
        onSelect: () => hands.current.moveBy(symbol, 1),
      },
    ];
  };
  const rowItems = (symbol: string): MenuItemSpec[] =>
    !canAdd
      ? [{ key: 'signed-out', label: t('Lists signed out'), disabled: true, onSelect: () => undefined }]
      : saved.length === 0
        ? [{ key: 'add', label: t('Add to named', { list: t('New list name') }), onSelect: () => void hands.current.add(symbol) }]
        : saved.map((l) =>
            hasSymbol(l, symbol)
              ? {
                  key: `remove-${l.id}`,
                  label: t('Remove from named', { list: l.name }),
                  onSelect: () => hands.current.removeFrom(l, symbol),
                }
              : { key: `add-${l.id}`, label: t('Add to named', { list: l.name }), onSelect: () => hands.current.addTo(symbol, l.id) },
          );

  const onList = (symbol: string) => (addTarget ? hasSymbol(addTarget, symbol) : false);

  const headKeys = (
    <Button
      tone="bare"
      className="pdm-add"
      aria-label={t('Add to list', { list: targetName })}
      title={t('Add')}
      onClick={() => setSearching('add')}
      data-testid="perps-watchlist-add"
    >
      <Plus aria-hidden="true" />
    </Button>
  );
  const titleRow = (
    <div className="pdm-head" ref={head}>
      <Button
        ref={listKey}
        tone="bare"
        className="watchlist-title"
        aria-haspopup="menu"
        aria-expanded={switching}
        aria-label={t('Switch watchlist', { name: title })}
        title={nameInHead ? title : undefined}
        onClick={() => setSwitching((open) => !open)}
        data-testid="perps-watchlist-switch"
      >
        <span data-panel-title="">{title}</span>
        <DeskIcon name="chevron" />
      </Button>
      {wide && shown && !ownOrder ? (
        <Button
          tone={nameInHead ? 'bare' : 'quiet'}
          size="sm"
          className="pdm-own-order"
          aria-label={t('Back to own order', { list: shown.name })}
          title={nameInHead ? t('My order') : undefined}
          onClick={backToOwnOrder}
          data-testid="perps-watchlist-own-order"
        >
          {nameInHead ? <ListRestart aria-hidden="true" /> : t('My order')}
        </Button>
      ) : null}
      {keys ? createPortal(headKeys, keys) : headKeys}
    </div>
  );
  const current = shown?.id ?? (movers || noOwnList ? listId : builtIn);
  const dayFigures: Column<DeskRow>[] = [
    {
      key: 'dayChange',
      label: t('Change'),
      align: 'end',
      sortType: 'decimal',
      sortLabel: t('Sort by', { column: t('Change') }),
      cell: (r) => (
        <>
          <LiveMark symbol={r.id} read={r.mark}>
            {(price) => <Pct value={signed(moveSince(r.dayOpen, price)?.change ?? r.dayChange)} />}
          </LiveMark>
          <SinceClose at={r.closedAt} />
        </>
      ),
    },
    {
      key: 'dayChangePct',
      label: t('Change percent'),
      align: 'end',
      sortType: 'decimal',
      sortLabel: t('Sort by', { column: t('Change percent') }),
      cell: (r) => (
        <>
          <LiveMark symbol={r.id} read={r.mark}>
            {(price) => <Pct value={pctText(moveSince(r.dayOpen, price)?.changePct ?? r.dayChangePct)} />}
          </LiveMark>
          <SinceClose at={r.closedAt} />
        </>
      ),
    },
  ];
  const tickingPrice: Column<DeskRow> = {
    key: 'price',
    label: t(kind === 'spot' ? 'Last' : 'Mark'),
    align: 'end',
    sortType: 'decimal',
    cell: (r) => (
      <>
        {r.kind !== kind && r.mark !== null ? <small className="pdm-figure">{t(r.kind === 'spot' ? 'Last' : 'Mark')}</small> : null}
        <LiveMark symbol={r.id} read={r.mark}>
          {(price) => <TickPrice value={price} />}
        </LiveMark>
      </>
    ),
  };
  const figuresOf = (symbol: string) => {
    const [quote] = quotesOf(read.status === 'ready' ? read.data : null, null, [symbol])?.quotes ?? [];
    const row = rowOf(symbol, listing, tickers, quote ? quoteRows([symbol], { quotes: [quote] }, live)[0] : undefined);
    return { price: row.mark, dayChangePct: row.dayChangePct, dayOpen: row.dayOpen, closedAt: row.closedAt };
  };
  return (
    <Popover open={searching !== null} onOpenChange={(open) => (open ? undefined : setSearching(null))}>
      <div
        className="pdm"
        data-testid="perps-watchlist"
        data-short={short ? (nameInHead ? 'head' : 'list') : undefined}
        data-own-search={wide ? '' : undefined}
        onKeyDown={(e) => {
          if (!wide || e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || typing(e.target) || searching) return;
          e.preventDefault();
          e.stopPropagation();
          setSearching('find');
        }}
      >
        {nameInHead && titleAt ? createPortal(titleRow, titleAt) : titleRow}
        {switching ? (
          <WatchlistMenu
            id={listMenu}
            under={listKey}
            over={table}
            lists={lists}
            signedIn={userId !== null}
            current={current}
            builtIn={[
              { id: listOfTab('all', null, builtIn), name: builtInName },
              { id: listOfTab('gainers', null, builtIn), name: t('Gainers') },
              { id: listOfTab('losers', null, builtIn), name: t('Losers') },
            ]}
            favourites={{ id: listOfTab('favourites', null, builtIn), name: t('Favourites') }}
            currentName={shown?.name ?? null}
            onCreate={createNamed}
            onRename={renameShown}
            onDelete={removeShown}
            onPick={(id) => {
              setNotice(null);
              setListId(id);
              setSwitching(false);
              if (wide) listKey.current?.focus();
            }}
          />
        ) : null}
        {notice ? (
          <div className="pdm-notice" data-undo={notice.undo ? '' : undefined}>
            <p role="status" data-testid="perps-watchlist-notice">
              {notice.text}
            </p>
            {notice.undo ? (
              <Button tone="quiet" size="sm" onClick={() => void undo(notice)} data-testid="perps-watchlist-undo">
                {t('Undo')}
              </Button>
            ) : null}
          </div>
        ) : null}
        <p className="sr-only" role="status">
          {said}
        </p>
        {wide && oldSince !== null && !notice ? (
          <p className="pdm-notice" role="status" data-testid="perps-watchlist-old">
            {t('Prices stopped', { time: clockTime(oldSince, timeZone, { seconds: true }) })}
          </p>
        ) : null}
        <div
          className="pdm-table"
          data-testid="venue-contract-list"
          ref={table}
          data-own={wide && shown ? '' : undefined}
          data-moving={drag.moving ? '' : undefined}
          onKeyDownCapture={(e) => {
            order.touched();
            onListKey(e);
          }}
          onPointerMove={(e) => e.pointerType !== 'touch' && order.touched()}
          onPointerDownCapture={drag.onPointerDown}
        >
          <MarketTable<DeskRow>
            labels={{
              caption: t('Markets'),
              market: t('Market'),
              ...(wide ? {} : { price: t('Mark') }),
              sort: {
                group: t('Sort list'),
                highFirst: t('Highest first'),
                lowFirst: t('Lowest first'),
                aToZ: t('A to Z'),
                zToA: t('Z to A'),
              },
            }}
            rows={rows}
            loadingRows={opening ? 4 : undefined}
            numbered={t('Rank')}
            lead={wide ? [...dayFigures, tickingPrice] : dayFigures}
            columns={[
              {
                key: 'dayVolume',
                label: t('Volume'),
                align: 'end',
                sortType: 'decimal',
                sortLabel: t('Sort by', { column: t('Volume') }),
                cell: (r) => <span className="lt-num">{shownValue(r.dayVolume)}</span>,
              },
              {
                key: 'averageVolume',
                label: t('Average volume'),
                align: 'end',
                cell: (r) => (r.market ? <DailyFigure symbol={r.id} figure="averageVolume" /> : '—'),
              },
              { key: 'bid', label: t('Bid'), align: 'end', cell: (r) => <span className="lt-num">{displayAmount(r.bid)}</span> },
              { key: 'ask', label: t('Ask'), align: 'end', cell: (r) => <span className="lt-num">{displayAmount(r.ask)}</span> },
              {
                key: 'range',
                label: t('Year range'),
                align: 'end',
                cell: (r) => (r.market ? <DailyFigure symbol={r.id} figure="range" /> : '—'),
              },
              {
                key: 'funding',
                label: t('Funding'),
                align: 'end',
                sortType: 'decimal',
                sortLabel: t('Sort by', { column: t('Funding') }),
                cell: (r) =>
                  r.fundingPct === null ? (
                    '—'
                  ) : (
                    <span className="lt-num" data-sign={r.fundingPct.startsWith('-') ? 'down' : 'up'}>
                      {t('Funding value', { percent: r.fundingPct })}
                    </span>
                  ),
              },
              {
                key: 'openInterest',
                label: t('Open interest'),
                align: 'end',
                sortType: 'decimal',
                sortLabel: t('Sort by', { column: t('Open interest') }),
                cell: (r) => <span className="lt-num">{shownValue(r.openInterest)}</span>,
              },
            ]}
            view={view}
            keep={{ same: drawnAlike, drawnFrom: [t, wide, kind, venue, saved, shown, ownOrder, canAdd, summit, drag.moving] }}
            action={(r) => (
              <RowKeys
                symbol={r.id}
                own={
                  shown && !summit
                    ? {
                        list: shown.name,
                        up: ownOrder && r.id !== symbols[0],
                        down: ownOrder && r.id !== symbols[symbols.length - 1],
                        move: (by) => hands.current.moveBy(r.id, by),
                        remove: () => hands.current.removeFrom(shown, r.id),
                      }
                    : null
                }
                menu={() => [...moveItems(r.id), ...rowItems(r.id)]}
              />
            )}
            actionLabel={t('Edit list')}
            selected={market.symbol}
            onSelect={pickNow}
            pickLabel={(r) => t('Contract on venue', { symbol: deskName(r.id), venue })}
            rowMarks={(r) => ({
              'data-symbol': r.id,
              'data-kind': r.kind,
              'data-halted': r.halted ? 'yes' : undefined,
              'data-since': r.closedAt === null ? undefined : '',
              'data-dragged': drag.moving?.symbol === r.id ? '' : undefined,
              'data-drop': drag.moving?.target === r.id ? (drag.moving.after ? 'after' : 'before') : undefined,
            })}
            empty={<p className="pdm-empty">{emptyNote}</p>}
            dense
            scroll
            mode="pro"
          />
          <p className="pdm-test"></p>
        </div>
        {short && rows.length > 0 ? null : (
          <Button
            tone="bare"
            className="pdm-foot-add"
            aria-label={t('Add to list', { list: targetName })}
            onClick={() => setSearching('add')}
            data-testid="perps-watchlist-add-foot"
          >
            <Plus aria-hidden="true" />
            <span>{t('Add')}</span>
          </Button>
        )}
        {searching ? (
          <MarketSearch
            anchor={head}
            listing={listing}
            kind={kind}
            recent={recent}
            venue={venue}
            listName={canAdd ? targetName : null}
            adding={canAdd && searching === 'add'}
            figures={wide ? figuresOf : undefined}
            onList={onList}
            pick={(hit) => {
              setSearching(null);
              pick(hit.symbol);
            }}
            add={(hit, stay) => {
              if (!stay) setSearching(null);
              void add(hit.symbol);
            }}
            close={() => setSearching(null)}
          />
        ) : null}
      </div>
    </Popover>
  );
}

function RowKeys({
  symbol,
  own,
  menu,
}: {
  symbol: string;
  own: { list: string; up: boolean; down: boolean; move: (by: 1 | -1) => void; remove: () => void } | null;
  menu: readonly MenuItemSpec[] | (() => readonly MenuItemSpec[]);
}) {
  const { t } = deskMarketsCopy.useCopy();
  const summit = useSummit();
  return (
    <span className="pdm-row-keys" data-lit-keys={summit ? 'watchlist' : undefined}>
      {own ? (
        <>
          <Button
            tone="quiet"
            size="sm"
            disabled={!own.up}
            aria-label={t('Move up', { symbol: deskName(symbol) })}
            onClick={() => own.move(-1)}
          >
            <ArrowUp aria-hidden="true" />
          </Button>
          <Button
            tone="quiet"
            size="sm"
            disabled={!own.down}
            aria-label={t('Move down', { symbol: deskName(symbol) })}
            onClick={() => own.move(1)}
          >
            <ArrowDown aria-hidden="true" />
          </Button>
          <Button tone="quiet" size="sm" aria-label={t('Remove symbol', { symbol: deskName(symbol), list: own.list })} onClick={own.remove}>
            <X aria-hidden="true" />
          </Button>
        </>
      ) : null}
      <Menu
        tone="quiet"
        lazy
        size="sm"
        align="end"
        triggerLabel={t('Row menu', { symbol: deskName(symbol) })}
        label={<DeskIcon name="kebab" />}
        testId="perps-watchlist-row-menu"
        items={menu}
      />
    </span>
  );
}

const pickKeyOf = (table: HTMLElement | null, symbol: string) =>
  [...(table?.querySelectorAll<HTMLElement>('tr[data-symbol]') ?? [])]
    .find((row) => row.dataset.symbol === symbol)
    ?.querySelector<HTMLElement>('.lt-market-pick') ?? null;
