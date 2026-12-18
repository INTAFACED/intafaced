import type { ProtocolEscrowDeal } from '@intafaced/contracts/protocol-escrow';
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
  return attachNow(input.attach);
}

async function attachNow(attach: () => Promise<{ ok: true } | Refusal>): Promise<LockOutcome> {
  const attached = await attach();
  return attached.ok
    ? { kind: 'attached' }
    : { kind: 'refused', message: attached.message || attached.code || 'the deal could not be attached' };
}

export type PendingOutcome = LockOutcome | { kind: 'open' };

export async function attachPendingLock(
  tradeId: string,
  lock: PendingLock,
  input: Omit<Parameters<typeof attachWhenLocked>[0], 'lockHash'> & { readState: () => Promise<ProtocolEscrowDeal['state'] | null> },
): Promise<PendingOutcome> {
  let outcome: PendingOutcome =
    lock.lockHash === null ? { kind: 'pending' } : await attachWhenLocked({ ...input, lockHash: lock.lockHash });
  if (outcome.kind === 'pending' || outcome.kind === 'reverted') {
    const state = await input.readState();
    if (state !== null && state !== 'open') outcome = await attachNow(input.attach);
    else if (state === 'open' && lock.lockHash === null) outcome = { kind: 'open' };
    else if (state === null && outcome.kind === 'reverted') outcome = { kind: 'pending' };
  }
  if (outcome.kind === 'attached') pendingLocks.clear(tradeId);
  if (outcome.kind === 'reverted') pendingLocks.write(tradeId, { dealId: lock.dealId, lockHash: null });
  return outcome;
}

export interface PendingLock {
  dealId: string;
  lockHash: string | null;
}

const key = (tradeId: string) => `pay.contract-lock:${tradeId}`;

export const pendingLocks = {
  read(tradeId: string): PendingLock | null {
    try {
      const raw = localStorage.getItem(key(tradeId));
      if (!raw) return null;
      const value = JSON.parse(raw) as Partial<PendingLock>;
      return typeof value.dealId === 'string' && (value.lockHash === null || typeof value.lockHash === 'string')
        ? { dealId: value.dealId, lockHash: value.lockHash }
        : null;
    } catch {
      return null;
    }
  },
  write(tradeId: string, lock: PendingLock): boolean {
    try {
      localStorage.setItem(key(tradeId), JSON.stringify(lock));
      return localStorage.getItem(key(tradeId)) !== null;
    } catch {
      return false;
    }
  },
  clear(tradeId: string) {
    try {
      localStorage.removeItem(key(tradeId));
    } catch {}
  },
};
