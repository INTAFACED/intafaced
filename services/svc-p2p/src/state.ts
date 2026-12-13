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
