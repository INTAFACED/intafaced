export interface PaymentFactsReadFailure {
  readonly paymentId: string;
}

export type PaymentFactsReadFailureSink = (event: PaymentFactsReadFailure) => void;

let sink: PaymentFactsReadFailureSink = () => undefined;

export function setPaymentFactsReadFailureSink(next: PaymentFactsReadFailureSink | null): void {
  sink = next ?? (() => undefined);
}

export function logPaymentFactsReadFailure(paymentId: string): void {
  sink({ paymentId });
}
