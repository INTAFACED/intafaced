import { useRef } from 'react';
import { Skeleton } from '@intafaced/ui/lit/templates';
import type { ScreenProps } from '../../../../app/screen-types';
import { useSession } from '../../../session';
import { useVenueMode } from '../../use-venue-mode';
import { VenueReconnecting } from '../../venue-loading';
import { lazyPart } from '../../../../shared/lazy-room';
import PerpsScreen from '../perps';
import { useVenueMarketStates, type VenueMarketStates } from '../../../../data/venue-market-states';
import { useInterval } from '../../../../shared/outside';

const RETRY_MS = 10_000;
const CHECKING = { mode: 'checking' } as const;
const RECONNECTING = { mode: 'checking', retrying: true } as const;

const TodayFuturesScreen = lazyPart(() => import('./TodayFutures'));

export default function FuturesScreen(props: ScreenProps) {
  const venue = useVenueMode();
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
  if (venue.mode === 'on') return <PerpsScreen {...props} starter="summit" venue={venue} />;
  return <OffFuturesScreen {...props} />;
}

function OffFuturesScreen(props: ScreenProps) {
  const { userId } = useSession();
  return userId ? <TodayFuturesScreen {...props} /> : <SignedOutFuturesScreen {...props} />;
}

function SignedOutFuturesScreen(props: ScreenProps) {
  const states = useVenueMarketStates();
  const last = useRef<VenueMarketStates | null>(null);
  if (states.status === 'ready') last.current = states.data;
  useInterval(() => states.status === 'error' && states.retry(), states.status === 'error' ? RETRY_MS : null);
  if ((states.status === 'ready' || states.status === 'error') && last.current)
    return <PerpsScreen {...props} starter="summit" signedOut={last.current} />;
  if (states.status === 'loading' || states.status === 'error')
    return (
      <>
        <div role="status" aria-busy="true">
          <Skeleton shape="chart" />
        </div>
        <VenueReconnecting mode={states.status === 'error' ? RECONNECTING : CHECKING} />
      </>
    );
  return <TodayFuturesScreen {...props} />;
}
