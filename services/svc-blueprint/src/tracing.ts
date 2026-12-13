import { trace, type Span } from '@opentelemetry/api';
import { runActiveSpan, type SpanAttrValue } from '@intafaced/telemetry';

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

export function withBlueprintSpan<T>(name: string, attributes: BlueprintSpanAttributes, fn: (span: Span) => Promise<T>): Promise<T> {
  const attrs: Record<string, SpanAttrValue | undefined> = { 'intafaced.module': 'blueprint', 'intafaced.stage': attributes.stage };
  for (const [key, value] of Object.entries(attributes)) {
    if (key !== 'stage' && value !== undefined) attrs[`intafaced.${key}`] = value as SpanAttrValue;
  }
  return runActiveSpan({ tracer, name, attributes: attrs, errorFallbackMessage: 'failed' }, fn);
}
