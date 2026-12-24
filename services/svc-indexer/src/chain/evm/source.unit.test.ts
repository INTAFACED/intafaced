import { createServer as createHttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import type { Address, Hex } from 'viem';
import { Indexer } from '../../indexer.js';
import { MemoryProjectionStore } from '../../projection/memory-store.js';
import { EvmChainSource } from './source.js';

const VENUE: Address = '0x1111111111111111111111111111111111111111';
const ZERO: Address = '0x0000000000000000000000000000000000000000';
const HASH: Hex = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const OTHER: Hex = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

/** External: IANA assigns port 4 to nothing and no system hands it out, so no parallel test's server is ever on it. fetch() tries it, and refuses 1, 7 and 9 before it connects. */
const CLOSED_PORT = 4;

function missingVenueBlock() {
  return {
    number: '0x1',
    hash: HASH,
    parentHash: OTHER,
    timestamp: '0x64',
    transactions: [],
    miner: ZERO,
    nonce: '0x0000000000000000',
    sha3Uncles: HASH,
    logsBloom: `0x${'0'.repeat(512)}`,
    stateRoot: HASH,
    receiptsRoot: HASH,
    transactionsRoot: HASH,
    difficulty: '0x0',
    gasLimit: '0x1c9c380',
    gasUsed: '0x0',
    extraData: '0x',
    mixHash: HASH,
    size: '0x200',
    totalDifficulty: '0x0',
    uncles: [],
    baseFeePerGas: '0x1',
  };
}

function rpcResultFor(method: string, chainId: string): unknown {
  if (method === 'eth_chainId') return chainId;
  if (method === 'eth_blockNumber') return '0x1';
  if (method === 'eth_getCode') return '0x';
  if (method === 'eth_getLogs') return [];
  if (method === 'eth_getBlockByNumber' || method === 'eth_getBlockByHash') return missingVenueBlock();
  return null;
}

async function missingVenueRpc(): Promise<{
  url: string;
  methods: string[];
  answers: { chainId: string };
  close: () => Promise<void>;
}> {
  const methods: string[] = [];
  const answers = { chainId: '0x7a69' };
  const server = createHttpServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const raw = chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : '';
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        res.writeHead(400);
        res.end();
        return;
      }
      const batch = Array.isArray(parsed);
      const entries = batch ? parsed : [parsed];
      const replies = (entries as Array<{ id?: unknown; method?: unknown }>).map((entry) => {
        const method = typeof entry.method === 'string' ? entry.method : 'unknown';
        methods.push(method);
        return { jsonrpc: '2.0', id: entry.id ?? 1, result: rpcResultFor(method, answers.chainId) };
      });
      res.writeHead(200, { 'content-type': 'application/json', connection: 'close' });
      res.end(JSON.stringify(batch ? replies : replies[0]));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    methods,
    answers,
    close: () =>
      new Promise((resolve, reject) => {
        if (typeof server.closeAllConnections === 'function') {
          server.closeAllConnections();
        }
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

describe('EvmChainSource · the chain id is re-asked every pass, never latched', () => {
  it('asks eth_chainId on each assertChainId() and refuses an endpoint that later answers for another chain', async () => {
    const rpc = await missingVenueRpc();
    try {
      const source = new EvmChainSource({ chainId: 31337, rpcUrl: rpc.url, venue: VENUE, requestTimeoutMs: 5_000 });
      await expect(source.assertChainId()).resolves.toBe(31337);
      await expect(source.assertChainId()).resolves.toBe(31337);
      expect(rpc.methods.filter((m) => m === 'eth_chainId')).toHaveLength(2);

      rpc.answers.chainId = '0x1';
      await expect(source.assertChainId()).rejects.toMatchObject({ code: 'indexer.chain_id_mismatch' });
      expect(rpc.methods.filter((m) => m === 'eth_chainId')).toHaveLength(3);
    } finally {
      await rpc.close();
    }
  }, 30_000);
});

describe('EvmChainSource · the probe answer never carries the RPC key (#7469)', () => {
  const KEY = 'sk_live_probe_7469';
  const keyed = (origin: string) => origin.replace('http://', `http://user:${KEY}@`) + `/v2/${KEY}?apikey=${KEY}`;

  it('a reachable node: rpcUrl and reason name scheme and host only', async () => {
    const rpc = await missingVenueRpc();
    try {
      const source = new EvmChainSource({ chainId: 31337, rpcUrl: keyed(rpc.url), venue: VENUE, requestTimeoutMs: 5_000 });
      const probe = await source.probe();
      expect(probe).toMatchObject({ reachable: true, refusalCode: 'indexer.venue_not_deployed', rpcUrl: rpc.url });
      expect(JSON.stringify(probe)).not.toContain(KEY);
    } finally {
      await rpc.close();
    }
  }, 30_000);

  it('a dead node: the refusal reason does not repeat the key from the transport error', async () => {
    const origin = `http://127.0.0.1:${CLOSED_PORT}`;
    const source = new EvmChainSource({ chainId: 31337, rpcUrl: keyed(origin), venue: VENUE, requestTimeoutMs: 2_000 });
    const probe = await source.probe();
    expect(probe).toMatchObject({ reachable: false, refusalCode: 'indexer.chain_unreachable', rpcUrl: origin });
    expect(JSON.stringify(probe)).not.toContain(KEY);
  }, 30_000);
});

describe('Indexer + EvmChainSource · sync avoids redundant RPCs per empty block', () => {
  it('verifies chainId and venue once per sync pass and reuses the latest empty header without eth_getLogs', async () => {
    const H0: Hex = '0x0000000000000000000000000000000000000000000000000000000000000000';
    const H1: Hex = '0x1111111111111111111111111111111111111111111111111111111111111111';
    const H2: Hex = '0x2222222222222222222222222222222222222222222222222222222222222222';
    const makeBlock = (num: number, hash: Hex, parentHash: Hex) => ({
      ...missingVenueBlock(),
      number: `0x${num.toString(16)}`,
      hash,
      parentHash,
      timestamp: `0x${(100 + num).toString(16)}`,
    });
    const blocks = new Map<string, ReturnType<typeof makeBlock>>([
      ['0x0', makeBlock(0, H0, OTHER)],
      ['0x1', makeBlock(1, H1, H0)],
    ]);
    let tip = '0x1';
    let httpRequests = 0;
    const methods: string[] = [];

    const server = createHttpServer((req, res) => {
      httpRequests += 1;
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const batch = Array.isArray(parsed);
        const entries: unknown[] = batch ? parsed : [parsed];
        const replies = entries.map((raw) => {
          const entry = typeof raw === 'object' && raw !== null ? raw : {};
          const id = 'id' in entry ? entry.id : 1;
          const method = 'method' in entry && typeof entry.method === 'string' ? entry.method : 'unknown';
          const params = 'params' in entry && Array.isArray(entry.params) ? entry.params : [];
          methods.push(method);
          let result: unknown = null;
          if (method === 'eth_chainId') result = '0x7a69';
          else if (method === 'eth_getCode') result = '0x6001';
          else if (method === 'eth_getLogs') result = [];
          else if (method === 'eth_getBlockByNumber') {
            const tag = String(params[0] ?? '');
            result = blocks.get(tag === 'latest' ? tip : tag) ?? null;
          }
          return { jsonrpc: '2.0', id, result };
        });
        res.writeHead(200, { 'content-type': 'application/json', connection: 'close' });
        res.end(JSON.stringify(batch ? replies : replies[0]));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    try {
      const source = new EvmChainSource({
        chainId: 31337,
        rpcUrl: `http://127.0.0.1:${port}`,
        venue: VENUE,
        requestTimeoutMs: 5_000,
      });
      const store = new MemoryProjectionStore(31337);
      const indexer = new Indexer({ source, store, finalityDepth: 64, ingestEnabled: () => true, startHeight: 0 });

      const first = await indexer.sync();
      expect(first.blocksApplied).toBe(2);
      expect(first.caughtUp).toBe(true);
      expect(methods.filter((m) => m === 'eth_getLogs')).toHaveLength(0);

      // Idle pass at the same tip: 1 batched HTTP request (chainId + getCode + latest), zero blockAt calls.
      methods.length = 0;
      httpRequests = 0;
      const idle = await indexer.sync();
      expect(idle.blocksApplied).toBe(0);
      expect(idle.caughtUp).toBe(true);
      expect(httpRequests).toBe(1);
      expect(methods.sort()).toEqual(['eth_chainId', 'eth_getBlockByNumber', 'eth_getCode']);

      // Advance by 1 empty block: 1 batched HTTP request total, header reused from head(), zero eth_getLogs.
      blocks.set('0x2', makeBlock(2, H2, H1));
      tip = '0x2';
      methods.length = 0;
      httpRequests = 0;
      const step = await indexer.sync();
      expect(step.blocksApplied).toBe(1);
      expect(step.caughtUp).toBe(true);
      expect(step.head?.hash).toBe(H2);
      expect(httpRequests).toBe(1);
      expect(methods.sort()).toEqual(['eth_chainId', 'eth_getBlockByNumber', 'eth_getCode']);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  }, 30_000);
});
