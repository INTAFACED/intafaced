import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { TRADE_PAST_PRICES } from '@intafaced/contracts/trade-past-prices-procedures';
import { TRPCError } from '@intafaced/contracts/trpc';
import { tradeRefusal } from '../record-refusal.js';
import { UserVenueDoorError, type UserVenueDoor } from './user-venue-door.js';
import { venueChecks } from './venue-trade-clear.js';

export interface PastPriceDoors {
  door(): Promise<Pick<UserVenueDoor, 'pastPrices'>>;
}

/** What several markets cost at past candles, in one answer: a page that counts the past asked for twenty markets one by one. */
export const pastPricesProcedure = (venues: PastPriceDoors | null | undefined) =>
  mountRecord(
    TRADE_PAST_PRICES,
    async ({ input }) => {
      if (!venues) {
        const cause = new UserVenueDoorError('no venue is connected on this deployment', 'trade.user_venue_off', 503);
        throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: cause.message, cause });
      }
      const { asOf, value } = await (await venues.door()).pastPrices(input);
      return {
        asOf: asOf.toISOString(),
        markets: Object.fromEntries(value.map(({ symbol, openAt, ...lists }) => [symbol, { from: openAt.toISOString(), ...lists }])),
      };
    },
    { refusalOf: tradeRefusal, checks: venueChecks },
  );
