import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, procedureCallers, signPrincipalHeader } from '@intafaced/contracts';
import { MemoryChainSource, NullChainSource } from './chain/memory-source.js';
import { memoryExplorerSource, parseExplorerListLimit, type ExplorerBlockFact } from './explorer/blocks.js';
import { parsePoolFactory } from './explorer/pools.js';
import { parseTxDropWindow } from './explorer/tx.js';
import { Indexer } from './indexer.js';
import { MemoryProjectionStore } from './projection/memory-store.js';
import { registerIndexerPublicHttp } from './public-http.js';
import { createIndexerRouter, type ChainProbe, type IndexerRouterDeps } from './router.js';
import { CHAIN_ID } from './testing/conformance.js';

const NOW = new Date('2026-11-19T00:00:00Z');
const SECRET = 'an-indexer-wire-replay-edge-secret-long-enough';
const USER = '11111111-1111-4111-8111-111111111111';
const MARKET = 'IFC-USD';
const ACCOUNT = '0x' + 'a'.repeat(40);
const VENUE = '0x' + 'b'.repeat(40);
const FACTORY = '0x' + 'c'.repeat(40);
const HASH = '0x' + 'd'.repeat(64);
const OTHER_CHAIN = 1;

function stub(name: string): never {
  const target = function () {};
  return new Proxy(target, {
    get(_t, prop) {
      if (prop === 'then' || typeof prop === 'symbol') return undefined;
      return stub(`${name}.${prop}`);
    },
    apply() {
      throw new Error(`replay stub: ${name}`);
    },
    construct() {
      throw new Error(`replay stub: new ${name}`);
    },
  }) as never;
}

