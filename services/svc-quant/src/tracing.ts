import { trace } from '@opentelemetry/api';
import { runActiveSpan } from '@intafaced/telemetry';

const tracer = trace.getTracer('svc-quant');

export function withQuantSpan<T>(name: string, attributes: { language: string }, fn: () => Promise<T>): Promise<T> {
  return runActiveSpan(
    {
      tracer,
      name,
      attributes: { 'intafaced.money_path': false, 'intafaced.module': 'quant', 'intafaced.quant.language': attributes.language },
      recordErrorCode: false,
    },
    fn,
  );
}
