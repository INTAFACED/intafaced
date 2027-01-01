/* oxlint-disable typescript/no-explicit-any -- answers of a network are open JSON, and a test looks into them */
import {
  createPublicClient,
  custom,
  encodeFunctionData,
  http,
  keccak256,
  parseAbi,
  parseEventLogs,
  toHex,
  type Address,
  type Hex,
} from 'viem';
import { fieldOf } from '@intafaced/feature-kit';
import { privateKeyToAccount } from 'viem/accounts';
import { afterEach, describe, expect, it } from 'vitest';
import { bloomOf, maybeIn } from './bloom.js';
import { BLOCK_HASHES } from './block-hashes.js';
import { CALM, RARE, Provider, Reverted, Usdc, USDC_ABI, World, type Contract, type ProviderOptions } from './index.js';

const TOKEN: Address = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const SHOP: Address = `0x${'5a'.repeat(20)}`;
const anna = privateKeyToAccount(`0x${'11'.repeat(32)}`);
const open: Provider[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((p) => p.close()));
});
function network(options: Partial<ProviderOptions> = {}, speed: 'brisk' | 'base' = 'brisk') {
  const world = new World({ chainId: 84_532, seed: 7, speed });
  const usdc = new Usdc(world, TOKEN);
  usdc.give(anna.address, 100_000_000n);
  const provider = new Provider(world, { ...CALM, ...options });
  open.push(provider);
  const client = createPublicClient({ transport: custom({ request: provider.request }, { retryCount: 0 }), cacheTime: 0 });
  return { world, usdc, provider, client };
}
const TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
} as const;
async function signed(usdc: Usdc, value: bigint, validBefore: bigint, nonce: Hex): Promise<Hex> {
  const message = { from: anna.address, to: SHOP, value, validAfter: 0n, validBefore, nonce };
  const signature = await anna.signTypedData({ domain: usdc.domain, types: TYPES, primaryType: 'TransferWithAuthorization', message });
  return encodeFunctionData({
    abi: USDC_ABI,
    functionName: 'transferWithAuthorization',
    args: [anna.address, SHOP, value, 0n, validBefore, nonce, signature],
  });
}
const NONCE: Hex = `0x${'ab'.repeat(32)}`;
const balance = { address: TOKEN, abi: USDC_ABI, functionName: 'balanceOf', args: [SHOP] } as const;

