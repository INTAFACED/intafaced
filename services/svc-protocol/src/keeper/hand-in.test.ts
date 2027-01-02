import { describe, expect, it } from 'vitest';
import { encodeFunctionData, keccak256, RpcRequestError } from 'viem';
import { loadArtifact } from '../chain/artifacts.js';
import { checkCall, feeAhead, handIn, handInLimit, landed } from './hand-in.js';
import { askOf, keeperClient, standsNeeded, stillAsked, type KeeperEvent } from './look.js';

describe('how much one person may hand in', () => {
  // Catches: one signed-in person using up the node that everybody's accounts are read from.
  it('counts each person alone, over the last hour', () => {
    let now = 0;
    const may = handInLimit(2, () => now);
    expect([may('a', '1'), may('a', '2'), may('a', '3'), may('b', '3')]).toEqual([true, true, false, true]);
    now = 3_600_001;
    expect(may('a', '3')).toBe(true);
  });
  // Catches: one payment that nobody has seen yet using up the hour by being handed in again, so that the stop after it is refused.
  it('counts the same transaction once, however often it comes', () => {
    const may = handInLimit(2, () => 0);
    expect(Array.from({ length: 9 }, () => may('a', '1'))).toEqual(Array(9).fill(true));
    expect([may('a', '2'), may('a', '3'), may('a', '1')]).toEqual([true, false, true]);
  });
});

describe('what a call would do now', () => {
  // Catches: "the network can’t be read" for a second press while the first still waits, or a page that isn't told that something waits at all.
  it('is asked of the newest block alone, and says how many of this key still wait', async () => {
    const client = Object.assign(keeperClient('http://127.0.0.1:1'), {
      call: () => Promise.resolve({}),
      // A node that is asked of no block counts in what waits, and the contract takes the same thing only once.
      estimateGas: ({ blockTag }: { blockTag?: string }) =>
        blockTag === 'latest' ? Promise.resolve(100n) : Promise.reject(new Error('NotAllowed')),
      estimateFeesPerGas: () => Promise.resolve({ maxFeePerGas: 3n, maxPriorityFeePerGas: 1n }),
      getTransactionCount: ({ blockTag }: { blockTag?: string }) => Promise.resolve(blockTag === 'latest' ? 5 : 7),
      getBalance: () => Promise.resolve(9n),
    });
    const who = '0x0000000000000000000000000000000000000001';
    expect(await checkCall({ client, keeper: who }, { from: who, data: '0x' })).toEqual({
      is: 'good',
      nonce: 7,
      ahead: 2,
      gas: '130',
      maxFeePerGas: '3',
      maxPriorityFeePerGas: '1',
      has: '9',
      costs: '390',
    });
    // Catches: a payment that fails because it goes out in the next three hours, where the same one costs more than it did when it was read.
    const pay = encodeFunctionData({ abi: loadArtifact('AccountKeeper').abi, functionName: 'pay', args: [who, who, who, 1n] });
    expect(await checkCall({ client, keeper: who }, { from: who, data: pay })).toMatchObject({ gas: '50130', costs: '150390' });
  });
});

// Catches: a stop that the network turns away, because it wants a tenth more of both fees before one takes the place of another.
it('pays enough for a stop to take the place of what has its number', () => {
  const now = { maxFeePerGas: 100n, maxPriorityFeePerGas: 1n };
  const noted = (fee: bigint, tip: bigint, tooLow = false) => ({
    hash: '0x01' as const,
    nonce: 0,
    call: '0x02' as const,
    maxFeePerGas: fee,
    maxPriorityFeePerGas: tip,
    urgent: false,
    tooLow,
  });
  const isEnough = (fee: ReturnType<typeof feeAhead>, was: ReturnType<typeof noted>) =>
    fee.maxFeePerGas * 10n >= was.maxFeePerGas * 11n && fee.maxPriorityFeePerGas * 10n >= was.maxPriorityFeePerGas * 11n;
  // Nothing there, so nothing more.
  expect(feeAhead(now, [], false)).toEqual(now);
  for (const was of [noted(100n, 1n), noted(1_000n, 900n), noted(7n, 0n), noted(10n ** 30n, 10n ** 30n)]) {
    const fee = feeAhead(now, [noted(1n, 1n), was, noted(1n, 1n)], true);
    expect([isEnough(fee, was), fee.maxPriorityFeePerGas > was.maxPriorityFeePerGas]).toEqual([true, true]);
    expect(fee.maxPriorityFeePerGas).toBeLessThanOrEqual(fee.maxFeePerGas);
    expect(fee.maxFeePerGas).toBeGreaterThanOrEqual(now.maxFeePerGas);
  }
  // One that nobody here knows, and one that wasn't enough: twice as much.
  for (const unknown of [[], null]) expect(feeAhead(now, unknown, true)).toEqual({ maxFeePerGas: 201n, maxPriorityFeePerGas: 3n });
  expect(feeAhead(now, [noted(300n, 5n, true)], true)).toEqual({ maxFeePerGas: 601n, maxPriorityFeePerGas: 11n });
});

