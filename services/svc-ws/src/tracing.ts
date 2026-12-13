import { trace, type Span } from '@opentelemetry/api';
import { runActiveSpan } from '@intafaced/telemetry';

const tracer = trace.getTracer('svc-ws');

export interface WsSpanAttributes {
  marketId?: string;
  connections?: number;
}

export function withWsSpan<T>(name: string, attributes: WsSpanAttributes, fn: (span: Span) => Promise<T>): Promise<T> {
  return runActiveSpan(
    {
      tracer,
      name,
      attributes: {
        'intafaced.money_path': false,
        'intafaced.module': 'ws',
        'intafaced.market_id': attributes.marketId || undefined,
        'intafaced.ws_connections': typeof attributes.connections === 'number' ? attributes.connections : undefined,
      },
      recordErrorCode: false,
    },
    fn,
  );
}
