import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import { TRADE_WORK_ITEMS } from '@intafaced/contracts/home-work-items-procedures';
import { workItemsOutputSchema, type WorkItemsOutput } from '@intafaced/contracts/home-work-items';
import { MarginUseLevelsUnsetError, MarginUseUnreadError, type MarginUseWatch } from './margin-use-watch.js';

const refusalOf: RefusalOf = (err) =>
  err instanceof MarginUseLevelsUnsetError || err instanceof MarginUseUnreadError
    ? { code: err.code, error: new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: err.message, cause: err }) }
    : undefined;

export function marginUseWorkItemsRouter(watch: MarginUseWatch) {
  return router({
    list: mountRecord(
      TRADE_WORK_ITEMS,
      async ({ ctx }): Promise<WorkItemsOutput> => workItemsOutputSchema.parse({ items: await watch.workItems(ctx.principal.userId) }),
      refusalOf,
    ),
  });
}
