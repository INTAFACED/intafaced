import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { z } from 'zod';
import { savedScreenSchema } from '@intafaced/contracts/watchlists-preferences';
import { Button, ButtonLink, MarketTable, Popover, PopoverContent, PopoverTrigger, type MarketRow } from '@intafaced/ui/lit';
import { fmtAmount, fmtPct, fmtPrice, useVenueTickers, venuePrices, type MarketRow as ListedMarket, type TickerRow } from '../../../data';
import { useSession } from '../../../features/session/session';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { BoundFields, useFilterDraft } from '../../../features/trade/screener/BoundFields';
import { SavedScreens, useScreenSaves } from '../../../features/trade/screener/SavedScreens';
import {
  BLANK_FILTERS,
  BOUNDS,
  draftOf,
  listSymbols,
  orderRows,
  screen,
  SCREEN_STARTS,
  startOf,
  volumeOf,
  type Row,
  type ScreenColumn,
  type ScreenFilters,
  type ScreenSort,
  type ScreenStart,
} from '../../../features/trade/screener/model';
import { screenerCopy } from '../../../features/trade/screener/screener-copy';
import { TestMark } from '../../../features/trade/venue/VenueKit';
import { useWatchlists } from '../../../features/watchlists';
import { DeskIcon } from './desk-icons';
import { hourlyFunding } from './markets-logic';
import { scannerCopy } from './scanner-copy';
import './redesign-panels.css';
import './scanner.css';

const EVERY_PERPETUAL: ScreenFilters = { ...BLANK_FILTERS, kind: 'perpetual' };
const COLUMNS: ScreenColumn[] = ['last', 'change', 'volume', 'funding'];
const STARTS: readonly ScreenStart[] = ['gainers', 'losers', 'volume', 'funding'];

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
/** The venue's 24 h figures on each perpetual, at the mark the desk's listing carries (read more often than they are). */
const priced = (perps: readonly VenueMarket[], read: Readonly<Record<string, TickerRow>>): Record<string, TickerRow> =>
  Object.fromEntries(
    perps.map((m) => {
      const ticker = read[m.symbol] ?? { symbol: m.symbol, ...UNPRICED };
      return [m.symbol, m.mark.known ? { ...ticker, last: m.mark.value } : ticker];
    }),
  );

/**
 * What a scanner panel keeps in its own layout settings, so a layout switch or a reload draws the scan as it was left: its
 * filters, its order and the saved screen open. Each panel keeps its own; a value that does not read counts as absent.
 */
const scanKeptSchema = savedScreenSchema
  .pick({ filters: true })
  .extend({ sort: savedScreenSchema.shape.sort.unwrap().nullable(), screen: z.string().nullable() })
  .strict();
export type ScanKept = z.infer<typeof scanKeptSchema>;
export const keptScan = (value: unknown): ScanKept | null => {
  const read = scanKeptSchema.safeParse(value);
  return read.success ? read.data : null;
};

interface ScanRow extends MarketRow {
  funding: string | null;
}
const shownRow = (row: Row): ScanRow => {
  const { market, ticker, funding } = row;
  const volume = volumeOf(row, 'perpetual');
  return {
    id: market.symbol,
    symbol: market.base,
    price: ticker?.last ? fmtPrice(ticker.last, market.tickSize) : null,
    change: ticker?.changePct24h ? fmtPct(ticker.changePct24h) : null,
    volume: volume === null ? null : fmtAmount(volume, { compact: true }),
    funding: funding ?? null,
  };
};