const nullProbe = async (): Promise<ChainProbe> => ({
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

const FACTS: ExplorerBlockFact[] = [
  {
    chainId: CHAIN_ID,
    height: 3,
    hash: '0x' + '3'.repeat(64),
    gasUsed: 21_000n,
    gasLimit: 30_000_000n,
    baseFeePerGas: 7n,
    miner: ACCOUNT,
    txCount: 1,
    size: 600,
    timestamp: 1_700_000_036,
    orphaned: null,
  },
  {
    chainId: CHAIN_ID,
    height: 2,
    hash: '0x' + '2'.repeat(64),
    gasUsed: 0n,
    gasLimit: 30_000_000n,
    baseFeePerGas: null,
    miner: ACCOUNT,
    txCount: 0,
    size: 500,
    timestamp: 1_700_000_024,
    orphaned: null,
  },
  {
    chainId: CHAIN_ID,
    height: 2,
    hash: '0x' + 'e'.repeat(64),
    gasUsed: 0n,
    gasLimit: 0n,
    baseFeePerGas: null,
    miner: ACCOUNT,
    txCount: 0,
    size: 500,
    timestamp: 1_700_000_024,
    orphaned: { reason: 'reorged' },
  },
];

type Stack = { deps: IndexerRouterDeps; indexer: Indexer; venue: string | null };

function blankStack(): Stack {
  const store = new MemoryProjectionStore(CHAIN_ID);
  const indexer = new Indexer({
    source: new NullChainSource(CHAIN_ID),
    store,
    finalityDepth: 64,
    ingestEnabled: () => true,
    startHeight: 0,
  });
  const deps: IndexerRouterDeps = {
    store,
    indexer,
    chainId: CHAIN_ID,
    finalityDepth: 64,
    ingestEnabled: () => true,
    chainSource: 'null',
    chainProbe: nullProbe,
    venue: null,
    rpcUrl: null,
    claimLiveClob: false,
    explorer: {
      listLimit: parseExplorerListLimit(undefined),
      blocks: stub('explorer.blocks'),
      atHeight: stub('explorer.atHeight'),
      block: stub('explorer.block'),
    },
    txs: {
      dropWindow: parseTxDropWindow(undefined),
      indexed: stub('txs.indexed'),
      pendingSince: stub('txs.pendingSince'),
      notePending: stub('txs.notePending'),
      lookup: async () => null,
    },
    txList: stub('txList'),
    address: { txs: stub('address.txs'), traced: stub('address.traced'), tokensBySymbol: stub('address.tokensBySymbol') },
    searchNetworks: [],
    pools: { reads: stub('pools.reads'), factory: parsePoolFactory(undefined) },
  };
  return { deps, indexer, venue: null };
}

async function wiredStack(owner: boolean): Promise<Stack> {
  const store = new MemoryProjectionStore(CHAIN_ID);
  const source = new MemoryChainSource(CHAIN_ID);
  source.append([
    { kind: 'book_level', logIndex: 0, market: MARKET, side: 'bid', price: '100.5', quantity: '5' },
    { kind: 'book_level', logIndex: 1, market: MARKET, side: 'ask', price: '101', quantity: '2.25' },
  ]);
  source.append([
    { kind: 'fill', logIndex: 0, market: MARKET, price: '101', quantity: '1', takerSide: 'buy', maker: VENUE, taker: ACCOUNT },
    { kind: 'position', logIndex: 1, market: MARKET, account: ACCOUNT, size: '-1', entryPrice: '101' },
  ]);
  source.appendEmpty(3);
  const indexer = new Indexer({ source, store, finalityDepth: 2, ingestEnabled: () => true, startHeight: 0 });
  await indexer.sync();
  const deps: IndexerRouterDeps = {
    store,
    indexer,
    chainId: CHAIN_ID,
    finalityDepth: 2,
    ingestEnabled: () => true,
    chainSource: 'evm',
    chainProbe: stub('chainProbe'),
    venue: VENUE,
    rpcUrl: 'http://127.0.0.1:8545',
    claimLiveClob: false,
    explorer: memoryExplorerSource(parseExplorerListLimit(owner ? '2' : undefined), FACTS),
    txs: {
      dropWindow: parseTxDropWindow(owner ? '600' : undefined),
      indexed: stub('txs.indexed'),
      pendingSince: stub('txs.pendingSince'),
      notePending: stub('txs.notePending'),
      lookup: stub('txs.lookup'),
    },
    txList: stub('txList'),
    address: { txs: stub('address.txs'), traced: stub('address.traced'), tokensBySymbol: stub('address.tokensBySymbol') },
    ...(owner ? { addressPage: { reads: stub('addressPage.reads'), state: stub('addressPage.state') } } : {}),
    searchNetworks: [{ chainId: OTHER_CHAIN, find: stub('searchNetworks.find') }],
    pools: { reads: stub('pools.reads'), factory: parsePoolFactory(owner ? FACTORY : undefined) },
  };
  return { deps, indexer, venue: VENUE };
}

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-indexer' });

async function serve(stack: Stack) {
  const app = Fastify({ maxParamLength: 5_000, genReqId: () => 'replay-request' });
  await registerIndexerPublicHttp(app, {
    indexer: stack.indexer,
    appRouter: createIndexerRouter(stack.deps),
    serviceName: 'svc-indexer',
    ingestEnabled: () => true,
    venue: stack.venue,
    claimLiveClob: false,
    dbPing: async () => {},
    createContext: ({ req }) => edgeContext(req),
  });
  await app.ready();
  return app;
}

const CALLS: Record<string, { valid: unknown; alt: unknown }> = {
  'explorer.blocks.list': { valid: { chainId: CHAIN_ID }, alt: { chainId: OTHER_CHAIN, cursor: 3, limit: 1 } },
  'explorer.blocks.get': { valid: { chainId: CHAIN_ID, height: 2 }, alt: { chainId: CHAIN_ID, hash: HASH } },
  'explorer.txs.list': {
    valid: { chainId: CHAIN_ID },
    alt: { chainId: OTHER_CHAIN, cursor: { height: 1, index: 0, hash: HASH }, limit: 1 },
  },
  'explorer.address.txs': { valid: { chainId: CHAIN_ID, address: ACCOUNT }, alt: { chainId: OTHER_CHAIN, address: ACCOUNT, limit: 1 } },
  'explorer.address.summary': { valid: { chainId: CHAIN_ID, address: ACCOUNT }, alt: { chainId: OTHER_CHAIN, address: ACCOUNT } },
  'explorer.address.holdings': { valid: { chainId: CHAIN_ID, address: ACCOUNT }, alt: { chainId: OTHER_CHAIN, address: ACCOUNT } },
  'explorer.address.internal': {
    valid: { chainId: CHAIN_ID, address: ACCOUNT },
    alt: { chainId: OTHER_CHAIN, address: ACCOUNT, limit: 1 },
  },
  'explorer.address.balanceAt': {
    valid: { chainId: CHAIN_ID, address: ACCOUNT, at: { height: 1 } },
    alt: { chainId: CHAIN_ID, address: ACCOUNT, at: { date: '2026-02-30' } },
  },
  'explorer.tokens.bySymbol': { valid: { chainId: CHAIN_ID, symbol: 'USDC' }, alt: { chainId: OTHER_CHAIN, symbol: ' ' } },
  'explorer.pools.list': { valid: { chainId: CHAIN_ID }, alt: { chainId: OTHER_CHAIN, cursor: { height: 1, index: 0, logIndex: 0 } } },
  'explorer.pools.get': { valid: { chainId: CHAIN_ID, address: FACTORY }, alt: { chainId: OTHER_CHAIN, address: FACTORY, interval: '5m' } },
  'explorer.pools.swaps': { valid: { chainId: CHAIN_ID, address: FACTORY }, alt: { chainId: OTHER_CHAIN, address: FACTORY } },
  'explorer.tx.get': { valid: { chainId: CHAIN_ID, hash: HASH }, alt: { chainId: OTHER_CHAIN, hash: HASH } },
  'explorer.tx.networks': { valid: { hash: HASH }, alt: { hash: '0x1' } },
  status: { valid: undefined, alt: { extra: 1 } },
  book: { valid: { market: MARKET, depth: 10 }, alt: { market: MARKET } },
  positions: { valid: { account: ACCOUNT, limit: 10 }, alt: { account: ACCOUNT } },
};

function headers(region: string | null): Record<string, string> {
  if (region === null) return {};
  const principal = {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: [],
    tier: 'none',
    mfa: false,
    expiresAt: new Date('2099-01-01T00:00:00Z'),
  } as Principal;
  const raw = encodePrincipal(principal);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, region),
    'x-intafaced-region': region,
  };
}

