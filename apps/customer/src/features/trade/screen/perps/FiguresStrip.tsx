import type { ReactNode } from 'react';
import { direction, fmtAmount, fmtPct, fmtPrice, type VenueTickersRead } from '../../../../data';
import type { Loadable } from '../../../../data/types';
import { useNow } from '../../../../shared/outside';
import { countdown } from '../futures/ContractStrip';
import { intervalText } from '../futures/venue-funding-logic';
import { percentOf } from '../futures/venue-risk-logic';
import { StripMarkets, type StripProps } from './StripMarkets';
import { perpStripCopy } from './strip-copy';
import { clockTime } from '../../../../shared/time';
import { usePreferences } from '../../../../shared/preferences';
import './PerpStrip.css';

interface StripFigure {
  key: string;
  name: string;
  text: ReactNode;
  value?: string;
  sign?: string;
}

export function FiguresStrip({ read, ...props }: StripProps & { read: Loadable<VenueTickersRead> }) {
  const { market } = props;
  const { timeZone } = usePreferences();
  const { t } = perpStripCopy.useCopy();
  const day = read.status === 'ready' ? read.data.value[market.symbol] : undefined;
  const funding = market.funding.known ? market.funding.value : null;
  const now = useNow(funding ? 1_000 : null);
  const mark = market.mark.known ? market.mark.value : (day?.mark ?? null);
  const change = day?.changePct ?? null;
  const interest = market.openInterest?.known ? market.openInterest.value.size : null;
  const left = funding ? countdown(funding.nextFundingAt, now) : null;
  const price = (value: string) => fmtPrice(value, market.tickSize);
  const compact = (value: string, asset: string) => `${fmtAmount(value, { places: 2, compact: true })} ${asset}`;
  const figures: StripFigure[] = [];
  const add = (key: string, name: string, value: string | null | undefined, text: (value: string) => ReactNode, sign?: string) => {
    if (value !== null && value !== undefined) figures.push({ key, name, value, text: text(value), sign });
  };
  add('mark', t('Mark'), mark, price);
  add('change', t('Change'), change, (value) => fmtPct(value), direction(change) ?? undefined);
  add('high', t('High'), day?.high, price);
  add('low', t('Low'), day?.low, price);
  add('volume', t('Volume'), day?.quoteVolume, (value) => compact(value, market.quoteAsset));
  add('open-interest', t('Open interest'), interest, (value) => compact(value, market.baseAsset));
  if (funding) {
    add('funding', t('Funding'), funding.rate, (rate) =>
      t('Rate', { percent: percentOf(rate), every: intervalText(funding.intervalSeconds) }),
    );
    add('next-funding', t('Next funding'), funding.nextFundingAt, (at) => (
      <time dateTime={at}>{left === null ? clockTime(at, timeZone) : t('Remaining', { time: left })}</time>
    ));
  }
  if (figures.length === 0 && read.status !== 'loading') return null;
  return (
    <section className="pd-figures-strip" aria-label={t('Strip', { symbol: market.symbol })} data-testid="perps-strip">
      <StripMarkets {...props} />
      <dl>
        {figures.map((one) => (
          <div key={one.key} data-figure={one.key}>
            <dt>{one.name}</dt>
            <dd className="lt-num" data-testid={`perps-strip-${one.key}`} data-value={one.value} data-sign={one.sign}>
              {one.text}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
