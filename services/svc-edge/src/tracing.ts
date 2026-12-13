import { trace } from '@opentelemetry/api';
import { runActiveSpan } from '@intafaced/telemetry';

const tracer = trace.getTracer('svc-edge');

export interface EdgeSpanAttributes {
  upstream: string;
  method: string;
  auth: string;
}

export function withEdgeSpan<T>(name: string, attributes: EdgeSpanAttributes, fn: () => Promise<T>): Promise<T> {
  return runActiveSpan(
    {
      tracer,
      name,
      attributes: {
        'intafaced.money_path': false,
        'intafaced.upstream': attributes.upstream,
        'http.request.method': attributes.method,
        'intafaced.auth_outcome': attributes.auth,
      },
      recordErrorCode: false,
    },
    fn,
  );
}
