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

/**
 * A failure that is deliberately not raised to the caller — and must not be
 * silent either.
 *
 * The one caller today is the access log's REFUSAL write. Letting that throw
 * would turn "you may not see this" into an error a prober can tell apart from
 * "no such trade", which is precisely the existence oracle the disclosure path
 * is built to deny them. So it is swallowed on purpose.
 *
 * `catch {}` on its own, though, makes a security control's own failure the one
 * event nobody can observe: the log would stop recording refusals — the half
 * that shows harvesting — and the first sign of it would be an empty table
 * during an incident. Recording it on the active span costs nothing, is
 * invisible to the caller, and turns "refusals are always logged" from a hope
 * into a claim with an alarm behind it.
 */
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
