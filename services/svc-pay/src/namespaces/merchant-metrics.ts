import type { MerchantPartnerTerms } from '@intafaced/contracts';
import { router } from '@intafaced/contracts/trpc';
import { metricsToTrpcError, type MetricsRuntime } from '../metrics/index.js';
import { toPayfacTrpcError } from './metrics-errors.js';
import { notBuilt } from './errors.js';
import {
  PAY_MERCHANT_METRICS_SNAPSHOT,
  PAY_MERCHANT_METRICS_SERIES,
  PAY_MERCHANT_METRICS_PARTNER_TERMS,
  PAY_MERCHANT_METRICS_SETTLEMENT_ASSETS,
} from '@intafaced/contracts/pay-merchant-metrics-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { payRefusal } from '../record-refusal.js';

export function createMerchantMetricsRouter(
  metrics?: MetricsRuntime,
  partnerTerms?: (merchantId: string) => MerchantPartnerTerms,
) {
  const wrap = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      throw toPayfacTrpcError(metricsToTrpcError(err));
    }
  };
  return router({
    merchantMetrics: router({
      snapshot: mountRecord(
        PAY_MERCHANT_METRICS_SNAPSHOT,
        ({ ctx, input }) =>
          metrics
            ? wrap(async () => {
                await metrics.authority.assertCanRead(ctx.principal?.userId, input.merchantId);
                return metrics.reader.merchantSnapshot(input.merchantId, input.window);
              })
            : notBuilt('merchantMetrics.snapshot'),
        payRefusal,
      ),
      series: mountRecord(
        PAY_MERCHANT_METRICS_SERIES,
        ({ ctx, input }) =>
          metrics
            ? wrap(async () => {
                await metrics.authority.assertCanRead(ctx.principal?.userId, input.merchantId);
                return metrics.reader.merchantSeries(input);
              })
            : notBuilt('merchantMetrics.series'),
        payRefusal,
      ),
      settlementAssets: mountRecord(
        PAY_MERCHANT_METRICS_SETTLEMENT_ASSETS,
        ({ ctx, input }) =>
          metrics
            ? wrap(async () => {
                await metrics.authority.assertCanRead(ctx.principal?.userId, input.merchantId);
                return metrics.reader.merchantSettlementAssets(input.merchantId);
              })
            : notBuilt('merchantMetrics.settlementAssets'),
        payRefusal,
      ),
      partnerTerms: mountRecord(
        PAY_MERCHANT_METRICS_PARTNER_TERMS,
        ({ ctx, input }) =>
          metrics && partnerTerms
            ? wrap(async () => {
                await metrics.authority.assertCanRead(ctx.principal?.userId, input.merchantId);
                return partnerTerms(input.merchantId);
              })
            : notBuilt('merchantMetrics.partnerTerms'),
        payRefusal,
      ),
    }),
  });
}
