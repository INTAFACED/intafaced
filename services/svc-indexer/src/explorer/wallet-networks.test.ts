import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { INDEXER_EXPLORER_ADDRESS_TXS } from '@intafaced/contracts/indexer-procedures';
import { NullChainSource } from '../chain/memory-source.js';
import { Indexer } from '../indexer.js';
import { MemoryProjectionStore } from '../projection/memory-store.js';
import { createIndexerRouter } from '../router.js';
import { ERC20_TRANSFER_TOPIC } from './address.js';
import { WalletNetworkReader } from './wallet-networks.js';

const FOLLOWED = 84_532;
const CHAIN = 421_614;
const USDC = `0x${'c1'.repeat(20)}`;
const OTHER_USDC = `0x${'c2'.repeat(20)}`;
const WALLET = `0x${'aa'.repeat(20)}`;
const FRIEND = `0x${'f1'.repeat(20)}`;
const START = 150_000;
const RANGE = 500_000;
const NOW = 1_766_404_800_000;

interface Moved {
  block: number;
  from: string;
  to: string;
  units: bigint;
  token?: string;
}
/** ETH in one block: sent straight, or by a contract that a friend called, which no transaction or log says. */
interface Paid {
  block: number;
  from: string;
  to: string;
  wei: bigint;
  failed?: true;
  byContract?: true;
}
const FEE = 7n;
const HELD_BEFORE = 1_000n;
const CONTRACT = `0x${'cc'.repeat(20)}`;
const hex = (n: number | bigint) => `0x${n.toString(16)}`;
const word = (value: string) => `0x${value.replace(/^0x/, '').padStart(64, '0')}`;
const REQUEST = z.object({ id: z.number(), method: z.string(), params: z.array(z.unknown()).default([]) });
const LOG_FILTER = z.object({
  address: z.union([z.string(), z.array(z.string())]),
  topics: z.array(z.string().nullable()),
  fromBlock: z.string(),
  toBlock: z.string(),
});
const hashOf = (block: number) => word(hex(block));
const ethHashOf = (block: number) => `0xe${hashOf(block).slice(3)}`;

/** A TEST node with the limits of the real one: `RANGE` blocks for one contract, 100,000 for several. */
class TestNode {
  head = 1_200_000;
  down = false;
  moved: Moved[] = [];
  paid: Paid[] = [];
  /** The node for old balances, at `/old`. */
  oldDown = false;
  /** From this block on the network has put other blocks in place of the ones it gave first. */
  replacedFrom = Number.POSITIVE_INFINITY;
  readonly asked: Array<{ from: number; to: number }> = [];
  server: Server | undefined;

