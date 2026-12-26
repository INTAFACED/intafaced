import type { VenueOrder, VenuePosition } from '../../venue-api';
import { guardsNow } from './exit-figures';
import { closingSide } from './venue-protect-logic';

export const isStopOf = (position: Pick<VenuePosition, 'symbol' | 'side'>, o: VenueOrder): boolean =>
  o.symbol === position.symbol && o.reduceOnly && o.side === closingSide(position.side) && o.trigger?.role === 'stop_loss' && guardsNow(o);
