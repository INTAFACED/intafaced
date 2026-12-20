import { Suspense, useCallback, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ChipGroup,
  useAppProduct,
  Icon,
  SearchInput,
  OnlyOn,
  PageHead,
  Key,
  Fail,
  Note,
  Seg,
  type SortState,
  useFreshnessClock,
  freshnessOf,
  asOfIso,
  formatAsOf,
} from '@intafaced/ui/app';
import { lazyRoom } from '../../../../shared/lazy-room';
import { useMediaQuery } from '../../../../shared/outside';
import { loadMarketContext } from '../../../home';
import { AppScope } from '../../../../shared/app-system';
import { assetName, marketsCopy } from './copy';
import { DESK_PATH, isHiddenPath } from './deps';
import {
  marketName,
  refusalCopy,
  sharedNames,
  useFavorites,
  useMarketCatalogue,
  useVenueMarketStates,
  venueListingStatuses,
  venueMarketRow,
  type Loadable,
  type MarketData,
  type TickerRow,
} from './deps';
import { isSeparateFromSpot, useListingStatus } from './listing-status';
import { MarketsList } from './MarketsList';
import { Board, BoardSkeleton } from './Board';
import { TradeAccess } from './TradeAccess';
import {
  anyListed,
  entriesFor,
  isAnnounced,
  isPaused,
  quotesOf,
  visibleEntries,
  type Chip,
  type Entry,
  type FavoriteControl,
  type Tab,
} from './select';
import {
  marketVisit,
  type MarketVisit,
  browserStorage,
  isSortColumn,
  readView,
  viewKey,
  writeView,
  type Density,
  type ViewState,
} from './view-state';
import { ianaZone } from './window';
import { useSession } from '../../../session';
import { TRADE_HISTORY_HREF } from '../../../../shared/trade-history';
import { usePreferences } from '../../../../shared/preferences';
import { useSearchField } from '../../../../shared/search-entry';
import type { ScreenProps } from '../../../../app/screen-types';

const MarketContext = lazyRoom(loadMarketContext);

type TabValue = Tab | 'gainers' | 'losers';
const STALE_AFTER_MS = 30_000;

export default function TradeMarketsScreen(props: ScreenProps) {
  const { userId, session } = useSession();
  const scope = useAppProduct() === 'desktop' ? JSON.stringify([userId, session?.subAccountId, props.path, props.search]) : '';
  return <MarketPage key={scope} scope={scope} {...props} />;
}

