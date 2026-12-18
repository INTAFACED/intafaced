import { waitMined, type MinedOutcome, type ReadReceipt } from '../../protocol';

export const DEAL_MINED_TIMEOUT_MS = 60_000;

type Refusal = { ok: false; message?: string; code?: string };

export type LockOutcome = { kind: 'attached' } | { kind: 'reverted' } | { kind: 'pending' } | { kind: 'refused'; message: string };

export async function attachWhenLocked(input: {
  readReceipt: ReadReceipt;
  lockHash: string;
  attach: () => Promise<{ ok: true } | Refusal>;
  timeoutMs?: number;
}): Promise<LockOutcome> {
  const mined: MinedOutcome = await waitMined(input.readReceipt, input.lockHash, input.timeoutMs ?? DEAL_MINED_TIMEOUT_MS);
  if (mined.status === 'reverted') return { kind: 'reverted' };
  if (mined.status === 'timeout') return { kind: 'pending' };
  const attached = await input.attach();
  return attached.ok
    ? { kind: 'attached' }
    : { kind: 'refused', message: attached.message || attached.code || 'the deal could not be attached' };
}

/**
 * Attaches a lock this browser keeps. The lock is forgotten only once the order holds the deal or the chain says nothing was
 * locked: after a refusal the coins are in the contract, and this is the only place that still says which deal they are in.
 */
export async function attachPendingLock(
  tradeId: string,
  lock: PendingLock,
  input: Omit<Parameters<typeof attachWhenLocked>[0], 'lockHash'>,
): Promise<LockOutcome> {
  const outcome = await attachWhenLocked({ ...input, lockHash: lock.lockHash });
  if (outcome.kind === 'attached' || outcome.kind === 'reverted') pendingLocks.clear(tradeId);
  return outcome;
}

export interface PendingLock {
  dealId: string;
  lockHash: string;
}

const key = (tradeId: string) => `pay.contract-lock:${tradeId}`;

export const pendingLocks = {
  read(tradeId: string): PendingLock | null {
    try {
      const raw = localStorage.getItem(key(tradeId));
      if (!raw) return null;
      const value = JSON.parse(raw) as Partial<PendingLock>;
      return typeof value.dealId === 'string' && typeof value.lockHash === 'string'
        ? { dealId: value.dealId, lockHash: value.lockHash }
        : null;
    } catch {
      return null;
    }
  },
  write(tradeId: string, lock: PendingLock) {
    try {
      localStorage.setItem(key(tradeId), JSON.stringify(lock));
    } catch {}
  },
  clear(tradeId: string) {
    try {
      localStorage.removeItem(key(tradeId));
    } catch {}
  },
};
