import { SpanStatusCode, trace, type Span, type Tracer } from '@opentelemetry/api';

export type SpanAttrValue = string | number | boolean;

export interface RunSpanSpec {
  readonly tracer: Tracer;
  readonly name: string;
  readonly attributes?: Record<string, SpanAttrValue | undefined>;
  readonly recordErrorCode?: boolean;
  readonly recordException?: boolean;
  readonly setOk?: boolean;
  readonly errorFallbackMessage?: string;
}

export async function runActiveSpan<T>(spec: RunSpanSpec, fn: (span: Span) => Promise<T>): Promise<T> {
  const { tracer, name, attributes = {}, recordErrorCode = true, recordException = true, setOk = true, errorFallbackMessage } = spec;
  return tracer.startActiveSpan(name, async (span) => {
    for (const [key, value] of Object.entries(attributes)) {
      if (value !== undefined) span.setAttribute(key, value);
    }
    try {
      const result = await fn(span);
      if (setOk) span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (err) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: err instanceof Error ? err.message : (errorFallbackMessage ?? String(err)),
      });
      if (recordException && err instanceof Error) span.recordException(err);
      if (recordErrorCode && err instanceof Error) {
        span.setAttribute('intafaced.error_code', (err as { code?: string }).code ?? err.name);
      }
      throw err;
    } finally {
      span.end();
    }
  });
}

export function createMoneySpan<A extends { operation: string }>(
  service: string,
  module: string,
): <T>(name: string, attributes: A, fn: (span: Span) => Promise<T>) => Promise<T> {
  const tracer = trace.getTracer(service);
  return (name, attributes, fn) => {
    const attrs: Record<string, SpanAttrValue | undefined> = {
      'intafaced.money_path': true,
      'intafaced.module': module,
      'intafaced.operation': attributes.operation,
    };
    for (const [key, value] of Object.entries(attributes)) {
      if (key === 'operation' || value === undefined) continue;
      attrs[`intafaced.${key}`] = value as SpanAttrValue;
    }
    return runActiveSpan({ tracer, name, attributes: attrs }, fn);
  };
}
