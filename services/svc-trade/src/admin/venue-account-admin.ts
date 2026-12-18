import { router, TRPCError } from '@intafaced/contracts/trpc';
import { TRADE_ADMIN_VENUE_ACCOUNTS_GET, TRADE_ADMIN_VENUE_ACCOUNTS_ORDERS } from '@intafaced/contracts/trade-admin-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { tradeRefusal } from '../record-refusal.js';
import { TradeOpsError } from './common.js';
import {
  readVenueAccounts,
  readVenueOrders,
  venueAccountsReadWire,
  venueOrdersReadWire,
  type VenueAccountReadDeps,
} from './venue-account-read.js';

function fail(error: unknown): never {
  if (error instanceof TradeOpsError) {
    const code = error.code === 'trade.user_venue_off' ? 'SERVICE_UNAVAILABLE' : 'BAD_REQUEST';
    throw new TRPCError({ code, message: `${error.message} [${error.code}]`, cause: error });
  }
  throw error;
}

export function venueAccountAdminRouter(deps?: VenueAccountReadDeps | null) {
  return router({
    venueAccounts: router({
      get: mountRecord(
        TRADE_ADMIN_VENUE_ACCOUNTS_GET,
        async ({ ctx, input }) => {
          if (!deps) throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: 'venue accounts are not wired [trade.user_venue_off]' });
          return TRADE_ADMIN_VENUE_ACCOUNTS_GET.output.parse(
            venueAccountsReadWire(await readVenueAccounts(deps, ctx.principal, input).catch(fail)),
          );
        },
        tradeRefusal,
      ),
      orders: mountRecord(
        TRADE_ADMIN_VENUE_ACCOUNTS_ORDERS,
        async ({ ctx, input }) => {
          if (!deps) throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: 'venue accounts are not wired [trade.user_venue_off]' });
          return TRADE_ADMIN_VENUE_ACCOUNTS_ORDERS.output.parse(
            venueOrdersReadWire(await readVenueOrders(deps, ctx.principal, input).catch(fail)),
          );
        },
        tradeRefusal,
      ),
    }),
  });
}
