import { createHash } from 'node:crypto';
import { describe, expect, it, beforeEach } from 'vitest';
import { MemoryLedger, hashTx } from './memory-ledger.js';
import { crossShardAnchor, hashAssetTx } from './sharding.js';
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
import {
  futuresLossSink,
  houseFees,
  positionCollateralAccount,
  userAvailable,
  userEscrow,
  userHold,
  userStake,
  railBoundary,
} from './accounts.js';
import { InsufficientFundsError, InvalidEntryError } from './types.js';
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

describe('INVARIANT 2 — available never goes negative', () => {
  it('a refused post does not leave an account or a staged balance on the book', async () => {
    const opened = '33333333-3333-4333-8333-333333333333';
    const refused = '44444444-4444-4444-8444-444444444444';
    await fund(USER_A, 'USDT', '10');

    const request = {
      idempotencyKey: 'refuse-does-not-stage-account',
      module: 'test',
      reason: 'test',
      entries: [
        { account: userAvailable(opened, 'USDT'), direction: 'debit' as const, amount: amt('7') },
        { account: userAvailable(USER_A, 'USDT'), direction: 'debit' as const, amount: amt('4') },
        { account: userAvailable(refused, 'USDT'), direction: 'debit' as const, amount: amt('3') },
        { account: userAvailable(refused, 'USDT'), direction: 'credit' as const, amount: amt('8') },
        { account: railBoundary('test', 'USDT'), direction: 'credit' as const, amount: amt('6') },
      ],
    };

    let thrown: unknown;
    try {
      await ledger.post(request);
      expect.unreachable('should have thrown');
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(InsufficientFundsError);
    const funds = thrown as InsufficientFundsError;
    expect(funds.requested).toBe('8');
    expect(funds.availableBalance).toBe('0');
    expect(funds.accountId).toBe('');

    expect(await ledger.getTxByKey(request.idempotencyKey)).toBeNull();
    expect(ledger.journal()).toHaveLength(1);
    expect(await balanceOf(USER_A, 'USDT')).toBe('10');
    expect(formatAmount((await ledger.balance(railBoundary('test', 'USDT'))).amount)).toBe('-10');

    for (const ownerId of [opened, refused]) {
      expect(await ledger.balances('user', ownerId)).toEqual([]);
      const read = await ledger.balance(userAvailable(ownerId, 'USDT'));
      expect(read.accountId).toBe('');
      expect(read.amount).toBe(0n);
    }

    const book = {
      accounts: Reflect.get(ledger, 'accounts') as Map<string, { id: string; ownerId: string }>,
      balancesByAccountId: Reflect.get(ledger, 'balancesByAccountId') as Map<string, bigint>,
    };
    const liveIds = new Set<string>();
    for (const account of book.accounts.values()) {
      expect(account.ownerId).not.toBe(opened);
      expect(account.ownerId).not.toBe(refused);
      liveIds.add(account.id);
    }
    for (const [id, amount] of book.balancesByAccountId) {
      expect(liveIds.has(id)).toBe(true);
      expect(amount).not.toBe(0n);
    }

    await expect(ledger.post(request)).rejects.toBeInstanceOf(InsufficientFundsError);
    expect(await ledger.getTxByKey(request.idempotencyKey)).toBeNull();

    const overdraw = {
      idempotencyKey: 'refuse-reports-held-balance',
      module: 'test',
      reason: 'test',
      entries: [
        { account: userAvailable(USER_A, 'USDT'), direction: 'debit' as const, amount: amt('5') },
        { account: userAvailable(USER_A, 'USDT'), direction: 'credit' as const, amount: amt('20') },
        { account: railBoundary('test', 'USDT'), direction: 'debit' as const, amount: amt('15') },
      ],
    };
    const held = await ledger.balance(userAvailable(USER_A, 'USDT'));
    let overdrawn: unknown;
    try {
      await ledger.post(overdraw);
      expect.unreachable('should have thrown');
    } catch (err) {
      overdrawn = err;
    }
    expect(overdrawn).toBeInstanceOf(InsufficientFundsError);
    const heldFunds = overdrawn as InsufficientFundsError;
    expect(heldFunds.accountId).toBe(held.accountId);
    expect(heldFunds.availableBalance).toBe('10');
    expect(heldFunds.requested).toBe('20');
    expect(await balanceOf(USER_A, 'USDT')).toBe('10');
    expect(await ledger.getTxByKey(overdraw.idempotencyKey)).toBeNull();

    await ledger.post(recipes.deposit({ userId: opened, assetId: 'USDT', amount: amt('2'), rail: 'test', railRef: 'opened-after-refuse' }));
    const created = await ledger.balance(userAvailable(opened, 'USDT'));
    expect(created.accountId).not.toBe('');
    expect(created.amount).toBe(amt('2'));
    expect(await ledger.balances('user', refused)).toEqual([]);
  });
});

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

describe('INVARIANT 5 — hash chain', () => {
  it('breaks when an asset hash names a forged parent instead of the prior tip', async () => {
    await fund(USER_A, 'USDT', '10');
    await fund(USER_A, 'USDT', '20');
    expect(ledger.verifyChain()).toEqual({ ok: true });

    const second = ledger.journal()[1]!;
    const assetId = second.entries[0]!.assetId;
    const forgedParent = 'f'.repeat(64);
    expect(second.previousAssetHashes?.[assetId]).not.toBe(forgedParent);

    const previousAssetHashes = { ...second.previousAssetHashes, [assetId]: forgedParent };
    const assetHashes = {
      ...second.assetHashes,
      [assetId]: hashAssetTx(second, assetId, forgedParent),
    };
    Object.assign(second, {
      previousAssetHashes,
      assetHashes,
      crossShardAnchor: crossShardAnchor(assetHashes),
    });

    expect(ledger.verifyChain()).toEqual({ ok: false, brokenAt: second.id });

    Object.assign(second, {
      hash: hashTx(
        {
          id: second.id,
          module: second.module,
          reason: second.reason,
          postedAt: second.postedAt,
          entries: second.entries,
          assetHashes: second.assetHashes,
          previousAssetHashes: second.previousAssetHashes,
          crossShardAnchor: second.crossShardAnchor,
        },
        second.previousHash,
      ),
    });
    expect(ledger.verifyChain()).toEqual({ ok: false, brokenAt: second.id });
  });

  it("keeps today's digest when a transaction omits the asset-chain fields", () => {
    const postedAt = new Date('2026-01-02T00:00:00.000Z');
    const tx = {
      id: 'tx-old',
      module: 'ledger',
      reason: 'deposit.credited',
      postedAt,
      entries: [
        {
          id: 'e1',
          txId: 'tx-old',
          accountId: 'acct',
          assetId: 'USDT',
          direction: 'debit' as const,
          amount: amt('1'),
          balanceAfter: amt('1'),
        },
      ],
    };
    const canonical = JSON.stringify({
      id: 'tx-old',
      module: 'ledger',
      reason: 'deposit.credited',
      postedAt: '2026-01-02T00:00:00.000Z',
      entries: [{ accountId: 'acct', assetId: 'USDT', direction: 'debit', amount: '1' }],
    });
    const digest = createHash('sha256').update('').update(' ').update(canonical).digest('hex');
    expect(hashTx(tx, null)).toBe(digest);

    const coveredCanonical = JSON.stringify({
      id: 'tx-old',
      module: 'ledger',
      reason: 'deposit.credited',
      postedAt: '2026-01-02T00:00:00.000Z',
      entries: [{ accountId: 'acct', assetId: 'USDT', direction: 'debit', amount: '1' }],
      assetHashes: { USDT: 'aa' },
      previousAssetHashes: { USDT: null },
      crossShardAnchor: 'bb',
    });
    const covered = createHash('sha256').update('').update(' ').update(coveredCanonical).digest('hex');
    expect(
      hashTx(
        {
          ...tx,
          assetHashes: { USDT: 'aa' },
          previousAssetHashes: { USDT: null },
          crossShardAnchor: 'bb',
        },
        null,
      ),
    ).toBe(covered);
  });

  it('stamps new transactions with a v2 digest that binds idempotencyKey and canonical meta while preserving historical v1 journals', async () => {
    await fund(USER_A, 'USDT', '100');
    const first = ledger.journal()[0]!;
    expect(first.hash).toMatch(/^v2:[0-9a-f]{64}$/);
    expect(ledger.verifyChain()).toEqual({ ok: true });

    const origKey = first.idempotencyKey;
    Object.assign(first, { idempotencyKey: `${origKey}:tampered` });
    expect(ledger.verifyChain()).toEqual({ ok: false, brokenAt: first.id });
    Object.assign(first, { idempotencyKey: origKey });
    expect(ledger.verifyChain()).toEqual({ ok: true });

    const origMeta = first.meta;
    Object.assign(first, { meta: { ...origMeta, rail: 'tampered' } });
    expect(ledger.verifyChain()).toEqual({ ok: false, brokenAt: first.id });
    Object.assign(first, { meta: origMeta });
    expect(ledger.verifyChain()).toEqual({ ok: true });

    const origHash = first.hash;
    Object.assign(first, { hash: `v3:${origHash.slice(3)}` });
    expect(ledger.verifyChain()).toEqual({ ok: false, brokenAt: first.id });

    const v1Hash = hashTx(
      {
        id: first.id,
        module: first.module,
        reason: first.reason,
        postedAt: first.postedAt,
        entries: first.entries,
        assetHashes: first.assetHashes,
        previousAssetHashes: first.previousAssetHashes,
        crossShardAnchor: first.crossShardAnchor,
      },
      null,
    );
    expect(v1Hash).toMatch(/^[0-9a-f]{64}$/);
    Object.assign(first, { hash: v1Hash });
    expect(ledger.verifyChain()).toEqual({ ok: true });

    const a = hashTx(
      {
        id: first.id,
        idempotencyKey: origKey,
        module: first.module,
        reason: first.reason,
        meta: { z: 1, a: { b: 2, a: 1 }, '10': 'ten', '2': 'two' },
        postedAt: first.postedAt,
        entries: first.entries,
      },
      v1Hash,
    );
    const b = hashTx(
      {
        id: first.id,
        idempotencyKey: origKey,
        module: first.module,
        reason: first.reason,
        meta: { '2': 'two', a: { a: 1, b: 2 }, z: 1, '10': 'ten' },
        postedAt: first.postedAt,
        entries: first.entries,
      },
      v1Hash,
    );
    expect(a).toMatch(/^v2:[0-9a-f]{64}$/);
    expect(a).toBe(b);
  });
});

describe('recipes — the money paths', () => {
  it('futures realize loss: margin + insurance sink without inventing funds', async () => {
    await fund(USER_A, 'USDT', '100');
    await ledger.post(recipes.futuresMarginLock({ positionId: 'pos-loss', userId: USER_A, assetId: 'USDT', amount: amt('100') }));
    await fund(USER_B, 'USDT', '50');
    await ledger.post(
      recipes.feeCharge({
        chargeId: 'ins-seed',
        userId: USER_B,
        module: 'trade',
        mode: 'asset',
        assetId: 'USDT',
        amount: amt('50'),
      }),
    );
    await ledger.post(
      recipes.futuresRealizeLoss({
        positionId: 'pos-loss',
        userId: USER_A,
        assetId: 'USDT',
        fromMargin: amt('100'),
        fromInsurance: amt('0'),
        lossId: 'loss-1',
      }),
    );
    expect(formatAmount((await ledger.balance(positionCollateralAccount(USER_A, 'USDT', 'pos-loss'))).amount)).toBe('0');
    expect(formatAmount((await ledger.balance(houseFees('trade', 'USDT'))).amount)).toBe('50');
    expect(formatAmount((await ledger.balance(futuresLossSink('USDT'))).amount)).toBe('100');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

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
