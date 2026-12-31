import type { LeavesDoor } from '@intafaced/money-contract';
import { encodeFunctionData, erc20Abi, parseAbi, type Address, type Hex } from 'viem';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Act, Transaction } from './while-paused.js';
import { leavesFromSetting, testSpending, whatLeaves } from './what-leaves.js';

const ME = '44444444-4444-4444-8444-444444444444';
const [DOLLARS, OTHER_COIN, SHOP, TRADING, MINE] = ['d011', '0c01', '77', 'de905170', '44'].map(
  (end) => `0x${end.padStart(40, '0')}` as const,
) as [Address, Address, Address, Address, Address];
const ask = vi.fn<LeavesDoor['ask']>();
const dollars = { chainId: 84_532, token: DOLLARS };
const ELSEWHERE = { chainId: 421_614, token: OTHER_COIN, to: `0x${'08'.repeat(20)}` } as const;
const own = { trading: [{ ...dollars, to: TRADING }, ELSEWHERE], spending: testSpending };
const pays = (act: Act) => whatLeaves({ door: { ask }, dollars, own })(ME, act);
const goes = (more: Partial<Transaction>): Act => ({
  is: 'transaction',
  chainId: 84_532,
  from: MINE,
  to: DOLLARS,
  value: '0x0',
  data: '0x',
  nonce: 7,
  ...more,
});
const transfer = (to: string, units: bigint): Hex =>
  encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to as Address, units] });
beforeEach(() => void ask.mockReset().mockResolvedValue({ no: null, left: null, again: null }));

// Catches: a payment to an address that no limit counts and no stop holds, because of how it is written.
it.each<[string, Act, string | null]>([
  ['dollars', goes({ data: transfer(SHOP, 60_500_000n) }), '60.5'],
  [
    'dollars by a contract’s own name in capitals',
    goes({ to: DOLLARS.toUpperCase().replace('0X', '0x'), data: transfer(SHOP, 1n) }),
    '0.000001',
  ],
  [
    'dollars fetched from themselves',
    goes({ data: encodeFunctionData({ abi: erc20Abi, functionName: 'transferFrom', args: [MINE, SHOP, 5_000_000n] }) }),
    '5',
  ],
  ['dollars with everything in capitals', goes({ data: `0x${transfer(SHOP, 2_000_000n).slice(2).toUpperCase()}` }), '2'],
  ['another coin', goes({ to: OTHER_COIN, data: transfer(SHOP, 5n) }), null],
  ['the same address on another network', goes({ chainId: 421_614, data: transfer(SHOP, 5n) }), null],
  ['the network’s own coin', goes({ to: SHOP, value: '0x1' }), null],
  ['the network’s own coin with something beside it', goes({ to: SHOP, value: '0x1', data: '0x1234' }), null],
])('asks before it signs %s', async (_, act, amount) => {
  expect(await pays(act)).toBeNull();
  expect(ask).toHaveBeenLastCalledWith({ userId: ME, send: { wallet: MINE, nonce: 7, to: SHOP, amount } });
  ask.mockResolvedValueOnce({ no: 'off', left: null, again: null });
  expect(await pays(act)).toBe('off');
  ask.mockResolvedValueOnce({ no: 'over_day', left: '1', again: null });
  expect(await pays(act)).toBe('over day');
  ask.mockRejectedValueOnce(new Error('no answer'));
  expect(await pays(act)).toBe('limit unanswered');
});

it('asks before it signs something that lets others fetch dollars, and counts nothing for it: whoever takes that in counts it', async () => {
  const typed = (primaryType: string): Act => ({ is: 'typed', primaryType, types: {} });
  for (const type of ['TransferWithAuthorization', 'ReceiveWithAuthorization']) {
    ask.mockResolvedValueOnce({ no: 'off', left: null, again: null });
    expect(await pays(typed(type))).toBe('off');
    expect(ask).toHaveBeenLastCalledWith({ userId: ME, send: null });
  }
  ask.mockClear();
  for (const type of ['Order', 'Agent', 'Permit']) expect(await pays(typed(type))).toBeNull();
  expect(ask).not.toHaveBeenCalled();
});

// Catches: somebody who can't put money behind a trade that is about to be closed, because of a limit on what they pay or because it doesn't answer.
it('asks nobody about money that stays their own, nor about what pays nobody', async () => {
  ask.mockRejectedValue(new Error('no answer'));
  const swap = encodeFunctionData({ abi: parseAbi(['function swap(uint256)']), args: [1n] });
  for (const act of [
    goes({ data: transfer(TRADING, 5_000_000_000n) }),
    goes({ data: `${transfer(TRADING, 5_000_000_000n)}00000001` }),
    goes({ chainId: 421_614, to: OTHER_COIN, data: transfer(ELSEWHERE.to, 5_000_000_000n) }),
    goes({ data: transfer(testSpending(ME), 5_000_000_000n) }),
    goes({ data: transfer(SHOP, 0n) }),
    goes({ to: SHOP, data: swap }),
    goes({ data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [SHOP, 1n] }) }),
    { is: 'message' },
    { is: 'key' },
  ] as const)
    expect(await pays(act)).toBeNull();
  // Somebody else's Spending is somebody else.
  expect(await pays(goes({ data: transfer(testSpending(ME.replace(/4/g, '5')), 5n) }))).toBe('limit unanswered');
  // Trading takes in this coin on this network, and what else goes to that address is gone.
  for (const lost of [
    goes({ to: OTHER_COIN, data: transfer(TRADING, 5n) }),
    goes({ chainId: 421_614, to: OTHER_COIN, data: transfer(TRADING, 5n) }),
    goes({ data: transfer(ELSEWHERE.to, 5n) }),
    goes({ chainId: 421_614, to: OTHER_COIN, data: transfer(testSpending(ME), 5n) }),
  ])
    expect(await pays(lost)).toBe('limit unanswered');
});

it('makes the address of somebody’s Spending as the bank’s own test does', () => {
  // `the_address_of_ada` in crates/svc-bank/src/partner/pay_in.rs says the same.
  expect(testSpending('ada')).toBe('0x2abb9087d2ba51977377aeddf8bdfa0755fdf9ab');
});

it('starts with all of its settings or with none', async () => {
  const [url, secret] = ['http://127.0.0.1:4062', 's'.repeat(32)];
  const said = JSON.stringify({ chainId: 84_532, token: DOLLARS, trading: [{ ...dollars, to: TRADING }], spending: 'TEST' });
  const none = leavesFromSetting({ url: undefined, secret, dollars: said });
  expect(await whatLeaves(none)(ME, goes({ to: SHOP, value: '0x1' }))).toBeNull();
  expect(leavesFromSetting({ url, secret, dollars: said })).toMatchObject({ dollars });
  for (const missing of [
    { secret: undefined, dollars: said },
    { secret, dollars: undefined },
  ])
    expect(() => leavesFromSetting({ url, ...missing })).toThrow('protocol.money_unset');
  for (const wrong of ['', '{}', said.replace('TEST', 'live'), said.replace(TRADING, 'somewhere')])
    expect(() => leavesFromSetting({ url, secret, dollars: wrong })).toThrow('protocol.dollars_invalid');
});
