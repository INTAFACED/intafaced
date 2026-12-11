export const TRADE_STATUSES = ['created', 'escrowed', 'fiat_sent', 'released', 'cancelled', 'disputed'] as const;
export type TradeStatus = (typeof TRADE_STATUSES)[number];

export const TRADE_RESOLUTIONS = ['released', 'refunded', 'voided'] as const;
export type TradeResolution = (typeof TRADE_RESOLUTIONS)[number];

export const TERMINAL_STATUSES: ReadonlySet<TradeStatus> = new Set<TradeStatus>(['released', 'cancelled']);

const ESCROW_HOLDING_STATUSES: ReadonlySet<TradeStatus> = new Set<TradeStatus>(['escrowed', 'fiat_sent', 'disputed']);

export function isTerminal(status: TradeStatus): boolean {
  return TERMINAL_STATUSES.has(status);
}

export function holdsEscrow(status: TradeStatus): boolean {
  return ESCROW_HOLDING_STATUSES.has(status);
}

const EDGES: Readonly<Record<TradeStatus, readonly TradeStatus[]>> = {
  created: ['escrowed', 'cancelled'],
  // Buyer marks paid, either party walks away, or someone escalates.
  //
  // `escrowed → released` is included on purpose: a seller who watches the fiat
  // land before the buyer remembers to press "I've paid" is entitled to release.
  // It only ever gives away the actor's own escrowed asset, so there is no
  // counterparty to protect from it — and forcing the seller to wait for a
  // button the buyer may never press is how a trade ends up in the timeout path
  // it did not need.
  escrowed: ['fiat_sent', 'released', 'cancelled', 'disputed'],
  fiat_sent: ['released', 'cancelled', 'disputed'],
  disputed: ['released', 'cancelled'],
  released: [],
  cancelled: [],
};

export class TradeStateError extends Error {
  constructor(
    message: string,
    readonly code: 'p2p.invalid_transition' | 'p2p.trade_terminal',
    readonly from: TradeStatus,
    readonly to: TradeStatus,
  ) {
    super(message);
    this.name = 'TradeStateError';
  }
}

function canTransition(from: TradeStatus, to: TradeStatus): boolean {
  return EDGES[from].includes(to);
}

export function assertTransition(from: TradeStatus, to: TradeStatus): void {
  if (canTransition(from, to)) return;

  if (isTerminal(from)) {
    // The message names the terminal state on purpose: "already released" and
    // "already refunded" are different incidents, and a caller retrying a
    // release needs to know which one it hit.
    throw new TradeStateError(
      `Trade is already ${from} — its escrow reached a terminal state and cannot move again`,
      'p2p.trade_terminal',
      from,
      to,
    );
  }

  throw new TradeStateError(`Cannot move a trade from ${from} to ${to}`, 'p2p.invalid_transition', from, to);
}

export interface DeadlinePolicy {
  readonly escrowSeconds: number;
  readonly paymentSeconds: number;
  readonly releaseSeconds: number;
  readonly disputeSeconds: number;
  readonly escalationRecheckSeconds: number;
}

export const DEFAULT_DEADLINES: DeadlinePolicy = {
  escrowSeconds: 120,
  paymentSeconds: 15 * 60,
  releaseSeconds: 30 * 60,
  disputeSeconds: 7 * 24 * 60 * 60,
  escalationRecheckSeconds: 60 * 60,
};

export interface Deadlines {
  escrowBy?: string;
  paymentBy?: string;
  releaseBy?: string;
  disputeBy?: string;
}

export function deadlineFor(status: TradeStatus, from: Date, policy: DeadlinePolicy): Date | null {
  switch (status) {
    case 'created':
      return new Date(from.getTime() + policy.escrowSeconds * 1000);
    case 'escrowed':
      return new Date(from.getTime() + policy.paymentSeconds * 1000);
    case 'fiat_sent':
      return new Date(from.getTime() + policy.releaseSeconds * 1000);
    case 'disputed':
      return new Date(from.getTime() + policy.disputeSeconds * 1000);
    case 'released':
    case 'cancelled':
      return null;
  }
}

/**
 * The next time an escalated dispute is raised again.
 *
 * Separate from `deadlineFor` because it is not the SLA: the SLA was breached
 * once and stays breached (the dispute row's `deadline_at` is left in the past
 * on purpose, so the queue's "most overdue first" ordering keeps telling the
 * truth). This is only the trade's re-arm, which exists to satisfy
 * `p2p_trades_live_has_deadline_ck` without disposing of anything.
 */
export function escalationDeadline(from: Date, policy: DeadlinePolicy): Date {
  return new Date(from.getTime() + policy.escalationRecheckSeconds * 1000);
}

const DEADLINE_KEY: Readonly<Record<TradeStatus, keyof Deadlines | null>> = {
  created: 'escrowBy',
  escrowed: 'paymentBy',
  fiat_sent: 'releaseBy',
  disputed: 'disputeBy',
  released: null,
  cancelled: null,
};

export function withDeadline(existing: Deadlines, status: TradeStatus, at: Date | null): Deadlines {
  const key = DEADLINE_KEY[status];
  if (!key || !at) return existing;
  return { ...existing, [key]: at.toISOString() };
}

export type TimeoutAction = 'settle_or_void' | 'refund' | 'open_dispute' | 'escalate_dispute';

export function timeoutActionFor(status: TradeStatus): TimeoutAction | null {
  switch (status) {
    case 'created':
      return 'settle_or_void';
    case 'escrowed':
      return 'refund';
    case 'fiat_sent':
      return 'open_dispute';
    case 'disputed':
      return 'escalate_dispute';
    case 'released':
    case 'cancelled':
      return null;
  }
}
