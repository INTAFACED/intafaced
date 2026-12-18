import { trace, type Span } from '@opentelemetry/api';
import { runActiveSpan } from '@intafaced/telemetry';

const tracer = trace.getTracer('svc-notify');

export interface NotifySpanAttributes {
  op: string;
  kind?: string;
  sourceSubject?: string;
}

export function withNotifySpan<T>(name: string, attributes: NotifySpanAttributes, fn: (span: Span) => Promise<T>): Promise<T> {
  return runActiveSpan(
    {
      tracer,
      name,
      attributes: {
        'intafaced.money_path': false,
        'intafaced.module': 'notify',
        'intafaced.notify.op': attributes.op,
        'intafaced.notify.kind': attributes.kind || undefined,
        'intafaced.notify.source_subject': attributes.sourceSubject || undefined,
      },
    },
    fn,
  );
}
