/**
 * In-memory EMS order-ack journal — clientOrderId → venue execution state.
 *
 * Records venue acks from the execute path only. Does not invent fills or
 * statuses. Missing entry is an honest miss, not a synthetic ack.
 */
import type { OmsVenueExecution as VenueExecution } from './oms-trade-submit.js';
import type { ExecutionCommandOutcome } from '@intafaced/exchange-contract';
import type { Amount } from '@intafaced/ledger-client';

export type EmsOrderState =
  | 'ACKNOWLEDGED'
  | 'REJECTED'
  | 'UNWIRED'
  | 'SUBMIT_UNKNOWN'
  | 'OUTCOME_UNKNOWN'
  /** Venue confirmed cancel — not a failed hedge. */
  | 'CANCELED';

type EmsOrderAck = {
  readonly clientOrderId: string;
  /** Fingerprint of the caller command (symbol/side/amount/route), not an identity generator. */
  readonly requestFingerprint?: string;
  /** Stable parent/execution-group lineage, retained for recovery and audit. */
  readonly parentClientOrderId?: string;
  readonly executionGroupId?: string;
  readonly childOrderId?: string;
  readonly legIndex?: number;
  /** Operator-kill scope. Copied from execute tenantId when present. Never invented. */
  readonly account?: string;
  /** Operator-kill scope. Copied from executionGroupId. Never invented. */
  readonly session?: string;
  readonly venueId: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly execution: VenueExecution;
  readonly state?: EmsOrderState;
  /** Remaining quantity observed on a confirmed terminal cancel response. Legacy rows stay unknown. */
  readonly drainedRemaining?: Amount;
  readonly commandOutcome?: ExecutionCommandOutcome;
  /** Durable lookup key for SUBMIT_UNKNOWN/OUTCOME_UNKNOWN children. */
  readonly reconciliationKey?: string | null;
  readonly recordedAtMs: number;
};

/** EMS evidence may intentionally have no VenueExecution for unknown/unwired children. */
export type EmsOrderEvidence = Omit<EmsOrderAck, 'execution'> & { readonly execution: VenueExecution | null };

export type EmsListFilter = {
  readonly venueId?: string;
  readonly symbol?: string;
  readonly executionGroupId?: string;
  readonly parentClientOrderId?: string;
  readonly state?: EmsOrderState;
  readonly reconciliationKey?: string;
  readonly account?: string;
  readonly session?: string;
};

export interface EmsOrderStore {
  record(input: Omit<EmsOrderEvidence, 'recordedAtMs'> & { readonly recordedAtMs?: number }): void;
  /** Full evidence lookup, including an unresolved child with no execution. */
  get(clientOrderId: string): EmsOrderEvidence | null;
  getByReconciliationKey(reconciliationKey: string): EmsOrderEvidence | null;
  list(filter?: EmsListFilter): readonly EmsOrderEvidence[];
}
