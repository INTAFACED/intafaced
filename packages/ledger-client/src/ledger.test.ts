import { describe, expect, it, beforeEach } from 'vitest';
import { MemoryLedger, hashTx } from './memory-ledger.js';
import { runLedgerConformance } from './testing/conformance.js';

/**
 * The reference implementation runs the shared conformance suite — the same one
 * svc-ledger's Postgres engine runs. Everything below this line is additional
 * coverage specific to the in-memory implementation.
 */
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
import { parseAmount as amt } from './money.js';
import { recipes } from './recipes/index.js';

/**
 * THE LEDGER INVARIANT SUITE (§4.4 exit criteria).
 *
 * Every implementation of LedgerClient must pass this file unmodified. When
 * svc-ledger lands on Postgres, this suite is pointed at it too.
 */

const USER_A = '11111111-1111-4111-8111-111111111111';

let ledger: MemoryLedger;

beforeEach(() => {
  ledger = new MemoryLedger();
});

async function fund(userId: string, assetId: string, amount: string): Promise<void> {
  await ledger.post(recipes.deposit({ userId, assetId, amount: amt(amount), rail: 'test', railRef: `${userId}:${assetId}:${amount}` }));
}

describe('INVARIANT 5 — hash chain', () => {
  it('stamps new transactions with a v2 digest that binds idempotencyKey and canonical meta while preserving historical v1 journals', async () => {
    await fund(USER_A, 'USDT', '100');
    const first = ledger.journal()[0]!;
    expect(first.hash).toMatch(/^v2:[0-9a-f]{64}$/);
    expect(ledger.verifyChain()).toEqual({ ok: true });

    // Tampering with idempotencyKey breaks the v2 digest even when every movement field is untouched.
    const origKey = first.idempotencyKey;
    Object.assign(first, { idempotencyKey: `${origKey}:tampered` });
    expect(ledger.verifyChain()).toEqual({ ok: false, brokenAt: first.id });
    Object.assign(first, { idempotencyKey: origKey });
    expect(ledger.verifyChain()).toEqual({ ok: true });

    // Tampering with metadata breaks the v2 digest even when every movement field and key are untouched.
    const origMeta = first.meta;
    Object.assign(first, { meta: { ...origMeta, rail: 'tampered' } });
    expect(ledger.verifyChain()).toEqual({ ok: false, brokenAt: first.id });
    Object.assign(first, { meta: origMeta });
    expect(ledger.verifyChain()).toEqual({ ok: true });

    // Unknown digest version prefix is refused.
    const origHash = first.hash;
    Object.assign(first, { hash: `v3:${origHash.slice(3)}` });
    expect(ledger.verifyChain()).toEqual({ ok: false, brokenAt: first.id });

    // Historical v1 journal row (bare 64-hex digest covering only movement fields) still verifies,
    // and a new v2 row chains cleanly on top of it.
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

    // Re-keying meta insertion order yields the identical v2 digest (canonical JSON).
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
