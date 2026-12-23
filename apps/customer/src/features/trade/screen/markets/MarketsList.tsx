import { TraceMarket } from '../../../../shared/trace';
import { drawsSpark, venueSpark, MarketSpark } from '../../../../shared/MarketSpark';
import { createContext, useContext, useId, useMemo, useState, type ReactNode } from 'react';
import { Coin, Icon, Key, GridTable, type GridColumn, sortRows, type SortState } from '@intafaced/ui/app';
import { num } from '../../../../data/figures';
import { UNKNOWN } from '../../../../data/format';
import { marketsCopy, phoneAssetName } from './copy';
import { direction, isHiddenPath, marketName, navigate, type Decimal, type MarketData } from './deps';
import { useDayLines, withDayRange, type DayLines } from './day-lines';
import { Pct } from './parts';
import {
  baseName,
  coinTarget,
  displayName,
  entryTarget,
  fundingPlaces,
  interestText,
  isAnnounced,
  isPaused,
  isPerp,
  leverageText,
  spreadRatio,
  spreadText,
  volumeText,
  type Entry,
  type FavoriteControl,
  type Mode,
} from './select';
import { isSessionShut, opensLabel, rowStatus, type ListingStatusMap } from './listing-status';
import { maintenanceWhen, type MaintenanceWindowSoon } from '../../../../shared/market-maintenance';
import { ianaZone, partialWindowStart, sinceLabel } from './window';
import { usePreferences } from '../../../../shared/preferences';
import type { Density } from './view-state';
import { clockTime, dayDate, dayIn } from '../../../../shared/time';
import { OffReference } from '../../../../shared/OffReference';

const PAGE_SIZE = 50;

export function FavoriteStar({ asset, favorite }: { asset: string; favorite: FavoriteControl }) {
  const { t } = marketsCopy.useCopy();
  if ('signInHref' in favorite)
    return (
      <a className="app-iconkey" href={favorite.signInHref} aria-label={t('Sign in to star {asset}', { asset })}>
        <Icon name="star" small />
      </a>
    );
  return (
    <Key
      variant="quiet"
      aria-pressed={favorite.on}
      onPress={favorite.onToggle}
      aria-label={favorite.on ? t('Remove {asset} from favorites', { asset }) : t('Add {asset} to favorites', { asset })}
    >
      <Icon name="star" small />
    </Key>
  );
}

const EMPTY: Record<string, Decimal[]> = {};
export const SparkContext = createContext<Pick<DayLines, 'lines' | 'days' | 'daysLoading'>>({
  lines: EMPTY,
  days: {},
  daysLoading: false,
});

/** Where the day's high or low would stand: a dash while its candles are read, and words when they give none. */
export function NoDayPrice() {
  const { t } = marketsCopy.useCopy();
  return <span className="app-t2">{useContext(SparkContext).daysLoading ? UNKNOWN : t('Not known')}</span>;
}

type Tone = 'up' | 'down' | 'neutral';

