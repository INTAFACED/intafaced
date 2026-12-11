import { describe, expect, it } from 'vitest';
import { getAddress, type Address } from 'viem';
import { embeddedWalletKey } from '@intafaced/contracts/protocol-embedded-wallet';
import { EmbeddedWalletRefusedError, MemoryEmbeddedWalletStore, type EmbeddedWalletRow } from './embedded.js';
import {
  MemoryPaidSignatureStore,
  monthOf,
  spendPaidSignature,
  type PaidSignatureDeps,
  type PaidSignaturesLine,
} from './paid-signatures.js';

/**
 * One person's monthly share of paid signatures is capped below the shared ceiling, so one person can never
 * spend the rest of the month's budget for everyone else.
 */
const ALICE = '44444444-4444-4444-8444-444444444444';
const BOB = '55555555-5555-4555-8555-555555555555';
const ALICE_ADDRESS = getAddress('0x4444444444444444444444444444444444444444');
const BOB_ADDRESS = getAddress('0x5555555555555555555555555555555555555555');
const NOV = new Date('2026-11-29T12:00:00.000Z');
const DEC_1 = new Date('2026-12-01T00:00:00.000Z');

const ownerWallet = (userId: string, address: Address): EmbeddedWalletRow => ({
  userId,
  idempotencyKey: embeddedWalletKey(userId),
  provider: 'turnkey',
  providerWalletId: `w-${userId}`,
  address,
  test: false,
  createdAt: NOV,
});

async function setup(ceiling: number) {
  const store = new MemoryEmbeddedWalletStore();
  await store.insert(ownerWallet(ALICE, ALICE_ADDRESS));
  await store.insert(ownerWallet(BOB, BOB_ADDRESS));
  const paid = new MemoryPaidSignatureStore();
  const lines: PaidSignaturesLine[] = [];
  const deps: PaidSignatureDeps = { store, paid, ceiling: () => ceiling, log: (l) => lines.push(l) };
  return { deps, paid, lines };
}

describe('per-person monthly share of paid signatures (#12384)', () => {
  it('one person is capped strictly below the shared 400 ceiling and cannot spend the rest for another person', async () => {
    const { deps, paid, lines } = await setup(400);
    let aliceSpent = 0;
    let refusal: EmbeddedWalletRefusedError | null = null;
    for (let n = 1; n <= 400; n++) {
      try {
        const res = await spendPaidSignature(deps, { userId: ALICE, address: ALICE_ADDRESS, key: `order:${n}`, now: NOV });
        if (res.counted) aliceSpent += 1;
      } catch (err) {
        if (err instanceof EmbeddedWalletRefusedError) {
          refusal = err;
          break;
        }
        throw err;
      }
    }
    expect(refusal).not.toBeNull();
    expect(refusal?.code).toBe('wallet.paid_signatures_spent');
    expect(aliceSpent).toBeGreaterThan(0);
    expect(aliceSpent).toBeLessThan(400);
    expect(await paid.count(monthOf(NOV))).toBe(aliceSpent);
    expect(lines.at(-1)).toMatchObject({ msg: 'protocol.paid_signatures', month: '2026-11', count: aliceSpent, ceiling: 400 });

    // An already-counted action key for Alice still replays idempotently after she reaches her own monthly cap.
    expect(await spendPaidSignature(deps, { userId: ALICE, address: ALICE_ADDRESS, key: 'order:1', now: NOV })).toEqual({
      counted: false,
    });

    // Bob is unaffected and can still spend from the remaining shared ceiling.
    expect(await spendPaidSignature(deps, { userId: BOB, address: BOB_ADDRESS, key: 'order:1', now: NOV })).toEqual({
      counted: true,
    });
    expect(await paid.count(monthOf(NOV))).toBe(aliceSpent + 1);

    // On the 1st of the next month (UTC), Alice can sign again.
    expect(await spendPaidSignature(deps, { userId: ALICE, address: ALICE_ADDRESS, key: 'order:next', now: DEC_1 })).toEqual({
      counted: true,
    });
  });

  it('caps one person strictly below small shared ceilings too (2 and 10)', async () => {
    for (const ceiling of [2, 10]) {
      const { deps, paid } = await setup(ceiling);
      let aliceSpent = 0;
      let refused = false;
      for (let n = 1; n <= ceiling; n++) {
        try {
          await spendPaidSignature(deps, { userId: ALICE, address: ALICE_ADDRESS, key: `k:${n}`, now: NOV });
          aliceSpent += 1;
        } catch (err) {
          if (err instanceof EmbeddedWalletRefusedError && err.code === 'wallet.paid_signatures_spent') {
            refused = true;
            break;
          }
          throw err;
        }
      }
      expect(refused, `ceiling ${ceiling}`).toBe(true);
      expect(aliceSpent, `ceiling ${ceiling}`).toBeGreaterThan(0);
      expect(aliceSpent, `ceiling ${ceiling}`).toBeLessThan(ceiling);
      expect(await spendPaidSignature(deps, { userId: BOB, address: BOB_ADDRESS, key: 'k:1', now: NOV })).toEqual({ counted: true });
      expect(await paid.count(monthOf(NOV))).toBe(aliceSpent + 1);
    }
  });
});