describe('what became of a transaction that was handed in', () => {
  const raw = '0x02c0' as const;
  /** `seen`: whether the network knows it when it is asked the first, the second time. */
  const node = (seen: readonly boolean[], code: number, message: string) => {
    let asked = 0;
    return Object.assign(keeperClient('http://127.0.0.1:1'), {
      getTransaction: () => (seen[asked++] ? Promise.resolve({}) : Promise.reject(new Error('not found'))),
      sendRawTransaction: () => Promise.reject(new RpcRequestError({ body: {}, url: 'http://node', error: { code, message } })),
    });
  };
  // Catches: "the network turned it down" about one whose block is replaced a moment later, and that then goes in.
  it('has failed only once no block can change it', async () => {
    /** `torn`: the block above it stands on another one by now. */
    const at = (head: number, status: '0x1' | '0x0', torn = false) =>
      landed(
        Object.assign(keeperClient('http://127.0.0.1:1'), {
          request: async ({ method, params }: { method: string; params: readonly unknown[] }) => {
            const word = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
            if (method === 'eth_chainId') return '0x14a34';
            if (method === 'eth_getTransactionReceipt') return { transactionHash: raw, status, blockNumber: '0x64', blockHash: word(100) };
            const height = Number(params[0]);
            return height > head
              ? null
              : { number: params[0], hash: word(height), parentHash: word(torn && height === 101 ? 7 : height - 1), transactions: [] };
          },
        }),
        raw,
      );
    expect(await Promise.all([at(100, '0x0'), at(102, '0x0'), at(103, '0x0'), at(103, '0x0', true), at(100, '0x1')])).toEqual([
      'waiting',
      'waiting',
      'failed',
      'waiting',
      'done',
    ]);
  });
  // Catches: a node that is only busy or behind counting as a no, after which the same payment is made a second time.
  it('is a no only where the node says that this transaction can’t go', async () => {
    for (const [code, message] of [
      [-32000, 'insufficient funds for gas * price + value: balance 1, tx cost 2'],
      [-32003, 'max fee per gas less than block base fee'],
      [-32000, 'intrinsic gas too low: gas 1, minimum needed 21000'],
    ] as const)
      expect(await handIn(node([], code, message), raw)).toEqual({ refused: 'the network turned it down' });
    for (const [code, message] of [
      [-32005, 'rate limit exceeded'],
      [-32603, 'internal error'],
      [-32000, 'nonce too low: next nonce 6, tx nonce 5'],
      [-32000, 'replacement transaction underpriced'],
      [-32000, 'txpool is full'],
      [429, 'too many requests'],
    ] as const)
      await expect(handIn(node([], code, message), raw)).rejects.toThrow();
    // And one that it knows after all is in, whatever it said.
    expect(await handIn(node([false, true], -32000, 'insufficient funds'), raw)).toEqual({ hash: keccak256(raw) });
  });
});

