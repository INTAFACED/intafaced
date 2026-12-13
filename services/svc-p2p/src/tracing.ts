import { trace, SpanStatusCode, type Span } from '@opentelemetry/api';

const tracer = trace.getTracer('svc-p2p');

export interface MoneySpanAttributes {
  operation: string;
  tradeId?: string;
  offerId?: string;
  amount?: string;
  fiatAmount?: string;
  asset?: string;
  fiatCurrency?: string;
  sellerId?: string;
  buyerId?: string;
  moderatorId?: string;
  resolution?: string;
}

export async function withMoneySpan<T>(name: string, attributes: MoneySpanAttributes, fn: (span: Span) => Promise<T>): Promise<T> {
  return tracer.startActiveSpan(name, async (span) => {
    span.setAttribute('intafaced.money_path', true);
    span.setAttribute('intafaced.module', 'p2p');
    span.setAttribute('intafaced.operation', attributes.operation);

    for (const [key, value] of Object.entries(attributes)) {
      if (key === 'operation' || value === undefined) continue;
      span.setAttribute(`intafaced.${key}`, value);
    }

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

export function recordSwallowed(what: string, err: unknown): void {
  const span = trace.getActiveSpan();
  if (!span) return;
  span.addEvent('intafaced.swallowed_failure', {
    'intafaced.what': what,
    'intafaced.error': err instanceof Error ? err.message : String(err),
  });
  span.setAttribute('intafaced.swallowed_failure', what);
}

export async function withSpan<T>(name: string, fn: () => Promise<T>): Promise<T> {
  return tracer.startActiveSpan(name, async (span) => {
    try {
      return await fn();
    } catch (err) {
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw err;
    } finally {
      span.end();
    }
  });
}
