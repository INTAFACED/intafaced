import { useVenueMark } from '../../../../data';
import { displayAmount } from '../../../../shared/money';
import { usePreferences } from '../../../../shared/preferences';
import { clockTime } from '../../../../shared/time';
import { leverageTimes, type VenueMarket } from '../../venue-api';
import { deskName } from '../../venue/desk-name';
import { priceAtTick } from '../../venue/own-step';
import { Known } from '../../venue/VenueKit';
import { stepAt } from '../perps/price-step';
import { futuresVenueCopy } from './venue-copy';
import { intervalText } from './venue-funding-logic';

function percentOf(fraction: string): string {
  const negative = fraction.startsWith('-');
  const [whole = '0', part = ''] = (negative ? fraction.slice(1) : fraction).split('.');
  const padded = part.padEnd(2, '0');
  const int = `${whole}${padded.slice(0, 2)}`.replace(/^0+(?=\d)/, '');
  const rest = padded.slice(2).replace(/0+$/, '');
  const out = rest ? `${int}.${rest}` : int;
  return negative && /[1-9]/.test(out) ? `-${out}` : out;
}

function builderDeployed(market: VenueMarket): boolean {
  return market.listedBy.known && market.listedBy.value.kind === 'hip3';
}

export function TickSize({ market }: { market: VenueMarket }) {
  const { t } = futuresVenueCopy.useCopy();
  const liveMark = useVenueMark(market.symbol, market.mark.known ? market.mark.value : null);
  const figures = market.priceSignificantFigures;
  if (!figures) return <>{market.tickSize}</>;
  const mark = liveMark;
  const step = stepAt(market.tickSize, figures, mark);
  return (
    <>
      {step === null || mark === null
        ? t('Tick size figures', { tick: market.tickSize, count: String(figures) })
        : t('Tick size figures at mark', { tick: market.tickSize, count: String(figures), step, mark: displayAmount(mark) })}
    </>
  );
}

export function ContractStrip({ market }: { market: VenueMarket }) {
  const { timeZone } = usePreferences();
  const { t } = futuresVenueCopy.useCopy();
  const liveMark = useVenueMark(market.symbol, market.mark.known ? market.mark.value : null);
  const funding = market.funding.known ? market.funding.value : null;
  return (
    <section className="lt-panel" aria-label={t('Contract strip')} data-testid="venue-contract-strip">
      <h2 className="lt-panel-title">{deskName(market.symbol)}</h2>
      <dl className="lt-kv">
        <div>
          <dt>{t('Family')}</dt>
          <dd data-testid="venue-family">{t(builderDeployed(market) ? 'family_builder_perpetual' : 'family_perpetual')}</dd>
        </div>
        <div>
          <dt>{t('Settle asset')}</dt>
          <dd data-testid="venue-settle-asset">{market.quoteAsset}</dd>
        </div>
        <div>
          <dt>{t('Contract size')}</dt>
          <dd className="lt-num" data-testid="venue-contract-size">
            {market.contractSize.known
              ? t('Contract size value', { size: market.contractSize.value, base: deskName(market.baseAsset) })
              : t('Not published')}
          </dd>
        </div>
        <div>
          <dt>{t('Lot size')}</dt>
          <dd className="lt-num">{t('Lot size value', { lot: market.lotSize, base: deskName(market.baseAsset) })}</dd>
        </div>
        <div>
          <dt>{t('Tick size')}</dt>
          <dd className="lt-num" data-testid="venue-tick-size">
            <TickSize market={market} />
          </dd>
        </div>
        <div>
          <dt>{t('Max leverage')}</dt>
          <dd className="lt-num" data-testid="venue-max-leverage">
            {market.maxLeverageBps === null ? <Known value={{ known: false }} /> : `${leverageTimes(market.maxLeverageBps)}x`}
          </dd>
        </div>
        <div>
          <dt>{t('Mark price')}</dt>
          <dd className="lt-num" data-testid="venue-mark" data-value={liveMark ?? undefined}>
            {liveMark !== null ? priceAtTick(liveMark, market.tickSize) : t('Not published')}
          </dd>
        </div>
        <div>
          <dt>{t('Funding')}</dt>
          <dd data-testid="venue-funding" data-rate={funding?.rate}>
            {funding ? (
              <>
                <span className="lt-num" data-testid="venue-funding-rate">
                  {t('Funding rate value', { percent: percentOf(funding.rate), every: intervalText(funding.intervalSeconds) })}
                </span>{' '}
                {t('Funding next')}{' '}
                <time dateTime={funding.nextFundingAt} data-testid="venue-funding-next">
                  {clockTime(funding.nextFundingAt, timeZone)}
                </time>
              </>
            ) : (
              t(!market.funding.known && market.funding.unread ? 'Funding unread' : 'Not published')
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}
