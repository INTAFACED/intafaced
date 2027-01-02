import { expect, it, vi, afterEach } from 'vitest';
import type { ToSign } from '@intafaced/get-paid-contract';
import { wrongToGiveBack } from './may-sign';

afterEach(() => vi.unstubAllEnvs());
const [US, THEM] = [`0x${'1'.repeat(40)}`, `0x${'2'.repeat(40)}`];
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const MOVES = [
  ['from', 'address'],
  ['to', 'address'],
  ['value', 'uint256'],
  ['validAfter', 'uint256'],
  ['validBefore', 'uint256'],
  ['nonce', 'bytes32'],
].map(([name = '', type = '']) => ({ name, type }));
async function asks(chainId: number, token: string): Promise<ToSign[]> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('get-paid:number:p1'));
  const nonce = `0x${Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')}`;
  const message = {
    from: US,
    to: THEM,
    value: '10000000',
    validAfter: '0',
    validBefore: String(Math.floor(Date.now() / 1000) + 600),
    nonce,
  };
  const domain = { name: 'USD Coin', version: '2', chainId, verifyingContract: token };
  return [
    { id: 'p1', typedData: { domain, types: { TransferWithAuthorization: MOVES }, primaryType: 'TransferWithAuthorization', message } },
  ] as ToSign[];
}
const says = async (money: string, chainId: number, token: string) => {
  vi.stubEnv('VITE_MONEY', money);
  return wrongToGiveBack(await asks(chainId, token), { wallet: THEM }, { wallet: US, amount: '10', network: { chainId, token } });
};

// Catches: a test build, or another contract or network, that gets somebody to sign for real money.
it('lets a wallet sign for real dollars only in a build for real money, and for USDC on Base alone', async () => {
  expect(await says('real', 8_453, USDC)).toBeNull();
  const no = 'The signature request isn’t a dollar payment. Nothing was signed.';
  for (const money of ['', 'test', 'REAL']) expect([money, await says(money, 8_453, USDC)]).toEqual([money, no]);
  for (const [chainId, token] of [
    [8_453, `0x${'d'.repeat(40)}`],
    [1, USDC],
    [42_161, USDC],
  ] as const)
    expect([chainId, token, await says('real', chainId, token)]).toEqual([chainId, token, no]);
});
