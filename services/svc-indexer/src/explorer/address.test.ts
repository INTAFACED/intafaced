import { describe, expect, it } from 'vitest';
import { createEdgeContext } from '@intafaced/contracts';
import { MemoryChainSource } from '../chain/memory-source.js';
import { Indexer } from '../indexer.js';
import { MemoryProjectionStore } from '../projection/memory-store.js';
import { createIndexerRouter, type IndexerRouterDeps } from '../router.js';
import { CHAIN_ID } from '../testing/conformance.js';
import { memoryExplorerSource, parseExplorerListLimit } from './blocks.js';
import { type AddressTxFact, type TokenFact } from './address.js';

const edgeContext = createEdgeContext({ secret: 'an-indexer-explorer-address-test-edge-secret', serviceName: 'svc-indexer' });
const anonymous = () => edgeContext({ headers: { 'x-intafaced-region': 'DE' }, id: 'req-anon' });
const hex = (n: number, bytes: number) => `0x${n.toString(16).padStart(bytes * 2, '0')}`;

const ME = hex(0xab, 20);
const OTHER = hex(0xcd, 20);
const TOKEN = hex(0x0a, 20);



const row = (height: number, index: number, over: Partial<AddressTxFact> = {}): AddressTxFact => ({
  hash: hex(height * 100 + index, 32),
  blockHeight: height,
  blockHash: hex(height, 32),
  index,
  timestamp: 1_700_000_000 + height,
  from: OTHER,
  to: ME,
  status: 'success',
  revertReason: null,
  transfers: [],
  ...over,
});
const ROWS = [
  row(3, 0, {
    to: TOKEN,
    transfers: [
      {
        token: { address: TOKEN, symbol: 'TESTA', name: 'Test A', decimals: 6 },
        from: OTHER,
        to: ME,
        amount: 12_345_678_901_234_567_890_123n,
      },
      { token: { address: TOKEN, symbol: null, name: null, decimals: null }, from: ME, to: ME, amount: 1n },
    ],
  }),
  row(2, 1, { status: 'failed', revertReason: 'InsufficientOut', from: ME, to: OTHER }),
  row(1, 0),
];
const SAME: TokenFact[] = [
  { address: hex(1, 20), symbol: 'SAME', name: 'One', decimals: 18 },
  { address: hex(2, 20), symbol: 'same', name: null, decimals: null },
];

async function caller(over: Partial<IndexerRouterDeps> = {}, limit = '2') {
  const store = new MemoryProjectionStore(CHAIN_ID);
  await store.applyBlock({
    chainId: CHAIN_ID,
    height: 0,
    hash: hex(0x100, 32),
    parentHash: hex(0, 32),
    timestamp: 1_700_000_000,
    events: [],
  });
  const indexer = new Indexer({
    source: new MemoryChainSource(CHAIN_ID),
    store,
    finalityDepth: 2,
    ingestEnabled: () => true,
    startHeight: 0,
  });
  return createIndexerRouter({
    store,
    indexer,
    chainId: CHAIN_ID,
    finalityDepth: 2,
    ingestEnabled: () => true,
    chainSource: 'memory',
    explorer: memoryExplorerSource(parseExplorerListLimit(limit), []),
    address: {
      txs: async ({ cursor, limit: n }) =>
        ROWS.filter(
          (r) => cursor === undefined || r.blockHeight < cursor.height || (r.blockHeight === cursor.height && r.index < cursor.index),
        ).slice(0, n + 1),
      tokensBySymbol: async ({ symbol, limit: n }) => SAME.filter((t) => t.symbol?.toLowerCase() === symbol.toLowerCase()).slice(0, n + 1),
    },
    ...over,
  }).createCaller(anonymous());
}

describe('indexer.explorer.address.txs', () => {
  it('pages newest first with a cursor, amounts as raw decimal strings, and each transfer with its own parties and direction', async () => {
    const api = await caller();
    const first = await api.explorer.address.txs({ chainId: CHAIN_ID, address: ME.toUpperCase().replace('0X', '0x') });
    expect(first.rows.map((r) => r.hash)).toEqual([ROWS[0]?.hash, ROWS[1]?.hash]);
    expect(first.rows[0]?.transfers).toEqual([
      { token: { address: TOKEN, symbol: 'TESTA', decimals: 6 }, from: OTHER, to: ME, amount: '12345678901234567890123', direction: 'in' },
      { token: { address: TOKEN, symbol: null, decimals: null }, from: ME, to: ME, amount: '1', direction: 'self' },
    ]);
    expect(first.rows[1]).toMatchObject({ status: 'failed', revertReason: 'InsufficientOut', chainId: CHAIN_ID });
    expect(first.nextCursor).toEqual({ height: 2, index: 1, hash: ROWS[1]?.hash });
    expect(first.asOfHeight).toBe(0);
    const second = await api.explorer.address.txs({ chainId: CHAIN_ID, address: ME, cursor: first.nextCursor ?? undefined });
    expect(second.rows.map((r) => r.hash)).toEqual([ROWS[2]?.hash]);
    expect(second.nextCursor).toBeNull();
  });



});

