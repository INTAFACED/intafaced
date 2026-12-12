import { useMemo } from 'react';
import { Coin, Note, Row, Rows } from '@intafaced/ui/app';
import { coinCopy } from './copy';
import { computeMovers, dec, marketName, num, type Loadable, type MarketRow, type TickerRow } from './deps';

const SHOWN = 3;

/**
 * "Also moving": the other coins that moved most in the past 24 hours, by the same prices the page reads, the biggest move
 * first whichever its direction. A coin is listed once, by its first market as Home lists it.
 */
export function AlsoMoving({
  asset,
  markets,
  perpetuals,
  tickers,
}: {
  asset: string;
  markets: readonly MarketRow[];
  perpetuals: ReadonlySet<string>;
  tickers: Loadable<Readonly<Record<string, TickerRow>>>;
}) {
  const { t } = coinCopy.useCopy();
  const rows = useMemo(() => {
    if (tickers.status !== 'ready') return [];
    const others = markets.filter((m) => m.orderable && m.base !== asset);
    const { gainers, losers } = computeMovers(tickers.data, others, SHOWN);
    const size = (row: TickerRow) => {
      const pct = dec(row.changePct24h) ?? 0n;
      return pct < 0n ? -pct : pct;
    };
    return [...gainers, ...losers].sort((a, b) => (size(a) === size(b) ? 0 : size(a) > size(b) ? -1 : 1)).slice(0, SHOWN);
  }, [asset, markets, tickers]);
  const kinds = useMemo(() => new Map(markets.map((m) => [m.symbol, m])), [markets]);
  return (
    <section className="app-panel coin-movers" aria-labelledby="coin-movers-title" data-testid="coin-movers">
      <div className="app-panel__head">
        <h2 className="app-head" id="coin-movers-title">
          {t('Also moving')}
        </h2>
        <a className="app-link" href="/trade">
          <span>{t('All markets')}</span>
        </a>
      </div>
      {rows.length === 0 ? (
        <Note name={t(tickers.status === 'loading' ? 'Reading the markets' : 'Nothing else moved')} />
      ) : (
        <Rows label={t('Also moving')}>
          {rows.map((row) => {
            const market = kinds.get(row.symbol);
            const base = market?.base ?? row.symbol;
            const pct = dec(row.changePct24h);
            return (
              <li key={row.symbol} data-row="mover">
                <Row
                  href={`/coin/${encodeURIComponent(base)}`}
                  lead={<Coin asset={base} />}
                  name={marketName(row.symbol)}
                  sub={t(perpetuals.has(row.symbol) ? 'Perpetual' : 'Spot')}
                  value={num.price(row.last)}
                  note={num.percent(row.changePct24h)}
                  noteTrend={pct === null || pct === 0n ? 'flat' : pct > 0n ? 'gain' : 'loss'}
                />
              </li>
            );
          })}
        </Rows>
      )}
    </section>
  );
}
