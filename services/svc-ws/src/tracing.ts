import { SpanStatusCode, trace, type Span } from '@opentelemetry/api';

const tracer = trace.getTracer('svc-ws');

export interface WsSpanAttributes {
  marketId?: string;
  connections?: number;
}

export async function withWsSpan<T>(name: string, attributes: WsSpanAttributes, fn: (span: Span) => Promise<T>): Promise<T> {
  return tracer.startActiveSpan(name, async (span) => {
    span.setAttribute('intafaced.money_path', false);
    span.setAttribute('intafaced.module', 'ws');
    if (attributes.marketId) span.setAttribute('intafaced.market_id', attributes.marketId);
    if (typeof attributes.connections === 'number') span.setAttribute('intafaced.ws_connections', attributes.connections);

    try {
      const result = await fn(span);
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (err) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: err instanceof Error ? err.message : String(err) });
      if (err instanceof Error) span.recordException(err);
      throw err;
    } finally {
      span.end();
    }
  });
}
