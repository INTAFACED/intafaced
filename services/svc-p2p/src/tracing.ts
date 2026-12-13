import { trace } from '@opentelemetry/api';
import { createMoneySpan, runActiveSpan } from '@intafaced/telemetry';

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

export const withMoneySpan = createMoneySpan<MoneySpanAttributes>('svc-p2p', 'p2p');

export function recordSwallowed(what: string, err: unknown): void {
  const span = trace.getActiveSpan();
  if (!span) return;
  span.addEvent('intafaced.swallowed_failure', {
    'intafaced.what': what,
    'intafaced.error': err instanceof Error ? err.message : String(err),
  });
  span.setAttribute('intafaced.swallowed_failure', what);
}

export function withSpan<T>(name: string, fn: () => Promise<T>): Promise<T> {
  return runActiveSpan({ tracer, name, setOk: false, recordException: false, recordErrorCode: false }, fn);
}