describe('one sound node', () => {
  it('shows a signed payment as a real node does: block, receipt, logs, bloom, balance', async () => {
    const { world, usdc, client } = network();
    const hash = world.send({ from: SHOP, to: TOKEN, data: await signed(usdc, 5_000_000n, 9_999_999_999n, NONCE) });
    expect(await client.getTransactionReceipt({ hash }).catch((e: Error) => e.name)).toBe('TransactionReceiptNotFoundError');
    await world.blocks(1);
    const receipt = await client.getTransactionReceipt({ hash });
    expect(receipt.status).toBe('success');
    expect(parseEventLogs({ abi: USDC_ABI, logs: receipt.logs }).map((l) => l.eventName)).toEqual(['AuthorizationUsed', 'Transfer']);
    const block = await client.getBlock({ blockHash: receipt.blockHash });
    expect(block.transactions).toEqual([hash]);
    expect(block.logsBloom).toBe(bloomOf(receipt.logs));
    expect(maybeIn(block.logsBloom!, TOKEN)).toBe(true);
    expect((await client.getBlock({ blockNumber: 0n })).logsBloom).toBe(`0x${'00'.repeat(256)}`);
    expect((await client.getBlock({ blockNumber: 1n })).parentHash).toBe((await client.getBlock({ blockNumber: 0n })).hash);
    expect(await client.getLogs({ address: TOKEN, fromBlock: 0n, toBlock: 'latest' })).toHaveLength(2);
    expect(await client.getLogs({ address: SHOP, fromBlock: 0n, toBlock: 'latest' })).toHaveLength(0);
    expect(await client.readContract(balance)).toBe(5_000_000n);
    expect(await client.readContract({ ...balance, blockNumber: 0n })).toBe(0n);
    expect(usdc.movements()).toMatchObject([{ units: 5_000_000n, nonce: NONCE, final: false }]);
    await world.pass(60);
    expect(usdc.movements()[0]!.final).toBe(true);
  });

  it("refuses in the token's own words, in a question and in a block", async () => {
    const { world, usdc, client } = network();
    await world.blocks(1);
    const says = async (data: Hex) =>
      client.call({ to: TOKEN, data }).then(
        () => 'yes',
        (e: Error) => e.message,
      );
    const good = await signed(usdc, 5n, 9_999_999_999n, NONCE);
    expect(await says(good)).toBe('yes');
    expect(await says(await signed(usdc, 5n, 1_000n, NONCE))).toContain('FiatTokenV2: authorization is expired');
    expect(await says(await signed(usdc, 10n ** 12n, 9_999_999_999n, NONCE))).toContain('ERC20: transfer amount exceeds balance');
    world.send({ from: SHOP, to: TOKEN, data: good });
    const again = world.send({ from: SHOP, to: TOKEN, data: good });
    await world.blocks(1);
    expect(await says(good)).toContain('FiatTokenV2: authorization is used or canceled');
    expect((await client.getTransactionReceipt({ hash: again })).status).toBe('reverted');
    usdc.block(anna.address);
    expect(await says(good)).toContain('Blacklistable: account is blacklisted');
  });

  // Catches: money from outside that counts twice after a payment was turned down in its block, because such a block shares its state with the one before.
  it('gives money once, whatever the blocks before did', async () => {
    const { world, usdc } = network();
    await world.blocks(1);
    usdc.pay(SHOP, anna.address, 5n);
    await world.blocks(2);
    usdc.give(anna.address, 7n);
    expect(usdc.units(anna.address)).toBe(100_000_007n);
  });
  it('takes a transaction that was really signed, and says no as a node does', async () => {
    const { world, client } = network();
    const send = (nonce: number, fee: bigint) =>
      anna
        .signTransaction({
          chainId: 84_532,
          type: 'eip1559',
          nonce,
          to: TOKEN,
          gas: 100_000n,
          maxFeePerGas: fee,
          maxPriorityFeePerGas: fee,
          data: encodeFunctionData({ abi: USDC_ABI, functionName: 'transfer', args: [SHOP, 1n] }),
        })
        .then((raw) => client.request({ method: 'eth_sendRawTransaction', params: [raw] }))
        .catch((e: Error) => /nonce too low|already known|underpriced/.exec(e.message)?.[0] ?? e.message);
    const first = await send(0, 1_000n);
    expect(await send(0, 1_000n)).toBe('already known');
    expect(await send(0, 1_050n)).toBe('underpriced');
    const second = await send(0, 1_200n);
    expect(await client.getTransactionCount({ address: anna.address })).toBe(0);
    expect(await client.getTransactionCount({ address: anna.address, blockTag: 'pending' })).toBe(1);
    await world.blocks(1);
    expect(world.where(first as Hex)).toBeNull();
    expect(world.where(second as Hex)?.mined.ok).toBe(true);
    expect(await send(0, 9_000n)).toBe('nonce too low');
  });

  it('runs a contract of ours that moves the token itself, all of it or nothing', async () => {
    const { world, usdc, client } = network();
    const DESK: Address = `0x${'de'.repeat(20)}`;
    const abi = parseAbi(['function pay(address to, uint256 units)', 'event Paid(address to)']);
    const desk: Contract<{ paid: number }> = {
      address: DESK,
      start: () => ({ paid: 0 }),
      copy: (s) => ({ ...s }),
      async run(call, s): Promise<Hex> {
        s.paid++;
        call.log([keccak256(toHex('Before()'))]);
        await call.call(
          TOKEN,
          encodeFunctionData({
            abi: USDC_ABI,
            functionName: 'transfer',
            args: [SHOP, BigInt(call.data.length > 2 ? `0x${call.data.slice(-64)}` : 0)],
          }),
        );
        if (s.paid > 1) throw new Reverted('Desk: once is enough');
        call.log([keccak256(toHex('After()'))]);
        return '0x';
      },
    };
    world.add(desk);
    usdc.give(DESK, 10n);
    const data = encodeFunctionData({ abi, functionName: 'pay', args: [SHOP, 4n] });
    const [a, b] = [world.send({ from: anna.address, to: DESK, data }), world.send({ from: anna.address, to: DESK, data })];
    await world.blocks(1);
    expect((await client.getTransactionReceipt({ hash: a })).logs.map((l) => l.address)).toEqual([DESK, TOKEN.toLowerCase(), DESK]);
    expect((await client.getTransactionReceipt({ hash: b })).status).toBe('reverted');
    expect([usdc.units(SHOP), usdc.units(DESK), world.stateOf(desk).paid]).toEqual([4n, 6n, 1]);
    await expect(client.call({ to: DESK, data })).rejects.toThrow('Desk: once is enough');
  });

  it('makes several blocks in a second and hands out the hashes of earlier ones', async () => {
    const { world, client } = network({}, 'base');
    await world.pass(2_000);
    const newest = await client.getBlock();
    expect(newest.number).toBe(10_000n);
    expect((await client.getBlock({ blockNumber: 9_999n })).timestamp).toBeGreaterThanOrEqual(newest.timestamp - 1n);
    const final = await client.getBlock({ blockTag: 'finalized' });
    expect(newest.timestamp - final.timestamp).toBe(900n);
    const at = async (n: number) => (await client.call({ to: BLOCK_HASHES, data: toHex(n, { size: 32 }) })).data;
    expect(await at(9_000)).toBe((await client.getBlock({ blockNumber: 9_000n })).hash);
    await expect(at(10)).rejects.toThrow('execution reverted');
  });
});

