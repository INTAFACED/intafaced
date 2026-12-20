import { Skeleton } from '@intafaced/ui/lit/templates';
import type { ScreenProps } from '../../../../app/screen-types';
import { useSession } from '../../../session';
import { useVenueMode } from '../../use-venue-mode';
import { VenueReconnecting } from '../../venue-loading';
import { lazyPart } from '../../../../shared/lazy-room';
import PerpsScreen from '../perps';
import { PerpsFrame } from '../perps/PerpsFrame';
import { layoutOf } from '../perps/places';
import type { DeskFrame } from './desk-parts';
import { useVenueMarketStates } from '../../../../data/venue-market-states';

const TodayFuturesScreen = lazyPart(() => import('./TodayFutures'));

const desktopDesk: DeskFrame = (parts) => <PerpsFrame {...parts} starter={layoutOf(location.search) === 'trade' ? 'trade' : 'summit'} />;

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
  if (venue.mode === 'on') return <PerpsScreen {...props} frame={desktopDesk} venue={venue} />;
  return <OffFuturesScreen {...props} />;
}

function OffFuturesScreen(props: ScreenProps) {
  const { userId } = useSession();
  return userId ? <TodayFuturesScreen {...props} /> : <SignedOutFuturesScreen {...props} />;
}

function SignedOutFuturesScreen(props: ScreenProps) {
  const states = useVenueMarketStates();
  if (states.status === 'loading')
    return (
      <div role="status" aria-busy="true">
        <Skeleton shape="chart" />
      </div>
    );
  if (states.status === 'ready') return <PerpsScreen {...props} frame={desktopDesk} signedOut={states.data} />;
  return <TodayFuturesScreen {...props} />;
}
