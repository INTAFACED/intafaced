import { TRADE_DESK_SNAPSHOT } from '@intafaced/contracts/trade-desk-snapshot';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { VenueRefusalError, type UserVenue } from '@intafaced/venue-contracts';
import type { PreparedActionStore } from './prepared-action-store.js';
import { readDeskSnapshot } from './desk-snapshot.js';

class DeskSnapshotUnavailableError extends Error {
  readonly code = 'trade.desk_snapshot_unavailable' as const;
}

const deskRefusal: RefusalOf = (err) =>
  err instanceof DeskSnapshotUnavailableError
    ? { code: err.code, error: new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: err.message, cause: err }) }
    : undefined;

export interface OwnVenueActivityDeps {
  readonly venue: (() => Promise<UserVenue>) | null;
  readonly store: PreparedActionStore;
  readonly now?: () => Date;
}

export function ownVenueActivityRouter(deps?: OwnVenueActivityDeps) {
  return router({
    deskSnapshot: mountRecord(
      TRADE_DESK_SNAPSHOT,
      async ({ input }) => {
        if (!deps) return { state: 'off' as const };
        try {
          return await readDeskSnapshot({ venue: deps.venue, store: deps.store, input, now: deps.now ?? (() => new Date()) });
        } catch (err) {
          const detail = err instanceof VenueRefusalError ? `trade.venue.${err.refusal.code}` : 'trade.desk_snapshot_unavailable';
          throw new DeskSnapshotUnavailableError(`the venue could not be read just now [${detail}]`, { cause: err });
        }
      },
      deskRefusal,
    ),
  });
}
