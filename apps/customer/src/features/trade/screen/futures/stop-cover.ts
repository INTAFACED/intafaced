import { standsAsExit } from '@intafaced/venue-contracts';
import type { VenueOrder, VenuePosition } from '../../venue-api';

export const isStopOf = (position: Pick<VenuePosition, 'symbol' | 'side'>, o: VenueOrder): boolean =>
  standsAsExit(position, o, 'stop_loss');
