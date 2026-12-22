import { Coin } from '@intafaced/ui/app';
import { dates } from '../../../data/dates';
import { moneyCopy } from './copy';
import type { MoneyView } from './portfolio-source';
import { fmtCoinPrice, marketName } from './price-text';
import type { Preferences } from '../../../shared/preferences';
import { useProduct } from '../../../shared/product';

type Copy = ReturnType<typeof moneyCopy.useCopy>;

export function ValuationNote({
  view,
  copy,
  refreshMs,
  timeZone,
  priceSourceNote,
}: {
  view: MoneyView;
  copy: Copy;
  refreshMs: number;
  timeZone: Preferences['timeZone'];
  priceSourceNote?: string;
}) {
  const { t } = copy;
  const desk = useProduct() === 'desktop';
  return (
    <section id="valuation" data-testid="money-card" className="lt-stack" aria-labelledby="money-valuation-title">
      <header data-testid="money-card__head" className="lt-title-row">
        <h2 id="money-valuation-title">{t('How these values are worked out')}</h2>
      </header>
      <p className="lt-hint" data-testid="valuation-time">
        {view.source === 'server'
          ? t('Valued at {time}, refreshed every {seconds} seconds', {
              time: dates.clock(view.asOf, timeZone),
              seconds: String(refreshMs / 1000),
            })
          : t('Valued on this device at {time}', { time: dates.clock(view.asOf, timeZone) })}
      </p>
      {priceSourceNote ? (
        <p className="lt-hint" data-testid="valuation-source">
          {priceSourceNote}
        </p>
      ) : null}
      {desk ? (
        [t('Stable coins short'), t('Other coins short'), t('No price short')].map((line) => (
          <p key={line} className="lt-hint">
            {line}
          </p>
        ))
      ) : (
        <p className="lt-hint">{t('Stable coins rule')}</p>
      )}
      <table data-testid="money-table" className={desk ? 'money-desk__table' : 'lt-table'} data-inset={desk || undefined}>
        <thead>
          <tr>
            <th scope="col">{t('Coin')}</th>
            <th scope="col" data-col="source">
              {t('Priced by')}
            </th>
            <th scope="col" data-align="end">
              {t('Price')}
            </th>
          </tr>
        </thead>
        <tbody>
          {view.rows.map((row) => {
            const reason = view.unpricedReasons[row.asset];
            const source =
              row.usdValue === null
                ? reason === 'no_price_yet'
                  ? t('Not counted: market has no last price')
                  : reason === 'no_market'
                    ? t('Not counted: no dollar market')
                    : t('Not counted: no price')
                : row.class === 'cash'
                  ? t('Counted at exactly $1')
                  : row.priceSymbol
                    ? t('Last trade on {market}', { market: marketName(row.priceSymbol) })
                    : t('Last trade price');
            return (
              <tr key={row.asset} data-coin={row.asset}>
                <td>
                  <span className={desk ? 'money-desk__coin' : 'lt-actions'}>
                    <Coin asset={row.asset} />
                    <span>{row.asset}</span>
                  </span>
                </td>
                <td data-col="source" data-label={t('Priced by')}>
                  {source}
                </td>
                <td data-align="end" data-col="price" data-label={t('Price')}>
                  {row.usdValue === null ? t('Not counted') : row.priceUsd === null ? '—' : fmtCoinPrice(row.priceUsd)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
