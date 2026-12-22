import type { ReactNode } from 'react';
import { useSession } from '../../../session';
import { usePreferences } from '../../../../shared/preferences';
import { useVenueMode } from '../../use-venue-mode';
import type { VenueUp } from '../../venue-api';
import { DeskSessionProvider } from '../../venue/VenueSession';
import { VenueFrame, useOwner } from '../../venue/VenueKit';
import { RecordsDown, RecordsHidden, RecordsOpening, RecordsSignedOut, type RecordsRoom } from './RecordsFrame';

export type RecordsContext = { owner: string | null; status: VenueUp };

/** External: A record room reads the person's own venue account through the same wallet and signing session as the desk. While they hide their balances it draws none of it. */
export function VenueRecords({ room, off, children }: { room: RecordsRoom; off: ReactNode; children: (ctx: RecordsContext) => ReactNode }) {
  const { userId } = useSession();
  const { hideBalances } = usePreferences();
  const venue = useVenueMode();
  if (!userId) return <RecordsSignedOut room={room} />;
  if (hideBalances) return <RecordsHidden room={room} />;
  if (venue.mode === 'checking') return <RecordsOpening room={room} retrying={venue.retrying === true} />;
  if (venue.mode === 'off') return <>{off}</>;
  const status = venue.status;
  if (!status.available) return <RecordsDown room={room} />;
  return (
    <VenueFrame mode={venue}>
      <Owned status={status}>{children}</Owned>
    </VenueFrame>
  );
}

function Owned({ status, children }: { status: VenueUp; children: (ctx: RecordsContext) => ReactNode }) {
  const owner = useOwner();
  return (
    <DeskSessionProvider owner={owner} status={status}>
      {children({ owner, status })}
    </DeskSessionProvider>
  );
}
