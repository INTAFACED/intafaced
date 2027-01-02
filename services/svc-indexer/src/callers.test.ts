import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_SCOPES, type Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { procedureCallers } from '@intafaced/contracts/trpc';
import { MemoryChainSource, NullChainSource } from './chain/memory-source.js';
import type { AddressTxFact } from './explorer/address.js';
import { parseExplorerListLimit } from './explorer/blocks.js';
import { Indexer } from './indexer.js';
import { MemoryProjectionStore } from './projection/memory-store.js';
import { registerIndexerPublicHttp } from './public-http.js';
import { createIndexerRouter } from './router.js';
import { CHAIN_ID } from './testing/conformance.js';

const TEST_NOW_MS = Date.parse('2026-12-25T00:00:00.000Z');
const SECRET = 'an-indexer-callers-test-edge-secret-len';
const USER = '11111111-1111-4111-8111-111111111111';
const ACCOUNT = '0x' + 'a'.repeat(40);
const VENUE = '0x' + 'b'.repeat(40);

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-indexer' });

function sessionPrincipal(): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: [...SESSION_SCOPES],
    tier: 'full',
    mfa: true,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
  } as Principal;
}

function anonCtx(region = 'DE') {
  return edgeContext({ headers: { 'x-intafaced-region': region }, id: 'callers-anon' });
}

function signedCtx(region = 'DE') {
  const raw = encodePrincipal(sessionPrincipal());
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, region),
      'x-intafaced-region': region,
    },
    id: 'callers-signed',
  });
}

function signedHeaders(region: string | null): Record<string, string> {
  if (region === null) return {};
  const raw = encodePrincipal(sessionPrincipal());
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, region),
    'x-intafaced-region': region,
  };
}

