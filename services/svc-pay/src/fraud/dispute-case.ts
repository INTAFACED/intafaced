import type { Sql, TransactionSql } from 'postgres';
import {
  refuseChargebackLedgerPost,
  refuseChargebackNothingToReverse,
  refuseChargebackNotInOurCustody,
  refuseChargebackOpeningPostedShortfallUnfunded,
  refuseChargebackPlanConflict,
  refuseChargebackShortfallUnfunded,
  refuseChargebackUncovered,
  type ChargebackLedgerRefuse,
} from './chargeback-ledger-socket.js';

export type DisputeCaseStatus = 'open' | 'contested' | 'accepted' | 'won' | 'lost';

export interface DisputeCase {
  readonly disputeId: string;
  readonly paymentId: string;
  readonly merchantId: string;
  readonly amount: string;
  readonly assetId: string;
  readonly reasonCode: string | null;
  readonly status: DisputeCaseStatus;
  readonly openedAt: string;
  readonly updatedAt: string;
  readonly contestedAt: string | null;
  readonly closedAt: string | null;
  readonly paymentMarkedDisputed: boolean;
  readonly ledgerWire: 'posted' | 'refused';
  readonly ledgerRefuse: ChargebackLedgerRefuse | null;
  readonly ledgerTxId: string | null;
}

export class DisputeCaseError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'pay.dispute_id_required'
      | 'pay.dispute_not_found'
      | 'pay.dispute_closed'
      | 'pay.dispute_invalid_transition'
      | 'pay.dispute_amount_required',
  ) {
    super(message);
    this.name = 'DisputeCaseError';
  }
}

export interface OpenDisputeCaseInput {
  readonly disputeId: string;
  readonly paymentId: string;
  readonly merchantId: string;
  readonly amount: string;
  readonly assetId: string;
  readonly reasonCode?: string | null;
  readonly paymentMarkedDisputed?: boolean;
  readonly now?: Date;
  readonly ledgerPost?: { readonly txId: string };
  readonly ledgerRefuse?: ChargebackLedgerRefuse;
}

type Awaitable<T> = T | Promise<T>;

export type DisputeQuery = Sql | TransactionSql;

export type RailResolutionOutcome = 'won' | 'lost' | 'closed';

export interface RailResolutionInput {
  readonly disputeId: string;
  readonly railEventId: string;
  readonly outcome: RailResolutionOutcome;
  readonly now?: Date;
}

export interface DisputeCaseStore {
  open(input: OpenDisputeCaseInput): Awaitable<DisputeCase>;
  get(disputeId: string): Awaitable<DisputeCase | null>;
  listForPayment(paymentId: string): Awaitable<readonly DisputeCase[]>;
  listForMerchant(merchantId: string): Awaitable<readonly DisputeCase[]>;
  contest(disputeId: string, now?: Date, query?: DisputeQuery): Awaitable<DisputeCase>;
  accept(disputeId: string, now?: Date, query?: DisputeQuery): Awaitable<DisputeCase>;
  markWon(disputeId: string, now?: Date): Awaitable<DisputeCase>;
  markLost(disputeId: string, now?: Date): Awaitable<DisputeCase>;
  applyRailResolution(input: RailResolutionInput): Awaitable<DisputeCase | null>;
}

const TERMINAL: ReadonlySet<DisputeCaseStatus> = new Set(['accepted', 'won', 'lost']);

const RAIL_OUTCOME_STATUS: Record<RailResolutionOutcome, DisputeCaseStatus> = {
  won: 'won',
  lost: 'lost',
  closed: 'accepted',
};

export function isTerminalDisputeStatus(status: DisputeCaseStatus): boolean {
  return TERMINAL.has(status);
}

export function railOutcomeConflicts(status: DisputeCaseStatus, outcome: RailResolutionOutcome): boolean {
  return TERMINAL.has(status) && status !== RAIL_OUTCOME_STATUS[outcome];
}

export function buildOpenDisputeCase(input: OpenDisputeCaseInput): DisputeCase {
  const disputeId = input.disputeId?.trim();
  if (!disputeId) {
    throw new DisputeCaseError('disputeId is required (separate from payment/railRef)', 'pay.dispute_id_required');
  }
  const amount = input.amount?.trim();
  if (!amount || !/^\d+(\.\d{1,18})?$/.test(amount)) {
    throw new DisputeCaseError('dispute amount must be an unsigned decimal string', 'pay.dispute_amount_required');
  }
  const now = (input.now ?? new Date()).toISOString();
  const txId = input.ledgerPost?.txId?.trim() ?? '';
  const posted = txId.length > 0;
  const ledgerRefuse = posted ? null : (input.ledgerRefuse ?? refuseChargebackLedgerPost({ disputeId, paymentId: input.paymentId }));
  return {
    disputeId,
    paymentId: input.paymentId,
    merchantId: input.merchantId,
    amount,
    assetId: input.assetId,
    reasonCode: input.reasonCode?.trim() ? input.reasonCode.trim() : null,
    status: 'open',
    openedAt: now,
    updatedAt: now,
    contestedAt: null,
    closedAt: null,
    paymentMarkedDisputed: input.paymentMarkedDisputed === true,
    ledgerWire: posted ? 'posted' : 'refused',
    ledgerRefuse,
    ledgerTxId: posted ? txId : null,
  };
}