const CALLERS: ReadonlyArray<[string, string | null]> = [
  ['anon', null],
  ['DE', 'DE'],
  ['US', 'US'],
  ['XX', 'XX'],
];

const EXPECTED_CALLER_GROUPS: ReadonlyArray<[Record<string, unknown>, readonly string[]]> = [
  [
    { caller: 'jurisdiction', type: 'query' },
    [
      'book',
      'explorer.address.balanceAt',
      'explorer.address.holdings',
      'explorer.address.internal',
      'explorer.address.summary',
      'explorer.address.txs',
      'explorer.blocks.get',
      'explorer.blocks.list',
      'explorer.pools.get',
      'explorer.pools.list',
      'explorer.pools.swaps',
      'explorer.tokens.bySymbol',
      'explorer.tx.get',
      'explorer.tx.networks',
      'explorer.txs.list',
      'positions',
      'status',
    ],
  ],
];

const PROFILES: Record<string, Record<string, string>> = {
  P0: {
    '400:BAD_REQUEST': 'wt:DE',
    '403:denied.region_blocked': 'US|alt:US',
    '503:SERVICE_UNAVAILABLE': 'DE|XX|alt:DE|alt:XX|alt:anon|anon',
  },
  P1: { '200:OK': 'DE|US|XX|anon' },
  P2: {
    '200:OK': 'alt:DE|alt:XX|alt:anon',
    '400:BAD_REQUEST': 'wt:DE',
    '403:denied.region_blocked': 'US|alt:US',
    '500:INTERNAL_SERVER_ERROR': 'DE|XX|anon',
  },
  P3: { '200:OK': 'DE|XX|anon', '400:BAD_REQUEST': 'alt:DE|alt:XX|alt:anon|wt:DE', '403:denied.region_blocked': 'US|alt:US' },
  P4: {
    '400:BAD_REQUEST': 'alt:DE|alt:XX|alt:anon|wt:DE',
    '403:denied.region_blocked': 'US|alt:US',
    '500:INTERNAL_SERVER_ERROR': 'DE|XX|anon',
  },
  P5: {
    '400:BAD_REQUEST': 'wt:DE',
    '403:denied.region_blocked': 'US|alt:US',
    '404:NOT_FOUND': 'alt:DE|alt:XX|alt:anon',
    '500:INTERNAL_SERVER_ERROR': 'DE|XX|anon',
  },
  P6: { '400:BAD_REQUEST': 'DE|XX|alt:DE|alt:XX|alt:anon|anon|wt:DE', '403:denied.region_blocked': 'US|alt:US' },
  P7: {
    '400:BAD_REQUEST': 'alt:DE|alt:XX|alt:anon|wt:DE',
    '403:denied.region_blocked': 'US|alt:US',
    '503:SERVICE_UNAVAILABLE': 'DE|XX|anon',
  },
  P8: {
    '400:BAD_REQUEST': 'wt:DE',
    '403:denied.region_blocked': 'US|alt:US',
    '412:PRECONDITION_FAILED': 'DE|XX|alt:DE|alt:XX|alt:anon|anon',
  },
  P9: {
    '200:OK': 'DE|XX|anon',
    '400:BAD_REQUEST': 'wt:DE',
    '403:denied.region_blocked': 'US|alt:US',
    '404:NOT_FOUND': 'alt:DE|alt:XX|alt:anon',
  },
  P10: { '403:denied.region_blocked': 'US|alt:US', '500:INTERNAL_SERVER_ERROR': 'DE|XX|alt:DE|alt:XX|alt:anon|anon|wt:DE' },
  P11: { '200:OK': 'DE|XX|alt:DE|alt:XX|alt:anon|anon|wt:DE', '403:denied.region_blocked': 'US|alt:US' },
  P12: { '200:OK': 'DE|XX|alt:DE|alt:XX|alt:anon|anon', '400:BAD_REQUEST': 'wt:DE', '403:denied.region_blocked': 'US|alt:US' },
};

