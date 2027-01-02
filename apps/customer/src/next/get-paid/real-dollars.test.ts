import { expect, it, vi, afterEach } from 'vitest';
import type { ToSign } from '@intafaced/get-paid-contract';
import { wrongWith } from '../live/pay/may-sign';
import { wrongToGiveBack, wrongToSend } from './may-sign';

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

// Catches: the check that all payments share, told by one careless caller that any network or contract is real.
it('nobody opens another network or contract by calling it real, and a test build opens none at all', async () => {
  const until = Math.floor(Date.now() / 1000) + 600;
  const of = { amount: '10', times: 1, from: US ?? '', to: THEM ?? '', when: [{ from: null, until: until * 1000 }] };
  const shared = async (money: string, chainId: number, token: string, real: { chainId: number; token: string } | null) => {
    vi.stubEnv('VITE_MONEY', money);
    const all = await asks(chainId, token);
    all[0]!.typedData.message['validBefore'] = String(until);
    return wrongWith(all, { ...of, chainId, token, real });
  };
  const usdc = { chainId: 8_453, token: USDC };
  expect(await shared('real', 8_453, USDC, usdc)).toBeNull();
  expect(await shared('test', 8_453, USDC, usdc)).not.toBeNull();
  expect(await shared('real', 8_453, USDC, null)).not.toBeNull();
  expect(await shared('real', 1, USDC, usdc)).not.toBeNull();
  expect(await shared('real', 8_453, THEM ?? '', usdc)).not.toBeNull();
});

// Catches: a test build whose wallet sends on the real network what somebody signed elsewhere.
it('lets a wallet send real dollars only in a build for real money', async () => {
  const [one] = await asks(8_453, USDC);
  const word = (x: string) => x.replace('0x', '').padStart(64, '0');
  const until = `0x${(Math.floor(Date.now() / 1000) + 600).toString(16)}`;
  const nonce = one?.typedData.message['nonce'] ?? '';
  const words = [US ?? '', THEM ?? '', `0x${(10_000_000).toString(16)}`, '0x0', until, nonce, '0xe0', '0x41', '0x1', '0x1', '0x1'];
  const sends = (all: readonly string[]) => ({ payment: 'p1', chainId: 8_453, to: USDC, data: `0xcf092995${all.map(word).join('')}` });
  const send = sends(words);
  const read = { wallet: US ?? '', to: THEM ?? '', amount: '10', network: { chainId: 8_453, token: USDC }, lasts: 'minutes' } as const;
  vi.stubEnv('VITE_MONEY', 'real');
  expect(await wrongToSend(send, read)).toBeNull();
  // Not before a certain time, for an hour instead of minutes, and with a signature that isn't the one they gave.
  const inAnHour = `0x${(Math.floor(Date.now() / 1000) + 3_600).toString(16)}`;
  expect(await wrongToSend(sends(words.with(3, '0x1')), read)).not.toBeNull();
  expect(await wrongToSend(sends(words.with(4, inAnHour)), read)).not.toBeNull();
  expect(await wrongToSend(sends(words.with(4, inAnHour)), { ...read, lasts: 'day' })).toBeNull();
  expect(await wrongToSend(send, { ...read, signature: `0x${'22'.repeat(65)}` })).not.toBeNull();
  vi.stubEnv('VITE_MONEY', 'test');
  expect(await wrongToSend(send, read)).not.toBeNull();
});
