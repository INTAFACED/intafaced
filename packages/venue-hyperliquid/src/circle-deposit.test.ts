import { describe, expect, it } from 'vitest';
import { decodeFunctionData, keccak256, parseAbi, recoverTypedDataAddress, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import { arrivesOf, circleDepositCall, CircleDepositRefusedError, circlePermission, type CircleDepositAsk } from './circle-deposit.js';
import { circleRoutes, feeOf } from './circle-fee.js';
import { HL_TESTNET } from './network.js';

const NOW = 1_798_800_000;
const who = privateKeyToAccount(keccak256(toHex('intafaced TEST circle deposit')));
/** As Circle's own service answered for both networks on 1 January 2027. */
const FEES = JSON.stringify([
  { finalityThreshold: 1000, minimumFee: 0, forwardFee: { low: 200000, med: 200000, high: 200000 } },
  { finalityThreshold: 2000, minimumFee: 0, forwardFee: { low: 200000, med: 200000, high: 200000 } },
]);
const routeOf = async (text = FEES, ok = true) =>
  await circleRoutes(HL_TESTNET, { fetch: async () => ({ ok, status: ok ? 200 : 503, text: async () => text }), warn: () => undefined })();
const ask = async (extra: Partial<CircleDepositAsk> = {}): Promise<CircleDepositAsk> => {
  const route = await routeOf();
  if (!route) throw new Error('no route');
  return { route, owner: who.address, units: 10_000_000n, key: 'deposit:test:1', validBeforeSec: NOW + 3600, ...extra };
};
const reasonOf = (work: () => unknown): string => {
  try {
    work();
  } catch (error) {
    if (error instanceof CircleDepositRefusedError) return error.reason;
    throw error;
  }
  return 'let through';
};
const ABI = parseAbi([
  'struct P { uint256 amount; uint256 authValidAfter; uint256 authValidBefore; bytes32 authNonce; uint8 v; bytes32 r; bytes32 s; }',
  'struct B { uint256 amount; uint32 destinationDomain; bytes32 mintRecipient; bytes32 destinationCaller; uint256 maxFee; uint32 minFinalityThreshold; bytes hookData; }',
  'function batchDepositForBurnWithAuth(P, B)',
]);

describe('a deposit over Circle', () => {
  it('takes exactly the amount, once, and pays it into the account of the wallet that signed', async () => {
    const it_ = await ask();
    const permission = circlePermission(it_, NOW);
    const signature = await who.signTypedData(permission);
    expect(permission.domain).toEqual({ name: 'USD Coin', version: '2', chainId: 421_614, verifyingContract: it_.route.token });
    const call = circleDepositCall(it_, signature, NOW);
    expect(call).toMatchObject({ to: '0x8e4e3d0e95c1bec4f3ec7f69aa48473e0ab6eb8d', value: '0' });
    const [took, burn] = decodeFunctionData({ abi: ABI, data: call.data }).args;
    const forwarder = `0x${'0'.repeat(24)}02e39ecb8368b41bf68ff99ff351ac9864e5e2a2`;
    expect(burn).toEqual({
      amount: 10_000_000n,
      destinationDomain: 19,
      mintRecipient: forwarder,
      destinationCaller: forwarder,
      maxFee: 200_000n,
      minFinalityThreshold: 1000,
      hookData: `0x${Buffer.from('cctp-forward').toString('hex')}${'0'.repeat(24)}0000000000000018${who.address.slice(2).toLowerCase()}00000000`,
    });
    expect(took).toMatchObject({
      amount: 10_000_000n,
      authValidAfter: 0n,
      authValidBefore: BigInt(NOW + 3600),
      authNonce: permission.message.nonce,
    });
    const v = took.v === 27 ? '1b' : '1c';
    expect(await recoverTypedDataAddress({ ...permission, signature: `${took.r}${took.s.slice(2)}${v}` as `0x${string}` })).toBe(
      who.address,
    );
  });

  it('is the same permission on every try, and another one for another deposit, wallet or nothing else', async () => {
    const nonce = async (extra?: Partial<CircleDepositAsk>) => circlePermission(await ask(extra), NOW).message.nonce;
    expect(await nonce()).toBe(await nonce({ owner: who.address.toLowerCase() }));
    expect(await nonce({ key: 'deposit:test:2' })).not.toBe(await nonce());
    expect(await nonce({ owner: `0x${'1'.repeat(40)}` })).not.toBe(await nonce());
  });

  it('refuses what would not arrive, or could not be taken out again, before anything is signed', async () => {
    const small = await ask({ units: 1_199_999n });
    expect(small.route.minimum).toMatch(/^1\.20*$/);
    expect(reasonOf(() => circlePermission(small, NOW))).toBe('too_small');
    const unguarded = await ask({ units: 200_000n });
    expect(reasonOf(() => circlePermission({ ...unguarded, route: { ...unguarded.route, minimum: null } }, NOW))).toBe('too_small');
    const late = await ask({ validBeforeSec: NOW });
    expect(reasonOf(() => circlePermission(late, NOW))).toBe('over');
    const nobody = await ask({ owner: '0x12' });
    expect(reasonOf(() => circlePermission(nobody, NOW))).toBe('bad_address');
    const fine = await ask();
    expect(reasonOf(() => circleDepositCall(fine, '0x', NOW))).toBe('bad_signature');
    circlePermission(await ask({ units: 1_200_000n }), NOW);
  });

  it('says what arrives to the cent', async () => {
    const { route } = await ask();
    expect(arrivesOf(route, a('10'))).toBe(a('9.8'));
    expect(arrivesOf(route, a('0.2'))).toBeNull();
  });

  it('is not offered while nobody can say what it costs', async () => {
    expect(await routeOf('[]')).toBeNull();
    expect(await routeOf(FEES, false)).toBeNull();
    expect(await routeOf(FEES.replaceAll('"minimumFee":0', '"minimumFee":1'))).toBeNull();
    expect(feeOf(FEES.replaceAll('200000', '350000'))).toBe(a('0.35'));
  });
});
