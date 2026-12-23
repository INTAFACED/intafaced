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

/** A TEST node with the limits of the real one: `RANGE` blocks for one contract, 100,000 for several. */
class TestNode {
  head = 1_200_000;
  down = false;
  moved: Moved[] = [];
  readonly asked: Array<{ from: number; to: number }> = [];
  server: Server | undefined;

  async start(): Promise<string> {
    this.server = createServer((req, res) => {
      let body = '';
      req.on('data', (part) => (body += part));
      req.on('end', () => {
        if (this.down) return void res.writeHead(503).end('{}');
        const { id, method, params } = REQUEST.parse(JSON.parse(body));
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ jsonrpc: '2.0', id, ...this.answer(method, params) }));
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  answer(method: string, params: unknown[]): { result: unknown } | { error: unknown } {
    if (method === 'eth_chainId') return { result: hex(CHAIN) };
    if (method === 'eth_blockNumber') return { result: hex(this.head) };
    if (method === 'eth_getBlockByNumber') return { result: { timestamp: hex(Number(params[0]) * 10) } };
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
}

let node: TestNode | undefined;
afterEach(() => void node?.server?.close());

async function open() {
  node = new TestNode();
  const clock = { now: NOW };
  const store = new MemoryProjectionStore(FOLLOWED);
  const indexer = new Indexer({ source: new NullChainSource(FOLLOWED), store, finalityDepth: 1, ingestEnabled: () => true });
  const tokens = [USDC, OTHER_USDC].map((address) => ({ address, symbol: 'USDC' }));
  const network = { chainId: CHAIN, rpcUrl: await node.start(), startHeight: START, logRange: RANGE, readsPerSecond: 1_000, tokens };
  const unused = async () => [];
  const router = createIndexerRouter({
    store,
    indexer,
    chainId: FOLLOWED,
    finalityDepth: 1,
    ingestEnabled: () => true,
    chainSource: 'null',
    explorer: { listLimit: { ok: true, limit: 2 }, blocks: unused, atHeight: unused, block: async () => null },
    address: { txs: unused, traced: async () => true, tokensBySymbol: unused },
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
    expect(first).toMatchObject({ asOfHeight: 1_200_000, nextCursor: null, coverage: { tokens: ['USDC'], since: START * 10 } });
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
});
