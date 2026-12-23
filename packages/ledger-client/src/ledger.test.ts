import { describe, expect, it, beforeEach } from 'vitest';
import { MemoryLedger } from './memory-ledger.js';
import { runLedgerConformance } from './testing/conformance.js';

let conformanceLedger = new MemoryLedger();
runLedgerConformance('MemoryLedger', async () => ({
  get ledger() {
    return conformanceLedger;
  },
  reset: async () => {
    conformanceLedger = new MemoryLedger();
  },
  journal: async () => conformanceLedger.journal(),
  reconcile: async () => conformanceLedger.reconcile(),
  verifyChain: async () => conformanceLedger.verifyChain(),
  totalsByAsset: async () => conformanceLedger.totalsByAsset(),
}));
import { formatAmount, parseAmount as amt } from './money.js';
import { assertPairedLocks } from './client.js';
import { positionCollateralAccount, userAvailable, userEscrow, userHold, userStake } from './accounts.js';
import { InvalidEntryError } from './types.js';
import { rawFund } from './testing/raw-posts.js';

const USER_A = '11111111-1111-4111-8111-111111111111';

let ledger: MemoryLedger;

beforeEach(() => {
  ledger = new MemoryLedger();
});

async function fund(userId: string, assetId: string, amount: string): Promise<void> {
  await ledger.post(rawFund({ userId, assetId, amount: amt(amount), ref: `${userId}:${assetId}:${amount}` }));
}

async function balanceOf(userId: string, assetId: string, kind: 'available' | 'hold' | 'escrow' | 'stake' = 'available', purpose = 'test') {
  const ref =
    kind === 'available'
      ? userAvailable(userId, assetId)
      : kind === 'hold'
        ? userHold(userId, assetId, purpose)
        : kind === 'escrow'
          ? userEscrow(userId, assetId, purpose)
          : userStake(userId, assetId, purpose);
  return formatAmount((await ledger.balance(ref)).amount);
}

describe('INVARIANT 3 — locks are funded from the owner’s own available balance', () => {
  it('refuses a credit on an unknown kind as funding for a lock', () => {
    const unknown = {
      ...userAvailable(USER_A, 'BTC'),
      kind: 'receivable' as ReturnType<typeof userAvailable>['kind'],
    };
    const locks = [
      userHold(USER_A, 'BTC', 'order:test'),
      userEscrow(USER_A, 'BTC', 'trade:test'),
      userStake(USER_A, 'BTC', 'token:stake:test'),
      positionCollateralAccount(USER_A, 'BTC', 'test'),
    ];
    for (const lock of locks) {
      const wash = () =>
        assertPairedLocks([
          { account: unknown, direction: 'credit', amount: amt('1') },
          { account: lock, direction: 'debit', amount: amt('1') },
        ]);
      expect(wash).toThrow(InvalidEntryError);
      expect(wash).toThrow(/receivable/);
    }
  });
});
