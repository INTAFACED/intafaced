import { trace, type Span } from '@opentelemetry/api';
import { runActiveSpan } from '@intafaced/telemetry';

const tracer = trace.getTracer('svc-execution');

export function withExecutionSpan<T>(name: string, tenantId: string, fn: (span: Span) => Promise<T>): Promise<T> {
  return runActiveSpan(
    {
      tracer,
      name,
      attributes: { 'intafaced.money_path': false, 'intafaced.module': 'execution', 'intafaced.execution.tenant_id': tenantId },
      recordErrorCode: false,
    },
    fn,
  );
}
