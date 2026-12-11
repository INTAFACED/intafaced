import { SpanStatusCode, trace, type Span } from '@opentelemetry/api';

const tracer = trace.getTracer('svc-notify');

export interface NotifySpanAttributes {
  op: string;
  kind?: string;
  sourceSubject?: string;
}

export async function withNotifySpan<T>(name: string, attributes: NotifySpanAttributes, fn: (span: Span) => Promise<T>): Promise<T> {
  return tracer.startActiveSpan(name, async (span) => {
    span.setAttribute('intafaced.money_path', false);
    span.setAttribute('intafaced.module', 'notify');
    span.setAttribute('intafaced.notify.op', attributes.op);
    if (attributes.kind) span.setAttribute('intafaced.notify.kind', attributes.kind);
    if (attributes.sourceSubject) span.setAttribute('intafaced.notify.source_subject', attributes.sourceSubject);

    try {
      const result = await fn(span);
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (err) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: err instanceof Error ? err.message : String(err) });
      if (err instanceof Error) {
        span.recordException(err);
        span.setAttribute('intafaced.error_code', (err as { code?: string }).code ?? err.name);
      }
      throw err;
    } finally {
      span.end();
    }
  });
}
