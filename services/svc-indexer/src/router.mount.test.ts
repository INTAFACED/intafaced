import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { MemoryProjectionStore } from './projection/memory-store.js';
import { MemoryChainSource, NullChainSource } from './chain/memory-source.js';
import { ChainUnavailableError } from './chain/evm/availability.js';
import type { ChainBlock, ChainHead, ChainSource } from './chain/source.js';
import { Indexer } from './indexer.js';
import { createIndexerRouter, type ChainProbe } from './router.js';
import { CHAIN_ID } from './testing/conformance.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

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
    expiresAt: new Date(TEST_NOW_MS + 60_000),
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

  it('refuses the US at the hosted front, with the reason naming launch', async () => {
    const router = await seeded();
    await expect(router.createCaller(anonymous('US')).book({ market: 'IFC-USD', depth: 10 })).rejects.toMatchObject({
      message: 'The United States is not served at launch.',
      cause: { decision: { code: 'denied.region_blocked', blockedBy: 'business' } },
    });
  });
});

function productionNullProbe(): () => Promise<ChainProbe> {
  return async () => ({
    kind: 'null',
    rpcUrl: null,
    venue: null,
    reachable: false,
    observedChainId: null,
    chainHeight: null,
    venueDeployed: false,
    refusalCode: 'indexer.chain_not_configured',
    reason:
      'INDEXER_RPC_URL is not set, so this service is following no chain. Everything it serves is whatever ' +
      'was projected before, and nothing is advancing it. (SOCKET §13 socket.evm-rpc)',
  });
}

class UnreachableChainSource implements ChainSource {
  constructor(readonly chainId: number) {}
  async head(): Promise<ChainHead | null> {
    throw new ChainUnavailableError('indexer.chain_unreachable', 'endpoint refused at hermetic mount test');
  }
  async blockAt(_height: number): Promise<ChainBlock | null> {
    throw new ChainUnavailableError('indexer.chain_unreachable', 'endpoint refused at hermetic mount test');
  }
}

describe('svc-indexer mount — status is honest', () => {
  it('puts lastError on the wire when a sync pass fails with a typed code', async () => {
    const store = new MemoryProjectionStore(CHAIN_ID);
    const indexer = new Indexer({
      source: new UnreachableChainSource(CHAIN_ID),
      store,
      finalityDepth: 64,
      ingestEnabled: () => true,
    });
    await expect(indexer.sync()).rejects.toMatchObject({ code: 'indexer.chain_unreachable' });
    expect(indexer.lastError).toMatchObject({
      code: 'indexer.chain_unreachable',
      message: expect.stringContaining('hermetic mount test'),
    });

    const router = createIndexerRouter({
      store,
      indexer,
      chainId: CHAIN_ID,
      finalityDepth: 64,
      ingestEnabled: () => true,
      chainSource: 'evm',
      chainProbe: productionNullProbe(),
    });

    const caller = router.createCaller(anonymous());
    const status = await caller.status();
    expect(status.lastError).not.toBeNull();
    expect(status.lastError).toMatchObject({
      code: 'indexer.chain_unreachable',
      message: expect.stringContaining('hermetic mount test'),
    });
    expect(typeof status.lastError!.at).toBe('string');
    expect(Number.isNaN(Date.parse(status.lastError!.at))).toBe(false);
    await expect(caller.book({ market: 'IFC-USD', depth: 50 })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  });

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
