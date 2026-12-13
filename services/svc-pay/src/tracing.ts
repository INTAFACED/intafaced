import { trace, type Span } from '@opentelemetry/api';
import { createMoneySpan, runActiveSpan } from '@intafaced/telemetry';

const tracer = trace.getTracer('svc-pay');

export interface MoneySpanAttributes {
  operation: string;
  amount?: string;
  paymentId?: string;
  merchantId?: string;
  rail?: string;
  railRef?: string;
  assetId?: string;
  window?: string;
  settlementId?: string;
}

export const withMoneySpan = createMoneySpan<MoneySpanAttributes>('svc-pay', 'pay');

export function withRailSpan<T>(rail: string, operation: string, fn: (span: Span) => Promise<T>): Promise<T> {
  return runActiveSpan(
    {
      tracer,
      name: `rail.${operation}`,
      attributes: { 'intafaced.money_path': true, 'intafaced.module': 'pay', 'intafaced.rail': rail, 'intafaced.operation': operation },
      recordErrorCode: false,
    },
    fn,
  );
}
