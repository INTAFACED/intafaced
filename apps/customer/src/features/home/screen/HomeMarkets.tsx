import { useMemo, useState } from 'react';
import { ChipGroup, Note, PanelLink, Skel, Sparkline, Table, TableMark, type TableColumn, type TableRow } from '@intafaced/ui/app';
import { assetName, homeCopy } from './copy';
import { commandCopy } from './command-copy';
import { coinHref, isHiddenPath, marketName, num, sharedNames, venueNote, type Decimal, type Loadable, type TickerRow } from './deps';
import type { Listing } from './select';
import { AppState, HomePanel } from './app-parts';

type Tickers = Loadable<Record<string, TickerRow>>;
type View = 'watch' | 'movers';
type Column = 'market' | 'price' | 'change' | 'trend';

export const trendOf = (raw: Decimal | null | undefined) => (raw == null ? 'flat' : String(raw).trim().startsWith('-') ? 'loss' : 'gain');

export function HomeMarkets({
  watch,
  popular,
  movers,
  count,
  tickers,
  sparklines,
  loading,
  broken,
  retry,
}: {
  watch: Listing[];
  popular: boolean;
  movers: Listing[];
  count: number;
  tickers: Tickers;
  sparklines: Loadable<Record<string, Decimal[]>>;
  loading: boolean;
  broken: boolean;
  retry?: () => void;
}) {
  const { t } = commandCopy.useCopy();
  const home = homeCopy.useCopy();
  const [view, setView] = useState<View>('watch');
  const shown = useMemo(() => (view === 'movers' && movers.length > 0 ? movers : watch), [view, movers, watch]);
  const points = useMemo(() => (sparklines.status === 'ready' ? sparklines.data : {}), [sparklines]);
  const columns: TableColumn<Column>[] = [
    { id: 'market', label: t('Market'), start: true },
    { id: 'trend', label: t('Last day'), laptopOnly: true },
    { id: 'price', label: t('Price') },
    { id: 'change', label: t('24h') },
  ];
  const rows = useMemo<TableRow<Column>[]>(() => {
    const shared = sharedNames(shown.map((item) => item.base));
    return shown.map((item) => {
      const ticker = tickers.status === 'ready' ? tickers.data[item.symbol] : undefined;
      const change = ticker?.changePct24h != null ? num.percent(ticker.changePct24h) : null;
      const trend = trendOf(ticker?.changePct24h);
      const line = points[item.symbol];
      const href = item.perp ? `/trade/futures/${encodeURIComponent(item.symbol)}` : coinHref(item.base, 'simple');
      const name = assetName(item.base, home);
      return {
        id: item.symbol,
        cells: {
          market: (
            <TableMark>
              <a href={href}>{marketName(item.base)}</a>
              {shared.has(marketName(item.base)) ? <span className="app-t3"> {venueNote(item.base, shared)}</span> : null}
              {name ? <span className="app-t3"> {name}</span> : null}
            </TableMark>
          ),
          trend:
            line && line.length > 1 ? (
              <span role="img" aria-label={t('{asset}, last day', { asset: marketName(item.base) })}>
                <Sparkline points={line} trend={trend} />
              </span>
            ) : null,
          price: <span className="app-num">{ticker ? num.priceIn(ticker.last, item.market.quote) : '—'}</span>,
          change: <span className={`app-num${change === null ? '' : trend === 'loss' ? ' app-down' : ' app-gain'}`}>{change ?? '—'}</span>,
        },
      };
    });
  }, [shown, tickers, points, home, t]);
  const all = isHiddenPath('/trade') ? null : '/trade';
  return (
    <HomePanel
      id="home-markets-title"
      testId="hp-markets"
      title={t('Markets')}
      action={all && count > 0 ? <PanelLink href={all}>{t('All {count} markets', { count: String(count) })}</PanelLink> : undefined}
    >
      <div className="app-panel__tools">
        <ChipGroup
          label={t('Markets view')}
          options={[
            { id: 'watch' as const, label: popular ? t('Popular') : t('Watchlist') },
            ...(movers.length > 0 ? [{ id: 'movers' as const, label: t('Movers') }] : []),
          ]}
          chosen={view}
          onChoose={setView}
        />
      </div>
      {broken ? (
        <AppState kind="error" title={t('Markets down')} onRetry={retry ?? (() => location.reload())} retryLabel={t('Try again')} />
      ) : loading ? (
        <Skel rows={6} label={t('Markets')} />
      ) : rows.length === 0 ? (
        <Note name={t('No markets yet')} />
      ) : (
        <Table columns={columns} rows={rows} label={t('Markets')} />
      )}
    </HomePanel>
  );
}
