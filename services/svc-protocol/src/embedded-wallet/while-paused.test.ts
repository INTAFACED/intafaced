import { FreezeUnanswered, type Pause } from '@intafaced/feature-kit';
import { encodeFunctionData, maxUint256, parseAbi, type Hex } from 'viem';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { whilePaused, type Act, type Transaction } from './while-paused.js';

const [ME, KEEPER, COIN, SHOP, MINE] = [
  '44444444-4444-4444-8444-444444444444',
  '0x00000000000000000000000000000000000A11cE',
  '0x0000000000000000000000000000000000005dc0',
  '0x0000000000000000000000000000000000000077',
  '0x0000000000000000000000000000000000000044',
] as const;
const [BEGAN, BEFORE, SINCE] = ['12:00', '11:59', '12:01'].map((at) => new Date(`2026-12-31T${at}:00Z`)) as [Date, Date, Date];

let pause: Pause | 'nobody can say';
const keptBack = vi.fn(async (): Promise<'frozen' | null> => null);
const also = vi.fn(async (): Promise<boolean> => false);
const deps = {
  pauses: {
    paused: async () => {
      if (pause === 'nobody can say') throw new FreezeUnanswered('no answer');
      return pause;
    },
  },
  keeperOn: (chainId: number) => (chainId === 84_532 ? KEEPER : undefined),
  keptBack,
};
const asks = (act: Act, ticketAt: Date | null = SINCE) => whilePaused({ ...deps, alsoWhilePaused: also })(ME, act, ticketAt);
beforeEach(() => {
  pause = { now: false, changedAt: null };
  keptBack.mockReset().mockResolvedValue(null);
  also.mockReset().mockResolvedValue(false);
});

const abi = parseAbi([
  'function transfer(address, uint256)',
  'function approve(address, uint256)',
  'function executeOwnHooks((address target, uint256 value, bytes callData, bool allowFailure, bool isDelegateCall)[], bytes32, uint256)',
]);
const goes = (more: Partial<Transaction>): Act => ({
  is: 'transaction',
  chainId: 84_532,
  from: MINE,
  to: COIN,
  value: '0x0',
  data: '0x',
  ...more,
});
const field = (all: string) => all.split(',').map((one) => ({ type: one.split(' ')[0]!, name: one.split(' ')[1]! }));
const typed = (primaryType: string, fields: string): Act => ({ is: 'typed', primaryType, types: { [primaryType]: field(fields) } });
const approve = (units: bigint): Hex => encodeFunctionData({ abi, functionName: 'approve', args: [SHOP, units] });

/** One for every road on which money, or a right to it, leaves a wallet in the app. */
const GIVES: Readonly<Record<string, Act>> = {
  'the network’s own coin to an address': goes({ to: SHOP, value: '0x1' }),
  'a dollar to a person, an address, Spending or trading': goes({
    data: encodeFunctionData({ abi, functionName: 'transfer', args: [SHOP, 1n] }),
  }),
  'a right to fetch a coin': goes({ data: approve(1n) }),
  'a right to fetch all of a coin': goes({ data: approve(maxUint256) }),
  'an order, a repeat or a stop through the account for orders': goes({
    to: SHOP,
    data: encodeFunctionData({ abi, functionName: 'executeOwnHooks', args: [[], `0x${'1'.repeat(64)}`, 1n] }),
  }),
  'a payment to a person': typed(
    'TransferWithAuthorization',
    'address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce',
  ),
  'money into a link': typed(
    'ReceiveWithAuthorization',
    'address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce',
  ),
  'an order': typed('Order', 'address sellToken,address buyToken,address receiver'),
  'a right by signature': typed('Permit', 'address owner,address spender,uint256 value,uint256 nonce,uint256 deadline'),
  'a savings plan': typed('SavingsPlan', 'address person,address runner'),
  'a key that trades for them': typed('HyperliquidTransaction:ApproveAgent', 'string hyperliquidChain,address agentAddress'),
  'somebody else’s way back in': typed('Recover', 'address account,address newOwner'),
  'their word for who owns another account': typed('StandWithOwner', 'address account,uint256 claim,uint256 deadline'),
  'any sentence': { is: 'message' },
  'its key': { is: 'key' },
};
/** These only take back. */
const BACK: Readonly<Record<string, Act>> = {
  'a right to fetch a coin ends': goes({ data: approve(0n) }),
  'a signed payment': typed('CancelAuthorization', 'address authorizer,bytes32 nonce'),
  'the money in a link': typed('TakeBack', 'bytes32 link'),
  'a savings plan': typed('StopSavings', 'address person,uint256 number'),
  'an order that waits': typed('OrderCancellations', 'bytes[] orderUids'),
};