describe('bad nodes', () => {
  it('one stands still, one is on a branch that is gone, one is right: each answers from its own blocks', async () => {
    const { world, provider, usdc } = network({
      nodes: [
        { name: 'fine', kind: 'fine' },
        { name: 'still', kind: 'still' },
        { name: 'left', kind: 'left' },
        { name: 'late', kind: 'behind', blocks: 2 },
      ],
    });
    const ask = (node: string, method: string, ...params: unknown[]) => provider.node(node).answer(method, params) as Promise<any>;
    await world.blocks(40);
    const hash = usdc.pay(anna.address, SHOP, 5n);
    await world.blocks(3);
    expect(await ask('still', 'eth_getTransactionReceipt', hash)).toBeNull();
    const old = await ask('fine', 'eth_getTransactionReceipt', hash);
    await world.replace({ blocks: 4, keep: 'none', leftGrows: true });
    await world.blocks(30);
    expect(await ask('fine', 'eth_getTransactionReceipt', hash)).toBeNull();
    expect(await ask('left', 'eth_getTransactionReceipt', hash)).toEqual(old);
    expect(await ask('fine', 'eth_getBlockByHash', old.blockHash, false)).toBeNull();
    // It has blocks enough on top of it, and still doesn't call it final.
    const final = await ask('left', 'eth_getBlockByNumber', 'finalized', false);
    expect(Number(final.number)).toBeLessThan(Number(old.blockNumber));
    expect(await ask('still', 'eth_blockNumber')).toBe('0x0');
    expect(await ask('late', 'eth_blockNumber')).toBe(toHex(71));
    // Beyond its newest block it says nothing about it.
    expect(await ask('left', 'eth_getLogs', { address: TOKEN, fromBlock: '0x0', toBlock: '0xffff' })).toHaveLength(1);
    await expect(ask('fine', 'eth_getLogs', { blockHash: old.blockHash })).rejects.toThrow('block not found');
    await expect(world.otherWins()).rejects.toThrow('final blocks of its own');
  });

  it('lets the branch win after all that the network had left', async () => {
    const { world, usdc } = network();
    await world.blocks(20);
    const hash = usdc.pay(anna.address, SHOP, 5n);
    await world.blocks(3);
    const { block } = world.where(hash)!;
    await world.replace({ blocks: 4, keep: 'none' });
    await world.blocks(2);
    expect([world.where(hash), usdc.units(SHOP)]).toEqual([null, 0n]);
    await world.otherWins();
    expect([world.where(hash)!.block, usdc.units(SHOP), world.newest.number]).toEqual([block, 5n, 25]);
  });

  it('never replaces what is final, unless told to', async () => {
    const { world } = network();
    await world.blocks(60);
    await expect(world.replace({ blocks: 50 })).rejects.toThrow('is final');
    await world.replace({ blocks: 50, evenFinal: true });
  });

  it('replaces up to so many blocks, and not one that became final meanwhile', async () => {
    const { world } = network();
    await world.blocks(60);
    const upTo = world.replaceable;
    // All asked for at the same moment: by the time it is its turn the others have made more of them final.
    const [, , left] = await Promise.all([world.blocks(5), world.replace({ blocks: { upTo } }), world.replace({ blocks: { upTo: 0 } })]);
    expect([world.newest.number, left.top, world.left.length]).toEqual([65, 65, 1]);
  });

  it('leaves logs out and says nothing: all, half, the newest ones, or always the same blocks', async () => {
    const { world, provider, usdc } = network({
      nodes: [
        { name: 'fine', kind: 'fine' },
        { name: 'no-logs-yet', kind: 'fine', logsBehind: 2 },
        { name: 'loses', kind: 'fine', loses: 0.5 },
      ],
    });
    for (let i = 0; i < 40; i++) {
      usdc.pay(anna.address, SHOP, 1n);
      await world.blocks(1);
    }
    const all = { address: TOKEN, fromBlock: '0x0', toBlock: 'latest' };
    const logs = async (node: string, fault: 'noLogs' | 'halfLogs' | null = null) => {
      provider.aim = () => ({ node, fault });
      const found = await provider.request({ method: 'eth_getLogs', params: [all] });
      return Array.isArray(found) ? found.length : -1;
    };
    expect([await logs('fine'), await logs('no-logs-yet'), await logs('fine', 'noLogs')]).toEqual([40, 38, 0]);
    for (const some of [await logs('fine', 'halfLogs'), await logs('loses')]) {
      expect(some).toBeGreaterThan(5);
      expect(some).toBeLessThan(35);
    }
    expect(await logs('loses')).toBe(await logs('loses'));
  });
});

