import { useMemo, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { Button, ButtonLink, MarketTable, Menu, Pct, Popover, PopoverTrigger, Segmented, type MenuItemSpec } from '@intafaced/ui/lit';
import { TextField } from '@intafaced/ui/lit/templates';
import { navigate } from '../../../app/location';
import { fmtPct, useDataEnv, useVenueMarketStates, useVenueTickers, venuePrices } from '../../../data';
import { useSession } from '../../../features/session/session';
import { displayAmount } from '../../../shared/money';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { TestMark } from '../../../features/trade/venue/VenueKit';
import { liveMarket } from '../../../features/trade/venue/live-market';
import { useLiveMarketWatch } from '../../../shared/live-market-watch';
import { useDeskTable } from '../../../features/trade/venue/table-view';
import {
  addSymbol,
  createList,
  defaultSectionOf,
  hasSymbol,
  moveSymbol,
  removeSymbol,
  renameList,
  symbolsOf,
  useWatchlists,
} from '../../../features/watchlists';
import { DeskIcon } from './desk-icons';
import { DailyFigure, shownValue } from './market-figures';
import { deskQuotesBackend, quotesFromVenue, watchDeskQuotes, type DeskQuotes } from './quotes/desk-quotes-adapter';
import { liveReducer, quoteRows } from './quotes/desk-quotes-state';
import { deskMarketsCopy } from './markets-copy';
import { MarketSearch } from './market-search';
import { usePopover } from './popover';
import {
  DESK_ROW_KEYS,
  FAVOURITES_LIST,
  listOfTab,
  MARKETS_TABS,
  moversOf,
  moversOpening,
  PERPS_LIST,
  SPOT_LIST,
  deskPathOf,
  isVenueList,
  readRecent,
  rememberRecent,
  rowsOf,
  type DeskRow,
  tabOf,
  type MarketsTab,
  type Tickers,
} from './markets-logic';
import type { DeskKind } from './layouts';
import './markets.css';

type Lists = ReturnType<typeof useWatchlists>;

const NO_TICKERS: Tickers = {};
const TAB_WORDS = { all: 'All', favourites: 'Favourites', gainers: 'Gainers', losers: 'Losers' } as const satisfies Record<
  MarketsTab,
  string
>;
/**
 * The contract's quotes for `symbols` from the venue's two shared reads; none until the tickers answer. An answer the
 * contract refuses leaves every quote unknown (a dash), never a made-up figure.
 */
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
/** A signed move in the price's own digits ("+12.5"); null when unknown. */
const signed = (change: string | null) =>
  change === null ? null : change.startsWith('-') ? `−${displayAmount(change.slice(1))}` : `+${displayAmount(change)}`;

/**
 * The perp desk's markets column, ported from the redesign's watchlist panel: the list's name with its switcher (the
 * venue's perpetuals, then the person's own watchlists), numbered rows with sortable headers on the kit's MarketTable (a
 * grid named Markets; the picked market's row tinted), and "+" in the head, before ⋮, and "+ Add" at the foot, each adding a market to the list. A row shows its market's day: the change in
 * money and percent, the mark and the value traded, then the figures the panel scrolls to. On a person's own list a row
 * also moves up or down and comes off the list; the account keeps both, and the panel keeps which list it shows. The search key opens the market search
 * (filter chips All, Perps and Spot; Recent and Popular groups) on the kit's popover under the column's head, drawn over
 * the workspace so a column narrower than it never clips it. A perpetual
 * opens on this desk; a spot pair opens its own desk; a saved symbol the venue doesn't list now says so.
 */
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
  /** The markets of the desk's kind, in the venue's order: its own list. */
  perps: readonly VenueMarket[];
  market: VenueMarket;
  choose: (symbol: string) => void;
  /** The place for the search key in the panel's row; absent, it sits beside the list's name. */
  keys?: HTMLElement | null;
  /** The desk's market kind: a row of it opens on this desk, a row of the other kind on its own desk. */
  kind?: DeskKind;
  /** The list the panel shows, kept with the layout; the venue's markets of the desk's kind when none was picked. */
  list?: string;
  showList: (id: string) => void;
}) {
  const { t } = deskMarketsCopy.useCopy();
  const builtIn = kind === 'spot' ? SPOT_LIST : PERPS_LIST;
  const builtInName = kind === 'spot' ? t('Spot') : t('Perpetuals');
  const listId = list === undefined || isVenueList(list) ? builtIn : list;
  const { userId } = useSession();
  const lists = useWatchlists();
  const [searching, setSearching] = useState<'openFromHead' | 'addFromAddKey' | null>(null);
  const head = useRef<HTMLDivElement>(null);
  const [switching, setSwitching] = useState(false);
  const { id: listMenu, key: listKey } = usePopover(switching, () => setSwitching(false));
  const [notice, setNotice] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>(() => readRecent());
  const venue = status.venue.displayName;

  const saved = lists.status === 'ready' ? lists.value : [];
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
    () => (shown ? symbolsOf(shown) : opening || noOwnList ? [] : perps.map((m) => m.symbol)),
    [shown, opening, noOwnList, perps],
  );
  const read = useVenueTickers();
  const states = useVenueMarketStates();
  const tickers = useMemo(() => {
    const prices = venuePrices(read);
    return prices.status === 'ready' ? prices.data : NO_TICKERS;
  }, [read]);
  // The rows' quotes through the desk contract's one adapter: its `markets.quotes` answer from the venue's tickers and
  // market states (the app's shared reads), moved between reads by the picked market's book and trades on svc-ws.
  const snapshot = useMemo(
    () => quotesOf(read.status === 'ready' ? read.data : null, states.status === 'ready' ? states.data : null, symbols),
    [read, states, symbols],
  );
  const env = useDataEnv();
  const backend = useMemo(() => deskQuotesBackend(env.api, liveMarket), [env]);
  const [live, tell] = useReducer(liveReducer, {});
  const streamed = symbols.includes(market.symbol) ? [market.symbol] : [];
  useLiveMarketWatch(
    () =>
      watchDeskQuotes(
        backend,
        streamed,
        (frame) => tell({ kind: 'frame', frame }),
        (symbol) => tell({ kind: 'down', symbol }),
      ),
    streamed.join(','),
  );
  const quotes = useMemo(() => quoteRows(symbols, snapshot, live), [symbols, snapshot, live]);
  const listed = useMemo(() => {
    const all = rowsOf(symbols, listing, tickers, quotes).map((r) =>
      r.halted ? { ...r, name: t('Halted name', { symbol: r.name ?? r.id }) } : r,
    );
    return movers ? moversOf(all, movers) : all;
  }, [symbols, listing, tickers, quotes, movers, t]);
  const arranged = useDeskTable(
    `watchlist:${shown?.id ?? (movers ? listId : builtIn)}`,
    listed,
    DESK_ROW_KEYS,
    true,
    movers ? moversOpening(movers) : null,
    [],
  );
  const rows = arranged.rows;
  const ownOrder = arranged.sorts.length === 0 && rows.length === listed.length;
  const emptyNote =
    movers === 'gainers'
      ? t(kind === 'spot' ? 'No spot gainers' : 'No gainers', { venue })
      : movers === 'losers'
        ? t(kind === 'spot' ? 'No spot losers' : 'No losers', { venue })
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
    else setNotice(t('Not listed', { symbol, venue }));
  };

  const save = async (update: Parameters<Lists['commit']>[0]) => {
    setNotice(null);
    const outcome = await lists.commit(update);
    if (!outcome.ok) setNotice(t('Not saved', { code: outcome.code }));
    return outcome.ok;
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
  const rowItems = (symbol: string): MenuItemSpec[] =>
    !canAdd
      ? [{ key: 'signed-out', label: t('Lists signed out'), disabled: true, onSelect: () => undefined }]
      : saved.length === 0
        ? [{ key: 'add', label: t('Add to named', { list: t('New list name') }), onSelect: () => void add(symbol) }]
        : saved.map((l) =>
            hasSymbol(l, symbol)
              ? {
                  key: `remove-${l.id}`,
                  label: t('Remove from named', { list: l.name }),
                  onSelect: () => void save((latest) => removeSymbol(latest, l.id, symbol)),
                }
              : { key: `add-${l.id}`, label: t('Add to named', { list: l.name }), onSelect: () => addTo(symbol, l.id) },
          );

  const onList = (symbol: string) => (addTarget ? hasSymbol(addTarget, symbol) : false);

  const searchKey = (
    <PopoverTrigger
      render={<Button tone="bare" className="chrome-search" />}
      aria-label={t('Search markets')}
      title={t('Search markets')}
      data-testid="perps-market-search-open"
    >
      <DeskIcon name="search" />
    </PopoverTrigger>
  );
  // The redesign's "+" before ⋮ in the list's head (S01): it opens the search to add a market to the list.
  const headKeys = (
    <>
      {searchKey}
      <Button
        tone="bare"
        className="pdm-add"
        aria-label={t('Add to list', { list: targetName })}
        title={t('Add')}
        onClick={() => setSearching('addFromAddKey')}
        data-testid="perps-watchlist-add"
      >
        <Plus aria-hidden="true" />
      </Button>
    </>
  );
  return (
    <Popover open={searching !== null} onOpenChange={(open) => setSearching(open ? (searching ?? 'openFromHead') : null)}>
      <div className="pdm" data-testid="perps-watchlist">
        <div className="pdm-head" ref={head}>
          <Button
            ref={listKey}
            tone="bare"
            className="watchlist-title"
            aria-haspopup="menu"
            aria-expanded={switching}
            aria-label={t('Switch watchlist', { name: title })}
            onClick={() => setSwitching((open) => !open)}
            data-testid="perps-watchlist-switch"
          >
            <span data-panel-title="">{title}</span>
            <DeskIcon name="chevron" />
          </Button>
          {keys ? createPortal(headKeys, keys) : headKeys}
        </div>
        <Segmented<MarketsTab>
          className="pdm-tabs"
          label={t('Market tabs')}
          marks={{ 'data-testid': 'perps-markets-tabs' }}
          options={MARKETS_TABS.map((value) => ({ value, label: t(TAB_WORDS[value]) }))}
          value={tab}
          onChange={(next) => {
            setSwitching(false);
            setNotice(null);
            setListId(listOfTab(next, saved[0]?.id ?? null, builtIn));
          }}
        />
        {switching ? (
          <ListMenu
            id={listMenu}
            lists={lists}
            signedIn={userId !== null}
            current={shown?.id ?? builtIn}
            builtIn={{ id: builtIn, name: builtInName }}
            currentName={shown?.name ?? null}
            onCreate={createNamed}
            onRename={renameShown}
            onPick={(id) => {
              setListId(id);
              setSwitching(false);
            }}
          />
        ) : null}
        {notice ? (
          <p className="pdm-notice" role="status" data-testid="perps-watchlist-notice">
            {notice}
          </p>
        ) : null}
        <div className="pdm-table" data-testid="venue-contract-list">
          <MarketTable<DeskRow>
            labels={{
              caption: t('Markets'),
              market: t('Market'),
              price: t('Mark'),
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
            lead={[
              {
                key: 'dayChange',
                label: t('Change'),
                align: 'end',
                sortType: 'decimal',
                sortLabel: t('Sort by', { column: t('Change') }),
                cell: (r) => <Pct value={signed(r.dayChange)} />,
              },
              {
                key: 'dayChangePct',
                label: t('Change percent'),
                align: 'end',
                sortType: 'decimal',
                sortLabel: t('Sort by', { column: t('Change percent') }),
                cell: (r) => <Pct value={r.dayChangePct === null ? null : fmtPct(r.dayChangePct)} />,
              },
            ]}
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
            view={arranged.tableProps.view}
            action={(r) => (
              <RowKeys
                symbol={r.id}
                own={
                  shown
                    ? {
                        list: shown.name,
                        up: ownOrder && r.id !== symbols[0],
                        down: ownOrder && r.id !== symbols[symbols.length - 1],
                        move: (by) => void save((latest) => moveSymbol(latest, shown.id, r.id, by)),
                        remove: () => void save((latest) => removeSymbol(latest, shown.id, r.id)),
                      }
                    : null
                }
                menu={rowItems(r.id)}
              />
            )}
            actionLabel={t('Edit list')}
            selected={market.symbol}
            onSelect={pick}
            pickLabel={(r) => t('Contract on venue', { symbol: r.id, venue })}
            rowMarks={(r) => ({ 'data-symbol': r.id, 'data-kind': r.kind, 'data-halted': r.halted ? 'yes' : undefined })}
            empty={<p className="pdm-empty">{emptyNote}</p>}
            dense
            scroll
            mode="pro"
          />
          <p className="pdm-test">
            <TestMark test={status.test} />
          </p>
        </div>
        {/* The redesign's list keeps "+ Add" at its foot too, a 40px row under its rows, beside the head's "+". */}
        <Button
          tone="bare"
          className="pdm-foot-add"
          aria-label={t('Add to list', { list: targetName })}
          onClick={() => setSearching('addFromAddKey')}
          data-testid="perps-watchlist-add-foot"
        >
          <Plus aria-hidden="true" />
          <span>{t('Add')}</span>
        </Button>
        {searching ? (
          <MarketSearch
            anchor={head}
            listing={listing}
            kind={kind}
            recent={recent}
            venue={venue}
            listName={canAdd ? targetName : null}
            adding={canAdd && searching === 'addFromAddKey'}
            onList={onList}
            pick={(hit) => {
              setSearching(null);
              pick(hit.symbol);
            }}
            add={(hit) => {
              if (searching === 'addFromAddKey') setSearching(null);
              void add(hit.symbol);
            }}
            close={() => setSearching(null)}
          />
        ) : null}
      </div>
    </Popover>
  );
}

/** What a person does to a row: on their own list, move it one place up or down or take it off; on any list, its menu. */
function RowKeys({
  symbol,
  own,
  menu,
}: {
  symbol: string;
  own: { list: string; up: boolean; down: boolean; move: (by: 1 | -1) => void; remove: () => void } | null;
  menu: readonly MenuItemSpec[];
}) {
  const { t } = deskMarketsCopy.useCopy();
  return (
    <span className="pdm-row-keys">
      {own ? (
        <>
          <Button tone="quiet" size="sm" disabled={!own.up} aria-label={t('Move up', { symbol })} onClick={() => own.move(-1)}>
            <ArrowUp aria-hidden="true" />
          </Button>
          <Button tone="quiet" size="sm" disabled={!own.down} aria-label={t('Move down', { symbol })} onClick={() => own.move(1)}>
            <ArrowDown aria-hidden="true" />
          </Button>
          <Button tone="quiet" size="sm" aria-label={t('Remove symbol', { symbol, list: own.list })} onClick={own.remove}>
            <X aria-hidden="true" />
          </Button>
        </>
      ) : null}
      <Menu
        tone="quiet"
        size="sm"
        align="end"
        triggerLabel={t('Row menu', { symbol })}
        label={<DeskIcon name="kebab" />}
        testId="perps-watchlist-row-menu"
        items={menu}
      />
    </span>
  );
}

/** The list switcher: the venue's perpetuals, then each saved watchlist; signed out, a way to sign in. */
function ListMenu({
  id,
  lists,
  signedIn,
  current,
  builtIn,
  currentName,
  onCreate,
  onRename,
  onPick,
}: {
  id: string;
  lists: Lists;
  signedIn: boolean;
  current: string;
  /** The venue's own list of the desk's kind, first in the menu. */
  builtIn: { id: string; name: string };
  /** The person's own list on screen, which can be renamed; null on the venue's perpetuals. */
  currentName: string | null;
  onCreate: (name: string) => Promise<boolean>;
  onRename: (name: string) => Promise<boolean>;
  onPick: (id: string) => void;
}) {
  const { t } = deskMarketsCopy.useCopy();
  const [naming, setNaming] = useState<'new' | 'rename' | null>(null);
  const [name, setName] = useState('');
  const editable = signedIn && lists.status === 'ready';
  const startNaming = (kind: 'new' | 'rename') => {
    setNaming(kind);
    setName(kind === 'rename' ? (currentName ?? '') : '');
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (name.trim() === '' || naming === null) return;
    if (await (naming === 'new' ? onCreate : onRename)(name)) setNaming(null);
  };
  const here = typeof location === 'undefined' ? '/trade/perps' : location.pathname + location.search;
  const items = [builtIn, ...(lists.status === 'ready' ? lists.value : [])];
  return (
    <div
      id={id}
      className="pdm-menu"
      data-lit-keys="menu"
      role={naming === null ? 'menu' : 'dialog'}
      aria-label={t('Watchlists')}
      data-testid="perps-watchlist-menu"
    >
      {items.map((item, i) => (
        <Button
          key={item.id}
          tone="quiet"
          size="sm"
          role="menuitemradio"
          aria-checked={item.id === current}
          autoFocus={i === 0}
          onClick={() => onPick(item.id)}
        >
          {item.name}
        </Button>
      ))}
      {editable && naming === null ? (
        <>
          <Button tone="quiet" size="sm" role="menuitem" onClick={() => startNaming('new')} data-testid="perps-watchlist-new">
            <Plus aria-hidden="true" /> {t('New list')}
          </Button>
          {currentName !== null ? (
            <Button tone="quiet" size="sm" role="menuitem" onClick={() => startNaming('rename')} data-testid="perps-watchlist-rename">
              {t('Rename list', { name: currentName })}
            </Button>
          ) : null}
        </>
      ) : null}
      {editable && naming !== null ? (
        <form className="pdm-name" data-lit-fields="fill" onSubmit={(event) => void submit(event)} data-testid="perps-watchlist-name">
          <TextField label={t('List name')} value={name} onChange={setName} maxLength={40} autoFocus autoComplete="off" />
          <span className="pdm-name-keys">
            <Button tone="primary" size="sm" type="submit" disabled={name.trim() === ''}>
              {t('Save name')}
            </Button>
            <Button tone="quiet" size="sm" type="button" onClick={() => setNaming(null)}>
              {t('Cancel')}
            </Button>
          </span>
        </form>
      ) : null}
      {!signedIn ? (
        <p className="pdm-menu-note">
          {t('Lists signed out')}{' '}
          <ButtonLink size="sm" tone="quiet" href={`/login?redirect=${encodeURIComponent(here)}`}>
            {t('Sign in')}
          </ButtonLink>
        </p>
      ) : lists.status === 'error' ? (
        <p className="pdm-menu-note" role="alert">
          {t('Lists failed')}{' '}
          <Button size="sm" tone="quiet" onClick={lists.reload}>
            {t('Try again')}
          </Button>
        </p>
      ) : null}
    </div>
  );
}
