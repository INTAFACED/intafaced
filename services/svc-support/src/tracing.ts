import { trace, type Span } from '@opentelemetry/api';
import { runActiveSpan } from '@intafaced/telemetry';

const tracer = trace.getTracer('svc-support');

export interface SupportSpanAttributes {
  op: string;
  ticketId?: string;
}

export function withSupportSpan<T>(name: string, attributes: SupportSpanAttributes, fn: (span: Span) => Promise<T>): Promise<T> {
  return runActiveSpan(
    {
      tracer,
      name,
      attributes: {
        'intafaced.money_path': false,
        'intafaced.module': 'support',
        'intafaced.support.op': attributes.op,
        'intafaced.support.ticket_id': attributes.ticketId || undefined,
      },
    },
    fn,
  );
}