function MarketPage({ path, search, scope }: ScreenProps & { scope: string }) {
  const copy = marketsCopy.useCopy();
  const { t } = copy;
  const { userId } = useSession();
  const { favorites, isFavorite, toggle } = useFavorites(userId);
  const { markets, tickers } = useMarketCatalogue();
  const venueStates = useVenueMarketStates();
  const ownStatuses = useListingStatus();
  const statuses = useMemo(
    () => (venueStates.status === 'ready' ? venueListingStatuses(venueStates.data) : ownStatuses),
    [venueStates, ownStatuses],
  );

  const wide = useMediaQuery('(min-width: 2200px)');
  const storageKey = viewKey(userId);
  const [visit, setVisit] = useState(() =>
    marketVisit(
      scope,
      search,
      readView(browserStorage(), storageKey),
      !scope || typeof history === 'undefined' ? undefined : history.state?.marketVisit,
    ),
  );
  const { view, query, selected } = visit;
  const remember = (patch: Partial<MarketVisit>) => {
    const next = { ...visit, focus: null, position: null, ...patch };
    setVisit(next);
    if (!scope) return;
    try {
      history.replaceState({ ...history.state, marketVisit: next }, '');
    } catch {
      return;
    }
  };
  const setQuery = (query: string) => remember({ query });
  const tableTop = useRef<HTMLDivElement>(null);
  const searchId = useId();

  const change = (patch: Partial<ViewState>) => {
    const next = { ...view, ...patch };
    remember({ view: next });
    writeView(browserStorage(), storageKey, next);
  };

  useSearchField((by, { target }) => {
    const elsewhere = tableTop.current?.closest('[inert]') || (target instanceof Element && target.closest('dialog, [role="dialog"]'));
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
  const boardEntries = useMemo(() => [...openEntries, ...perpEntries], [openEntries, perpEntries]);
  const tab: Tab = view.tab === 'perps' && perpEntries.length === 0 ? 'spot' : view.tab;
  const spotPool = view.status === 'open' ? openEntries : everyEntry;
  const allPool = useMemo(() => [...spotPool, ...perpEntries], [spotPool, perpEntries]);
  const pool = tab === 'perps' ? perpEntries : tab === 'spot' ? spotPool : allPool;
  const quotes = useMemo(() => quotesOf(pool.map((entry) => entry.market)), [pool]);
  const showNew = useMemo(() => anyListed(pool), [pool]);

  const quote = quotes.length > 1 && view.quote && quotes.includes(view.quote) ? view.quote : null;
  const chip: Chip = view.chip === 'new' && !showNew ? 'all' : view.chip;
  const tabValue: TabValue = chip === 'gainers' || chip === 'losers' ? chip : tab;
  const favoriteCount = useMemo(() => allPool.filter((entry) => favorites.includes(entry.market.symbol)).length, [allPool, favorites]);
  const density: Density = view.density ?? 'comfortable';
  const sort: SortState | null = view.sort;

  const rows = useMemo(
    () => visibleEntries(pool, { tab, chip, quote, query, sort: null, favorites }, (base) => assetName(marketName(base), copy)),
    [pool, tab, chip, quote, query, favorites, copy],
  );
  const signedIn = userId != null;
  const signIn = `/login?redirect=${encodeURIComponent(path + search)}`;
  const favorite = useCallback(
    (market: MarketData): FavoriteControl =>
      signedIn ? { on: isFavorite(market.symbol), onToggle: () => toggle(market.symbol) } : { signInHref: signIn },
    [signedIn, isFavorite, toggle, signIn],
  );

  const changeSort = (next: SortState | null) =>
    change({ sort: next && isSortColumn(next.columnId) ? { columnId: next.columnId, direction: next.direction } : null });

  const meta = <Freshness tickers={tickers} />;
  const marketsLoading = markets.status === 'loading' || (markets.status === 'ready' && tickers.status === 'loading');

  if (markets.status === 'error')
    return (
      <Frame meta={meta}>
        <div data-kind="error" data-refusal="unreachable">
          <Fail
            name={t('Couldn’t load markets')}
            action={
              <Key variant="grey" onPress={markets.retry}>
                {t('Try again')}
              </Key>
            }
          />
        </div>
      </Frame>
    );
  if (markets.status === 'refused') {
    const refused = refusalCopy(markets.code);
    return (
      <Frame meta={meta}>
        <div data-kind="refused" data-refusal="refused">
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
      </Frame>
    );
  }
  if (markets.status === 'empty')
    return (
      <Frame meta={meta}>
        <EmptyMarkets title={t('No markets are open right now.')} />
      </Frame>
    );

  const showPaused =
    hasPaused && view.status === 'open' ? { label: t('Include paused'), onClick: () => change({ status: 'all' }) } : undefined;
  const empty = (() => {
    if (view.tab === 'favorites' && favorites.length === 0)
      return signedIn ? (
        <EmptyMarkets
          title={t('Star a market to keep it here.')}
          action={{ label: t('Browse markets'), onClick: () => change({ tab: 'all', chip: 'all' }) }}
        />
      ) : (
        <EmptyMarkets title={t('Sign in to keep your favorites here.')} action={{ label: t('Sign in'), href: signIn }} />
      );
    if (query.trim())
      return (
        <EmptyMarkets
          title={t('No markets match “{query}”.', { query: query.trim() })}
          action={{ label: t('Clear search'), onClick: () => setQuery('') }}
        />
      );
    if (chip === 'gainers') return <EmptyMarkets title={t('Nothing is gaining right now.')} />;
    if (chip === 'losers') return <EmptyMarkets title={t('Nothing is falling right now.')} />;
    if (chip === 'new') return <EmptyMarkets title={t('No new listings.')} />;
    return (
      <EmptyMarkets
        title={view.tab === 'favorites' ? t('Star a market to keep it here.') : t('No markets are open right now.')}
        action={showPaused}
      />
    );
  })();

  const featured = marketsLoading ? (
    <BoardSkeleton />
  ) : (
    <Board
      entries={boardEntries}
      mode="simple"
      {...(scope ? { selected, onSelect: (symbol: string | null) => remember({ selected: symbol }) } : {})}
    />
  );
  const tickersRefused = tickers.status === 'refused' ? refusalCopy(tickers.code) : null;

  return (
    <Frame
      meta={meta}
      featured={featured}
      description={
        perpEntries.length > 0 ? t('Markets intro both', { count: allPool.length }) : t('Markets intro', { count: allPool.length })
      }
    >
      <div className="app-gridlines" ref={tableTop}>
        <div data-testid="mkt-tabs" className="app-marketfilters">
          <ChipGroup<TabValue>
            scroll
            label={t('Markets')}
            options={[
              { id: 'favorites', label: t('Favorites {count}', { count: favoriteCount }) },
              { id: 'all', label: t('All {count}', { count: allPool.length }) },
              { id: 'spot', label: t('Spot') },
              ...(perpEntries.length > 0 ? [{ id: 'perps' as const, label: t('Perps') }] : []),
              { id: 'gainers', label: t('Gainers') },
              { id: 'losers', label: t('Losers') },
            ]}
            chosen={tabValue}
            onChoose={(value) =>
              change(value === 'gainers' || value === 'losers' ? { tab: 'all', chip: value } : { tab: value, chip: 'all' })
            }
          />
          <div data-testid="mkt-chips" className="app-marketfilters" hidden={tab === 'perps'}>
            {hasPaused || view.status === 'all' ? (
              <Seg
                pressed
                label={t('Filter by status')}
                options={[
                  { id: 'open', label: t('Open only') },
                  { id: 'all', label: t('Include paused') },
                ]}
                chosen={view.status}
                onChoose={(value) => change({ status: value === 'all' ? 'all' : 'open' })}
              />
            ) : null}
          </div>
          <label className="app-search app-actsearch">
            <Icon name="search" small />
            <SearchInput
              id={searchId}
              aria-label={t('Search markets')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('Search by coin or name')}

              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                if (event.key === 'Escape') setQuery('');
                if (event.key === 'ArrowDown') {
                  const first = tableTop.current?.querySelector<HTMLAnchorElement>('tbody a[data-row-link]');
                  if (first) {
                    event.preventDefault();
                    first.focus();
                  }
                }
              }}
            />
          </label>
        </div>

        {tickers.status === 'error' ? (
          <div data-testid="mkt-notice">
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
          <div data-testid="mkt-notice">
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
        {tab === 'perps' && perpEntries.every((entry) => entry.ticker === undefined) && (
          <div data-testid="mkt-perps-note">
            <Note name={t('The venue publishes no perpetual prices to this list.')} sub={t('Open one to trade it on the futures desk.')} />
          </div>
        )}
        <MarketsList
          label={t('Markets')}
          entries={rows}
          {...(scope ? { selected, restore: visit.focus, onVisit: (symbol: string) => remember({ selected: symbol, focus: symbol }) } : {})}
          mode="simple"
          density={density}
          sort={sort}
          onSortChange={changeSort}
          favorite={favorite}
          signedIn={signedIn}
          statuses={statuses}
          loading={marketsLoading}
          empty={empty}
        />
      </div>
      <NotOffered />
      {scope && wide && signedIn ? (
        <Suspense fallback={null}>
          <MarketContext
            markets={markets}
            tickers={tickers}
            selected={selected}
            onSelect={(symbol) => remember({ selected: symbol })}
            restore={visit.position}
            onVisit={(position) => remember({ position })}
          />
        </Suspense>
      ) : null}
    </Frame>
  );
}

function NotOffered() {
  const { t } = marketsCopy.useCopy();
  return (
    <section data-testid="mkt-not-offered" aria-labelledby="mkt-not-offered" className="app-gridlines">
      <h2 id="mkt-not-offered" className="app-head app-sr">
        {t('Not offered here')}
      </h2>
      <dl className="app-lines">
        <div data-testid="mkt-not-offered-equity">
          <dt>{t('Tokenized equities')}</dt>
          <dd>{t('Not available: licence not named')}</dd>
        </div>
        <div data-testid="mkt-not-offered-rpi">
          <dt>{t('Retail price improvement')}</dt>
          <dd>{t('Not available: priority class not specified')}</dd>
        </div>
      </dl>
    </section>
  );
}

function Freshness({ tickers }: { tickers: Loadable<Record<string, TickerRow>> }) {
  const { t } = marketsCopy.useCopy();
  const { timeZone } = usePreferences();
  const words = { live: t('Live'), stale: t('Stale'), unknown: t('Unknown'), refused: t('Refused') };
  const asOf = tickers.status === 'ready' ? tickers.asOf : null;
  const read = { asOf, staleAfterMs: STALE_AFTER_MS, refused: tickers.status === 'refused' };
  const now = useFreshnessClock(read);
  const kind = freshnessOf({ ...read, now });
  const iso = asOfIso(asOf);
  const reason =
    tickers.status === 'refused'
      ? refusalCopy(tickers.code).title
      : tickers.status === 'error'
        ? t('Prices could not be loaded')
        : t('Prices have not arrived');
  return (
    <span role="status" data-freshness={kind}>
      {words[kind]}{' '}
      {iso ? (
        <>
          {t('as of')}{' '}
          <time dateTime={iso} className="app-num">
            {formatAsOf(asOf, { timeZone: ianaZone(timeZone), now })}
          </time>
        </>
      ) : (
        <span className="app-sr">{reason}</span>
      )}
    </span>
  );
}

function EmptyMarkets({ title, action }: { title: string; action?: { label: string; href?: string; onClick?: () => void } | undefined }) {
  return (
    <div data-kind="empty">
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

function Frame({
  children,
  meta,
  featured,
  description,
}: {
  children: ReactNode;
  meta: ReactNode;
  featured?: ReactNode;
  description?: ReactNode;
}) {
  const { t } = marketsCopy.useCopy();
  const { session } = useSession();
  const doors = (
    <>
      {session && !isHiddenPath('/money/activity') ? (
        <Key variant="grey" href={TRADE_HISTORY_HREF}>
          <Icon name="receipt" small />
          {t('Trade history')}
        </Key>
      ) : null}
      {isHiddenPath(DESK_PATH) ? null : (
        <Key variant="grey" href={DESK_PATH}>
          <Icon name="desk" small />
          {t('Pro Desk')}
        </Key>
      )}
    </>
  );
  return (
    <AppScope>
      <div data-testid="if-markets" className="app-marketpage">
        <PageHead
          title={t('Markets')}
          words={description}
          aside={
            <span className="app-marketkeys">
              {meta}
              {doors}
            </span>
          }
        />
        <OnlyOn on="phone">
          <div>
            <nav className="app-marketkeys" aria-label={t('More for trading')}>
              {doors}
            </nav>
          </div>
        </OnlyOn>
        <TradeAccess />
        {featured}
        {children}
      </div>
    </AppScope>
  );
}
