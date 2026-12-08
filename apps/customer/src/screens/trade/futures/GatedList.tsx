import type { VenueGatedContract, VenueUp } from '../../../features/trade/venue-api';
import { useFreshAsOf, useVenueRead } from '../../../features/trade/venue/shared-read';
import { ReadProblem, TestMark, useAsOfText, useVenueApi } from '../../../features/trade/venue/VenueKit';
import { usePublicStep } from '../../../features/trade/venue/public-reads';
import { futuresVenueCopy } from './venue-copy';

/**
 * J-derivatives-01 #2: every contract marked open or blocked for this account, with each reason as svc-trade's gated list
 * names it (the region and level gate, our builder fee, our listing, the venue's own state). It reads on its own, so a
 * person the region or level gate blocks still sees why. Drawn as one compact strip so the order ticket stays above the fold.
 * Signed out there is no account to gate, so it asks nothing and says to sign in.
 */
export function GatedList({ status }: { status: VenueUp }) {
  const { t } = futuresVenueCopy.useCopy();
  const venue = useVenueApi();
  const asOfText = useAsOfText();
  const signedOut = usePublicStep() === 'sign-in';
  const gated = useVenueRead(
    (signal) => (signedOut ? Promise.resolve(null) : venue.gatedList(signal)),
    signedOut ? 'venue-gated-list:signed-out' : 'venue-gated-list',
    5_000,
  );
  const gatedAt = useFreshAsOf(gated.data);
  const rows: VenueGatedContract[] = gated.data?.value ?? [];
  return (
    <section className="lt-panel" aria-label={t('Gated list')} data-testid="venue-gated-list">
      <div className="lt-row lt-row-between">
        <h2 className="lt-panel-title">
          {t('Gated list')} <TestMark test={status.test} />
        </h2>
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
            <strong>{c.symbol}</strong> <span data-testid="venue-gate-state">{c.open ? t('Gated open') : t('Gated blocked')}</span>
            {c.blockers.length > 0 ? (
              <ul className="lt-stack-tight">
                {c.blockers.map((b) => (
                  <li key={b.code} data-code={b.code}>
                    {b.message}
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
