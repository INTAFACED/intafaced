import { trace } from '@opentelemetry/api';

export interface CapturedOverCapSignal {
  readonly paymentId: string;
  readonly merchantId: string;
  readonly assetCode: string;
  readonly amount: string;
  readonly exceeded: readonly string[];
}

export type CapturedOverCapListener = (signal: CapturedOverCapSignal) => void;

let total = 0;
const listeners = new Set<CapturedOverCapListener>();

export function capturedOverCapTotal(): number {
  return total;
}

export function resetCapturedOverCapTotalForTests(): void {
  total = 0;
}

export function onCapturedOverCap(listener: CapturedOverCapListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitCapturedOverCap(signal: CapturedOverCapSignal): void {
  total += 1;
  const span = trace.getActiveSpan();
  span?.addEvent('payment.captured_over_cap', {
    'intafaced.payment_id': signal.paymentId,
    'intafaced.merchant_id': signal.merchantId,
    'intafaced.asset_id': signal.assetCode,
    'intafaced.amount': signal.amount,
    'intafaced.exceeded': signal.exceeded.join(','),
  });
  for (const listener of listeners) {
    try {
      listener(signal);
    } catch {
    }
  }
}
