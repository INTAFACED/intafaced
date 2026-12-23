import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Address } from 'viem';
import { EvmChainSource } from './source.js';
import {
  DEV_CHAIN_ID,
  deployDevVenue,
  devChainClients,
  devChainReachable,
  devChainRequired,
  devRpcUrl,
  type DevChainClients,
} from '../../../scripts/dev-venue.js';

const rpcUrl = devRpcUrl();
const reachable = await devChainReachable(rpcUrl);

if (!reachable && devChainRequired()) {
  throw new Error(`REQUIRE_EVM_CHAIN=1 but no EVM RPC answered at ${rpcUrl}. Start it with: docker compose up -d evm`);
}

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
      } catch {}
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

  beforeAll(async () => {
    const deployed = await deployDevVenue(clients);
    venue = deployed.address;
  }, 60_000);

  describe('svc-indexer · EVM adapter — real logs', () => {
    // External: a node answers header and logs queries by height independently, so a reorg between the two calls mixes branches; logs must be fetched by blockHash.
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
  });
}