describe('what still waits', () => {
  const token = '0x0000000000000000000000000000000000000001';
  const asked = (id: `0x${string}`): KeeperEvent => ({
    block: 1n,
    tx: '0x00',
    told: { what: 'asked', from: 5, asked: { what: 'leave', to: token } },
    asked: { id, call: '0x' },
  });
  const raise = (id: `0x${string}`, more: { limit: string } | { cap: string; to: string }): KeeperEvent => ({
    ...asked(id),
    told: {
      what: 'asked',
      from: 5,
      asked:
        'limit' in more
          ? { what: 'limit', token, perDay: more.limit, perPayee: more.limit }
          : { what: 'cap', token, payee: more.to, perDay: more.cap },
    },
  });
  const say = (told: KeeperEvent['told']): KeeperEvent => ({ block: 2n, tx: '0x01', told, asked: null });

  // Catches: a payment that somebody stopped still standing there as if it were coming, or one that is coming not being shown.
  it('is void after a stop, a recovery and a new owner, and stays after another key is named by the owner', () => {
    const named = (byGuardians: boolean) => say({ what: 'named', owner: token, from: 1, byGuardians, overrules: false });
    const ids = (events: KeeperEvent[]) => stillAsked(events).map((one) => one.asked?.id);
    expect(ids([asked('0x01'), named(false), asked('0x02'), asked('0x01')])).toEqual(['0x01', '0x02']);
    for (const end of [say({ what: 'stopped', until: null }), named(true), say({ what: 'taken', before: token, owner: token })])
      expect(ids([asked('0x01'), end, asked('0x02')])).toEqual(['0x02']);
  });

  // Catches: a raise shown as one that still waits although a lower limit voided it, and one that waits not being shown.
  it('is void when a limit or a cap of the same token was lowered, and stays after a raise it was not built on', () => {
    const [a, b] = ['0x00000000000000000000000000000000000000A1', '0x00000000000000000000000000000000000000b2'] as const;
    const limit = (perDay: string, perPayee = perDay) => say({ what: 'limit', token, perDay, perPayee });
    const cap = (payee: typeof a | typeof b, perDay: string) => say({ what: 'cap', token, payee, perDay });
    const waits = [raise('0x01', { limit: '900' }), raise('0x02', { cap: '900', to: a }), raise('0x03', { cap: '900', to: b })];
    const ids = (...after: KeeperEvent[]) =>
      stillAsked([limit('100', '50'), cap(a, '60'), ...waits, asked('0x04'), ...after]).map((one) => one.asked?.id);
    expect(ids()).toEqual(['0x01', '0x02', '0x03', '0x04']);
    for (const less of [limit('99', '50'), limit('100', '49'), cap(a, '59'), cap(b, '49')]) expect(ids(less)).toEqual(['0x04']);
    // Friend b has no cap, so what was asked for b was asked on top of the limit.
    expect(ids(limit('100', '55'))).toEqual(['0x02', '0x04']);
    expect(ids(limit('200', '50'))).toEqual(['0x02', '0x03', '0x04']);
    expect(ids(cap(a, '70'))).toEqual(['0x01', '0x03', '0x04']);
    // Nobody waited for this cap, so it follows the limit down, and what was asked for on top of that is void when the limit rises again.
    const low = (...then: KeeperEvent[]) =>
      stillAsked([limit('100', '50'), cap(b, '40'), limit('100', '30'), raise('0x06', { cap: '900', to: b }), ...then]).length;
    expect([low(), low(limit('200', '30')), low(limit('100', '35'))]).toEqual([1, 1, 0]);
    // And once the limit is above it again, it is the cap that counts.
    expect(low(limit('100', '45'), raise('0x07', { cap: '900', to: b }), limit('100', '60'))).toBe(1);
    // Whoever takes it over begins from nothing, so a small limit is a raise then.
    const anew = [limit('100'), say({ what: 'cleared' }), raise('0x05', { cap: '9', to: a }), limit('10', '0')];
    expect(stillAsked(anew)).toHaveLength(1);
  });

  it('names a call it doesn’t know, and never calls it nothing', () => {
    expect(askOf('0xdeadbeef')).toEqual({ what: 'unknown' });
  });
});

// Catches: a person told that one friend is enough to stop the others when it takes two, or that some are enough where no claim can overrule them.
it('says with how many guardians the main key stops the others', () => {
  const stand = (all: number, overrule: number) => standsNeeded({ guardians: Array.from({ length: all }), overrule });
  expect([stand(3, 3), stand(4, 3), stand(5, 4), stand(5, 3), stand(5, 0), stand(0, 0)]).toEqual([1, 2, 2, 3, 0, 0]);
});
