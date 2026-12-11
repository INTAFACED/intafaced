export interface AutoTripAccountError {
  readonly op: 'recordFailure' | 'recordSuccess';
  readonly scope: string;
  readonly target: string;
  readonly sourceKey: string;
  readonly name: string;
}

export type AutoTripAccountErrorSink = (event: AutoTripAccountError) => void;

let sink: AutoTripAccountErrorSink = () => undefined;
let count = 0;

export function setAutoTripAccountErrorSink(next: AutoTripAccountErrorSink | null): void {
  sink = next ?? (() => undefined);
}

export function autoTripAccountErrorCount(): number {
  return count;
}

export function resetAutoTripAccountErrors(): void {
  count = 0;
}

export function noteAutoTripAccountError(event: AutoTripAccountError): void {
  count += 1;
  try {
    sink(event);
  } catch {
    // swallowed on purpose
  }
}
