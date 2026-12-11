import { describe, expect, it, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { MemoryProjectionStore } from './projection/memory-store.js';
import { MemoryChainSource, NullChainSource } from './chain/memory-source.js';
import { Indexer } from './indexer.js';
import { createIndexerRouter } from './router.js';
import { indexerHealthHonesty } from './health-honesty.js';
import { CHAIN_ID } from './testing/conformance.js';

process.env.INTAFACED_UNSIGNED_SANCTIONS_ROWS = 'off';

const SECRET = 'an-indexer-mount-test-edge-secret-length';
const USER = '11111111-1111-4111-8111-111111111111';

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-indexer' });

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: [],
    tier: 'none',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  } as Principal;
}

const anonymous = (region = 'DE') => edgeContext({ headers: { 'x-intafaced-region': region }, id: 'req-anon' });

function signed(p: Principal = principal(), region = 'DE') {
  const raw = encodePrincipal(p);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': region,
    },
    id: 'req-signed',
  });
}


async function seeded() {
  const store = new MemoryProjectionStore(CHAIN_ID);
  const source = new MemoryChainSource(CHAIN_ID);
  source.append([
    { kind: 'book_level', logIndex: 0, market: 'IFC-USD', side: 'bid', price: '100', quantity: '5' },
    { kind: 'book_level', logIndex: 1, market: 'IFC-USD', side: 'ask', price: '101', quantity: '2' },
    {
      kind: 'fill',
      logIndex: 2,
      market: 'IFC-USD',
      price: '100.5',
      quantity: '1.5',
      takerSide: 'buy',
      maker: '0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      taker: '0xBBbBbBBbbBbBbbBbbbbbBBbBbbbbBbBbBbbBBbB0',
    },
    {
      kind: 'position',
      logIndex: 3,
      market: 'IFC-USD',
      account: '0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      size: '-1.5',
      entryPrice: '100.5',
    },
  ]);

  const indexer = new Indexer({ source, store, finalityDepth: 64, ingestEnabled: () => true, startHeight: 0 });
  await indexer.sync();

  return createIndexerRouter({
    store,
    indexer,
    chainId: CHAIN_ID,
    finalityDepth: 64,
    ingestEnabled: () => true,
    chainSource: 'memory',
  });
}

describe('svc-indexer mount — §22 permissionless reads', () => {
  it('refuses a signed request with unconfigured screening before reading the projection', async () => {
    const store = new MemoryProjectionStore(CHAIN_ID);
    const read = vi.spyOn(store, 'book');
    const indexer = new Indexer({ source: new NullChainSource(CHAIN_ID), store, finalityDepth: 64, ingestEnabled: () => false });
    const router = createIndexerRouter({
      store,
      indexer,
      chainId: CHAIN_ID,
      finalityDepth: 64,
      ingestEnabled: () => false,
      chainSource: 'memory',
    });
    vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', undefined);
    vi.stubEnv('INTAFACED_REGION_FAIL_CLOSED', undefined);
    try {
      await expect(router.createCaller(signed()).book({ market: 'IFC-USD', depth: 10 })).rejects.toMatchObject({
        code: 'FORBIDDEN',
        cause: { decision: { code: 'denied.screening_unconfigured' } },
      });
      expect(read).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });


  it('serves positions anonymously, with money as decimal strings', async () => {
    const caller = (await seeded()).createCaller(anonymous());

    const positions = await caller.positions({
      account: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      limit: 10,
    });
    expect(positions[0]).toMatchObject({ size: '-1.5', entryPrice: '100.5' });
    expect(typeof positions[0]!.size).toBe('string');
    expect(typeof positions[0]!.entryPrice).toBe('string');

    await expect(caller.positions({ account: '0x0000000000000000000000000000000000000001', limit: 10 })).resolves.toEqual([]);
  });




});



describe('svc-indexer mount — status is honest', () => {






  it('refuses book/fills/positions when halted — status still answers', async () => {
    const store = new MemoryProjectionStore(CHAIN_ID);
    const source = new MemoryChainSource(CHAIN_ID);
    source.append([{ kind: 'book_level', logIndex: 0, market: 'IFC-USD', side: 'bid', price: '100', quantity: '5' }]);
    for (let i = 0; i < 5; i++) source.append([]);

    const indexer = new Indexer({ source, store, finalityDepth: 1, ingestEnabled: () => true, startHeight: 0 });
    await indexer.sync();
    expect((await store.book('IFC-USD', 10)).bids).toHaveLength(1);

    source.reorg(0, [[], [], []]);
    await expect(indexer.sync()).rejects.toThrow(/deeper than retained history/);

    const caller = createIndexerRouter({
      store,
      indexer,
      chainId: CHAIN_ID,
      finalityDepth: 1,
      ingestEnabled: () => true,
      chainSource: 'memory',
    }).createCaller(anonymous());

    await expect(caller.status()).resolves.toMatchObject({
      halted: expect.objectContaining({ reason: expect.stringMatching(/re-index/) }),
    });

    await expect(caller.book({ market: 'IFC-USD', depth: 50 })).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });
    await expect(caller.positions({ account: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', limit: 2 })).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });
    await expect(caller.explorer.blocks.list({ chainId: CHAIN_ID })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  });
});

describe('svc-indexer mount — kill-switch is visible on the API', () => {
  it('reports ingestEnabled false on health and status when the switch is off', async () => {
    const store = new MemoryProjectionStore(CHAIN_ID);
    const indexer = new Indexer({
      source: new NullChainSource(CHAIN_ID),
      store,
      finalityDepth: 64,
      ingestEnabled: () => false,
    });
    const router = createIndexerRouter({
      store,
      indexer,
      chainId: CHAIN_ID,
      finalityDepth: 64,
      ingestEnabled: () => false,
      chainSource: 'null',
    });
    const caller = router.createCaller(anonymous());
    expect(indexerHealthHonesty({ ingestEnabled: false, venue: null })).toMatchObject({ ingestEnabled: false });
    await expect(caller.status()).resolves.toMatchObject({ ingestEnabled: false });
  });
});
