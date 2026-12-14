export type WithdrawalStateErrorCode = 'wallet.withdrawal_transition_refused' | 'wallet.withdrawal_status_unknown';

class WithdrawalStateError extends Error {
  constructor(
    message: string,
    readonly code: WithdrawalStateErrorCode,
  ) {
    super(message);
    this.name = 'WithdrawalStateError';
  }
}

export const WITHDRAWAL_STATUSES = [
  'requested',
  'pending_review',
  'approved',
  'held',
  'dispatching',
  'broadcast',
  'confirming',
  'settled',
  'rejected',
  'canceled',
  'failed',
  'needs_review',
] as const;
export type WithdrawalStatus = (typeof WITHDRAWAL_STATUSES)[number];

export type StoredWithdrawalStatus = 'pending' | 'held' | 'sent' | 'failed';

const FROM_STORED: Record<StoredWithdrawalStatus, WithdrawalStatus> = {
  pending: 'requested',
  held: 'held',
  sent: 'settled',
  failed: 'failed',
};

export const WITHDRAWAL_CANCELED_CODE = 'withdrawal.canceled';

export const WITHDRAWAL_DROPPED_CODE = 'custody.dropped_by_chain';

export function customerStatus(stored: string, failureCode?: string | null): WithdrawalStatus {
  if (stored === 'failed' && failureCode === WITHDRAWAL_CANCELED_CODE) return 'canceled';
  const status = (FROM_STORED as Record<string, WithdrawalStatus | undefined>)[stored];
  if (!status) throw new WithdrawalStateError(`Unknown stored withdrawal status "${stored}"`, 'wallet.withdrawal_status_unknown');
  return status;
}

function storedStatusesFor(status: WithdrawalStatus): StoredWithdrawalStatus[] {
  if (status === 'canceled') return ['failed'];
  return (Object.entries(FROM_STORED) as Array<[StoredWithdrawalStatus, WithdrawalStatus]>).filter(([, v]) => v === status).map(([k]) => k);
}

const TRANSITIONS: Record<WithdrawalStatus, readonly WithdrawalStatus[]> = {
  requested: ['pending_review', 'approved', 'rejected', 'canceled'],
  pending_review: ['approved', 'rejected', 'canceled', 'needs_review'],
  approved: ['held', 'rejected', 'canceled'],
  held: ['dispatching', 'settled', 'failed', 'canceled'],
  dispatching: ['broadcast', 'failed', 'needs_review'],
  broadcast: ['confirming', 'needs_review'],
  confirming: ['settled', 'needs_review'],
  needs_review: ['pending_review', 'settled', 'failed'],
  failed: ['requested'],
  settled: [],
  rejected: [],
  canceled: [],
};

function isLegalTransition(from: WithdrawalStatus, to: WithdrawalStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: WithdrawalStatus, to: WithdrawalStatus): void {
  if (!isLegalTransition(from, to)) {
    throw new WithdrawalStateError(`A withdrawal cannot move from ${from} to ${to}`, 'wallet.withdrawal_transition_refused');
  }
}

export function assertStoredTransition(from: StoredWithdrawalStatus, to: StoredWithdrawalStatus): void {
  if (from === 'pending' && to === 'held') return;
  assertTransition(customerStatus(from), customerStatus(to));
}

export function assertStoredInternalTransition(from: StoredWithdrawalStatus, to: StoredWithdrawalStatus): void {
  if (from === 'pending' && (to === 'sent' || to === 'failed')) return;
  assertStoredTransition(from, to);
}

export type DispatchJournal = 'requested' | 'accepted' | 'confirming' | 'refused' | null;

export function shownStatus(stored: string, failureCode: string | null, journal?: DispatchJournal): WithdrawalStatus {
  const status = customerStatus(stored, failureCode);
  if (status !== 'held' || journal === undefined) return status;
  return HELD_SHOWN[journal ?? 'none'];
}

export type JournalFilter = 'none' | Exclude<DispatchJournal, null>;

const HELD_SHOWN: Record<JournalFilter, WithdrawalStatus> = {
  none: 'held',
  requested: 'dispatching',
  accepted: 'broadcast',
  confirming: 'confirming',
  refused: 'held',
};

export function shownFilterFor(status: WithdrawalStatus): { stored: StoredWithdrawalStatus[]; journal: JournalFilter[] | null } {
  const journal = (Object.keys(HELD_SHOWN) as JournalFilter[]).filter((outcome) => HELD_SHOWN[outcome] === status);
  if (journal.length > 0) return { stored: ['held'], journal };
  return { stored: storedStatusesFor(status), journal: null };
}

export function isCancellable(
  stored: string,
  failureCode: string | null,
  journal: DispatchJournal | undefined,
  dispatchJournaled: boolean | null | undefined,
): boolean {
  if (journal !== null) return false;
  if (stored === 'pending') return true;
  return stored === 'held' && dispatchJournaled === true && (failureCode === null || failureCode === WITHDRAWAL_CANCELED_CODE);
}
