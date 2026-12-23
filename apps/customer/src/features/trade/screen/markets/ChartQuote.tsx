import type { ReactNode } from 'react';
import { Coin } from '@intafaced/ui/app';
import { num } from '../../../../data/figures';
import { assetName, marketsCopy } from './copy';
import { readsVenueDay, withDayRange } from './day-lines';
import { marketName, useMarketCatalogue, useVenueDays, useVenueMarketStates, venueMarketRow, type Decimal } from './deps';
import { Pct } from './parts';
import { yearlyFunding } from './room-model';
import { fundingPlaces, interestText, leverageText, spreadText, volumeText, type Entry } from './select';

function useEntry(symbol: string): Entry | null {
  const { markets, tickers } = useMarketCatalogue();
  const states = useVenueMarketStates();
  const ticker = tickers.status === 'ready' ? tickers.data?.[symbol] : undefined;
  const state = states.status === 'ready' ? states.data.value.markets.find((m) => m.symbol === symbol) : undefined;
  if (state?.kind === 'perpetual')
    return {
      market: venueMarketRow(state),
      ticker,
      perp: { maxLeverage: state.maxLeverage ?? null, funding1h: state.funding1h ?? null, openInterest: state.openInterest ?? null },
    };
  const market = markets.status === 'ready' ? markets.data.find((m) => m.symbol === symbol) : undefined;
  return market ? { market, ticker } : null;
}

export function ChartQuote({ symbol }: { symbol: string }) {
  const copy = marketsCopy.useCopy();
  const { t } = copy;
  const read = useEntry(symbol);
  const days = useVenueDays(read && readsVenueDay(read) ? [symbol] : []);
  if (!read) return null;
  const entry = days.status === 'ready' ? withDayRange(read, days.data) : read;
  const { market, ticker, perp } = entry;
  const fundingPairs = perp
    ? [
        { key: 'funding', label: t('Funding 1h'), value: <Pct value={perp.funding1h} places={fundingPlaces(perp.funding1h)} /> },
        { key: 'interest', label: t('Open interest'), value: interestText(market, perp) },
      ]
    : [];
  const edge = (value: Decimal | null | undefined) =>
    value == null && days.status !== 'loading' ? t('Not known') : num.marketPrice(market, value);
  const pairs: { key: string; label: string; value: ReactNode }[] = [
    { key: 'volume', label: t('Volume 24h'), value: volumeText(market, ticker) },
    ...fundingPairs,
    { key: 'high', label: t('24h high'), value: edge(ticker?.high24h) },
    { key: 'low', label: t('24h low'), value: edge(ticker?.low24h) },
    { key: 'spread', label: t('Spread'), value: spreadText(ticker) },
    ...(perp
      ? [
          { key: 'year', label: t('Funding a year'), value: <Pct value={yearlyFunding(perp.funding1h)} /> },
          { key: 'leverage', label: t('Max leverage'), value: leverageText(perp) ?? t('Not known') },
        ]
      : []),
  ];
  return (
    <section className="mk-strip" aria-label={t('Market {pair}', { pair: marketName(symbol) })} data-testid="cw-quote">
      <Coin asset={market.base} />
      <b className="mk-strip__name">{assetName(marketName(market.base), copy) ?? market.base}</b>
      <span className="app-tag">{perp ? t('Perp') : t('Spot')}</span>
      <strong className="app-num" dir="ltr">
        {num.marketPrice(market, ticker?.last)}
      </strong>
      <Pct value={ticker?.changePct24h} />
      <dl>
        {pairs.map((pair) => (
          <div key={pair.key}>
            <dt>{pair.label}</dt>
            <dd className="app-num">{pair.value}</dd>
          </div>
        ))}
      </dl>
      <a className="mk-link" href="/trade">
        {t('Compare in Markets')} <span aria-hidden="true">↗</span>
      </a>
    </section>
  );
}
