import { SpanStatusCode, trace } from '@opentelemetry/api';

const tracer = trace.getTracer('svc-edge');

export interface EdgeSpanAttributes {
  upstream: string;
  method: string;
  auth: string;
}

export async function withEdgeSpan<T>(name: string, attributes: EdgeSpanAttributes, fn: () => Promise<T>): Promise<T> {
  return tracer.startActiveSpan(name, async (span) => {
    span.setAttribute('intafaced.money_path', false);
    span.setAttribute('intafaced.upstream', attributes.upstream);
    span.setAttribute('http.request.method', attributes.method);
    span.setAttribute('intafaced.auth_outcome', attributes.auth);

    try {
      const result = await fn();
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (err) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: (err as Error).message });
      span.recordException(err as Error);
      throw err;
    } finally {
      span.end();
    }
  });
}
