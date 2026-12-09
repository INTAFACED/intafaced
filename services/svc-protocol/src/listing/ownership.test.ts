import { describe, expect, it } from 'vitest';
import { privateKeyToAccount } from 'viem/accounts';
import type { Address, Hex } from 'viem';
import {
  issueChallenge,
  LISTING_NONCE_UNKNOWN,
  LISTING_NOT_OWNER,
  PRUNE_GRACE_MS,
  verifyOwnership,
  type ListingChallenge,
  type ListingStore,
  type OwnershipChain,
  type OwnershipProof,
} from './ownership.js';

// TEST keys: well-known development keys, never funded anywhere real.
const owner = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
const stranger = privateKeyToAccount('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a');
const TOKEN = '0x4200000000000000000000000000000000000006' as Address;
const OWNER_CONTRACT = '0x00000000000000000000000000000000000c0dE1' as Address;
const T0 = new Date('2026-10-29T06:00:00.000Z');

function memoryStore() {
  const challenges = new Map<string, ListingChallenge>();
  const proofs: Omit<OwnershipProof, 'verifiedAt'>[] = [];
  const failed = new Set<string>();
  const store: ListingStore = {
    putChallenge: async (c) => void challenges.set(c.nonce, { ...c, usedAt: null }),
    findChallenge: async (nonce) => challenges.get(nonce) ?? null,
    consume: async (nonce, usedAt, proof) => {
      const c = challenges.get(nonce);
      if (!c || c.usedAt) return false;
      challenges.set(nonce, { ...c, usedAt });
      proofs.push(proof);
      return true;
    },
    spend: async (nonce, usedAt) => {
      const c = challenges.get(nonce);
      if (c && !c.usedAt) {
        challenges.set(nonce, { ...c, usedAt });
        failed.add(nonce);
      }
    },
    pruneExpired: async (before) => {
      for (const [nonce, c] of challenges)
        if (c.expiresAt.getTime() < before.getTime() && (!c.usedAt || failed.has(nonce))) challenges.delete(nonce);
    },
  };
  return { store, proofs, challenges };
}

const asked: Array<[string, bigint]> = [];
/** Two genesis hashes for one chain id: the TEST chain before and after it was started again. */
const GENESIS = `0x${'a'.repeat(64)}` as Hex;
const RESTARTED = `0x${'b'.repeat(64)}` as Hex;
function chainWith(
  read: { owner: Address; blockNumber: bigint } | null,
  contract?: { accepts: Hex },
  chainId = 84532,
  genesisHash: Hex = GENESIS,
): OwnershipChain {
  return {
    chainId,
    identity: async () => ({ chainId, genesisHash }),
    owner: async () => read,
    hasCode: async (account, block) => (asked.push(['hasCode', block]), account.toLowerCase() === OWNER_CONTRACT.toLowerCase()),
    isValidSignature: async (_account, _hash, _signature, block) => (asked.push(['isValidSignature', block]), contract?.accepts ?? null),
  };
}
/** The chain a challenge is issued on: the token names `owner`. */
const OWNED = chainWith({ owner: owner.address, blockNumber: 1n });

describe('contract ownership proof (D-launch-listing-01)', () => {
  it('a challenge issued before the TEST chain was started again reads as unknown; one from before the column still verifies', async () => {
    const { store, proofs, challenges } = memoryStore();
    const before = await issueChallenge(store, OWNED, 300, TOKEN, T0);
    expect(challenges.get(before.nonce)?.genesisHash).toBe(GENESIS);
    const restarted = chainWith({ owner: owner.address, blockNumber: 1n }, undefined, 84532, RESTARTED);
    await expect(
      verifyOwnership(store, restarted, { nonce: before.nonce, signature: await owner.signMessage({ message: before.message }) }, T0),
    ).rejects.toMatchObject({ code: LISTING_NONCE_UNKNOWN });
    expect(proofs).toHaveLength(0);
    // Unspent: the refusal read the challenge as absent and wrote nothing.
    expect(challenges.get(before.nonce)?.usedAt).toBeNull();
    // A challenge stored before the genesis column (null) cannot be placed, so it keeps its old meaning.
    const legacy = await issueChallenge(store, restarted, 300, TOKEN, T0);
    challenges.set(legacy.nonce, { ...challenges.get(legacy.nonce)!, genesisHash: null });
    const proof = await verifyOwnership(
      store,
      restarted,
      { nonce: legacy.nonce, signature: await owner.signMessage({ message: legacy.message }) },
      T0,
    );
    // The proof records the chain its owner was read on.
    expect(proof.genesisHash).toBe(RESTARTED);
    expect(proofs[0]?.genesisHash).toBe(RESTARTED);
  });

  it('a TEST chain started again while the owner is read refuses the challenge, stores no proof and spends nothing', async () => {
    const { store, proofs, challenges } = memoryStore();
    const challenge = await issueChallenge(store, OWNED, 300, TOKEN, T0);
    let reads = 0;
    const restarting: OwnershipChain = {
      ...OWNED,
      // Block 0 before the owner read is the issuing chain's; after it, the chain has been started again.
      identity: async () => ({ chainId: 84532, genesisHash: reads++ === 0 ? GENESIS : RESTARTED }),
    };
    await expect(
      verifyOwnership(
        store,
        restarting,
        { nonce: challenge.nonce, signature: await owner.signMessage({ message: challenge.message }) },
        T0,
      ),
    ).rejects.toMatchObject({ code: LISTING_NONCE_UNKNOWN });
    expect(proofs).toHaveLength(0);
    expect(challenges.get(challenge.nonce)?.usedAt).toBeNull();
  });

  it('prunes challenges expired past the grace that were unused or failed when it issues a new one, and keeps proven ones', async () => {
    const { store, challenges } = memoryStore();
    const unused = await issueChallenge(store, OWNED, 60, TOKEN, T0);
    const used = await issueChallenge(store, OWNED, 60, TOKEN, T0);
    await verifyOwnership(store, OWNED, { nonce: used.nonce, signature: await owner.signMessage({ message: used.message }) }, T0);
    const failedCheck = await issueChallenge(store, OWNED, 60, TOKEN, T0);
    await expect(
      verifyOwnership(
        store,
        OWNED,
        { nonce: failedCheck.nonce, signature: await stranger.signMessage({ message: failedCheck.message }) },
        T0,
      ),
    ).rejects.toMatchObject({ code: LISTING_NOT_OWNER });
    // Expired, but inside the grace a verify's chain reads may still need: nothing goes yet.
    await issueChallenge(store, OWNED, 60, TOKEN, new Date(T0.getTime() + 61_000));
    expect([unused.nonce, used.nonce, failedCheck.nonce].every((nonce) => challenges.has(nonce))).toBe(true);
    const later = await issueChallenge(store, OWNED, 60, TOKEN, new Date(T0.getTime() + 61_000 + PRUNE_GRACE_MS));
    expect(challenges.has(unused.nonce)).toBe(false);
    expect(challenges.has(failedCheck.nonce)).toBe(false);
    expect(challenges.has(used.nonce)).toBe(true);
    expect(challenges.has(later.nonce)).toBe(true);
  });
});