async function makeWired() {
  const store = new MemoryProjectionStore(CHAIN_ID);
  const source = new MemoryChainSource(CHAIN_ID);
  source.append([]);
  const indexer = new Indexer({ source, store, finalityDepth: 2, ingestEnabled: () => true, startHeight: 0 });
  await indexer.sync();

  const readAccount = vi.fn(async () => ({ balanceWei: 42n, isContract: false }));
  const readTxs = vi.fn(async (): Promise<AddressTxFact[]> => []);
  const readTraced = vi.fn(async () => true);

  const router = createIndexerRouter({
    store,
    indexer,
    chainId: CHAIN_ID,
    chainSource: 'evm',
    venue: VENUE,
    claimLiveClob: false,
    explorer: { listLimit: parseExplorerListLimit('25') },
    address: { txs: readTxs, traced: readTraced },
    addressPage: { state: { account: readAccount } },
  });

  return { store, indexer, router, readAccount, readTxs, readTraced };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const STAYING_PATHS = ['explorer.address.summary', 'explorer.address.txs'] as const;

describe('svc-indexer callers', () => {
  it('mounts only the two live customer procedures and every procedure declares its caller rule', async () => {
    const { router } = await makeWired();
    const rows = procedureCallers(router as never);
    expect(rows.filter((r) => r.caller === undefined)).toEqual([]);
    expect(rows).toEqual([
      { path: 'explorer.address.summary', type: 'query', caller: 'jurisdiction' },
      { path: 'explorer.address.txs', type: 'query', caller: 'jurisdiction' },
    ]);
  });

  it('serves both staying doors permissionlessly to anonymous and signed callers in an open region', async () => {
    const { router } = await makeWired();
    for (const ctx of [anonCtx('DE'), signedCtx('DE')]) {
      const caller = router.createCaller(ctx);
      await expect(caller.explorer.address.summary({ chainId: CHAIN_ID, address: ACCOUNT })).resolves.toEqual({
        kind: 'account',
        balance: '42',
        asOfHeight: 0,
        asOf: new Date(TEST_NOW_MS).toISOString(),
      });
      await expect(caller.explorer.address.txs({ chainId: CHAIN_ID, address: ACCOUNT })).resolves.toEqual({
        rows: [],
        nextCursor: null,
        traced: true,
        asOf: new Date(TEST_NOW_MS).toISOString(),
        asOfHeight: 0,
        networkHeight: 0,
      });
    }
  });

  // Catches: an answer that reads as whole while the service has read only the first part of the network.
  it('says how far the network is while it is still being read, and that it caught up', async () => {
    const store = new MemoryProjectionStore(CHAIN_ID);
    const source = new MemoryChainSource(CHAIN_ID);
    for (let block = 0; block < 5; block++) source.append([]);
    const indexer = new Indexer({ source, store, finalityDepth: 2, batchSize: 2, ingestEnabled: () => true, startHeight: 0 });
    const router = createIndexerRouter({
      store,
      indexer,
      chainId: CHAIN_ID,
      chainSource: 'evm',
      venue: VENUE,
      explorer: { listLimit: parseExplorerListLimit('25') },
      address: { txs: async () => [], traced: async () => true },
    });
    const heights = async () => {
      const { asOfHeight, networkHeight } = await router
        .createCaller(anonCtx('DE'))
        .explorer.address.txs({ chainId: CHAIN_ID, address: ACCOUNT });
      return [asOfHeight, networkHeight];
    };
    expect(await heights()).toEqual([null, null]);
    await indexer.sync();
    const [read, network] = await heights();
    expect(read).toBeLessThan(network!);
    await indexer.sync();
    await indexer.sync();
    expect(await heights()).toEqual([network, network]);
  });

  it.each([
    ['US', 'The United States is not served at launch.'],
    ['CA-ON', 'Ontario, Canada is not served at launch.'],
  ] as const)('refuses closed region %s on both staying doors before reading projection or node', async (region, message) => {
    const { store, router, readAccount, readTxs, readTraced } = await makeWired();
    const readHead = vi.spyOn(store, 'head');

    for (const ctx of [anonCtx(region), signedCtx(region)]) {
      const caller = router.createCaller(ctx);
      await expect(caller.explorer.address.summary({ chainId: CHAIN_ID, address: ACCOUNT })).rejects.toMatchObject({
        code: 'FORBIDDEN',
        message,
        cause: { decision: { code: 'denied.region_blocked' } },
      });
      await expect(caller.explorer.address.txs({ chainId: CHAIN_ID, address: ACCOUNT })).rejects.toMatchObject({
        code: 'FORBIDDEN',
        message,
        cause: { decision: { code: 'denied.region_blocked' } },
      });
    }

    expect(readHead).not.toHaveBeenCalled();
    expect(readAccount).not.toHaveBeenCalled();
    expect(readTxs).not.toHaveBeenCalled();
    expect(readTraced).not.toHaveBeenCalled();
  });

  it('refuses both staying doors when screening is unconfigured and fail-closed', async () => {
    const { store, router, readAccount, readTxs } = await makeWired();
    const readHead = vi.spyOn(store, 'head');

    vi.stubEnv('INTAFACED_UNSIGNED_SANCTIONS_ROWS', 'off');
    vi.stubEnv('INTAFACED_SANCTIONS_REGIONS', undefined);
    vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', undefined);
    vi.stubEnv('INTAFACED_REGION_FAIL_CLOSED', undefined);

    for (const ctx of [anonCtx('DE'), signedCtx('DE')]) {
      const caller = router.createCaller(ctx);
      await expect(caller.explorer.address.summary({ chainId: CHAIN_ID, address: ACCOUNT })).rejects.toMatchObject({
        code: 'FORBIDDEN',
        cause: { decision: { code: 'denied.screening_unconfigured' } },
      });
      await expect(caller.explorer.address.txs({ chainId: CHAIN_ID, address: ACCOUNT })).rejects.toMatchObject({
        code: 'FORBIDDEN',
        cause: { decision: { code: 'denied.screening_unconfigured' } },
      });
    }

    expect(readHead).not.toHaveBeenCalled();
    expect(readAccount).not.toHaveBeenCalled();
    expect(readTxs).not.toHaveBeenCalled();
  });

  it('refuses unresolved region XX on both staying doors when region fail-closed is enabled', async () => {
    const { store, router, readAccount, readTxs } = await makeWired();
    const readHead = vi.spyOn(store, 'head');

    vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', 'off');
    vi.stubEnv('INTAFACED_REGION_FAIL_CLOSED', 'on');

    const caller = router.createCaller(anonCtx('XX'));
    await expect(caller.explorer.address.summary({ chainId: CHAIN_ID, address: ACCOUNT })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      cause: { decision: { code: 'denied.region_unknown' } },
    });
    await expect(caller.explorer.address.txs({ chainId: CHAIN_ID, address: ACCOUNT })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      cause: { decision: { code: 'denied.region_unknown' } },
    });

    expect(readHead).not.toHaveBeenCalled();
    expect(readAccount).not.toHaveBeenCalled();
    expect(readTxs).not.toHaveBeenCalled();
  });

  it('enforces serving, unwired, list-limit, and input validation guards on the staying doors', async () => {
    const store = new MemoryProjectionStore(CHAIN_ID);
    const indexer = new Indexer({ source: new NullChainSource(CHAIN_ID), store, finalityDepth: 64, ingestEnabled: () => true });

    const nullChainCaller = createIndexerRouter({
      store,
      indexer,
      chainId: CHAIN_ID,
      chainSource: 'null',
      explorer: { listLimit: parseExplorerListLimit('25') },
      address: { txs: async () => [], traced: async () => true },
      addressPage: { state: { account: async () => ({ balanceWei: 0n, isContract: false }) } },
    }).createCaller(anonCtx('DE'));
    await expect(nullChainCaller.explorer.address.summary({ chainId: CHAIN_ID, address: ACCOUNT })).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });
    await expect(nullChainCaller.explorer.address.txs({ chainId: CHAIN_ID, address: ACCOUNT })).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });

    const unwiredCaller = createIndexerRouter({
      store,
      indexer,
      chainId: CHAIN_ID,
      chainSource: 'evm',
    }).createCaller(anonCtx('DE'));
    await expect(unwiredCaller.explorer.address.summary({ chainId: CHAIN_ID, address: ACCOUNT })).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });
    await expect(unwiredCaller.explorer.address.txs({ chainId: CHAIN_ID, address: ACCOUNT })).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });

    const unsetLimitCaller = createIndexerRouter({
      store,
      indexer,
      chainId: CHAIN_ID,
      chainSource: 'evm',
      explorer: { listLimit: parseExplorerListLimit(undefined) },
      address: { txs: async () => [], traced: async () => true },
    }).createCaller(anonCtx('DE'));
    await expect(unsetLimitCaller.explorer.address.txs({ chainId: CHAIN_ID, address: ACCOUNT })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    await expect(unsetLimitCaller.explorer.address.txs({ chainId: CHAIN_ID, address: 'not-an-address' })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });

  it('serves public HTTP /health and /ready probes and returns 404 for retired tRPC procedures', async () => {
    const { indexer, router } = await makeWired();
    let dbOk = true;
    const app = Fastify({ maxParamLength: 5_000, genReqId: () => 'callers-http' });
    await registerIndexerPublicHttp(app, {
      indexer,
      appRouter: router,
      serviceName: 'svc-indexer',
      ingestEnabled: () => true,
      venue: VENUE,
      claimLiveClob: false,
      dbPing: async () => {
        if (!dbOk) throw new Error('db down');
      },
      createContext: ({ req }) => edgeContext(req),
    });
    await app.ready();

    try {
      for (const region of [null, 'DE', 'US', 'XX']) {
        const health = await app.inject({ method: 'GET', url: '/health', headers: signedHeaders(region) });
        expect(health.statusCode).toBe(200);
        expect(health.json()).toEqual({
          ok: true,
          service: 'svc-indexer',
          ingestEnabled: true,
          clob: { live: false, kind: 'unpublished', reserves: false },
          chain: { status: 'unprobed', code: 'indexer.chain_unprobed', observedChainId: null },
        });
      }

      const readyOk = await app.inject({ method: 'GET', url: '/ready' });
      expect(readyOk.statusCode).toBe(200);
      expect(readyOk.json()).toEqual({
        ready: true,
        clob: { live: false, kind: 'unpublished', reserves: false },
      });

      dbOk = false;
      const readyDown = await app.inject({ method: 'GET', url: '/ready' });
      expect(readyDown.statusCode).toBe(503);
      expect(readyDown.json()).toMatchObject({ ready: false, reason: 'db down' });

      for (const path of STAYING_PATHS) {
        const input = encodeURIComponent(JSON.stringify({ chainId: CHAIN_ID, address: ACCOUNT }));
        const ok = await app.inject({ method: 'GET', url: `/trpc/${path}?input=${input}`, headers: signedHeaders('DE') });
        expect(ok.statusCode).toBe(200);
        const denied = await app.inject({ method: 'GET', url: `/trpc/${path}?input=${input}`, headers: signedHeaders('US') });
        expect(denied.statusCode).toBe(403);
      }

      for (const retired of [
        'status',
        'book',
        'positions',
        'explorer.blocks.list',
        'explorer.blocks.get',
        'explorer.txs.list',
        'explorer.address.holdings',
        'explorer.address.internal',
        'explorer.address.balanceAt',
        'explorer.tokens.bySymbol',
        'explorer.pools.list',
        'explorer.pools.get',
        'explorer.pools.swaps',
        'explorer.tx.get',
        'explorer.tx.networks',
      ]) {
        const res = await app.inject({ method: 'GET', url: `/trpc/${retired}` });
        expect(res.statusCode).toBe(404);
      }
    } finally {
      await app.close();
    }
  });
});
