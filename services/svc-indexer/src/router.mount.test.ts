import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { MemoryProjectionStore } from './projection/memory-store.js';
import { MemoryChainSource, NullChainSource } from './chain/memory-source.js';
import { ChainUnavailableError } from './chain/evm/availability.js';
import type { ChainBlock, ChainHead, ChainSource } from './chain/source.js';
import type { AddressTxFact } from './explorer/address.js';
import { Indexer } from './indexer.js';
import { readinessOf } from './ready.js';
import { createIndexerRouter } from './router.js';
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
const ACCOUNT = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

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
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, region),
      'x-intafaced-region': region,
    },
    id: 'req-signed',
  });
}

describe('svc-indexer mount — §22 permissionless reads', () => {
  it('refuses a signed request with unconfigured screening before reading the projection', async () => {
    const store = new MemoryProjectionStore(CHAIN_ID);
    const readHead = vi.spyOn(store, 'head');
    const readAccount = vi.fn(async () => ({ balanceWei: 0n, isContract: false }));
    const readTxs = vi.fn(async (): Promise<AddressTxFact[]> => []);
    const indexer = new Indexer({ source: new NullChainSource(CHAIN_ID), store, finalityDepth: 64, ingestEnabled: () => false });
    const router = createIndexerRouter({
      store,
      indexer,
      chainId: CHAIN_ID,
      chainSource: 'memory',
      explorer: { listLimit: { ok: true, limit: 50 } },
      address: { txs: readTxs, traced: async () => true },
      addressPage: { state: { account: readAccount } },
    });
    vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', undefined);
    vi.stubEnv('INTAFACED_REGION_FAIL_CLOSED', undefined);
    try {
      await expect(router.createCaller(signed()).explorer.address.summary({ chainId: CHAIN_ID, address: ACCOUNT })).rejects.toMatchObject({
        code: 'FORBIDDEN',
        cause: { decision: { code: 'denied.screening_unconfigured' } },
      });
      await expect(router.createCaller(signed()).explorer.address.txs({ chainId: CHAIN_ID, address: ACCOUNT })).rejects.toMatchObject({
        code: 'FORBIDDEN',
        cause: { decision: { code: 'denied.screening_unconfigured' } },
      });
      expect(readHead).not.toHaveBeenCalled();
      expect(readAccount).not.toHaveBeenCalled();
      expect(readTxs).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

class UnreachableChainSource implements ChainSource {
  constructor(readonly chainId: number) {}
  async head(): Promise<ChainHead | null> {
    throw new ChainUnavailableError('indexer.chain_unreachable', 'endpoint refused at hermetic mount test');
  }
  async blockAt(_height: number): Promise<ChainBlock | null> {
    throw new ChainUnavailableError('indexer.chain_unreachable', 'endpoint refused at hermetic mount test');
  }
}

describe('svc-indexer mount — serving honesty', () => {
  it('records lastError and refuses explorer reads and readiness when a sync pass fails with a typed code', async () => {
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
    expect(Number.isNaN(indexer.lastError!.at.getTime())).toBe(false);
    expect(readinessOf(indexer.halted, true, undefined, indexer.lastError)).toMatchObject({
      httpStatus: 503,
      body: { ready: false },
    });

    const router = createIndexerRouter({
      store,
      indexer,
      chainId: CHAIN_ID,
      chainSource: 'evm',
      explorer: { listLimit: { ok: true, limit: 50 } },
      address: { txs: async () => [], traced: async () => true },
      addressPage: { state: { account: async () => ({ balanceWei: 0n, isContract: false }) } },
    });

    const caller = router.createCaller(anonymous());
    await expect(caller.explorer.address.summary({ chainId: CHAIN_ID, address: ACCOUNT })).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });
    await expect(caller.explorer.address.txs({ chainId: CHAIN_ID, address: ACCOUNT })).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });
  });

  it('refuses explorer reads and readiness when halted by a deep reorg', async () => {
    const store = new MemoryProjectionStore(CHAIN_ID);
    const source = new MemoryChainSource(CHAIN_ID);
    source.append([{ kind: 'book_level', logIndex: 0, market: 'IFC-USD', side: 'bid', price: '100', quantity: '5' }]);
    for (let i = 0; i < 5; i++) source.append([]);

    const indexer = new Indexer({ source, store, finalityDepth: 1, ingestEnabled: () => true, startHeight: 0 });
    await indexer.sync();
    expect((await store.book('IFC-USD', 10)).bids).toHaveLength(1);

    source.reorg(0, [[], [], []]);
    await expect(indexer.sync()).rejects.toThrow(/deeper than retained history/);

    expect(readinessOf(indexer.halted, true)).toMatchObject({
      httpStatus: 503,
      body: { ready: false, reason: expect.stringMatching(/re-index/) },
    });

    const caller = createIndexerRouter({
      store,
      indexer,
      chainId: CHAIN_ID,
      chainSource: 'memory',
      explorer: { listLimit: { ok: true, limit: 50 } },
      address: { txs: async () => [], traced: async () => true },
      addressPage: { state: { account: async () => ({ balanceWei: 0n, isContract: false }) } },
    }).createCaller(anonymous());

    await expect(caller.explorer.address.summary({ chainId: CHAIN_ID, address: ACCOUNT })).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });
    await expect(caller.explorer.address.txs({ chainId: CHAIN_ID, address: ACCOUNT })).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });
  });

  // Catches: a wallet's list that stands as complete while the indexer reads the chain again and its newest payments aren't in it (#23360).
  it('says from when a wallet’s list is missing while it is behind the chain, and stops once it has caught up', async () => {
    const store = new MemoryProjectionStore(CHAIN_ID);
    const source = new MemoryChainSource(CHAIN_ID);
    source.appendEmpty(5);
    const indexer = new Indexer({ source, store, finalityDepth: 64, batchSize: 3, ingestEnabled: () => true, startHeight: 0 });
    const caller = createIndexerRouter({
      store,
      indexer,
      chainId: CHAIN_ID,
      chainSource: 'memory',
      explorer: { listLimit: { ok: true, limit: 50 } },
      address: { txs: async () => [], traced: async () => true },
    }).createCaller(anonymous());
    const ask = () => caller.explorer.address.txs({ chainId: CHAIN_ID, address: ACCOUNT });

    // with no block read yet, an empty list isn't a wallet where nothing moved (#23351)
    expect(await ask()).toMatchObject({ rows: [], asOfHeight: null, behindSince: null });
    expect(await caller.explorer.address.txs({ chainId: CHAIN_ID + 1, address: ACCOUNT })).not.toHaveProperty('behindSince');
    await indexer.sync();
    expect(await ask()).toMatchObject({ asOfHeight: 2, behindSince: source.canonical()[2]!.timestamp });
    await indexer.sync();
    expect(await ask()).toMatchObject({ asOfHeight: 4 });
    expect(await ask()).not.toHaveProperty('behindSince');

    // an idle chain stays up to date, however old its last block is
    vi.setSystemTime(TEST_NOW_MS + 3_600_000);
    await indexer.sync();
    expect(await ask()).not.toHaveProperty('behindSince');

    // and one that it can't follow any more isn't
    source.appendEmpty(5);
    vi.setSystemTime(TEST_NOW_MS + 3_660_000);
    await indexer.sync();
    expect(await ask()).toMatchObject({ asOfHeight: 7, behindSince: source.canonical()[7]!.timestamp });
  });
});