const DOORS: Record<string, readonly string[]> = {
  P0: [
    'blank book',
    'blank explorer.address.holdings',
    'blank explorer.address.internal',
    'blank explorer.address.summary',
    'blank explorer.address.txs',
    'blank explorer.blocks.get',
    'blank explorer.blocks.list',
    'blank explorer.pools.get',
    'blank explorer.pools.list',
    'blank explorer.pools.swaps',
    'blank explorer.tx.get',
    'blank explorer.txs.list',
    'blank positions',
    'wired-unset explorer.address.holdings',
    'wired-unset explorer.address.internal',
    'wired-unset explorer.address.summary',
  ],
  P1: [
    'blank GET /health',
    'blank GET /ready',
    'wired GET /health',
    'wired GET /ready',
    'wired-unset GET /health',
    'wired-unset GET /ready',
  ],
  P2: [
    'wired explorer.address.holdings',
    'wired explorer.address.internal',
    'wired explorer.address.summary',
    'wired explorer.address.txs',
    'wired explorer.pools.list',
    'wired explorer.txs.list',
  ],
  P3: ['blank explorer.tx.networks', 'wired book', 'wired positions', 'wired-unset book', 'wired-unset positions'],
  P4: [
    'wired explorer.address.balanceAt',
    'wired explorer.tokens.bySymbol',
    'wired explorer.tx.networks',
    'wired-unset explorer.tx.networks',
  ],
  P5: ['wired explorer.pools.get', 'wired explorer.pools.swaps', 'wired explorer.tx.get', 'wired-unset explorer.tx.get'],
  P6: [
    'wired-unset explorer.address.txs',
    'wired-unset explorer.blocks.list',
    'wired-unset explorer.tokens.bySymbol',
    'wired-unset explorer.txs.list',
  ],
  P7: ['blank explorer.address.balanceAt', 'blank explorer.tokens.bySymbol', 'wired-unset explorer.address.balanceAt'],
  P8: ['wired-unset explorer.pools.get', 'wired-unset explorer.pools.list', 'wired-unset explorer.pools.swaps'],
  P9: ['wired explorer.blocks.get', 'wired-unset explorer.blocks.get'],
  P10: ['wired status', 'wired-unset status'],
  P11: ['blank status'],
  P12: ['wired explorer.blocks.list'],
};