export function StateTag({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={tone === 'down' ? 'app-down' : tone === 'up' ? 'app-gain' : 'app-t2'}>{children}</span>;
}

export function MaintenanceFlag({ window }: { window: MaintenanceWindowSoon }) {
  const { t } = marketsCopy.useCopy();
  const when = maintenanceWhen(window, Date.now());
  const text =
    when.kind === 'now'
      ? t('Maintenance now')
      : when.kind === 'hours'
        ? when.n === 1
          ? t('Maintenance in one hour')
          : t('Maintenance in hours', { count: when.n })
        : t('Maintenance in minutes', { count: when.n });
  return (
    <span data-testid="mkt-maintenance" className="app-label app-t2">
      {text}
    </span>
  );
}

/** What a person has to know beside a price: how old it is where the market takes no orders, and how far it stands from the index. */
export function PriceNote({ entry }: { entry: Entry }) {
  const { t } = marketsCopy.useCopy();
  const { timeZone } = usePreferences();
  if (entry.ticker?.last == null) return null;
  const at = isPaused(entry) ? entry.ticker.lastAt : undefined;
  const time = at && (dayIn(at, timeZone) === dayIn(Date.now(), timeZone) ? clockTime(at, timeZone) : dayDate(at, timeZone));
  return (
    <>
      {isPaused(entry) ? (
        <span data-testid="mkt-price-age" className="app-label app-t2">
          {time ? t('Last trade {time}', { time }) : t('Price time unknown')}
        </span>
      ) : null}
      <OffReference off={entry.ticker.offReference} />
    </>
  );
}

export function PriceCell({ entry, price }: { entry: Entry; price: string }) {
  const old = isPaused(entry);
  const figure = (
    <span data-slot="price" className={old ? 'app-num app-t2' : 'app-num'} dir="ltr">
      {price}
    </span>
  );
  return old || entry.ticker?.offReference ? (
    <span className="app-gridlines">
      {figure}
      <PriceNote entry={entry} />
    </span>
  ) : (
    figure
  );
}

function delistingDate(iso: string, zone: Parameters<typeof ianaZone>[0]): string {
  return dayDate(iso, zone);
}

export function ListingState({ market }: { market: MarketData }) {
  const { t } = marketsCopy.useCopy();
  const { timeZone } = usePreferences();
  if (market.assetClass === 'equity')
    return (
      <span data-testid="mkt-listing" data-listing="not-offered" className="app-label app-t2">
        {t('Not available: licence not named')}
      </span>
    );
  if (market.listing === 'upcoming')
    return (
      <span data-testid="mkt-listing" data-listing="upcoming" className="app-gridlines">
        <StateTag tone="neutral">{t('Upcoming')}</StateTag>
      </span>
    );
  if (market.listing === 'delisting')
    return (
      <span data-testid="mkt-listing" data-listing="delisting" className="app-gridlines">
        <StateTag tone="down">{t('Delisting')}</StateTag>
        {market.delistsAt ? (
          <span className="app-label app-t2">{t('Leaves the board on {date}', { date: delistingDate(market.delistsAt, timeZone) })}</span>
        ) : null}
      </span>
    );
  if (market.listing === 'delisted')
    return (
      <span data-testid="mkt-listing" data-listing="delisted" className="app-gridlines">
        <StateTag tone="down">{t('Delisting')}</StateTag>
        <span className="app-label app-t2">
          {market.delistsAt ? t('No new orders since {date}', { date: delistingDate(market.delistsAt, timeZone) }) : t('No new orders')}
        </span>
      </span>
    );
  return null;
}

export function SparkCell({ symbol, label, trend }: { symbol: string; label: string; trend: ReturnType<typeof direction> }) {
  const { t } = marketsCopy.useCopy();
  const { lines, days } = useContext(SparkContext);
  const values = lines[symbol] ?? [];
  if (!drawsSpark(values))
    return (
      <span role="img" aria-label={t('No price history')}>
        {UNKNOWN}
      </span>
    );
  return (
    <span role="img" aria-label={label}>
      <MarketSpark {...venueSpark(days[symbol])} points={values} trend={trend === 'up' ? 'gain' : trend === 'down' ? 'loss' : 'flat'} />
    </span>
  );
}

export interface MarketsListProps {
  entries: readonly Entry[];
  mode: Mode;
  density: Density;
  sort: SortState | null;
  onSortChange: (sort: SortState | null) => void;
  favorite: (market: MarketData) => FavoriteControl;
  signedIn: boolean;
  statuses?: ListingStatusMap | null;
  /** The simple list is about perpetuals alone, so its rows carry funding and open interest. */
  perpsOnly?: boolean;
  loading: boolean;
  empty: ReactNode;
  label: string;
}

const firstDirection = (columnId: string) => (columnId === 'name' ? 'asc' : 'desc');

interface SortSpec {
  id: string;
  sortType: 'text' | 'decimal';
  value: (entry: Entry) => string | null;
}

export function MarketsList({
  entries,
  mode,
  density,
  sort,
  onSortChange,
  favorite,
  signedIn,
  statuses = null,
  perpsOnly = false,
  loading,
  empty,
  label,
}: MarketsListProps) {
  const copy = marketsCopy.useCopy();
  const { t } = copy;
  const { timeZone } = usePreferences();
  const pausedNote = useId();
  const current = useContext(TraceMarket);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const pro = mode === 'pro';
  const withPerps = useMemo(() => entries.some(isPerp), [entries]);
  const dense = density === 'compact';
  const coinOf = (entry: Entry) => coinTarget(entry, mode, isHiddenPath, signedIn);

  const { columns, sorting } = useMemo(() => {
    const targetOf = (entry: Entry) => entryTarget(entry, mode, isHiddenPath, signedIn);
    const sorting: SortSpec[] = [];
    const figure = (
      key: string,
      header: string,
      read: (entry: Entry) => string | null,
      cell: (entry: Entry) => ReactNode,
    ): GridColumn<Entry> => {
      sorting.push({ id: key, sortType: 'decimal', value: read });
      return {
        key,
        label: header,
        align: 'end',
        sortType: 'decimal',
        sortLabel: t('Sort by {column}', { column: header }),
        headMarks: { 'data-col': key },
        cellMarks: (entry) => ({
          'data-col': key,
          'data-cell': key,
          ...((key === 'funding' || key === 'interest') && !isPerp(entry) ? { 'data-phone': 'hide' } : {}),
        }),
        cell,
      };
    };
    const unsortedColumn = (key: string, header: string, cell: (entry: Entry) => ReactNode): GridColumn<Entry> => ({
      key,
      label: header,
      headMarks: { 'data-col': key },
      cellMarks: () => ({ 'data-col': key, 'data-cell': key }),
      cell,
    });
    const pricePair = (
      key: string,
      header: string,
      upper: { field: 'bid' | 'high24h'; label: string },
      lower: { field: 'ask' | 'low24h'; label: string },
      day = false,
    ) =>
      figure(
        key,
        header,
        ({ ticker }) => ticker?.[upper.field] ?? null,
        ({ market, ticker }) => (
          <span className="app-gridlines">
            <span className="app-num" dir="ltr" data-slot={upper.field}>
              <span className="app-sr">{upper.label} </span>
              {day && ticker?.[upper.field] == null ? <NoDayPrice /> : num.marketPrice(market, ticker?.[upper.field])}
            </span>
            <span className="app-num app-t2" dir="ltr" data-slot={lower.field}>
              <span className="app-sr">{lower.label} </span>
              {day && ticker?.[lower.field] == null ? <NoDayPrice /> : num.marketPrice(market, ticker?.[lower.field])}
            </span>
          </span>
        ),
      );
    const sinceOf = (entry: Entry) => {
      const start = partialWindowStart(entry.ticker, Date.now());
      return start === null ? null : t('since {time}', { time: sinceLabel(start, timeZone) });
    };
    const since = (entry: Entry) =>
      sinceOf(entry) ? (
        <span data-testid="mkt-since" className="app-label app-t2">
          {sinceOf(entry)}
        </span>
      ) : null;

    sorting.push({ id: 'name', sortType: 'text', value: displayName });
    const name: GridColumn<Entry> = {
      key: 'name',
      label: t('Market'),
      sortType: 'text',
      sortLabel: t('Sort by {column}', { column: t('Market') }),
      headMarks: { 'data-col': 'name' },
      cellMarks: () => ({ 'data-col': 'name', 'data-cell': 'name' }),
      cell: (entry) => {
        const { market } = entry;
        const target = coinTarget(entry, mode, isHiddenPath, signedIn);
        const full = phoneAssetName(marketName(market.base), copy);
        const perp = isPerp(entry);
        const kind = perp ? leverageText(entry.perp) : current ? t('Spot') : null;
        const pair = (
          <>
            <span className="app-gridpair">
              <span data-testid="mkt-name__ticker">
                {baseName(entry)}
                <span data-testid="mkt-name__quote" className="app-t2">
                  {perp ? '-PERP' : `/${market.quote}`}
                </span>
              </span>
              {kind && (
                <span className="app-tag" data-testid="mkt-kind">
                  {kind}
                </span>
              )}
              {market.assetClass === 'equity' ? (
                <span className="app-tag" data-testid="mkt-class" data-class="equity">
                  {t('Equity')}
                </span>
              ) : null}
            </span>
            {full && !dense && !current ? (
              <span data-testid="mkt-name__full" className="app-label app-t2">
                {full}
              </span>
            ) : null}
          </>
        );
        return (
          <span className="app-gridasset">
            <FavoriteStar asset={baseName(entry)} favorite={favorite(market)} />
            {current && !perp && market.orderable ? (
              <Key
                variant="quiet"
                aria-pressed={current.asset === market.base}
                aria-label={t('Inspect market', { asset: displayName(entry) })}
                onPress={() => current.select(market.base)}
              >
                <Coin asset={market.base} />
              </Key>
            ) : (
              <Coin asset={market.base} />
            )}
            <span className="app-gridlines">
              {isAnnounced(market) || target === null ? (
                <span className="app-gridlines">{pair}</span>
              ) : (
                <a
                  className="app-gridlink"
                  data-row-link=""
                  href={target}
                  aria-label={current ? (kind ? `${displayName(entry)} ${kind}` : displayName(entry)) : undefined}
                >
                  <span className="app-gridlines">{pair}</span>
                </a>
              )}
              <ListingState market={market} />
              {!pro && isSessionShut(statuses, market.symbol) ? (
                <span data-testid="mkt-session" className="app-gridlines">
                  <StateTag tone="down">{t('Closed')}</StateTag>
                  {statuses?.[market.symbol]?.opensAt != null ? (
                    <span className="app-label app-t2">
                      {t('Opens {time}', { time: opensLabel(statuses[market.symbol]!.opensAt!, timeZone) })}
                    </span>
                  ) : null}
                </span>
              ) : null}
              {!pro &&
              isPaused(entry) &&
              !isAnnounced(market) &&
              market.listing !== 'delisted' &&
              !isSessionShut(statuses, market.symbol) ? (
                <StateTag tone="down">{t('Paused')}</StateTag>
              ) : null}
              {!pro && statuses?.[market.symbol]?.maintenance ? <MaintenanceFlag window={statuses[market.symbol]!.maintenance!} /> : null}
            </span>
          </span>
        );
      },
    };
    const quote =
      current && entries.length && entries.every((e) => e.market.quote === entries[0]?.market.quote) ? entries[0]?.market.quote : undefined;
    const last = figure(
      'last',
      quote ? t('Price') + ' (' + quote + ')' : t('Price'),
      ({ ticker }) => ticker?.last ?? null,
      (entry) => {
        const { market, ticker } = entry;
        const price = !current
          ? num.marketPrice(market, ticker?.last)
          : quote
            ? num.exactPrice(ticker?.last)
            : num.historyPrice(ticker?.last, market.tickSize, market.quote);
        return <PriceCell entry={entry} price={price} />;
      },
    );
    const change = figure(
      'change',
      t('24h'),
      ({ ticker }) => ticker?.changePct24h ?? null,
      (entry) => (
        <span className="app-gridlines">
          <Pct value={entry.ticker?.changePct24h} />
          {since(entry)}
        </span>
      ),
    );
    const spread = figure(
      'spread',
      t('Spread'),
      ({ ticker }) => spreadRatio(ticker),
      ({ ticker }) => (
        <span className="app-num" dir="ltr">
          {spreadText(ticker)}
        </span>
      ),
    );
    const volume = figure(
      'volume',
      quote ? t('Volume 24h') + ' (' + quote + ')' : t('Volume 24h'),
      ({ ticker }) => ticker?.quoteVolume24h ?? null,
      (entry) => (
        <span className="app-gridlines">
          <span className="app-num" data-slot="volume" dir="ltr">
            {quote ? num.volume(entry.ticker?.quoteVolume24h, '').trim() : volumeText(entry.market, entry.ticker)}
          </span>
          {since(entry)}
        </span>
      ),
    );
    const funding = figure(
      'funding',
      t('Funding 1h'),
      ({ perp }) => perp?.funding1h ?? null,
      ({ perp }) => <Pct value={perp?.funding1h} places={fundingPlaces(perp?.funding1h)} />,
    );
    const interest = figure(
      'interest',
      t('Open interest'),
      ({ perp }) => perp?.openInterest ?? null,
      ({ market, perp }) => (
        <span className="app-num" dir="ltr">
          {interestText(market, perp)}
        </span>
      ),
    );
    const chart = unsortedColumn('chart', t('Last 24h'), (entry) => (
      <SparkCell
        symbol={entry.market.symbol}
        label={`${displayName(entry)} ${t('Last 24h')}`}
        trend={direction(entry.ticker?.changePct24h)}
      />
    ));
    const status = unsortedColumn('status', t('Status'), (entry) => {
      const state = rowStatus(!isPaused(entry), statuses?.[entry.market.symbol]);
      const maintenance = statuses?.[entry.market.symbol]?.maintenance ?? null;
      const flag = maintenance ? <MaintenanceFlag window={maintenance} /> : null;
      if (state.kind === 'closed')
        return (
          <span className="app-gridlines">
            <StateTag tone="down">{t('Closed')}</StateTag>
            {state.opensAt !== null ? (
              <span data-testid="mkt-since" className="app-label app-t2">
                {t('Opens {time}', { time: opensLabel(state.opensAt, timeZone) })}
              </span>
            ) : null}
            {flag}
          </span>
        );
      const tag = state.kind === 'paused' ? <StateTag tone="down">{t('Paused')}</StateTag> : <StateTag tone="up">{t('Open')}</StateTag>;
      return flag ? (
        <span className="app-gridlines">
          {tag}
          {flag}
        </span>
      ) : (
        tag
      );
    });
    const personal =
      current && !current.hidden
        ? [
            unsortedColumn('exposure', t('In market'), (entry) => {
              const metric = current.metrics(entry.market.base);
              return num.money(isPerp(entry) ? metric.leveraged : metric.spot);
            }),
            unsortedColumn('net', t('Asset net'), ({ market }) => num.money(current.metrics(market.base).net)),
            unsortedColumn('impact', t('Spot impact'), (entry) => {
              const impact = isPerp(entry) ? null : current.metrics(entry.market.base).impact;
              return (
                <span data-trend={direction(impact) === 'up' ? 'gain' : direction(impact) === 'down' ? 'loss' : undefined}>
                  {num.moneyChange(impact)}
                </span>
              );
            }),
          ]
        : [];
    const action: GridColumn<Entry> = {
      key: 'action',
      label: t('Action'),
      quietLabel: true,
      align: 'end',
      headMarks: { 'data-col': 'action' },
      cellMarks: () => ({ 'data-col': 'action', 'data-cell': 'action' }),
      cell: (entry) => {
        const { market } = entry;
        const perp = isPerp(entry);
        const text = pro || perp ? t('Trade') : t('Buy');
        const aria = perp
          ? t('Trade {pair}', { pair: displayName(entry) })
          : pro
            ? t('Trade {pair}', { pair: `${market.base}/${market.quote}` })
            : t('Buy {asset}', { asset: market.base });
        const wrap = (button: ReactNode) => <span className="app-gridactions">{button}</span>;
        const refused = (title: string, describedBy?: string) =>
          wrap(
            <Key variant="grey" aria-disabled="true" aria-label={aria} aria-describedby={describedBy} title={title}>
              {UNKNOWN}
            </Key>,
          );
        if (isAnnounced(market))
          return refused(
            market.assetClass === 'equity'
              ? t('Not available: licence not named')
              : market.listing === 'upcoming'
                ? t('This market has not opened for trading')
                : t('This market is being delisted'),
          );
        if (isSessionShut(statuses, market.symbol)) return refused(t('This market is closed. Orders are not queued while it is closed'));
        if (market.listing === 'delisted') return refused(t('This market is being delisted'));
        if (isPaused(entry)) return refused(t('Orders are paused on this market'), pausedNote);
        const target = targetOf(entry);
        if (target === null) return wrap(null);
        return wrap(
          <a className="app-key app-key--grey" href={target} aria-label={aria}>
            {text}
          </a>,
        );
      },
    };
    const perpColumns = !withPerps
      ? []
      : current && !pro
        ? [
            ...(entries.some((e) => e.perp?.funding1h != null) ? [funding] : []),
            ...(entries.some((e) => e.perp?.openInterest != null) ? [interest] : []),
          ]
        : pro || perpsOnly
          ? [funding, interest]
          : [];
    const columns = pro
      ? [
          name,
          last,
          change,
          pricePair('bid', t('Bid / Ask'), { field: 'bid', label: t('Bid') }, { field: 'ask', label: t('Ask') }),
          spread,
          pricePair(
            'high',
            t('24h high / low'),
            { field: 'high24h', label: t('24h high') },
            { field: 'low24h', label: t('24h low') },
            true,
          ),
          volume,
          ...perpColumns,
          chart,
          status,
          action,
        ]
      : [name, last, change, chart, volume, ...personal, ...perpColumns, action];
    const PHONE: Record<string, GridColumn<Entry>['phone']> = {
      name: 'name',
      last: 'top',
      change: 'bottom',
      chart: 'hide',
      volume: 'hide',
      action: 'hide',
    };
    const placed = columns.map((column) => ({ ...column, phone: PHONE[column.key], reveal: column.key === 'action' || undefined }));
    return { columns: placed, sorting };
  }, [entries, current, pro, withPerps, perpsOnly, dense, mode, signedIn, favorite, timeZone, pausedNote, statuses, copy, t]);

  const sorted = useMemo(() => sortRows(entries, sorting, sort), [entries, sorting, sort]);
  const page = useMemo(() => sorted.slice(0, limit), [sorted, limit]);
  const { lines, days, daysLoading } = useDayLines(page);
  const shown = useMemo(() => page.map((entry) => withDayRange(entry, days)), [page, days]);
  const more = Math.min(PAGE_SIZE, sorted.length - shown.length);
  const anyPausedShown = shown.some((entry) => isPaused(entry) && !isAnnounced(entry.market) && entry.market.listing !== 'delisted');

  return (
    <SparkContext.Provider value={{ lines, days, daysLoading }}>
      <GridTable
        presentation={current ? 'trace' : 'standard'}
        caption={label}
        columns={columns}
        rows={shown}
        rowKey={(entry) => entry.market.symbol}
        mode={mode}
        loadingRows={loading ? 8 : undefined}
        pinFirst
        empty={<div data-testid="mkt-empty">{empty}</div>}
        sort={sort}
        onSort={(next) =>
          onSortChange(sort && sort.columnId === next.columnId && sort.direction !== firstDirection(next.columnId) ? null : next)
        }
        onRowActivate={(entry) => {
          const target = isAnnounced(entry.market) ? null : coinOf(entry);
          if (current && !isPerp(entry) && entry.market.orderable) current.select(entry.market.base);
          else if (target !== null) navigate(target);
        }}
        rowMarks={(entry) => ({ 'data-testid': 'mkt-row', 'data-symbol': entry.market.symbol })}
        headMarks={{ 'data-testid': 'mkt-header' }}
      />
      {anyPausedShown ? (
        <span id={pausedNote} className="app-sr">
          {t('Orders are paused on this market')}
        </span>
      ) : null}
      {more > 0 ? (
        <div className="app-gridmore">
          <span className="app-label app-t2">{t('Showing of markets', { shown: shown.length, count: sorted.length })}</span>
          <Key variant="grey" onClick={() => setLimit(limit + PAGE_SIZE)}>
            {t('Show more markets', { count: more })}
          </Key>
        </div>
      ) : null}
    </SparkContext.Provider>
  );
}
