import { homeCopy } from './copy';
import type { UiDisplayCurrency } from '@intafaced/contracts/ui-view-preferences';
import { dec, roundScaled, toFixedString, refusalCopy, useDisplayRate, type HomePortfolio } from './deps';
import { HeroFigure } from './volt-parts';

function rounded(value: string | null, places: number): string | null {
  const parsed = dec(value);
  return parsed === null ? null : toFixedString(roundScaled(parsed, places), places);
}

function dollars(value: string | null): string {
  const cents = rounded(value, 2);
  return cents === null ? '—' : `$${cents}`;
}

function totalUnit(data: HomePortfolio, displayCurrency: UiDisplayCurrency) {
  const inBtc = displayCurrency === 'BTC' && data.btc != null && data.btc.total !== null;
  const btcMissing = displayCurrency === 'BTC' && !inBtc;
  return { inBtc, btcMissing };
}

export function TotalFigure({
  data,
  displayCurrency,
  hidden,
  pro,
}: {
  data: HomePortfolio;
  displayCurrency: UiDisplayCurrency;
  hidden: boolean;
  pro: boolean;
}) {
  const { inBtc } = totalUnit(data, displayCurrency);
  return inBtc ? (
    <HeroFigure value={rounded(data.btc!.total, 8)} decimals={8} prefix="₿" unit={pro ? 'BTC' : undefined} hidden={hidden} />
  ) : (
    <HeroFigure value={rounded(data.totalUsd, 2)} decimals={2} prefix="$" unit={pro ? 'USD' : undefined} hidden={hidden} />
  );
}

export function TotalUnitNote({
  data,
  displayCurrency,
  hidden,
  className,
  testId,
}: {
  data: HomePortfolio;
  displayCurrency: UiDisplayCurrency;
  hidden: boolean;
  className: string;
  testId?: string;
}) {
  const { t } = homeCopy.useCopy();
  const { inBtc, btcMissing } = totalUnit(data, displayCurrency);
  if (displayCurrency !== 'USD' && displayCurrency !== 'BTC')
    return <RateNote currency={displayCurrency} className={className} testId={testId} />;
  if (inBtc)
    return (
      <p className={className} data-testid={testId} data-total-unit="BTC">
        {hidden ? t('Shown in BTC hidden') : t('Shown in BTC', { usd: dollars(data.totalUsd) })}
      </p>
    );
  if (btcMissing)
    return (
      <p className={className} data-testid={testId} data-total-unit="USD">
        {t('BTC price missing')}
      </p>
    );
  return null;
}

function RateNote({ currency, className, testId }: { currency: UiDisplayCurrency; className: string; testId?: string }) {
  const { t } = homeCopy.useCopy();
  const rate = useDisplayRate(currency);
  if (rate.state === 'no_rate') {
    const reference = refusalCopy(rate.code).reference;
    return (
      <p className={className} data-testid={testId} data-total-unit="USD" data-refusal={rate.code}>
        {t('No rate for display currency', { currency })}
        {reference ? ` ${reference}` : null}
      </p>
    );
  }
  if (rate.state === 'unchecked')
    return (
      <p className={className} data-testid={testId} data-total-unit="USD">
        {t('Display currency not checked', { currency })}
      </p>
    );
  return null;
}