function sigOf(status: number, body: string): string {
  if (!body) return `${status}:empty`;
  let b: Record<string, unknown>;
  try {
    b = JSON.parse(body) as Record<string, unknown>;
  } catch {
    return `${status}:raw`;
  }
  if (b && typeof b === 'object' && !Array.isArray(b)) {
    if (b.error && typeof b.error === 'object') {
      const err = b.error as {
        code?: unknown;
        message?: string;
        data?: { code?: unknown; intafacedCode?: unknown; cause?: { code?: unknown } };
      };
      const code = err.data?.cause?.code ?? err.data?.intafacedCode ?? err.data?.code ?? err.code;
      const scope = /Scope "([^"]+)" is required/.exec(String(err.message ?? ''));
      return scope ? `${status}:${String(code)}(${scope[1]})` : `${status}:${String(code)}`;
    }
    if ('code' in b) return `${status}:${String(b.code)}`;
    if (typeof b.error === 'string') return `${status}:${b.error}`;
    if (b.reached && typeof b.reached === 'object') {
      const r = b.reached as { method?: string };
      const hdrs = Array.isArray(b.headers) ? (b.headers as string[]) : [];
      return `${status}:proxied(${String(r.method)}${hdrs.includes('x-intafaced-principal') ? '+p' : ''})`;
    }
    if ('result' in b || 'ok' in b || 'ready' in b || 'status' in b) return `${status}:OK`;
  }
  return `${status}:json`;
}

function expandProfiles(): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const [pid, calls] of Object.entries(DOORS)) {
    const row: Record<string, string> = {};
    for (const [sig, keys] of Object.entries(PROFILES[pid]!)) for (const k of keys.split('|')) row[k] = sig;
    for (const call of calls) out[call] = row;
  }
  return out;
}

function expandCallers() {
  return EXPECTED_CALLER_GROUPS.flatMap(([meta, paths]) => paths.map((path) => ({ path, ...meta }))).sort((a, b) =>
    a.path.localeCompare(b.path),
  );
}

async function send(app: Awaited<ReturnType<typeof serve>>, url: string, h: Record<string, string>): Promise<string> {
  const res = await app.inject({ method: 'GET', url, headers: h });
  return sigOf(res.statusCode, res.body);
}

async function replay() {
  const answers: Record<string, Record<string, string>> = {};
  for (const [name, make] of [
    ['blank', async () => blankStack()],
    ['wired', async () => wiredStack(true)],
    ['wired-unset', async () => wiredStack(false)],
  ] as const) {
    const app = await serve(await make());
    try {
      for (const door of ['/health', '/ready']) {
        const row: Record<string, string> = {};
        for (const [callerName, region] of CALLERS) row[callerName] = await send(app, door, headers(region));
        answers[`${name} GET ${door}`] = row;
      }
      for (const [path, call] of Object.entries(CALLS)) {
        const row: Record<string, string> = {};
        const ask = (input: unknown, region: string | null) =>
          send(app, `/trpc/${path}${input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`}`, headers(region));
        for (const [callerName, region] of CALLERS) {
          row[callerName] = await ask(call.valid, region);
          row[`alt:${callerName}`] = await ask(call.alt, region);
        }
        row['wt:DE'] = await ask(7, 'DE');
        answers[`${name} ${path}`] = row;
      }
    } finally {
      await app.close();
    }
  }
  return { callers: procedureCallers(createIndexerRouter(blankStack().deps) as never), answers };
}

describe('the wire replay: svc-indexer enforces every door caller and policy', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it('every door across blank, wired, and wired-unset enforces its caller table, region block, and posture', async () => {
    const now = await replay();
    expect(now.callers).toEqual(expandCallers());
    const expected = expandProfiles();
    expect(Object.keys(now.answers).sort()).toEqual(Object.keys(expected).sort());
    const diffs = Object.entries(expected).flatMap(([call, row]) =>
      Object.entries(row)
        .filter(([k, want]) => now.answers[call]?.[k] !== want)
        .map(([k, want]) => `${call} ${k}: want ${want}, got ${now.answers[call]?.[k] ?? 'MISSING'}`),
    );
    expect(diffs).toEqual([]);
  });
});
