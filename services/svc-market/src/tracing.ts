import { trace, type Span } from '@opentelemetry/api';
import { runActiveSpan } from '@intafaced/telemetry';

const tracer = trace.getTracer('svc-market');

export interface MarketSpanAttributes {
  op: string;
  vendorId?: string;
}

export function withMarketSpan<T>(name: string, attributes: MarketSpanAttributes, fn: (span: Span) => Promise<T>): Promise<T> {
  return runActiveSpan(
    {
      tracer,
      name,
      attributes: {
        'intafaced.money_path': false,
        'intafaced.module': 'market',
        'intafaced.market.op': attributes.op,
        'intafaced.market.vendor_id': attributes.vendorId || undefined,
      },
    },
    fn,
  );
}