export function buildDisputeTransition(
  current: DisputeCase,
  next: DisputeCaseStatus,
  from: readonly DisputeCaseStatus[],
  now: Date | undefined,
  flags: { contested?: boolean; close?: boolean },
): DisputeCase {
  if (TERMINAL.has(current.status)) {
    throw new DisputeCaseError(`Dispute ${current.disputeId} is already ${current.status}`, 'pay.dispute_closed');
  }
  if (!from.includes(current.status)) {
    throw new DisputeCaseError(
      `Cannot move dispute ${current.disputeId} from ${current.status} to ${next}`,
      'pay.dispute_invalid_transition',
    );
  }
  const ts = (now ?? new Date()).toISOString();
  return {
    ...current,
    status: next,
    updatedAt: ts,
    contestedAt: flags.contested ? ts : current.contestedAt,
    closedAt: flags.close ? ts : current.closedAt,
    ledgerWire: current.ledgerWire,
    ledgerRefuse: current.ledgerRefuse,
    ledgerTxId: current.ledgerTxId,
  };
}

export class MemoryDisputeCaseStore implements DisputeCaseStore {
  private readonly cases = new Map<string, DisputeCase>();
  private readonly railEvents = new Map<string, { disputeId: string; outcome: RailResolutionOutcome }>();

  open(input: OpenDisputeCaseInput): DisputeCase {
    const row = buildOpenDisputeCase(input);
    const existing = this.cases.get(row.disputeId);
    if (existing) return existing;
    this.cases.set(row.disputeId, row);
    return row;
  }

  get(disputeId: string): DisputeCase | null {
    return this.cases.get(disputeId) ?? null;
  }

  listForPayment(paymentId: string): readonly DisputeCase[] {
    return [...this.cases.values()].filter((c) => c.paymentId === paymentId).sort((a, b) => a.openedAt.localeCompare(b.openedAt));
  }

  listForMerchant(merchantId: string): readonly DisputeCase[] {
    return [...this.cases.values()]
      .filter((c) => c.merchantId === merchantId)
      .sort((a, b) => a.openedAt.localeCompare(b.openedAt) || a.disputeId.localeCompare(b.disputeId));
  }

  contest(disputeId: string, now?: Date, _query?: DisputeQuery): DisputeCase {
    return this.transition(disputeId, 'contested', ['open'], now, { contested: true });
  }

  accept(disputeId: string, now?: Date, _query?: DisputeQuery): DisputeCase {
    return this.transition(disputeId, 'accepted', ['open', 'contested'], now, { close: true });
  }

  markWon(disputeId: string, now?: Date): DisputeCase {
    return this.transition(disputeId, 'won', ['open', 'contested'], now, { close: true });
  }

  markLost(disputeId: string, now?: Date): DisputeCase {
    return this.transition(disputeId, 'lost', ['open', 'contested'], now, { close: true });
  }

  applyRailResolution(input: RailResolutionInput): DisputeCase | null {
    const disputeId = input.disputeId?.trim() ?? '';
    const railEventId = input.railEventId?.trim() ?? '';
    if (!disputeId || !railEventId) return null;
    const prior = this.railEvents.get(railEventId);
    if (prior) {
      if (prior.disputeId !== disputeId) {
        throw new DisputeCaseError('a rail event id cannot move a different dispute', 'pay.dispute_invalid_transition');
      }
      return this.get(disputeId);
    }
    const current = this.cases.get(disputeId);
    if (!current) return null;
    const next = RAIL_OUTCOME_STATUS[input.outcome];
    if (current.status !== next) {
      const row = this.transition(disputeId, next, ['open', 'contested'], input.now, { close: true });
      this.railEvents.set(railEventId, { disputeId, outcome: input.outcome });
      return row;
    }
    this.railEvents.set(railEventId, { disputeId, outcome: input.outcome });
    return current;
  }

  private transition(
    disputeId: string,
    next: DisputeCaseStatus,
    from: readonly DisputeCaseStatus[],
    now: Date | undefined,
    flags: { contested?: boolean; close?: boolean },
  ): DisputeCase {
    const current = this.cases.get(disputeId);
    if (!current) {
      throw new DisputeCaseError(`No dispute case ${disputeId}`, 'pay.dispute_not_found');
    }
    const row = buildDisputeTransition(current, next, from, now, flags);
    this.cases.set(disputeId, row);
    return row;
  }
}

export const defaultDisputeCaseStore = new MemoryDisputeCaseStore();

export {
  refuseChargebackNothingToReverse,
  refuseChargebackNotInOurCustody,
  refuseChargebackOpeningPostedShortfallUnfunded,
  refuseChargebackPlanConflict,
  refuseChargebackShortfallUnfunded,
  refuseChargebackUncovered,
  type ChargebackLedgerRefuse,
};
