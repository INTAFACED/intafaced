import { afterEach, describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import { createEdgeContext } from '@intafaced/contracts';
import { MemoryChainSource } from './chain/memory-source.js';
import { Indexer } from './indexer.js';
import { MemoryProjectionStore } from './projection/memory-store.js';
import { createIndexerRouter } from './router.js';
import { registerIndexerPublicHttp } from './public-http.js';

const CHAIN_ID = 31_337;
const EDGE_SECRET = 'a-indexer-d26-p1-i3-edge-secret-long-enough';
const edgeContext = createEdgeContext({ secret: EDGE_SECRET, serviceName: 'svc-indexer' });

type TrpcWire = {
  result?: { data?: { json?: unknown } | unknown };
  error?: { message?: string; data?: { code?: string; httpStatus?: number } };
};


const apps: Array<ReturnType<typeof Fastify>> = [];

afterEach(async () => {
  while (apps.length > 0) {
    const app = apps.pop();
    if (app) await app.close();
  }
});

async function mountPublicDoor(indexer: Indexer, store: MemoryProjectionStore, chainSource: string) {
  const appRouter = createIndexerRouter({
    store,
    indexer,
    chainId: CHAIN_ID,
    finalityDepth: 1,
    ingestEnabled: () => true,
    chainSource,
  });
  const app = Fastify({ logger: false });
  await registerIndexerPublicHttp(app, {
    indexer,
    appRouter,
    serviceName: 'svc-indexer',
    ingestEnabled: () => true,
    dbPing: async () => {
    },
    createContext: ({ req }) => edgeContext(req),
  });
  await app.ready();
  apps.push(app);
  return app;
}

async function haltWithStaleBook() {
  const store = new MemoryProjectionStore(CHAIN_ID);
  const source = new MemoryChainSource(CHAIN_ID);
  source.append([{ kind: 'book_level', logIndex: 0, market: 'IFC-USD', side: 'bid', price: '100', quantity: '5' }]);
  for (let i = 0; i < 5; i++) source.append([]);

  const indexer = new Indexer({ source, store, finalityDepth: 1, ingestEnabled: () => true, startHeight: 0 });
  await indexer.sync();
  expect((await store.book('IFC-USD', 10)).bids).toHaveLength(1);

  source.reorg(0, [[], [], []]);
  await expect(indexer.sync()).rejects.toThrow(/deeper than retained history/);
  expect(indexer.halted).not.toBeNull();
  expect((await store.book('IFC-USD', 10)).bids).toHaveLength(1);
  return { indexer, store };
}

function regionHeaders(): Record<string, string> {
  return { 'x-intafaced-region': 'DE' };
}

async function getTrpc(app: ReturnType<typeof Fastify>, path: string, input: Record<string, unknown> = {}) {
  const qs = encodeURIComponent(JSON.stringify(input));
  const res = await app.inject({ method: 'GET', url: `/trpc/${path}?input=${qs}`, headers: regionHeaders() });
  return { statusCode: res.statusCode, body: res.json() as TrpcWire };
}

function trpcErrorCode(body: TrpcWire): string | undefined {
  return body.error?.data?.code;
}


describe('D26-P1-I3 Fastify door — halt refuses fake live books', () => {


  it('GET /trpc positions and the explorer reads refuse — not empty arrays that look live', async () => {
    const { indexer, store } = await haltWithStaleBook();
    const app = await mountPublicDoor(indexer, store, 'memory');
    const account = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

    for (const [path, input] of [
      ['positions', { account }],
      ['positions', { account, limit: 2 }],
      ['book', { market: 'IFC-USD' }],
      ['explorer.blocks.list', { chainId: CHAIN_ID }],
      ['explorer.address.txs', { chainId: CHAIN_ID, address: account }],
    ] as const) {
      const res = await getTrpc(app, path, input);
      expect(res.statusCode, path).toBe(503);
      expect(trpcErrorCode(res.body), path).toBe('SERVICE_UNAVAILABLE');
      expect(res.body.result, path).toBeUndefined();
    }
  });


});
