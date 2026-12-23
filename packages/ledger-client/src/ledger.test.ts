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
import { recipes } from './recipes/index.js';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';

let ledger: MemoryLedger;

beforeEach(() => {
  ledger = new MemoryLedger();
});

async function fund(userId: string, assetId: string, amount: string): Promise<void> {
  await ledger.post(recipes.deposit({ userId, assetId, amount: amt(amount), rail: 'test', railRef: `${userId}:${assetId}:${amount}` }));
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

describe('recipes — the money paths', () => {
  it('p2p escrowRelease refuses a blank feeBps instead of defaulting to 0', () => {
    const input = { tradeId: 't-blank-fee', sellerId: USER_A, buyerId: USER_B, assetId: 'USDT', amount: amt('500') };
    expect(() => recipes.escrowRelease(input as Parameters<typeof recipes.escrowRelease>[0])).toThrow(/feeBps is required/);
    const withFee = (feeBps: unknown): Parameters<typeof recipes.escrowRelease>[0] => Object.assign({ ...input, feeBps: 0 }, { feeBps });
    expect(() => recipes.escrowRelease(withFee(undefined))).toThrow(/feeBps is required/);
    expect(() => recipes.escrowRelease(withFee(null))).toThrow(/feeBps is required/);
    const zero = recipes.escrowRelease({ ...input, feeBps: 0 });
    expect(zero.meta).toMatchObject({ feeBps: 0 });
    expect(zero.entries).toHaveLength(2);
  });

  it('L3-4: two escrows for one seller — over-release on A cannot drain B', async () => {
    await fund(USER_A, 'USDT', '150');
    await ledger.post(recipes.escrowLock({ tradeId: 'a', sellerId: USER_A, buyerId: USER_B, assetId: 'USDT', amount: amt('100') }));
    await ledger.post(recipes.escrowLock({ tradeId: 'b', sellerId: USER_A, buyerId: USER_B, assetId: 'USDT', amount: amt('50') }));
    expect(await balanceOf(USER_A, 'USDT', 'escrow', 'trade:a')).toBe('100');
    expect(await balanceOf(USER_A, 'USDT', 'escrow', 'trade:b')).toBe('50');

    await expect(
      ledger.post(
        recipes.escrowRelease({ tradeId: 'a', sellerId: USER_A, buyerId: USER_B, assetId: 'USDT', amount: amt('150'), feeBps: 0 }),
      ),
    ).rejects.toThrow();

    expect(await balanceOf(USER_A, 'USDT', 'escrow', 'trade:b')).toBe('50');
  });
});
