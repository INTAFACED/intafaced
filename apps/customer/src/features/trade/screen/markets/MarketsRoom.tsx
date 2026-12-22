import { Suspense, useCallback, useId, useMemo, useRef, useState, type RefObject } from 'react';
import { Fail, Icon, Key, Note, PaneRow, PaneTabs, Seg, SearchInput, Skel, Workspace, type SortState } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/markets.css';
import { AppScope } from '../../../../shared/app-system';
import { useDetailsPane } from '../../../../shared/details-pane';
import { useMarketAccount } from '../../../../shared/market-account';
import { TRADE_HISTORY_HREF } from '../../../../shared/trade-history';
import { useSearchField } from '../../../../shared/search-entry';
import { useWhenSet } from '../../../../shared/outside';
import { useWorkspace } from '../../../../shared/trace';
import type { ScreenProps } from '../../../../app/screen-types';
import { MarketAccountScope } from '../../../home';
import { useSession } from '../../../session';
import { assetName, marketsCopy } from './copy';
import {
  isHiddenPath,
  marketName,
  navigate,
  refusalCopy,
  sharedNames,
  useFavorites,
  useMarketCatalogue,
  useVenueMarketStates,
  venueListingStatuses,
  venueMarketRow,
  type MarketData,
} from './deps';
import { isSeparateFromSpot, useListingStatus } from './listing-status';
import { ImpactPane, MovesPane, RiskPane } from './RoomOverview';
import { RoomSide } from './RoomSide';
import { CostLadder, FuturesPane, HourTable } from '../venue-trade/VisitorMarket';
import { RoomTable } from './RoomTable';
import { accountFacts, firstChoice, leadMarkets } from './room-model';
import { entriesFor, isAnnounced, isPaused, visibleEntries, type Entry, type FavoriteControl } from './select';
import { TradeAccess } from './TradeAccess';
import { applyAddress, browserStorage, isSortColumn, queryFromAddress, readView, viewKey, writeView, type ViewState } from './view-state';
import { Freshness, NotOffered } from './notes';

type Filter = 'all' | 'favorites' | 'held' | 'spot' | 'perps' | 'gainers' | 'losers';

type Find = { query: string; setQuery: (query: string) => void; typing: RefObject<boolean> };

export function MarketsRoom(props: ScreenProps) {
  const { t } = marketsCopy.useCopy();
  const [query, setQuery] = useState(() => queryFromAddress(props.search));
  const typing = useRef(false);
  return (
    <AppScope>
      <div className="mk-room" data-testid="if-markets">
        <Suspense fallback={<Skel rows={12} label={t('Loading')} />}>
          <MarketAccountScope>
            <Room {...props} find={{ query, setQuery, typing }} />
          </MarketAccountScope>
        </Suspense>
      </div>
    </AppScope>
  );
}

