// The signer recovery threads: the same viem recovery as the door's own thread, off its event loop, so a worker can
// only ever answer what this thread would have.
import { afterAll, describe, expect, it } from 'vitest';
import { hashTypedData, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { recoverInThread, signerRecoveryThreads } from './signer-recovery.js';

const account = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
const typed = {
  domain: { name: 'TEST venue', version: '1', chainId: 84532 },
  types: { Action: [{ name: 'nonce', type: 'uint256' }] },
  primaryType: 'Action',
  message: { nonce: 7n },
} as const;

describe('signerRecoveryThreads', () => {
  const threads = signerRecoveryThreads(2);
  afterAll(() => threads.close());

  it('recovers the signer a signature was made by, as this thread does, for many at once', async () => {
    const signed = await Promise.all(
      Array.from({ length: 12 }, async (_, n) => {
        const t = { ...typed, message: { nonce: BigInt(n) } };
        return { hash: hashTypedData(t), signature: await account.signTypedData(t) };
      }),
    );
    const viaThreads = await Promise.all(signed.map((s) => threads.recover(s.hash, s.signature)));
    const here = await Promise.all(signed.map((s) => recoverInThread(s.hash, s.signature)));
    expect(viaThreads).toEqual(here);
    expect(new Set(viaThreads)).toEqual(new Set([account.address.toLowerCase()]));
  });

  it('answers a signature over another payload with the other address this thread recovers, never the signer', async () => {
    const signature = await account.signTypedData(typed);
    const other = hashTypedData({ ...typed, message: { nonce: 8n } });
    const recovered = await threads.recover(other, signature);
    expect(recovered).toBe(await recoverInThread(other, signature));
    expect(recovered).not.toBe(account.address.toLowerCase());
  });

  it('refuses bytes that recover to no one, as this thread does', async () => {
    const hash = hashTypedData(typed);
    const bad: Hex = `0x${'00'.repeat(65)}`;
    await expect(recoverInThread(hash, bad)).rejects.toThrow();
    await expect(threads.recover(hash, bad)).rejects.toThrow();
  });

  it('recovers on this thread what its worker had not answered when the worker went, and starts a worker again after', async () => {
    const one = signerRecoveryThreads(1);
    const signature = await account.signTypedData(typed);
    const hash = hashTypedData(typed);
    const inFlight = Array.from({ length: 5 }, () => one.recover(hash, signature));
    await one.close();
    expect(await Promise.all(inFlight)).toEqual(Array.from({ length: 5 }, () => account.address.toLowerCase()));
    expect(await one.recover(hash, signature)).toBe(account.address.toLowerCase());
    await one.close();
  });
});
