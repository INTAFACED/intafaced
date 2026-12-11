import {
  supportTradeSummaryInputSchema,
  supportTradeSummarySchema,
  SUPPORT_TRADE_SUMMARY_CALLERS,
} from '@intafaced/contracts/support-trade-summary';
import { router, serviceProcedureFor, TRPCError } from '@intafaced/contracts/trpc';
import { SupportTradeSummaryError, type SupportTradeSummaryReader } from './trade-summary.js';

function toTrpcError(err: unknown): TRPCError {
  if (err instanceof TRPCError) return err;
  if (err instanceof SupportTradeSummaryError) {
    return new TRPCError({
      code: err.code === 'trade.support_summary_limit_unset' ? 'BAD_REQUEST' : 'SERVICE_UNAVAILABLE',
      message: `${err.message} [${err.code}]`,
      cause: err,
    });
  }
  return new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Request failed', cause: err });
}

export function supportTradeSummaryRouter(reader?: SupportTradeSummaryReader) {
  return router({
    tradeSummary: serviceProcedureFor(SUPPORT_TRADE_SUMMARY_CALLERS)
      .input(supportTradeSummaryInputSchema)
      .output(supportTradeSummarySchema)
      .query(async ({ input }) => {
        if (!reader) {
          throw toTrpcError(
            new SupportTradeSummaryError('trade.support_summary_unavailable', 'the support trade summary is not wired on this service'),
          );
        }
        try {
          return await reader.read(input);
        } catch (err) {
          throw toTrpcError(err);
        }
      }),
  });
}