  async start(): Promise<string> {
    this.server = createServer((req, res) => {
      let body = '';
      req.on('data', (part) => (body += part));
      req.on('end', () => {
        if (this.down || (this.oldDown && req.url === '/old')) return void res.writeHead(503).end('{}');
        const asked = z.union([REQUEST, z.array(REQUEST)]).parse(JSON.parse(body));
        const answers = [asked].flat().map(({ id, method, params }) => ({ jsonrpc: '2.0', id, ...this.answer(method, params) }));
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(Array.isArray(asked) ? answers : answers[0]));
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  answer(method: string, params: unknown[]): { result: unknown } | { error: unknown } {
    if (method === 'eth_chainId') return { result: hex(CHAIN) };
    if (method === 'eth_blockNumber') return { result: hex(this.head) };
    if (method === 'eth_getBlockByNumber') return { result: this.block(Number(params[0])) };
    if (method === 'eth_getCode') return { result: '0x' };
    if (method === 'eth_getTransactionReceipt') {
      const failed = this.paid.some((one) => one.failed && ethHashOf(one.block) === params[0]);
      return { result: { status: failed ? '0x0' : '0x1', gasUsed: hex(FEE), effectiveGasPrice: '0x1', contractAddress: null } };
    }
    if (method === 'eth_getBalance' || method === 'eth_getTransactionCount') {
      if (Number(params[1]) > this.head) return { error: { code: -32000, message: 'header not found' } };
      const past = this.paid.filter(({ block }) => block <= Number(params[1]));
      const sent = past.filter(({ from }) => from === params[0]);
      if (method === 'eth_getTransactionCount') return { result: hex(sent.length) };
      const sum = (list: Paid[]) => list.reduce((total, { wei, failed }) => total + (failed ? 0n : wei), 0n);
      const fees = FEE * BigInt(sent.length);
      return { result: hex(HELD_BEFORE + sum(past.filter(({ to }) => to === params[0])) - sum(sent) - fees) };
    }
    if (method === 'eth_call') return { result: word(hex(6)) };
    const { address, topics, fromBlock, toBlock } = LOG_FILTER.parse(params[0]);
    const [from, to] = [Number(fromBlock), Number(toBlock)];
    const coins = [address].flat();
    if (to - from + 1 > (coins.length > 1 ? 100_000 : RANGE))
      return { error: { code: -32602, message: `query spans ${to - from + 1} blocks` } };
    this.asked.push({ from, to });
    const logs = this.moved
      .filter(({ block, token = USDC }) => block >= from && block <= to && block <= this.head && coins.includes(token))
      .map(({ block, from: sender, to: receiver, units, token = USDC }) => ({
        address: token,
        topics: [ERC20_TRANSFER_TOPIC, word(sender), word(receiver)],
        data: word(hex(units)),
        transactionHash: hashOf(block),
        transactionIndex: '0x1',
        blockHash: hashOf(block + 1),
        blockNumber: hex(block),
        blockTimestamp: hex(block * 10),
        logIndex: '0x2',
        removed: false,
      }));
    return { result: logs.filter((log) => topics.every((topic, i) => !topic || log.topics[i] === topic)) };
  }

  block(height: number) {
    const transactions = this.paid
      .filter((one) => one.block === height)
      .map(({ from, to, wei, byContract }) => ({
        hash: ethHashOf(height),
        transactionIndex: '0x1',
        type: '0x2',
        ...(byContract ? { from: FRIEND, to: CONTRACT, value: '0x0' } : { from, to, value: hex(wei) }),
      }));
    const hash = height >= this.replacedFrom ? word(`0xab${hex(height).slice(2)}`) : hashOf(height + 1);
    return { hash, timestamp: hex(height * 10), transactions };
  }
}

let node: TestNode | undefined;
const units = (row: { native: Array<{ direction: string; amount: string }> }) => row.native.map((m) => `${m.direction} ${m.amount}`);
afterEach(() => void node?.server?.close());

async function open() {
  node = new TestNode();
  const clock = { now: NOW };
  const store = new MemoryProjectionStore(FOLLOWED);
  const indexer = new Indexer({ source: new NullChainSource(FOLLOWED), store, finalityDepth: 1, ingestEnabled: () => true });
  const tokens = [USDC, OTHER_USDC].map((address) => ({ address, symbol: 'USDC' }));
  const rpcUrl = await node.start();
  const coin = { symbol: 'ETH', rpcUrl: `${rpcUrl}/old`, readsPerSecond: 1_000 };
  const network = { chainId: CHAIN, rpcUrl, startHeight: START, logRange: RANGE, readsPerSecond: 1_000, tokens, coin };
  const unused = async () => [];
  const router = createIndexerRouter({
    store,
    indexer,
    chainId: FOLLOWED,
    chainSource: 'null',
    explorer: { listLimit: { ok: true, limit: 2 } },
    address: { txs: unused, traced: async () => true },
    walletNetworks: [new WalletNetworkReader(network, () => clock.now)],
  });
  const caller = router.createCaller(
    createEdgeContext({ secret: 'x'.repeat(40), serviceName: 'svc-indexer' })({ headers: {}, id: 'test' }),
  );
  return {
    node,
    clock,
    look: async (more: object = {}) =>
      INDEXER_EXPLORER_ADDRESS_TXS.output.parse(await caller.explorer.address.txs({ chainId: CHAIN, address: WALLET, ...more })),
  };
}

describe("a wallet's transfers on a network that isn't followed (#16785)", () => {
  // Catches: money that reached a wallet on that network with no line, in any stretch, or lost or doubled on the next look
  // (#16785); an empty page has the same type as a full one.
  it('lists each payment once, newest first, and a later look asks only for what is new', async () => {
    const { node, clock, look } = await open();
    node.moved = [
      { block: START - 1, from: FRIEND, to: WALLET, units: 9n },
      { block: 160_000, from: FRIEND, to: WALLET, units: 5_000_000n },
      { block: 1_199_990, from: WALLET, to: WALLET, units: 1n, token: OTHER_USDC },
    ];
    const first = await look();
    expect(first).toMatchObject({ asOfHeight: 1_200_000, nextCursor: null, coverage: { tokens: ['ETH', 'USDC'], since: START * 10 } });
    expect(first.rows.map((row) => row.blockHeight)).toEqual([1_199_990, 160_000]);
    expect(first.rows[1]).toMatchObject({
      chainId: CHAIN,
      hash: hashOf(160_000),
      timestamp: 1_600_000,
      status: 'success',
      transfers: [{ token: { address: USDC, symbol: 'USDC', decimals: 6 }, from: FRIEND, amount: '5000000', direction: 'in' }],
    });
    expect(first.rows[0]).toMatchObject({ transfers: [{ direction: 'self' }] });

    node.asked.length = 0;
    node.head = 1_200_050;
    node.moved.push({ block: 1_200_040, from: WALLET, to: FRIEND, units: 2n });
    clock.now += 60_000;
    const next = await look();
    expect(next.rows.map((row) => row.blockHeight)).toEqual([1_200_040, 1_199_990]);
    expect(node.asked).toEqual([
      { from: 1_199_001, to: 1_200_050 },
      { from: 1_199_001, to: 1_200_050 },
    ]);
    expect((await look({ cursor: next.nextCursor })).rows.map((row) => row.blockHeight)).toEqual([160_000]);
  });

  // Catches: a payment lost or doubled where one page would have ended, when several are asked for at once; each answer is valid.
  it('gives several pages in one answer: the same rows, and the same place to go on from', async () => {
    const { node, look } = await open();
    const blocks = [1_199_000, 999_999, 700_000, 499_999, 200_000, 160_000];
    node.moved = blocks.map((block) => ({ block, from: FRIEND, to: WALLET, units: BigInt(block) }));
    node.paid = [{ block: 1_100_000, from: FRIEND, to: WALLET, wei: 5n }];
    const [one, { asOf: _one, ...joined }, { asOf: _all, ...all }] = [await look(), await look({ pages: 3 }), await look({ pages: 10 })];
    const two = await look({ cursor: one.nextCursor });
    const three = await look({ cursor: two.nextCursor });
    const { asOf: _last, ...last } = await look({ cursor: three.nextCursor });
    expect(joined).toEqual({ ...last, pages: 3, rows: [one, two, three].flatMap(({ rows }) => rows), nextCursor: three.nextCursor });
    expect(all).toEqual({ ...last, pages: 10, rows: [one, two, three, last].flatMap(({ rows }) => rows) });
    expect(all.rows.map((row) => row.blockHeight)).toEqual([1_199_000, 1_100_000, 999_999, 700_000, 499_999, 200_000, 160_000]);
    // an answer without the question says nothing about pages, as before
    expect(one).not.toHaveProperty('pages');
  });

  // Catches: a node that refuses passing for a wallet where nothing moved; both are a valid answer to the types.
  it('refuses while the node does not answer, and reads again once it does', async () => {
    const { node, clock, look } = await open();
    node.moved = [{ block: 160_000, from: FRIEND, to: WALLET, units: 5n }];
    node.down = true;
    await expect(look()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    node.down = false;
    clock.now += 60_000;
    expect((await look()).rows).toHaveLength(1);
  });

  // Catches: ETH that arrived or left with no line (#16945), one that a failed transaction gave back shown as sent, and ETH from a
  // contract missing without a word. A node lists none of them, so each wrong answer looks like a right one. Also what the wallet paid the
  // network (#18148): left out of a send, missing where the transaction failed and moved nothing, or charged for one that a friend sent.
  it('lists the ETH that was sent and received among the coins, and says when a contract moved some', async () => {
    const { node, clock, look } = await open();
    node.moved = [{ block: 700_000, from: FRIEND, to: WALLET, units: 5n }];
    node.paid = [
      { block: START - 1, from: FRIEND, to: WALLET, wei: 1n },
      { block: START, from: FRIEND, to: WALLET, wei: 40n },
      { block: 700_001, from: WALLET, to: FRIEND, wei: 30n },
      { block: 700_002, from: WALLET, to: FRIEND, wei: 20n, failed: true },
      { block: 1_200_000, from: FRIEND, to: WALLET, wei: 2n ** 80n },
    ];
    const first = await look();
    expect(first.rows.map((row) => [row.blockHeight, row.status, units(row), row.fee])).toEqual([
      [1_200_000, 'success', [`in ${2n ** 80n}`], '0'],
      [700_002, 'failed', [], '7'],
    ]);
    expect(first.rows[0]).toMatchObject({ hash: ethHashOf(1_200_000), timestamp: 12_000_000, transfers: [] });
    expect(first).toMatchObject({ traced: true, coverage: { tokens: ['ETH', 'USDC'] } });
    const older = await look({ cursor: first.nextCursor });
    expect(older.rows.map((row) => [row.blockHeight, row.transfers.length, units(row), row.fee])).toEqual([
      [700_001, 0, ['out 30'], '7'],
      [700_000, 1, [], '0'],
    ]);
    const oldest = await look({ cursor: older.nextCursor });
    expect(oldest.rows.map((row) => [row.blockHeight, units(row), row.fee])).toEqual([[START, ['in 40'], '0']]);

    node.head = 1_200_050;
    node.paid.push({ block: 1_200_020, from: CONTRACT, to: WALLET, wei: 3n, byContract: true });
    node.paid.push({ block: 1_200_030, from: FRIEND, to: WALLET, wei: 4n });
    clock.now += 60_000;
    const next = await look();
    expect(next.rows.map((row) => [row.blockHeight, units(row)])).toEqual([
      [1_200_030, ['in 4']],
      [1_200_000, [`in ${2n ** 80n}`]],
    ]);
    expect(next.traced).toBe(false);
  });

  // Catches: ETH listed as received although its block is no longer part of the network, for as long as the service runs.
  it('drops a payment whose block the network replaced, and lists what the new blocks hold', async () => {
    const { node, clock, look } = await open();
    const kept = [
      { block: 700_000, from: FRIEND, to: WALLET, wei: 40n },
      { block: 1_199_500, from: WALLET, to: FRIEND, wei: 3n },
    ];
    node.paid = [...kept, { block: 1_199_990, from: FRIEND, to: WALLET, wei: 500n }];
    expect((await look()).rows.map((row) => [row.blockHeight, units(row)])).toEqual([
      [1_199_990, ['in 500']],
      [1_199_500, ['out 3']],
    ]);

    node.replacedFrom = 1_199_980;
    node.paid = [...kept, { block: 1_200_010, from: FRIEND, to: WALLET, wei: 6n }];
    node.head = 1_200_050;
    clock.now += 60_000;
    const after = await look({ pages: 2 });
    expect(after.rows.map((row) => [row.blockHeight, units(row)])).toEqual([
      [1_200_010, ['in 6']],
      [1_199_500, ['out 3']],
      [700_000, ['in 40']],
    ]);
    expect(after).toMatchObject({ traced: true, coverage: { tokens: ['ETH', 'USDC'] } });
  });

  // Catches: the node for old balances failing and the wallet looking as if no ETH ever moved there, or losing its USDC lines too.
  it('does not claim ETH while its node is down, keeps the other coins, and goes on once it answers', async () => {
    const { node, clock, look } = await open();
    node.moved = [{ block: 700_000, from: FRIEND, to: WALLET, units: 5n }];
    node.paid = [{ block: 700_001, from: FRIEND, to: WALLET, wei: 40n }];
    node.oldDown = true;
    const without = await look();
    expect(without.rows.map((row) => [row.blockHeight, row.fee])).toEqual([[700_000, undefined]]);
    expect(without).toMatchObject({ traced: false, coverage: { tokens: ['USDC'] } });

    node.oldDown = false;
    clock.now += 60_000;
    expect((await look()).rows.map((row) => row.blockHeight)).toEqual([700_001, 700_000]);

    // Down again: what was found stays, and the answer says up to which block it holds.
    node.oldDown = true;
    node.head = 1_200_050;
    clock.now += 60_000;
    expect(await look()).toMatchObject({
      rows: [{ blockHeight: 700_001 }, {}],
      asOfHeight: 1_200_000,
      coverage: { tokens: ['ETH', 'USDC'] },
    });
  });
});
