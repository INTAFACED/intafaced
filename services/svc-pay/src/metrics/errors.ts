import { TRPCError } from '@intafaced/contracts/trpc';

export type MetricsErrorCode =
  | 'pay.merchant_not_found'
  | 'pay.metrics_window_invalid'
  | 'pay.metrics_window_unaligned'
  | 'pay.metrics_window_too_wide'
  | 'pay.metrics_cursor_invalid'
  | 'pay.metrics_filter_invalid'
  | 'pay.metrics_filter_unsupported'
  | 'pay.metrics_balance_unavailable'
  | 'pay.settlement_assets_unset'
  | 'pay.partner_terms_unavailable';

export class MetricsError extends Error {
  constructor(
    readonly code: MetricsErrorCode,
    message: string = code,
  ) {
    super(message);
    this.name = 'MetricsError';
  }
}

export const merchantNotFound = () => new MetricsError('pay.merchant_not_found', 'pay.merchant_not_found');

export function metricsToTrpcError(err: unknown): unknown {
  if (err instanceof TRPCError) return err;
  if (err instanceof MetricsError) {
    const code =
      err.code === 'pay.merchant_not_found'
        ? 'NOT_FOUND'
        : err.code === 'pay.metrics_balance_unavailable'
          ? 'SERVICE_UNAVAILABLE'
          : err.code === 'pay.settlement_assets_unset' || err.code === 'pay.partner_terms_unavailable'
            ? 'PRECONDITION_FAILED'
            : 'BAD_REQUEST';
    return new TRPCError({ code, message: err.message, cause: err });
  }
  return err;
}
