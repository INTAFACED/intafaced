import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import type { Address, Hex } from 'viem';
import { EvmChainSource } from './source.js';

/**
 * CONSTRUCTION AND DEAD-ENDPOINT REFUSALS — always on, no anvil.
 *
 * The live suite (`source.live.test.ts`) already asserts these shapes, but
 * only when a chain answers at boot. Without that gate, a dark or dead chain
 * would leave the promise unproven on every clean clone and every CI run that
 * does not bring anvil up first.
 *
 * These tests need no JSON-RPC answer:
 *   · empty URL / zero venue are pure constructor checks
 *   · a dead TCP port is enough to force `head()` / `blockAt()` through the real
 *     transport and prove the refusal is a throw, not `null`
 *   · getLogs answer binding is pure over log shapes
 */

const VENUE: Address = '0x1111111111111111111111111111111111111111';
const ZERO: Address = '0x0000000000000000000000000000000000000000';
const HASH: Hex = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const OTHER: Hex = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

/** A port nothing is listening on — bound to learn the number, then released. */
async function closedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (typeof address === 'string' || address === null) {
        server.close();
        reject(new Error('no port'));
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
  });
}

/**
 * A node that answers, with no code at the venue, and getLogs [] forever.
 *
 * This is the suiteDeployed-worse shape: eth_getLogs succeeds with an empty
 * array. Without #verifyVenue the adapter would return a block with events: []
 * and the projection would paint a confident empty book. Always-on — no anvil.
 */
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
  /** The chain id the endpoint answers with; change it to play a proxy or fleet swap. */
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
        // viem's HTTP agent keep-alives; without this, vitest waits on open
        // sockets and CI Tests never finish (observed on #2232).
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

      // The same URL now answers for chain 1 (a proxy or fleet swap). A latch on the first success would miss it.
      rpc.answers.chainId = '0x1';
      await expect(source.assertChainId()).rejects.toMatchObject({ code: 'indexer.chain_id_mismatch' });
      expect(rpc.methods.filter((m) => m === 'eth_chainId')).toHaveLength(3);
    } finally {
      await rpc.close();
    }
  }, 30_000);
});

/**
 * `status.chain` is public, and an RPC URL often carries its key in the
 * path, the query or the user part. The probe answer, its `reason` included,
 * names the endpoint only by its credential-free form (scheme and host).
 */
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
    const port = await closedPort();
    const origin = `http://127.0.0.1:${port}`;
    const source = new EvmChainSource({ chainId: 31337, rpcUrl: keyed(origin), venue: VENUE, requestTimeoutMs: 2_000 });
    const probe = await source.probe();
    expect(probe).toMatchObject({ reachable: false, refusalCode: 'indexer.chain_unreachable', rpcUrl: origin });
    expect(JSON.stringify(probe)).not.toContain(KEY);
  }, 30_000);
});
