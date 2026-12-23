import type { VenueGatedContract, VenueUp } from '../../venue-api';
import { VENUE_POLL_MS, VENUE_STATIC_POLL_MS } from '../../venue/poll';
import { useAccountPollMs, useFreshAsOf, useVenueRead } from '../../venue/shared-read';
import { ReadProblem, useAsOfText, useTradingAddress, useVenueApi } from '../../venue/VenueKit';
import { usePublicStep } from '../../venue/public-reads';
import { futuresVenueCopy } from './venue-copy';
import { deskName, serviceWords } from '../../venue/desk-name';

const GATED_ACTIVE_MS = 10_000;

export function GatedList({ status }: { status: VenueUp }) {
  const { t } = futuresVenueCopy.useCopy();
  const venue = useVenueApi();
  const asOfText = useAsOfText();
  const signedOut = usePublicStep() === 'sign-in';
  const owner = useTradingAddress();
  const accountPollMs = useAccountPollMs(owner);
  const gated = useVenueRead(
    (signal) => (signedOut ? Promise.resolve(null) : venue.gatedList(signal)),
    signedOut ? 'venue-gated-list:signed-out' : 'venue-gated-list',
    accountPollMs > VENUE_POLL_MS ? VENUE_STATIC_POLL_MS : GATED_ACTIVE_MS,
    undefined,
    GATED_ACTIVE_MS,
  );
  const gatedAt = useFreshAsOf(gated.data);
  const rows: VenueGatedContract[] = gated.data?.value ?? [];
  return (
    <section className="lt-panel" aria-label={t('Gated list')} data-testid="venue-gated-list">
      <div className="lt-row lt-row-between">
        <h2 className="lt-panel-title">{t('Gated list')}</h2>
        {gatedAt ? (
          <p className="lt-quiet" data-testid="venue-gated-as-of">
            {asOfText(gatedAt)}
          </p>
        ) : null}
      </div>
      {signedOut ? (
        <p className="lt-quiet" data-testid="venue-gated-sign-in">
          {t('Gated sign in')}
        </p>
      ) : null}
      <ReadProblem failure={gated.failure} venueName={status.venue.displayName} />
      <ul className="lt-toolbar">
        {rows.map((c) => (
          <li key={c.symbol} data-testid="venue-gate" data-symbol={c.symbol} data-open={c.open ? 'true' : 'false'}>
            <strong>{deskName(c.symbol)}</strong>{' '}
            <span data-testid="venue-gate-state">{c.open ? t('Gated open') : t('Gated blocked')}</span>
            {c.blockers.length > 0 ? (
              <ul className="lt-stack-tight">
                {c.blockers.map((b) => (
                  <li key={b.code} data-code={b.code}>
                    {serviceWords(b.message, b.code)}
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