describe('one address', () => {
  /** A small service that reads everything twice, with its own order of questions. */
  async function reading(seed: number, together: boolean) {
    const { world, provider, usdc } = network({ ...RARE, seed });
    for (let i = 0; i < 20; i++) {
      usdc.pay(anna.address, SHOP, 1n);
      await world.blocks(1);
    }
    await world.replace({ blocks: 6, keep: 0.5 });
    const questions = Array.from({ length: 60 }, (_, i) => ({ method: 'eth_getBlockByNumber', params: [toHex(i % 20), false] }));
    const ask = (q: (typeof questions)[number]) =>
      provider.request(q).then(
        (b) => String(fieldOf(b, 'hash')),
        (e: Error) => e.message,
      );
    if (together) return Promise.all(questions.map(ask));
    const said: string[] = [];
    for (const q of questions) said.push(await ask(q));
    return said;
  }
  it('says the same for the same seed, whatever overtakes what', async () => {
    expect(await reading(3, false)).toEqual(await reading(3, false));
    expect(await reading(3, true)).toEqual(await reading(3, false));
    expect(await reading(4, false)).not.toEqual(await reading(3, false));
  });
  it('plays the fates of an earlier run again', async () => {
    const first = network({ ...RARE, seed: 5 });
    await first.world.blocks(3);
    const ask = async (p: Provider) => String(await p.request({ method: 'eth_blockNumber' }).catch((e: Error) => e.message));
    const said = [];
    for (let i = 0; i < 30; i++) said.push(await ask(first.provider));
    const second = network({ ...RARE, seed: 999, again: first.provider.fates() });
    await second.world.blocks(3);
    const again = [];
    for (let i = 0; i < 30; i++) again.push(await ask(second.provider));
    expect(again.map((a) => a.startsWith('0x'))).toEqual(said.map((a) => a.startsWith('0x')));
    expect(second.provider.transcript.map((l) => l.node)).toEqual(first.provider.transcript.map((l) => l.node));
    expect(first.provider.told(3).split('\n')).toHaveLength(3);
  });
  it('replaces blocks in the middle of a reading', async () => {
    const { world, provider, usdc, client } = network();
    usdc.pay(anna.address, SHOP, 5n);
    await world.blocks(3);
    const before = await client.getBlock({ blockNumber: 2n });
    provider.onQuestion = async (q) => void (q.method === 'eth_getLogs' && (await world.replace({ blocks: 3, keep: 'none' })));
    expect(await client.getLogs({ address: TOKEN, fromBlock: 0n, toBlock: 3n })).toHaveLength(0);
    provider.onQuestion = null;
    expect((await client.getBlock({ blockNumber: 2n })).hash).not.toBe(before.hash);
  });

  it('answers over HTTP, in packets too, and counts every question of a packet against the limit', async () => {
    const { world, provider } = network({ limits: { perSecond: 0.001, burst: 5 }, shuffled: 1 });
    await world.blocks(5);
    const url = await provider.listen();
    const one = createPublicClient({ transport: http(url, { retryCount: 0 }), cacheTime: 0 });
    expect(await one.getBlockNumber()).toBe(5n);
    const packed = createPublicClient({ transport: http(url, { retryCount: 0, batch: true }), cacheTime: 0 });
    const got = await Promise.allSettled([0n, 1n, 2n, 3n, 4n, 5n].map((blockNumber) => packed.getBlock({ blockNumber })));
    expect(got.map((g) => g.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled', 'fulfilled', 'rejected', 'rejected']);
    expect(got.slice(0, 4).map((g) => (g as PromiseFulfilledResult<{ number: bigint }>).value.number)).toEqual([0n, 1n, 2n, 3n]);
    await expect(one.getBlockNumber()).rejects.toThrow('429');
    expect([provider.questions, provider.refused]).toEqual([5, 3]);
  });
  it('fails over HTTP in every way a real address does', async () => {
    const { provider } = network();
    const url = await provider.listen();
    const client = createPublicClient({ transport: http(url, { retryCount: 0 }), cacheTime: 0 });
    for (const fault of ['error', 'cut', 'dropped'] as const) {
      provider.aim = () => ({ fault });
      await expect(client.getBlockNumber()).rejects.toThrow();
    }
    provider.aim = () => ({ fault: 'lost' });
    await expect(client.getBalance({ address: SHOP })).rejects.toThrow('header not found');
    provider.aim = null;
    expect(await client.getBlockNumber()).toBe(0n);
  });
  it('leaves no state for a node that forgets, and tells of a range that is too wide', async () => {
    const { world, provider, client } = network({ nodes: [{ name: 'fine', kind: 'fine', keepsState: 5 }], limits: { logBlocks: 10 } });
    await world.blocks(20);
    expect(await client.readContract({ ...balance, blockNumber: 16n })).toBe(0n);
    await expect(client.readContract({ ...balance, blockNumber: 3n })).rejects.toThrow('missing trie node');
    await expect(client.getLogs({ address: TOKEN, fromBlock: 0n, toBlock: 10n })).rejects.toThrow('exceed maximum block range');
    expect(await client.getLogs({ address: TOKEN, fromBlock: 0n, toBlock: 9n })).toEqual([]);
    expect(provider.questions).toBe(4);
  });
});
