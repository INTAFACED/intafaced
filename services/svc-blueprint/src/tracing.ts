import { trace, SpanStatusCode, type Span } from '@opentelemetry/api';

const tracer = trace.getTracer('svc-blueprint');

export type OnboardingStage = 'session' | 'engine' | 'persist' | 'match' | 'mentors' | 'card' | 'visibility' | 'export' | 'erase' | 'share';

export interface BlueprintSpanAttributes {
  stage: OnboardingStage;
  userId?: string;
  blueprintId?: string;
  crewId?: string;
  engineVersion?: string;
  score?: number;
  candidateCount?: number;
  latencyMs?: number;
  cardRaster?: 'rendered' | 'unavailable';
}

export function setBlueprintSpanAttribute<K extends keyof BlueprintSpanAttributes>(
  span: Span,
  key: K,
  value: NonNullable<BlueprintSpanAttributes[K]>,
): void {
  span.setAttribute(`intafaced.${key}`, value as string | number);
}

export async function withBlueprintSpan<T>(name: string, attributes: BlueprintSpanAttributes, fn: (span: Span) => Promise<T>): Promise<T> {
  return tracer.startActiveSpan(name, async (span) => {
    span.setAttribute('intafaced.module', 'blueprint');
    span.setAttribute('intafaced.stage', attributes.stage);

    for (const [key, value] of Object.entries(attributes)) {
      if (key === 'stage' || value === undefined) continue;
      span.setAttribute(`intafaced.${key}`, value as string | number);
    }

    try {
      const result = await fn(span);
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (err) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: err instanceof Error ? err.message : 'failed' });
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