// Catches: money that leaves a wallet we made although its person has frozen everything, on any road.
describe.each(Object.entries(GIVES))('%s', (_, act) => {
  it('is signed while the account is open, and stays while it is paused or nobody can say', async () => {
    expect(await asks(act)).toBeNull();
    pause = { now: true, changedAt: BEGAN };
    expect(await asks(act)).toBe('frozen');
    expect(await asks(act, null)).toBe('frozen');
    pause = 'nobody can say';
    expect(await asks(act)).toBe('unanswered');
    pause = { now: false, changedAt: BEGAN };
    expect(await asks(act)).toBeNull();
  });
  // Catches: whoever got in before the freeze and goes on with what they kept once it is over.
  it('isn’t signed for a ticket from before the pause, nor from during it once it is over', async () => {
    pause = { now: true, changedAt: BEGAN };
    expect(await asks(act, BEFORE)).toBe('old ticket');
    pause = { now: false, changedAt: BEGAN };
    expect(await asks(act, BEFORE)).toBe('old ticket');
    expect(await asks(act, BEGAN)).toBe('old ticket');
    // A passkey is there each time anew.
    expect(await asks(act, null)).toBeNull();
  });
});

describe.each(Object.entries(BACK))('taken back: %s', (_, act) => {
  it('goes at any time, and only for whoever is signed in now', async () => {
    for (const now of [{ now: true, changedAt: BEGAN }, 'nobody can say', { now: false, changedAt: null }] as const) {
      pause = now;
      expect(await asks(act)).toBeNull();
    }
    pause = { now: true, changedAt: BEGAN };
    expect(await asks(act, BEFORE)).toBe('old ticket');
  });
});

// Catches: something that gives money away under the name of something that takes it back.
it.each<[string, Act]>([
  ['with coins beside it', goes({ data: approve(0n), value: '0x1' })],
  ['for a little', goes({ data: approve(1n) })],
  ['with more behind it', goes({ data: `${approve(0n)}00` })],
  ['with something in the address', goes({ data: `0x095ea7b3${'1'.repeat(64)}${'0'.repeat(64)}` })],
  ['of another kind', goes({ data: `0xa9059cbb${approve(0n).slice(10)}` })],
  ['with other fields', typed('TakeBack', 'address to,uint256 value')],
  ['with one field more', typed('CancelAuthorization', 'address authorizer,bytes32 nonce,address to')],
  ['without its fields', { is: 'typed', primaryType: 'TakeBack', types: {} }],
  ['with fields that aren’t any', { is: 'typed', primaryType: 'TakeBack', types: { TakeBack: [null] } }],
  ['by the name of something every object has', { is: 'typed', primaryType: 'constructor', types: { constructor: [] } }],
])('something that looks like taking back, %s, stays', async (_, act) => {
  pause = { now: true, changedAt: BEGAN };
  expect(await asks(act)).toBe('frozen');
});

describe('protected money', () => {
  const stop = goes({ to: KEEPER.toLowerCase(), data: '0x1234' });
  it('goes by its own rule, also when nobody can say whether the account is paused', async () => {
    for (const now of [{ now: true, changedAt: BEGAN }, 'nobody can say'] as const) {
      pause = now;
      keptBack.mockResolvedValueOnce(null);
      expect(await asks(stop)).toBeNull();
      keptBack.mockResolvedValueOnce('frozen');
      expect(await asks(stop)).toBe('frozen');
    }
    expect(keptBack).toHaveBeenLastCalledWith(ME, stop);
  });
  it('never lets coins along, nor the same address on another network', async () => {
    pause = { now: true, changedAt: BEGAN };
    expect(await asks(goes({ to: KEEPER, data: '0x1234', value: '0x1' }))).toBe('frozen');
    expect(await asks(goes({ to: KEEPER, data: '0x1234', chainId: 1 }))).toBe('frozen');
    expect(keptBack).not.toHaveBeenCalled();
  });
});

it('asks about a plain transfer of the network’s coin alone whether it goes all the same', async () => {
  pause = { now: true, changedAt: BEGAN };
  also.mockResolvedValue(true);
  const gift = goes({ to: SHOP, value: '0x5' });
  expect(await asks(gift)).toBeNull();
  expect(also).toHaveBeenLastCalledWith(ME, gift);
  expect(await asks(goes({ data: approve(1n) }))).toBe('frozen');
  expect(await asks({ is: 'message' })).toBe('frozen');
  pause = 'nobody can say';
  expect(await asks(gift)).toBe('unanswered');
  expect(also).toHaveBeenCalledTimes(1);
  // Nobody has said that any may.
  pause = { now: true, changedAt: BEGAN };
  expect(await whilePaused(deps)(ME, gift, SINCE)).toBe('frozen');
});
