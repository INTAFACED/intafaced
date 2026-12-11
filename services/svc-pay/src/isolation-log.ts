export type IsolationDenialReason =
  | 'not_owner'
  | 'anonymous'
  | 'no_actor_merchant'
  | 'out_of_scope'
  | 'absent';

export interface IsolationDenial {
  readonly reason: IsolationDenialReason;
  readonly merchantId: string;
  readonly principalUserId?: string;
  readonly actorMerchantId?: string;
  readonly area?: string;
}

export type IsolationDenialSink = (denial: IsolationDenial) => void;

let sink: IsolationDenialSink = () => undefined;

export function setIsolationDenialSink(next: IsolationDenialSink | null): void {
  sink = next ?? (() => undefined);
}

export function logIsolationDenial(denial: IsolationDenial): void {
  try {
    sink(denial);
  } catch {
    // swallowed on purpose
  }
}
