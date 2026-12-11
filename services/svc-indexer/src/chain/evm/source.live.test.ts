import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Address, Abi } from 'viem';
import { EvmChainSource } from './source.js';
import { ChainUnavailableError } from './availability.js';
import {
  DEV_CHAIN_ID,
  deployDevVenue,
  devChainClients,
  devChainReachable,
  devChainRequired,
  devRpcUrl,
  marketWord,
  scaled,
  type DevChainClients,
} from '../../../scripts/dev-venue.js';

const rpcUrl = devRpcUrl();
const reachable = await devChainReachable(rpcUrl);

if (!reachable && devChainRequired()) {
  throw new Error(`REQUIRE_EVM_CHAIN=1 but no EVM RPC answered at ${rpcUrl}. Start it with: docker compose up -d evm`);
}

const MARKET = 'ETH-USD';

interface RecordedCall {
  readonly method: string;
  readonly params: readonly unknown[];
}

async function recordingProxy(target: string): Promise<{ url: string; calls: RecordedCall[]; close: () => Promise<void> }> {
  const calls: RecordedCall[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : '';
      try {
        const parsed: unknown = JSON.parse(body);
        for (const entry of Array.isArray(parsed) ? parsed : [parsed]) {
          const call = entry as { method?: unknown; params?: unknown };
          if (typeof call.method === 'string') {
            calls.push({ method: call.method, params: Array.isArray(call.params) ? call.params : [] });
          }
        }
      } catch {
      }
      void fetch(target, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
        .then(async (upstream) => {
          const text = await upstream.text();
          res.writeHead(upstream.status, { 'content-type': 'application/json' });
          res.end(text);
        })
        .catch(() => {
          res.writeHead(502, { 'content-type': 'application/json' });
          res.end('{"error":"proxy upstream failed"}');
        });
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

if (!reachable) {
  describe.skip(`svc-indexer · EVM adapter (no chain at ${rpcUrl} — docker compose up -d evm)`, () => {
    it('skipped', () => undefined);
  });
} else {
  const clients: DevChainClients = devChainClients(rpcUrl, DEV_CHAIN_ID, 6);
  let venue: Address;
  let abi: Abi;
  let deploymentBlock: number;
  let source: EvmChainSource;

  beforeAll(async () => {
    const deployed = await deployDevVenue(clients);
    venue = deployed.address;
    abi = deployed.abi;
    deploymentBlock = deployed.deploymentBlock;
    source = new EvmChainSource({ chainId: DEV_CHAIN_ID, rpcUrl, venue });
  }, 60_000);

  async function publishAll(overrides: {
    price: string;
    quantity: string;
    fillQuantity: string;
    size: string;
    side?: number;
    takerSide?: number;
  }): Promise<number> {
    const hash = await clients.walletClient.writeContract({
      address: venue,
      abi,
      functionName: 'publishAll',
      args: [
        {
          market: marketWord(MARKET),
          side: overrides.side ?? 0,
          levelPrice: scaled(overrides.price),
          levelQuantity: scaled(overrides.quantity),
          maker: clients.deployer,
          taker: clients.deployer,
          fillPrice: scaled(overrides.price),
          fillQuantity: scaled(overrides.fillQuantity),
          takerSide: overrides.takerSide ?? 0,
          account: clients.deployer,
          size: scaled(overrides.size),
          entryPrice: scaled(overrides.price),
        },
      ],
      account: clients.walletClient.account!,
      chain: clients.walletClient.chain,
    });
    const receipt = await clients.publicClient.waitForTransactionReceipt({ hash });
    return Number(receipt.blockNumber);
  }

  describe('svc-indexer · EVM adapter — real blocks', () => {
    it('reads a head that is a real tip, not a guess', async () => {
      const head = await source.head();
      expect(head).not.toBeNull();
      expect(head!.height).toBeGreaterThanOrEqual(deploymentBlock);
      expect(head!.hash).toMatch(/^0x[0-9a-f]{64}$/);
    });

    it('produces blocks whose parentHash really is the previous block’s hash', async () => {
      const head = await source.head();
      const tip = await source.blockAt(head!.height);
      const parent = await source.blockAt(head!.height - 1);
      expect(tip!.parentHash).toBe(parent!.hash);
      expect(tip!.height).toBe(parent!.height + 1);
      expect(tip!.timestamp).toBeGreaterThan(0);
    });

    it('returns null above the tip — caught up is not an error', async () => {
      const head = await source.head();
      expect(await source.blockAt(head!.height + 5_000)).toBeNull();
    });

    it('normalises hashes to lowercase, so a hash compared two ways cannot differ', async () => {
      const head = await source.head();
      const block = await source.blockAt(head!.height);
      expect(block!.hash).toBe(block!.hash.toLowerCase());
      expect(block!.parentHash).toBe(block!.parentHash.toLowerCase());
    });
  });

  describe('svc-indexer · EVM adapter — real logs', () => {
    it('decodes a real block’s worth of logs into the three event kinds', async () => {
      const height = await publishAll({ price: '3000.5', quantity: '2.25', fillQuantity: '0.5', size: '0.5' });
      const block = await source.blockAt(height);

      expect(block!.events.map((e) => e.kind)).toEqual(['book_level', 'fill', 'position']);
      expect(block!.events[0]).toMatchObject({ market: MARKET, side: 'bid', price: '3000.5', quantity: '2.25' });
      expect(block!.events[1]).toMatchObject({ market: MARKET, price: '3000.5', quantity: '0.5', takerSide: 'buy' });
      expect(block!.events[2]).toMatchObject({ market: MARKET, size: '0.5', entryPrice: '3000.5' });
      expect(block!.events.map((e) => e.logIndex)).toEqual([0, 1, 2]);
    });

    it('carries eighteen decimal places through the chain intact', async () => {
      const height = await publishAll({
        price: '0.999999999999999999',
        quantity: '0.000000000000000001',
        fillQuantity: '0.000000000000000001',
        size: '-0.999999999999999999',
        side: 1,
        takerSide: 1,
      });
      const block = await source.blockAt(height);
      expect(block!.events[0]).toMatchObject({ side: 'ask', price: '0.999999999999999999', quantity: '0.000000000000000001' });
      expect(block!.events[2]).toMatchObject({ size: '-0.999999999999999999' });
    });

    /**
     * THE MOST IMPORTANT LINE IN THE ADAPTER, PINNED.
     *
     * Logs must be fetched by `blockHash`, never by `fromBlock`/`toBlock`.
     * Reading a header at height N and then logs "at height N" asks about height
     * N twice, and a reorg between the two calls has the node answer both
     * correctly about two different blocks — stapling branch B's logs onto branch
     * A's header. The result is a block that never existed, carrying a hash that
     * says it did, recorded canonical, with nothing left to detect it by.
     *
     * That race cannot be staged deterministically, so this asserts the SHAPE of
     * the call instead: it proves the adapter asks the reorg-safe question. It
     * does not prove the node is honest about it, which is not something a test
     * can establish. Without this, swapping the two is a one-line change nothing
     * in the suite notices.
     *
     * ── Recorded on the WIRE, and the first attempt was not ──────────────────
     *
     * The obvious way to do this is to wrap `source.client.request`. It does not
     * work, and worse, it does not work SILENTLY: viem's `createPublicClient`
     * builds a base client and then `.extend()`s it, which returns a NEW object
     * whose actions have closed over the base. Patching the extended client's
     * `request` therefore intercepts nothing, `requests` stays empty, and the
     * assertion fails for a reason that has nothing to do with the adapter.
     *
     * So the recording happens in a proxy the adapter actually talks to. That is
     * strictly better evidence anyway: it asserts what goes over the wire rather
     * than what a client object was asked to do.
     */
    it('fetches logs by block hash, never by block number', async () => {
      const proxy = await recordingProxy(rpcUrl);
      try {
        const proxied = new EvmChainSource({ chainId: DEV_CHAIN_ID, rpcUrl: proxy.url, venue });
        const head = await proxied.head();
        await proxied.blockAt(head!.height);
      } finally {
        await proxy.close();
      }

      const getLogs = proxy.calls.filter((r) => r.method === 'eth_getLogs');
      expect(getLogs).toHaveLength(1);
      const filter = getLogs[0]!.params[0] as Record<string, unknown>;
      expect(filter).toHaveProperty('blockHash');
      expect(filter).not.toHaveProperty('fromBlock');
      expect(filter).not.toHaveProperty('toBlock');
      expect(String(filter.address).toLowerCase()).toBe(venue.toLowerCase());
      expect(proxy.calls.map((c) => c.method)).toContain('eth_getBlockByNumber');
    });

    it('ignores a log it does not claim, and still projects the rest of the block', async () => {
      const hash = await clients.walletClient.writeContract({
        address: venue,
        abi,
        functionName: 'emitUnrelated',
        args: [7n],
        account: clients.walletClient.account!,
        chain: clients.walletClient.chain,
      });
      const receipt = await clients.publicClient.waitForTransactionReceipt({ hash });
      const block = await source.blockAt(Number(receipt.blockNumber));
      expect(block).not.toBeNull();
      expect(block!.events).toEqual([]);
    });

    it('reads only the configured venue’s logs', async () => {
      const other = await deployDevVenue(clients);
      const hash = await clients.walletClient.writeContract({
        address: other.address,
        abi: other.abi,
        functionName: 'publishLevel',
        args: [marketWord('IMPOSTOR'), 0, scaled('1'), scaled('1')],
        account: clients.walletClient.account!,
        chain: clients.walletClient.chain,
      });
      const receipt = await clients.publicClient.waitForTransactionReceipt({ hash });

      const block = await source.blockAt(Number(receipt.blockNumber));
      expect(block!.events).toEqual([]);

      const otherSource = new EvmChainSource({ chainId: DEV_CHAIN_ID, rpcUrl, venue: other.address });
      const seen = await otherSource.blockAt(Number(receipt.blockNumber));
      expect(seen!.events).toHaveLength(1);
      expect(seen!.events[0]).toMatchObject({ market: 'IMPOSTOR' });
    }, 60_000);
  });

  describe('svc-indexer · EVM adapter — refusals, never an empty answer', () => {
    it('refuses when the venue address holds no code', async () => {
      const absent = new EvmChainSource({
        chainId: DEV_CHAIN_ID,
        rpcUrl,
        venue: '0x000000000000000000000000000000000000dEaD',
      });
      await expect(absent.head()).rejects.toMatchObject({ code: 'indexer.venue_not_deployed' });

      const probe = await absent.probe();
      expect(probe).toMatchObject({
        reachable: true,
        venueDeployed: false,
        refusalCode: 'indexer.venue_not_deployed',
      });
      await expect(absent.blockAt(1)).rejects.toMatchObject({ code: 'indexer.venue_not_deployed' });

      const logs = await absent.client.getLogs({ address: '0x000000000000000000000000000000000000dEaD' });
      expect(logs).toEqual([]);
    });

    it('refuses a venue address of zero at construction, before any RPC call', () => {
      expect(() => new EvmChainSource({ chainId: DEV_CHAIN_ID, rpcUrl, venue: '0x0000000000000000000000000000000000000000' })).toThrow(
        ChainUnavailableError,
      );
    });

    it('refuses an RPC that is answering for a different chain', async () => {
      const wrongChain = new EvmChainSource({ chainId: DEV_CHAIN_ID + 1, rpcUrl, venue });
      await expect(wrongChain.head()).rejects.toMatchObject({ code: 'indexer.chain_id_mismatch' });

      const probe = await wrongChain.probe();
      expect(probe).toMatchObject({ reachable: false, observedChainId: null, refusalCode: 'indexer.chain_id_mismatch' });
      expect(probe.reason).toContain(String(DEV_CHAIN_ID));
    });

    it('throws rather than returning null when the endpoint is dead', async () => {
      const dead = new EvmChainSource({ chainId: DEV_CHAIN_ID, rpcUrl: 'http://127.0.0.1:1', venue, requestTimeoutMs: 2_000 });
      await expect(dead.head()).rejects.toMatchObject({ code: 'indexer.chain_unreachable' });
      await expect(dead.blockAt(1)).rejects.toMatchObject({ code: 'indexer.chain_unreachable' });

      const probe = await dead.probe();
      expect(probe).toMatchObject({ reachable: false, chainHeight: null, venueDeployed: false, refusalCode: 'indexer.chain_unreachable' });
    }, 30_000);
  });

  describe('svc-indexer · EVM adapter — the staleness probe', () => {
    it('reports the chain’s own tip, verified rather than configured', async () => {
      const probe = await source.probe();
      expect(probe).toMatchObject({ kind: 'evm', reachable: true, observedChainId: DEV_CHAIN_ID, venueDeployed: true });
      expect(probe.chainHeight).toBeGreaterThanOrEqual(deploymentBlock);
      expect(probe.refusalCode).toBeNull();

      const before = probe.chainHeight!;
      await publishAll({ price: '1', quantity: '1', fillQuantity: '1', size: '1' });
      expect((await source.probe()).chainHeight!).toBeGreaterThan(before);
    });
  });
}
