import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import { TRADE_SPREAD_CHANGE, TRADE_SPREAD_LIST, TRADE_SPREAD_START } from '@intafaced/contracts/trade-spread-procedures';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { TradeError } from '../spot/types.js';
import type { VenueAlgoOrders } from './venue-algo.js';
import { SpotConditionalError } from './spot-conditionals.js';
import { UserVenueDoorError } from './user-venue-door.js';
import { venueChecks } from './venue-trade-clear.js';

const refusalOf: RefusalOf = (err) => {
  if (err instanceof TradeError || err instanceof SpotConditionalError || err instanceof UserVenueDoorError)
    return { code: 'trade.algo_bad_state', error: new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err }) };
  return undefined;
};
const guards = { refusalOf, checks: venueChecks };
export function spreadRouter(engine?: VenueAlgoOrders | null) {
  const orders = () => {
    if (!engine) throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: 'Spread orders are unavailable.' });
    return engine;
  };
  return router({
    start: mountRecord(
      TRADE_SPREAD_START,
      async ({ ctx, input }) => ({ id: await orders().startSpread(ctx.principal, input, ctx.region) }),
      guards,
    ),
    list: mountRecord(TRADE_SPREAD_LIST, ({ ctx, input }) => orders().spreads(ctx.principal, input.owner), guards),
    change: mountRecord(
      TRADE_SPREAD_CHANGE,
      async ({ ctx, input }) => {
        if (input.action === 'settle') return { id: await orders().settleSpread(ctx.principal, input.owner, input.clientAlgoId) };
        await orders().changeSpread(ctx.principal, input);
        return { id: input.id };
      },
      guards,
    ),
  });
}
