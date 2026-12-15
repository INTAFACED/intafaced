import { useCallback, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { Button, FootNotes, FreshnessTag, PageGrid, SearchField, Segmented, StatusNote, ToolbarEnd } from '@intafaced/ui/lit';
import { CatalogueTemplate, SectionTabs, type SortState } from '@intafaced/ui/lit/templates';
import { assetName, marketsCopy } from './copy';
import {
  refusalCopy,
  useFavorites,
  useMarketCatalogue,
  useVenueMarketStates,
  venueListingStatuses,
  venueMarketRow,
  type Loadable,
  type MarketData,
  type TickerRow,
} from './deps';
import { KitState } from '../kit-parts';
import { isSeparateFromSpot, useListingStatus } from './listing-status';
import { MarketsList } from './MarketsList';
import type { FavoriteControl } from './MarketRow';
import { Board, BoardSkeleton } from './Board';
import { TradeAccess } from './TradeAccess';
import { anyListed, entriesFor, isAnnounced, isPaused, quotesOf, visibleEntries, type Chip, type Entry, type Tab } from './select';
import {
  applyAddress,
  browserStorage,
  isSortColumn,
  queryFromAddress,
  readView,
  viewKey,
  writeView,
  type Density,
  type ViewState,
} from './view-state';
import { ianaZone } from './window';
import { useSession } from '../../../session';
import { usePreferences } from '../../../../shared/preferences';
import { useEventListener } from '../../../../shared/outside';
import type { ScreenProps } from '../../../../app/screen-types';

type TabValue = Tab | 'gainers' | 'losers';
const STALE_AFTER_MS = 30_000;

export default function TradeMarketsScreen({ path, search }: ScreenProps) {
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

  const storageKey = viewKey(userId);
  const [view, setView] = useState<ViewState>(() => applyAddress(readView(browserStorage(), storageKey), search));
  const [query, setQuery] = useState(() => queryFromAddress(search));
  const tableTop = useRef<HTMLDivElement>(null);
  const searchId = useId();

  const change = (patch: Partial<ViewState>) => {
    const next = { ...view, ...patch };
    setView(next);
    writeView(browserStorage(), storageKey, next);
  };

  useEventListener<KeyboardEvent>(document, 'keydown', (event) => {
    if (
      event.key !== '/' ||
      event.defaultPrevented ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.isComposing ||
      tableTop.current?.closest('[inert]')
    )
      return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, dialog, [role="dialog"]')))
      return;
    const field = document.getElementById(searchId);
    if (!field) return;
    event.preventDefault();
    field.focus();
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
  const perpEntries = useMemo<Entry[]>(
    () =>
      venueStates.status === 'ready'
        ? venueStates.data.value.markets
            .filter((m) => m.kind === 'perpetual')
            .map((m) => ({
              market: venueMarketRow(m),
              ticker: tickerMap?.[m.symbol],
              perp: { maxLeverage: m.maxLeverage ?? null, funding1h: m.funding1h ?? null, openInterest: m.openInterest ?? null },
            }))
        : [],
    [venueStates, tickerMap],
  );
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
    () => visibleEntries(pool, { tab, chip, quote, query, sort: null, favorites }, (base) => assetName(base, copy)),
    [pool, tab, chip, quote, query, favorites, copy.renderedLocale],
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
        <KitState kind="error" title={t('Couldn’t load markets')} onRetry={markets.retry} retryLabel={t('Try again')} />
      </Frame>
    );
  if (markets.status === 'refused') {
    const refused = refusalCopy(markets.code);
    return (
      <Frame meta={meta}>
        <KitState
          kind="refused"
          title={refused.title}
          body={refused.body}
          code={markets.code}
          action={refused.action ? { label: refused.action.label, href: refused.action.href } : undefined}
        />
      </Frame>
    );
  }
  if (markets.status === 'empty')
    return (
      <Frame meta={meta}>
        <KitState kind="empty" title={t('No markets are open right now.')} />
      </Frame>
    );

  const showPaused =
    hasPaused && view.status === 'open' ? { label: t('Include paused'), onClick: () => change({ status: 'all' }) } : undefined;
  const empty = (() => {
    if (view.tab === 'favorites' && favorites.length === 0)
      return signedIn ? (
        <KitState
          kind="empty"
          title={t('Star a market to keep it here.')}
          action={{ label: t('Browse markets'), onClick: () => change({ tab: 'all', chip: 'all' }) }}
        />
      ) : (
        <KitState kind="empty" title={t('Log in to keep your favorites here.')} action={{ label: t('Log in'), href: signIn }} />
      );
    if (query.trim())
      return (
        <KitState
          kind="empty"
          title={t('No markets match “{query}”.', { query: query.trim() })}
          action={{ label: t('Clear search'), onClick: () => setQuery('') }}
        />
      );
    if (chip === 'gainers') return <KitState kind="empty" title={t('Nothing is gaining right now.')} />;
    if (chip === 'losers') return <KitState kind="empty" title={t('Nothing is falling right now.')} />;
    if (chip === 'new') return <KitState kind="empty" title={t('No new listings.')} />;
    return (
      <KitState
        kind="empty"
        title={view.tab === 'favorites' ? t('Star a market to keep it here.') : t('No markets are open right now.')}
        action={showPaused}
      />
    );
  })();

  const featured = marketsLoading ? <BoardSkeleton /> : <Board entries={boardEntries} mode="simple" />;

  return (
    <Frame
      meta={meta}
      featured={featured}
      description={
        perpEntries.length > 0 ? t('Markets intro both', { count: allPool.length }) : t('Markets intro', { count: allPool.length })
      }
    >
      <div className="lt-stack" ref={tableTop}>
        <div data-testid="mkt-tabs" className="lt-toolbar">
          <SectionTabs<TabValue>
            label={t('Markets')}
            items={[
              { value: 'favorites', label: t('Favorites {count}', { count: favoriteCount }) },
              { value: 'all', label: t('All {count}', { count: allPool.length }) },
              { value: 'spot', label: t('Spot') },
              ...(perpEntries.length > 0 ? [{ value: 'perps' as const, label: t('Perps') }] : []),
              { value: 'gainers', label: t('Gainers') },
              { value: 'losers', label: t('Losers') },
            ]}
            value={tabValue}
            onChange={(value) =>
              change(value === 'gainers' || value === 'losers' ? { tab: 'all', chip: value } : { tab: value, chip: 'all' })
            }
          />
          <div data-testid="mkt-chips" className="lt-toolbar" hidden={tab === 'perps'}>
            {hasPaused || view.status === 'all' ? (
              <Segmented
                label={t('Filter by status')}
                options={[
                  { value: 'open', label: t('Open only') },
                  { value: 'all', label: t('Include paused') },
                ]}
                value={view.status}
                onChange={(value) => change({ status: value === 'all' ? 'all' : 'open' })}
              />
            ) : null}
          </div>
          <ToolbarEnd>
            <SearchField
              id={searchId}
              label={t('Search markets')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('Search by coin or name')}
              icon={<Search size={16} aria-hidden="true" />}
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
          </ToolbarEnd>
        </div>

        {tickers.status === 'error' ? (
          <StatusNote
            data-testid="mkt-notice"
            tone="warn"
            title={t('Couldn’t load prices')}
            actions={
              <Button tone="quiet" onClick={tickers.retry}>
                {t('Try again')}
              </Button>
            }
          />
        ) : tickers.status === 'refused' ? (
          <StatusNote data-testid="mkt-notice" tone="warn" title={t('Couldn’t load prices')}>
            {refusalCopy(tickers.code).title}. {refusalCopy(tickers.code).body} <span className="lt-ref">{tickers.code}</span>
          </StatusNote>
        ) : null}

        {tab === 'perps' && perpEntries.every((entry) => entry.ticker === undefined) ? (
          <StatusNote data-testid="mkt-perps-note" tone="neutral" title={t('The venue publishes no perpetual prices to this list.')}>
            {t('Open one to trade it on the futures desk.')}
          </StatusNote>
        ) : null}
        <MarketsList
          label={t('Markets')}
          entries={rows}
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
    </Frame>
  );
}

function NotOffered() {
  const { t } = marketsCopy.useCopy();
  return (
    <section data-testid="mkt-not-offered" aria-labelledby="mkt-not-offered" className="lt-stack">
      <h2 id="mkt-not-offered" className="lt-sr">
        {t('Not offered here')}
      </h2>
      <FootNotes>
        <li data-testid="mkt-not-offered-equity">
          <strong>{t('Tokenized equities')}</strong> {t('Not available: licence not named')}
        </li>
        <li data-testid="mkt-not-offered-rpi">
          <strong>{t('Retail price improvement')}</strong> {t('Not available: priority class not specified')}
        </li>
      </FootNotes>
    </section>
  );
}

function Freshness({ tickers }: { tickers: Loadable<Record<string, TickerRow>> }) {
  const { t } = marketsCopy.useCopy();
  const { timeZone } = usePreferences();
  const words = { live: t('Live'), stale: t('Stale'), unknown: t('Unknown'), refused: t('Refused') };
  if (tickers.status === 'refused')
    return (
      <FreshnessTag
        asOf={null}
        staleAfterMs={STALE_AFTER_MS}
        refused
        words={words}
        asOfLabel={t('as of')}
        reason={refusalCopy(tickers.code).title}
      />
    );
  if (tickers.status === 'ready')
    return (
      <FreshnessTag asOf={tickers.asOf} staleAfterMs={STALE_AFTER_MS} words={words} asOfLabel={t('as of')} timeZone={ianaZone(timeZone)} />
    );
  return (
    <FreshnessTag
      asOf={null}
      staleAfterMs={STALE_AFTER_MS}
      words={words}
      asOfLabel={t('as of')}
      reason={tickers.status === 'error' ? t('Prices could not be loaded') : t('Prices have not arrived')}
    />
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
  return (
    <PageGrid layout="full" panels="tiles" data-testid="if-markets">
      <CatalogueTemplate
        title={t('Markets')}
        description={description}
        roomAction={meta}
        state={{ kind: 'ready' }}
        filters={<TradeAccess />}
        featured={featured}
        items={<div className="lt-stack">{children}</div>}
      />
    </PageGrid>
  );
}
