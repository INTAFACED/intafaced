import { getAddress, zeroHash, type Address, type Hex } from 'viem';
import { expect, it } from 'vitest';
import { keeperClient, type Keeper } from './look.js';
import { vouching, type Vouch } from './vouch.js';

const [owner, wallet, friend, other] = [1, 2, 3, 4].map((n) => getAddress(`0x${String(n).padStart(40, '0')}`)) as [
  Address,
  Address,
  Address,
  Address,
];

// Catches: a guardian whose wallet is a contract and says no since, still counted among those who signed, so that a request that looks complete fails.
it('asks every guardian’s wallet again before it says who signed', async () => {
  const kept: Vouch[] = [wallet, friend].map((signer) => ({ signer, signature: '0x01' }));
  const asked: { address: Address; hash: Hex }[] = [];
  let takenBack: readonly Address[] = [];
  let clock = 8n;
  const at: Keeper = {
    keeper: owner,
    client: Object.assign(keeperClient('http://127.0.0.1:1'), {
      readContract: ({ functionName }: { functionName: string }) =>
        Promise.resolve(
          functionName === 'accountOf' ? { owner, guardians: [wallet, friend, other], threshold: 2, overrule: 3, claims: 4n } : zeroHash,
        ),
      getBlock: () => Promise.resolve({ timestamp: clock }),
      verifyHash: (one: { address: Address; hash: Hex }) => {
        asked.push(one);
        return Promise.resolve(!takenBack.includes(one.address));
      },
    }),
  };
  const { vouched } = vouching({ add: () => Promise.resolve(true), of: () => Promise.resolve(kept), asking: () => Promise.resolve([]) });
  const signed = async () =>
    (await vouched(at, { chainId: 1, account: owner, newOwner: other, overrules: false, deadline: 9 })).signatures.map((one) => one.signer);
  expect(await signed()).toEqual([wallet, friend]);
  takenBack = [wallet];
  expect(await signed()).toEqual([friend]);
  expect(asked.map((one) => one.address)).toEqual([wallet, friend, wallet, friend]);
  expect(asked.every((one) => one.hash === zeroHash)).toBe(true);

  // Catches: signatures that ran out still handed out, so that somebody on their worst day hands in what the contract refuses.
  const request = { chainId: 1, account: owner, newOwner: other, overrules: false, deadline: 9 };
  expect((await vouched(at, request)).claim).toBe('4');
  clock = 9n;
  expect(await vouched(at, request)).toEqual({ claim: null, threshold: 2, signatures: [] });
});
