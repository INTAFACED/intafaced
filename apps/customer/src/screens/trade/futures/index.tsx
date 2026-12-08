// volt-room: /trade/futures
import { lazy, Suspense } from 'react';
import { Skeleton } from '@intafaced/ui/lit/templates';
import type { ScreenProps } from '../../../app/screen-types';
import { useSession } from '../../../features/session/session';
import { useVenueMode } from '../../../features/trade/use-venue-mode';
import { VenueReconnecting } from '../../../features/trade/venue-loading';
import PerpsScreen from '../perps';
import { useVenueMarketStates } from '../../../data/venue-market-states';

/**
 * Futures desk. In venue mode (B1: `/api/v1/venue/status` says the user-venue door is on) it is the perp desk, which trades
 * the venue's perpetuals on the customer's own venue account (../perps); with the door off it is today's desk unchanged.
 */
export default function FuturesScreen(props: ScreenProps) {
  const venue = useVenueMode();
  // While venue mode is still being read, a neutral skeleton: never today's desk, which could take an order in that window.
  if (venue.mode === 'checking') {
    return (
      <>
        <div role="status" aria-busy="true">
          <Skeleton shape="chart" />
        </div>
        <VenueReconnecting mode={venue} />
      </>
    );
  }
  if (venue.mode === 'on') return <PerpsScreen {...props} venue={venue} />;
  return <OffFuturesScreen {...props} />;
}

/**
 * Venue mode off. Signed out, it is off whatever the deployment's door says (the door's status is a private read), so the
 * public market states decide: where they answer, the same perp desk a signed-in trader gets, drawn from them;
 * where the door is off here, or the read refuses or fails, today's desk as before.
 */
function OffFuturesScreen(props: ScreenProps) {
  const { userId } = useSession();
  return userId ? <TodayFuturesScreenLazy {...props} /> : <SignedOutFuturesScreen {...props} />;
}

function SignedOutFuturesScreen(props: ScreenProps) {
  const states = useVenueMarketStates();
  if (states.status === 'loading')
    return (
      <div role="status" aria-busy="true">
        <Skeleton shape="chart" />
      </div>
    );
  if (states.status === 'ready') return <PerpsScreen {...props} signedOut={states.data} />;
  return <TodayFuturesScreenLazy {...props} />;
}

/** Today's desk (the venue door off) loads only where it shows: the beta's desk is the perp desk above. */
const TodayFuturesScreen = lazy(() => import('./TodayFutures'));
function TodayFuturesScreenLazy(props: ScreenProps) {
  return (
    <Suspense
      fallback={
        <div role="status" aria-busy="true">
          <Skeleton shape="chart" />
        </div>
      }
    >
      <TodayFuturesScreen {...props} />
    </Suspense>
  );
}