function Room({ path, search, find }: ScreenProps & { find: Find }) {
  const { query, setQuery, typing } = find;
  const copy = marketsCopy.useCopy();
  const { t } = copy;
  const { userId } = useSession();
  const account = useMarketAccount();
  const { favorites, isFavorite, toggle } = useFavorites(userId);
  const { markets, tickers } = useMarketCatalogue();
  const venueStates = useVenueMarketStates();
  const ownStatuses = useListingStatus();
  const statuses = useMemo(
    () => (venueStates.status === 'ready' ? venueListingStatuses(venueStates.data) : ownStatuses),
    [venueStates, ownStatuses],
  );
  const storageKey = viewKey(userId);
  const [view, setView] = useState<ViewState>(() => applyAddress(readView(browserStorage(), storageKey), search));
  const [filter, setFilter] = useState<Filter>(() => {
    if (/[?&]tab=favorites\b/.test(search)) return 'favorites';
    if (view.chip === 'gainers' || view.chip === 'losers') return view.chip;
    if (/[?&]tab=/.test(search)) return view.tab;
    try {
      return browserStorage()?.getItem(storageKey) ? view.tab : 'all';
    } catch {
      return 'all';
    }
  });
  const [sort, setSort] = useState<SortState | null>(view.sort);
  const [chosen, setChosen] = useState<string | null>(null);
  const [closed, close] = useDetailsPane(userId);
  const { work, remember: keepWork } = useWorkspace(account.scope);
  const searchId = useId();
  const keepCursor = useCallback(
    (field: HTMLInputElement | null) => {
      if (field && typing.current) field.focus();
    },
    [typing],
  );
  const top = useRef<HTMLDivElement>(null);
  useWhenSet(/[?&]tab=favorites\b/.test(search) ? search : null, () => {
    setQuery('');
    setFilter('favorites');
  });

  const remember = (patch: Partial<ViewState>) => {
    const next = { ...view, ...patch };
    setView(next);
    writeView(browserStorage(), storageKey, next);
  };
  const choose = (next: Filter) => {
    setFilter(next);
    if (next !== 'favorites' && /[?&]tab=favorites\b/.test(search)) navigate(path, true);
    if (next === 'gainers' || next === 'losers') remember({ tab: 'all', chip: next });
    else if (next !== 'held') remember({ tab: next, chip: 'all' });
  };
  useSearchField((by, { target }) => {
    const elsewhere = top.current?.closest('[inert]') || (target instanceof Element && target.closest('dialog, [role="dialog"]'));
    return by === 'slash' && !elsewhere ? document.getElementById(searchId) : null;
  });

  const tickerMap = tickers.status === 'ready' ? tickers.data : undefined;
  const everyEntry = useMemo(
    () =>
      markets.status === 'ready'
        ? entriesFor(
            markets.data.filter((market) => !isSeparateFromSpot(statuses, market.symbol)),
            tickerMap,
            { includePaused: true },
          )
        : [],
    [markets, tickerMap, statuses],
  );
  const openEntries = useMemo(() => everyEntry.filter((entry) => !isPaused(entry) || isAnnounced(entry.market)), [everyEntry]);
  const hasPaused = openEntries.length < everyEntry.length;
  const perpEntries = useMemo<Entry[]>(() => {
    if (venueStates.status !== 'ready') return [];
    const perps = venueStates.data.value.markets.filter((m) => m.kind === 'perpetual');
    const shared = sharedNames(perps.map((m) => m.symbol));
    return perps.map((m) => ({
      market: venueMarketRow(m),
      ticker: tickerMap?.[m.symbol],
      perp: { maxLeverage: m.maxLeverage ?? null, funding1h: m.funding1h ?? null, openInterest: m.openInterest ?? null },
      readsLikeAnother: shared.has(marketName(m.symbol)),
    }));
  }, [venueStates, tickerMap]);
  const spotPool = view.status === 'open' ? openEntries : everyEntry;
  const allPool = useMemo(() => [...spotPool, ...perpEntries], [spotPool, perpEntries]);
  const everything = useMemo(() => [...openEntries, ...perpEntries], [openEntries, perpEntries]);

  const facts = useMemo(() => accountFacts(account, everything), [account, everything]);
  const personal = account.state !== 'guest' && !account.hidden;
  const complete = account.complete && account.positions !== null;
  const known = personal && (complete || facts.size > 0);
  const heldAssets = useMemo(() => new Set([...facts.values()].filter((f) => f.net !== '0').map((f) => f.asset)), [facts]);
  const leads = useMemo(() => leadMarkets(everything), [everything]);

  const pool =
    filter === 'perps'
      ? perpEntries
      : filter === 'spot'
        ? spotPool
        : filter === 'held'
          ? allPool.filter((e) => heldAssets.has(e.market.base))
          : allPool;
  const rows = useMemo(
    () =>
      visibleEntries(
        pool,
        {
          tab: filter === 'favorites' ? 'favorites' : 'all',
          chip: filter === 'gainers' || filter === 'losers' ? filter : 'all',
          quote: null,
          query,
          sort: null,
          favorites,
        },
        (base) => assetName(marketName(base), copy),
      ),
    [pool, filter, query, favorites, copy],
  );
  const favoriteCount = useMemo(() => allPool.filter((entry) => favorites.includes(entry.market.symbol)).length, [allPool, favorites]);

  const signedIn = userId != null;
  const signIn = `/login?redirect=${encodeURIComponent(path + search)}`;
  const favorite = useCallback(
    (market: MarketData): FavoriteControl =>
      signedIn ? { on: isFavorite(market.symbol), onToggle: () => toggle(market.symbol) } : { signInHref: signIn },
    [signedIn, isFavorite, toggle, signIn],
  );
  const fallbackChoice = useMemo(() => firstChoice(everything, facts), [everything, facts]);
  const carried = work.selected === undefined ? undefined : leads.get(work.selected);
  const current = everything.find((e) => e.market.symbol === chosen) ?? carried ?? fallbackChoice;
  const pick = (entry: Entry) => {
    setChosen(entry.market.symbol);
    work.selected = entry.market.base;
    keepWork();
    if (closed) close(false);
  };
  const changeSort = (next: SortState | null) => {
    setSort(next);
    remember({ sort: next && isSortColumn(next.columnId) ? { columnId: next.columnId, direction: next.direction } : null });
  };

  const loading = markets.status === 'loading' || (markets.status === 'ready' && tickers.status === 'loading');
  const meta = <Freshness tickers={tickers} />;

  const showPaused =
    hasPaused && view.status === 'open' ? { label: t('Include paused'), onClick: () => remember({ status: 'all' }) } : undefined;
  const empty = (() => {
    if (filter === 'favorites' && favorites.length === 0)
      return signedIn ? (
        <Empty title={t('Star a market to keep it here.')} action={{ label: t('Browse markets'), onClick: () => choose('all') }} />
      ) : (
        <Empty title={t('Sign in to keep your favorites here.')} action={{ label: t('Sign in'), href: signIn }} />
      );
    if (query.trim())
      return (
        <Empty
          title={t('No markets match “{query}”.', { query: query.trim() })}
          action={{ label: t('Clear search'), onClick: () => setQuery('') }}
        />
      );
    if (filter === 'held')
      return <Empty title={t('Nothing held in these markets.')} action={{ label: t('Browse markets'), onClick: () => choose('all') }} />;
    if (filter === 'gainers') return <Empty title={t('Nothing is gaining right now.')} />;
    if (filter === 'losers') return <Empty title={t('Nothing is falling right now.')} />;
    return <Empty title={t('No markets are open right now.')} action={showPaused} />;
  })();

  const refused = markets.status === 'refused' ? refusalCopy(markets.code) : null;
  const tickersRefused = tickers.status === 'refused' ? refusalCopy(tickers.code) : null;
  const tabs = [
    { id: 'all' as const, label: t('All {count}', { count: allPool.length }) },
    { id: 'favorites' as const, label: t('Favorites {count}', { count: favoriteCount }), testId: 'mkt-tab-favorites' },
    ...(personal
      ? [{ id: 'held' as const, label: t('Held {count}', { count: allPool.filter((e) => heldAssets.has(e.market.base)).length }) }]
      : []),
    { id: 'spot' as const, label: t('Spot') },
    ...(perpEntries.length > 0 ? [{ id: 'perps' as const, label: t('Perps') }] : []),
    { id: 'gainers' as const, label: t('Gainers') },
    { id: 'losers' as const, label: t('Losers') },
  ];

  const side = (
    <RoomSide
      entry={current}
      entries={everything}
      account={account}
      facts={facts}
      complete={complete}
      favorite={favorite}
      signedIn={signedIn}
      signIn={signIn}
      onClose={() => close(true)}
    />
  );

  return (
    <Workspace side={side} sideLabel={t('Selected market')} closed={closed} label={t('Markets')}>
      <div className="mk-overview" data-personal={personal || undefined}>
        <MovesPane entries={everything} chosen={current} facts={personal ? facts : null} onChoose={pick} />
        <ImpactPane account={account} facts={facts} entries={everything} onChoose={pick} leads={leads} />
        <RiskPane account={account} entries={everything} onChoose={pick} leads={leads} />
      </div>
      <div className="mk-filters" ref={top} data-testid="mkt-tabs">
        <PaneTabs<Filter>
          label={t('Markets')}
          tabs={tabs}
          value={filter}
          onChange={choose}
          tools={
            <>
              {hasPaused || view.status === 'all' ? (
                <span data-testid="mkt-chips">
                  <Seg
                    pressed
                    label={t('Filter by status')}
                    options={[
                      { id: 'open', label: t('Open only') },
                      { id: 'all', label: t('Include paused') },
                    ]}
                    chosen={view.status}
                    onChoose={(value) => remember({ status: value === 'all' ? 'all' : 'open' })}
                  />
                </span>
              ) : null}
              <label className="mk-find">
                <Icon name="search" small />
                <SearchInput
                  id={searchId}
                  ref={keepCursor}
                  onFocus={() => {
                    typing.current = true;
                  }}
                  onBlur={() => {
                    typing.current = false;
                  }}
                  aria-label={t('Search markets')}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t('Filter markets')}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                    if (event.key === 'Escape') setQuery('');
                    if (event.key === 'ArrowDown') {
                      const first = top.current?.parentElement?.querySelector<HTMLAnchorElement>('tbody a[data-row-link]');
                      if (first) {
                        event.preventDefault();
                        first.focus();
                      }
                    }
                  }}
                />
                <kbd aria-hidden="true">/</kbd>
              </label>
              {closed ? (
                <Key variant="quiet" onPress={() => close(false)}>
                  <Icon name="layers" small />
                  {t('Show details')}
                </Key>
              ) : null}
            </>
          }
        />
      </div>
      {markets.status === 'error' ? (
        <div className="mk-state" data-kind="error" data-refusal="unreachable">
          <Fail
            name={t('Couldn’t load markets')}
            action={
              <Key variant="grey" onPress={markets.retry}>
                {t('Try again')}
              </Key>
            }
          />
        </div>
      ) : refused ? (
        <div className="mk-state" data-kind="refused" data-refusal="refused">
          <Fail
            name={refused.title}
            sub={
              <>
                {refused.body} {refused.reference && <code>{refused.reference}</code>}
              </>
            }
            action={
              refused.action && (
                <Key variant="grey" href={refused.action.href}>
                  {refused.action.label}
                </Key>
              )
            }
          />
        </div>
      ) : (
        <section className="mk-table">
          {tickers.status === 'error' ? (
            <div data-testid="mkt-notice" className="mk-notice">
              <Fail
                name={t('Couldn’t load prices')}
                action={
                  <Key variant="quiet" onPress={tickers.retry}>
                    {t('Try again')}
                  </Key>
                }
              />
            </div>
          ) : tickersRefused ? (
            <div data-testid="mkt-notice" className="mk-notice">
              <Fail
                name={t('Couldn’t load prices')}
                sub={
                  <>
                    {tickersRefused.title}. {tickersRefused.body} {tickersRefused.reference && <code>{tickersRefused.reference}</code>}
                  </>
                }
              />
            </div>
          ) : null}
          {filter === 'perps' && perpEntries.every((entry) => entry.ticker === undefined) && (
            <div data-testid="mkt-perps-note" className="mk-notice">
              <Note
                name={t('The venue publishes no perpetual prices to this list.')}
                sub={t('Open one to trade it on the futures desk.')}
              />
            </div>
          )}
          <RoomTable
            entries={markets.status === 'empty' ? [] : rows}
            sort={sort}
            onSort={changeSort}
            favorite={favorite}
            signedIn={signedIn}
            statuses={statuses}
            loading={loading}
            empty={markets.status === 'empty' ? <Empty title={t('No markets are open right now.')} /> : empty}
            chosen={current?.market.symbol ?? null}
            onChoose={pick}
            facts={known ? facts : null}
            complete={complete}
          />
        </section>
      )}
      {account.state === 'guest' && current ? (
        <div className="vm-below" data-testid="mkt-visitor-below">
          <PaneRow cols="minmax(0, 1fr) minmax(0, 1.15fr) minmax(0, 1fr)">
            <HourTable compact market={current.market} />
            <CostLadder compact market={current.market} side="buy" />
            <FuturesPane compact base={current.market.base} />
          </PaneRow>
        </div>
      ) : null}
      <footer className="mk-foot">
        <TradeAccess />
        <span className="mk-meta">{meta}</span>
        <NotOffered />
        <span className="mk-spacer" />
        {signedIn && !isHiddenPath('/money/activity') ? (
          <a className="mk-link" href={TRADE_HISTORY_HREF}>
            <Icon name="receipt" small />
            {t('Trade history')}
          </a>
        ) : null}
        {!isHiddenPath('/trade/screener') ? (
          <a className="mk-link" href="/trade/screener">
            <Icon name="filter" small />
            {t('Screen by your own rules')} <span aria-hidden="true">↗</span>
          </a>
        ) : null}
      </footer>
    </Workspace>
  );
}

function Empty({ title, action }: { title: string; action?: { label: string; href?: string; onClick?: () => void } | undefined }) {
  return (
    <div data-kind="empty" className="mk-empty">
      <Note
        center
        name={title}
        keys={
          action && (
            <Key variant="grey" href={action.href} onPress={action.onClick}>
              {action.label}
            </Key>
          )
        }
      />
    </div>
  );
}
