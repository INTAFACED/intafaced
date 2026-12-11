import { VenueUnavailableError } from '@intafaced/venue-contracts';
import { assertPayoutGradeBook } from './payout-grade.js';
import { createVenueMarketDataAdapter } from './venues/factory.js';
import type { HttpPort } from './transport.js';

export type TradePayoutGateOptions = {
  readonly http?: HttpPort;
  readonly clock?: () => number;
  readonly limit?: number | null;
};

export async function assertTradeBookPayoutGradeBeforePlace(
  venueId: string,
  symbol: string,
  options: TradePayoutGateOptions = {},
): Promise<void> {
  const md = createVenueMarketDataAdapter(venueId, options);
  if (!md) {
    throw new VenueUnavailableError(venueId, 'not_ready', `${venueId}: no market-data adapter for payout-grade trade gate`);
  }
  const snapshot = await md.snapshotBook(symbol, options.limit ?? undefined);
  assertPayoutGradeBook(snapshot);
}
