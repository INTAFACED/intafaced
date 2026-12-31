import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { TRADE_OPEN_INTEREST } from '@intafaced/contracts/trade-open-interest-procedures';
import { formatAmount } from '@intafaced/ledger-client/money';
import { tradeRefusal } from '../record-refusal.js';
import type { UserVenueDoor } from './user-venue-door.js';

export interface OpenInterestDoors {
  door(): Promise<Pick<UserVenueDoor, 'openInterestChanges'>>;
}

/** What moved in open interest while no desk was open: every market over up to three spans, in one answer. */
export const openInterestProcedure = (venues: OpenInterestDoors | null | undefined) =>
  mountRecord(
    TRADE_OPEN_INTEREST,
    async ({ input }) => {
      const none = { kept: false, asOf: null, spans: [] };
      if (!venues) return none;
      const door = await venues.door();
      const reads = await Promise.all(input.hours.map(async (hours) => ({ hours, read: await door.openInterestChanges(hours) })));
      const told = reads.flatMap(({ hours, read }) => (read ? [{ hours, ...read }] : []));
      const [first] = told;
      if (!first) return none;
      return {
        kept: true,
        asOf: first.asOf.toISOString(),
        spans: told.map(({ hours, value }) => ({
          hours,
          markets: Object.fromEntries(
            value.map(({ symbol, since, change, markPrice }) => [
              symbol,
              { from: since.toISOString(), change: formatAmount(change), mark: formatAmount(markPrice) },
            ]),
          ),
        })),
      };
    },
    tradeRefusal,
  );
