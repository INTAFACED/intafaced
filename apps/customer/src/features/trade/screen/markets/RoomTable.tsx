import { useId, useMemo, useState, type CSSProperties, type FocusEvent, type ReactNode } from 'react';
import { Coin, GridTable, Key, sortRows, type GridColumn, type SortState } from '@intafaced/ui/app';
import { num } from '../../../../data/figures';
import { UNKNOWN } from '../../../../data/format';
import { dec } from '../../../../data/decimal';
import { usePreferences } from '../../../../shared/preferences';
import { assetName, marketsCopy } from './copy';
import { direction, isHiddenPath, marketName, type Decimal, type MarketData } from './deps';
import { useDayLines, withDayRange } from './day-lines';
import { FavoriteStar, ListingState, MaintenanceFlag, PriceCell, NoDayPrice, SparkCell, SparkContext, StateTag } from './MarketsList';
import { Pct } from './parts';
import { isSessionShut, opensLabel, type ListingStatusMap } from './listing-status';
import { permille, type AssetFacts } from './room-model';
import {
  baseName,
  coinTarget,
  displayName,
  entryTarget,
  isAnnounced,
  isPaused,
  isPerp,
  leverageText,
  shortFundingPlaces,
  spreadRatio,
  spreadText,
  type Entry,
  type FavoriteControl,
} from './select';

const PAGE_SIZE = 50;
const firstDirection = (columnId: string) => (columnId === 'name' ? 'asc' : 'desc');
const absolute = (value: Decimal | null | undefined) => (value == null ? null : value.replace(/^[-−]/, ''));
const isZero = (value: Decimal) => /^-?0(\.0+)?$/.test(value);
export const placed = (at: string): CSSProperties & { '--mk-at': string } => ({ '--mk-at': at });

export type RoomTableProps = {
  entries: readonly Entry[];
  sort: SortState | null;
  onSort: (sort: SortState | null) => void;
  favorite: (market: MarketData) => FavoriteControl;
  signedIn: boolean;
  statuses: ListingStatusMap | null;
  loading: boolean;
  empty: ReactNode;
  chosen: string | null;
  onChoose: (entry: Entry) => void;
  facts: ReadonlyMap<string, AssetFacts> | null;
  complete: boolean;
};

