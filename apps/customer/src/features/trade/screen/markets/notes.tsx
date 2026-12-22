import { useFreshnessClock, freshnessOf, asOfIso, formatAsOf } from '@intafaced/ui/app';
import { marketsCopy } from './copy';
import { refusalCopy, type Loadable, type TickerRow } from './deps';
import { ianaZone } from './window';
import { usePreferences } from '../../../../shared/preferences';

const STALE_AFTER_MS = 30_000;

export function NotOffered() {
  const { t } = marketsCopy.useCopy();
  return (
    <section data-testid="mkt-not-offered" aria-labelledby="mkt-not-offered" className="app-gridlines">
      <h2 id="mkt-not-offered" className="app-head app-sr">
        {t('Not offered here')}
      </h2>
      <dl className="app-lines">
        <div data-testid="mkt-not-offered-equity">
          <dt>{t('Tokenized equities')}</dt>
          <dd>{t('Not available: licence not named')}</dd>
        </div>
        <div data-testid="mkt-not-offered-rpi">
          <dt>{t('Retail price improvement')}</dt>
          <dd>{t('Not available: priority class not specified')}</dd>
        </div>
      </dl>
    </section>
  );
}

export function Freshness({ tickers }: { tickers: Loadable<Record<string, TickerRow>> }) {
  const { t } = marketsCopy.useCopy();
  const { timeZone } = usePreferences();
  const words = { live: t('Live'), stale: t('Stale'), unknown: t('Unknown'), refused: t('Refused') };
  const asOf = tickers.status === 'ready' ? tickers.asOf : null;
  const read = { asOf, staleAfterMs: STALE_AFTER_MS, refused: tickers.status === 'refused' };
  const now = useFreshnessClock(read);
  const kind = freshnessOf({ ...read, now });
  const iso = asOfIso(asOf);
  const reason =
    tickers.status === 'refused'
      ? refusalCopy(tickers.code).title
      : tickers.status === 'error'
        ? t('Prices could not be loaded')
        : t('Prices have not arrived');
  return (
    <span role="status" data-freshness={kind}>
      {words[kind]}{' '}
      {iso ? (
        <>
          {t('as of')}{' '}
          <time dateTime={iso} className="app-num">
            {formatAsOf(asOf, { timeZone: ianaZone(timeZone), now })}
          </time>
        </>
      ) : (
        <span className="app-sr">{reason}</span>
      )}
    </span>
  );
}