/**
 * The perp desk's market scanner: the screener's own rules and saved screens (features/trade/screener) over the venue's
 * perpetuals, drawn as the redesign's scan. It starts with no scan: one press orders the markets by the biggest gain or
 * loss, the highest volume or the highest funding (a second press clears it); a filter narrows them, and the screen is
 * saved to the account, where /trade/screener opens it too. The mark and funding come from the desk's listing, the change
 * and volume from the venue's one read of every market, so a row reads nothing of its own. A row picked sets the market
 * of the panel's link group.
 */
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
  /** Where the panel's row takes the filter key; absent, the filter opens from the scan alone. */
  keys?: HTMLElement | null;
  /** The scan this panel kept in its layout settings (`keptScan` reads it); absent, the panel starts with no scan. */
  kept?: unknown;
  /** Keeps the scan in the panel's layout settings, on every change to it. */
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
  const [filtering, setFiltering] = useState(false);
  const saves = useScreenSaves(() => ({ filters, columns: COLUMNS, changeTimeframe: '24h', ...(sort ? { sort } : {}) }), {
    openId: held?.screen ?? null,
    opened: (screen) => keep?.({ filters, sort: sort ?? null, screen }),
  });
  const scan = (next: { filters?: ScreenFilters; sort?: ScreenSort | undefined; screen?: string | null }) => {
    const shown = { filters, sort, screen: saves.openId, ...next };
    if ('filters' in next) setFilters(shown.filters);
    if ('sort' in next) setSort(shown.sort);
    keep?.({ filters: shown.filters, sort: shown.sort ?? null, screen: shown.screen });
  };
  const { draft, setDraft, bad, submit } = useFilterDraft(filters, (next) => {
    scan({ filters: next });
    setFiltering(false);
  });
  const read = useVenueTickers();
  const tickers = useMemo(() => venuePrices(read), [read]);

  const rows = useMemo(() => {
    const prices = priced(perps, tickers.status === 'ready' ? tickers.data : {});
    const funding = Object.fromEntries(perps.map((m) => [m.symbol, hourlyFunding(m)]));
    const universe = filters.universe === 'list' ? (listSymbols(lists.value, filters.listId) ?? []) : null;
    return orderRows(screen(perps.map(listed), prices, filters, universe, funding).rows, sort, 'perpetual').map(shownRow);
  }, [tickers, perps, filters, sort, lists.value]);

  const set = BOUNDS.flatMap((key) => (filters[key] === null ? [] : [s(`applied_${key}`, { value: filters[key] })]));
  const only = filters.quote === null ? set : [s('applied_quote', { value: filters.quote }), ...set];
  const list = lists.value.find((item) => item.id === filters.listId);
  const narrowed = filters.universe === 'list' ? [list ? s('appliedOverList', { name: list.name }) : s('listGone'), ...only] : only;
  const open = (id: string) => {
    const saved = saves.open(id);
    if (!saved) return scan({ screen: null });
    setDraft(draftOf(saved.filters));
    scan({ filters: saved.filters, sort: saved.sort, screen: saved.id });
  };
  const clear = () => {
    scan({ filters: EVERY_PERPETUAL });
    setDraft(draftOf(EVERY_PERPETUAL));
  };
  const start = startOf(sort);
  const idle = sort === undefined && narrowed.length === 0;
  const chips = (
    <div className="scan-chips" role="group" aria-label={t('Scan for')}>
      {STARTS.map((one) => (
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
      <Button tone="bare" className="scan-chip" aria-haspopup="dialog" onClick={() => setFiltering(true)} data-testid="perps-scan-filter">
        {t('Add filter')}
      </Button>
    </div>
  );
  const here = typeof location === 'undefined' ? '/trade/perps' : location.pathname + location.search;

  return (
    <div className="rd pd-own pds" data-testid="perps-scan">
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
          <span>{saves.openScreen?.name ?? t('Untitled scan')}</span>
          <span className="scan-sort" aria-hidden="true">
            <span className="sort-up">
              <DeskIcon name="chevron" />
            </span>
            <DeskIcon name="chevron" />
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
            <SavedScreens saves={saves} open={open} only="perpetual" />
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
          {narrowed.length > 0 ? (
            <p className="pds-note" data-testid="perps-scan-applied">
              {narrowed.join(' · ')}{' '}
              <Button tone="quiet" size="sm" onClick={clear}>
                {t('Clear filters')}
              </Button>
            </p>
          ) : null}
          {tickers.status === 'error' || tickers.status === 'refused' ? (
            <p className="pds-note" role="alert">
              {t('Prices failed')}
            </p>
          ) : null}
          <div className="pds-table">
            <MarketTable<ScanRow>
              labels={{
                caption: t('Scanned markets'),
                market: s('col_symbol'),
                price: t('Mark'),
                change: t('Change'),
                volume: t('Volume'),
              }}
              rows={tickers.status === 'loading' ? [] : rows}
              loadingRows={tickers.status === 'loading' ? 8 : undefined}
              columns={[
                {
                  key: 'funding',
                  label: t('Funding'),
                  align: 'end',
                  cell: (r) => (r.funding === null ? '—' : <span className="lt-num">{fmtPct(r.funding, { places: 4 })}</span>),
                },
              ]}
              selected={market.symbol}
              onSelect={choose}
              pickLabel={(r) => t('Open market', { symbol: r.id })}
              rowMarks={(r) => ({ 'data-symbol': r.id })}
              empty={<p className="pds-note">{s('emptyTitle')}</p>}
              dense
              scroll
              mode="pro"
            />
            <p className="pds-note">
              <TestMark test={status.test} />
            </p>
          </div>
        </>
      )}
    </div>
  );
}