export function RoomTable({
  entries,
  sort,
  onSort,
  favorite,
  signedIn,
  statuses,
  loading,
  empty,
  chosen,
  onChoose,
  facts,
  complete,
}: RoomTableProps) {
  const copy = marketsCopy.useCopy();
  const { t } = copy;
  const { timeZone } = usePreferences();
  const pausedNote = useId();
  const [limit, setLimit] = useState(PAGE_SIZE);

  const quote = entries.length > 0 && entries.every((e) => e.market.quote === entries[0]!.market.quote) ? entries[0]!.market.quote : null;
  const { columns, sorting } = useMemo(() => {
    const priced = (market: MarketData, value: Decimal | null | undefined) =>
      num.marketPrice(quote === null ? market : { tickSize: market.tickSize }, value);
    const sized = (market: MarketData, value: Decimal | null | undefined) =>
      dec(value) === null ? UNKNOWN : num.volume(value, quote === null ? market.quote : '').trim();
    const targetOf = (entry: Entry) => entryTarget(entry, 'simple', isHiddenPath, signedIn);
    const sorting: { id: string; sortType: 'text' | 'decimal'; value: (entry: Entry) => string | null }[] = [];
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
        cellMarks: () => ({ 'data-col': key, 'data-cell': key }),
        cell,
      };
    };
    const shown = (key: string, header: string, cell: (entry: Entry) => ReactNode, align?: 'end'): GridColumn<Entry> => ({
      key,
      label: header,
      align,
      headMarks: { 'data-col': key },
      cellMarks: () => ({ 'data-col': key, 'data-cell': key }),
      cell,
    });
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
        const target = coinTarget(entry, 'simple', isHiddenPath, signedIn);
        const perp = isPerp(entry);
        const kind = perp ? (leverageText(entry.perp) ?? t('Perp')) : t('Spot');
        const full = assetName(marketName(market.base), copy);
        const pair = (
          <span className="mk-pair">
            <span data-testid="mkt-name__ticker">
              {baseName(entry)}
              <span data-testid="mkt-name__quote" className="app-t2">
                {perp ? '-PERP' : `/${market.quote}`}
              </span>
            </span>
            <span className="app-tag" data-testid="mkt-kind" data-kind={perp ? 'perp' : 'spot'}>
              {kind}
            </span>
            {market.assetClass === 'equity' ? (
              <span className="app-tag" data-testid="mkt-class" data-class="equity">
                {t('Equity')}
              </span>
            ) : null}
            {full ? (
              <span data-testid="mkt-name__full" className="mk-full">
                {full}
              </span>
            ) : null}
          </span>
        );
        return (
          <span className="mk-name">
            <FavoriteStar asset={baseName(entry)} favorite={favorite(market)} />
            <Coin asset={market.base} />
            <span className="mk-namelines">
              {isAnnounced(market) || target === null ? (
                <span aria-current={market.symbol === chosen ? 'true' : undefined}>{pair}</span>
              ) : (
                <a
                  className="mk-namelink"
                  data-row-link=""
                  href={target}
                  aria-label={`${displayName(entry)} ${kind}`}
                  aria-current={market.symbol === chosen ? 'true' : undefined}
                >
                  {pair}
                </a>
              )}
              <ListingState market={market} />
              {isSessionShut(statuses, market.symbol) ? (
                <span data-testid="mkt-session" className="mk-state">
                  <StateTag tone="down">{t('Closed')}</StateTag>
                  {statuses?.[market.symbol]?.opensAt != null ? (
                    <span className="app-label app-t2">
                      {t('Opens {time}', { time: opensLabel(statuses[market.symbol]!.opensAt!, timeZone) })}
                    </span>
                  ) : null}
                </span>
              ) : null}
              {statuses?.[market.symbol]?.maintenance ? <MaintenanceFlag window={statuses[market.symbol]!.maintenance!} /> : null}
              {isPaused(entry) && !isAnnounced(market) && market.listing !== 'delisted' && !isSessionShut(statuses, market.symbol) ? (
                <span className="mk-state">
                  <StateTag tone="down">{t('Paused')}</StateTag>
                </span>
              ) : null}
            </span>
          </span>
        );
      },
    };
    const last = figure(
      'last',
      quote === null ? t('Price') : t('Price ({quote})', { quote }),
      ({ ticker }) => ticker?.last ?? null,
      (entry) => <PriceCell entry={entry} price={priced(entry.market, entry.ticker?.last)} />,
    );
    const change = figure(
      'change',
      t('24h'),
      ({ ticker }) => ticker?.changePct24h ?? null,
      (entry) => <Pct value={entry.ticker?.changePct24h} />,
    );
    const chart = shown('chart', t('Last 24h'), (entry) => (
      <SparkCell
        symbol={entry.market.symbol}
        label={`${displayName(entry)} ${t('Last 24h')}`}
        trend={direction(entry.ticker?.changePct24h)}
      />
    ));
    const range = shown('range', t('24h range'), ({ market, ticker }) => {
      const at = permille(ticker?.last, ticker?.low24h, ticker?.high24h);
      if (at === null) return <NoDayPrice />;
      return (
        <span
          className="mk-range"
          role="img"
          aria-label={t('Low {low}, high {high}', {
            low: num.marketPrice(market, ticker?.low24h),
            high: num.marketPrice(market, ticker?.high24h),
          })}
        >
          <span className="app-num">{priced(market, ticker?.low24h)}</span>
          <s style={placed(at)}>
            <i />
          </s>
          <span className="app-num">{priced(market, ticker?.high24h)}</span>
        </span>
      );
    });
    const volume = figure(
      'volume',
      quote === null ? t('Volume 24h') : t('Volume 24h ({quote})', { quote }),
      ({ ticker }) => ticker?.quoteVolume24h ?? null,
      (entry) => (
        <span className="app-num" data-slot="volume" dir="ltr">
          {sized(entry.market, entry.ticker?.quoteVolume24h)}
        </span>
      ),
    );
    const funding = figure(
      'funding',
      t('Funding 1h'),
      ({ perp }) => perp?.funding1h ?? null,
      (entry) =>
        isPerp(entry) ? (
          <Pct value={entry.perp?.funding1h} places={shortFundingPlaces(entry.perp?.funding1h)} />
        ) : (
          <Dash said={t('Spot pays no funding')} />
        ),
    );
    const interest = figure(
      'interest',
      t('Open interest'),
      ({ perp }) => perp?.openInterest ?? null,
      ({ market, perp }) =>
        perp ? (
          <span className="app-num" dir="ltr">
            {sized(market, perp.openInterest)}
          </span>
        ) : (
          <Dash said={t('Spot has no open interest')} />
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
    const factOf = (entry: Entry) => facts?.get(entry.market.base) ?? null;
    const heldValue = (entry: Entry) => {
      const fact = factOf(entry);
      if (!fact) return complete ? '0' : null;
      return isPerp(entry) ? fact.leveraged : fact.spot;
    };
    const impactOf = (entry: Entry) => {
      const fact = factOf(entry);
      if (!fact) return complete ? '0' : null;
      return isPerp(entry) ? fact.positionImpact : fact.spotImpact;
    };
    const personal = facts
      ? [
          figure(
            'hold',
            t('Your exposure'),
            (entry) => absolute(heldValue(entry)),
            (entry) => {
              const value = heldValue(entry);
              if (value === null) return <span className="app-t2">{t('Not known')}</span>;
              if (isZero(value)) return <Dash said={t('None')} />;
              const side = isPerp(entry) ? factOf(entry)?.positions.find((p) => p.symbol === entry.market.symbol) : undefined;
              return (
                <span className="mk-hold">
                  {side ? (
                    <small data-trend={side.side === 'long' ? 'gain' : 'loss'}>
                      {t(side.side === 'long' ? 'Long' : 'Short')} {num.times(side.leverageBps)}
                    </small>
                  ) : null}
                  <span className="app-num">{isPerp(entry) ? num.moneyChange(value) : num.money(value)}</span>
                </span>
              );
            },
          ),
          figure('impact', t('Your 24h'), impactOf, (entry) => {
            const value = impactOf(entry);
            if (value === null) return <span className="app-t2">{t('Not known')}</span>;
            if (isZero(value)) return <Dash said={t('None')} />;
            const trend = direction(value);
            return (
              <span className="app-num" data-trend={trend === 'up' ? 'gain' : trend === 'down' ? 'loss' : undefined}>
                {num.moneyChange(value)}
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
        const text = perp ? t('Trade') : t('Buy');
        const aria = perp ? t('Trade {pair}', { pair: displayName(entry) }) : t('Buy {asset}', { asset: market.base });
        const refused = (title: string, describedBy?: string) => (
          <span className="app-gridactions">
            <Key variant="grey" aria-disabled="true" aria-label={aria} aria-describedby={describedBy} title={title}>
              {UNKNOWN}
            </Key>
          </span>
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
        if (target === null) return <span className="app-gridactions" />;
        return (
          <span className="app-gridactions">
            <a className="app-key app-key--grey" href={target} aria-label={aria}>
              {text}
            </a>
          </span>
        );
      },
    };
    return {
      columns: [name, last, change, chart, range, volume, funding, interest, spread, ...personal, action],
      sorting,
    };
  }, [facts, quote, chosen, complete, signedIn, favorite, timeZone, pausedNote, statuses, copy, t]);

  const sorted = useMemo(() => sortRows(entries, sorting, sort), [entries, sorting, sort]);
  const page = useMemo(() => sorted.slice(0, limit), [sorted, limit]);
  const { lines, days, daysLoading } = useDayLines(page);
  const shown = useMemo(() => page.map((entry) => withDayRange(entry, days)), [page, days]);
  const more = Math.min(PAGE_SIZE, sorted.length - shown.length);
  const anyPausedShown = shown.some((entry) => isPaused(entry) && !isAnnounced(entry.market) && entry.market.listing !== 'delisted');
  const bySymbol = useMemo(() => new Map(shown.map((entry) => [entry.market.symbol, entry])), [shown]);
  const followFocus = (event: FocusEvent<HTMLDivElement>) => {
    const row = event.target instanceof Element ? event.target.closest<HTMLElement>('tr[data-symbol]') : null;
    const entry = row?.dataset.symbol ? bySymbol.get(row.dataset.symbol) : undefined;
    if (entry && entry.market.symbol !== chosen) onChoose(entry);
  };

  return (
    <SparkContext.Provider value={{ lines, days, daysLoading }}>
      <div className="mk-grid" onFocus={followFocus}>
        <GridTable
          presentation="trace"
          caption={t('Markets')}
          columns={columns}
          rows={shown}
          rowKey={(entry) => entry.market.symbol}
          loadingRows={loading ? 12 : undefined}
          pinFirst
          empty={<div data-testid="mkt-empty">{empty}</div>}
          sort={sort}
          onSort={(next) =>
            onSort(sort && sort.columnId === next.columnId && sort.direction !== firstDirection(next.columnId) ? null : next)
          }
          onRowActivate={onChoose}
          rowMarks={(entry) => ({
            'data-testid': 'mkt-row',
            'data-symbol': entry.market.symbol,
            'data-current': entry.market.symbol === chosen ? '' : undefined,
            'data-held': facts?.get(entry.market.base) ? '' : undefined,
          })}
          headMarks={{ 'data-testid': 'mkt-header' }}
        />
        {anyPausedShown ? (
          <span id={pausedNote} className="app-sr">
            {t('Orders are paused on this market')}
          </span>
        ) : null}
        {more > 0 ? (
          <div className="mk-more">
            <span className="app-label app-t2">{t('Showing of markets', { shown: shown.length, count: sorted.length })}</span>
            <Key variant="grey" onClick={() => setLimit(limit + PAGE_SIZE)}>
              {t('Show more markets', { count: more })}
            </Key>
          </div>
        ) : null}
      </div>
    </SparkContext.Provider>
  );
}

function Dash({ said }: { said: string }) {
  return (
    <span className="mk-dash">
      <span aria-hidden="true">{UNKNOWN}</span>
      <span className="app-sr">{said}</span>
    </span>
  );
}
