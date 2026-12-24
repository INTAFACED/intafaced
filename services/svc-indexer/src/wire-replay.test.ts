import Fastify from 'fastify';
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { procedureCallers } from '@intafaced/contracts/trpc';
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

function inputs(call: { valid: unknown; alt: unknown }): Array<[string, unknown]> {
  return [
    ['absent', undefined],
    ['null', null],
    ['wrong-type', 7],
    ['empty', {}],
    ['valid', call.valid],
    ['alt', call.alt],
  ];
}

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

type Answer = { status: number; body: string };

interface Golden {
  readonly callers: unknown;
  readonly answers: Record<string, Record<string, Answer>>;
}

async function send(app: Awaited<ReturnType<typeof serve>>, url: string, h: Record<string, string>): Promise<Answer> {
  const res = await app.inject({ method: 'GET', url, headers: h });
  return { status: res.statusCode, body: res.body.replace(/"stack":"(?:[^"\\]|\\.)*"/g, '"stack":"<stack>"') };
}

async function replay(): Promise<Golden> {
  const answers: Golden['answers'] = {};
  for (const [name, make] of [
    ['blank', async () => blankStack()],
    ['wired', async () => wiredStack(true)],
    ['wired-unset', async () => wiredStack(false)],
  ] as const) {
    const app = await serve(await make());
    try {
      for (const door of ['/health', '/ready']) {
        const row: Record<string, Answer> = {};
        for (const [callerName, region] of CALLERS) row[`- ${callerName}`] = await send(app, door, headers(region));
        answers[`${name} GET ${door}`] = row;
      }
      for (const [path, call] of Object.entries(CALLS)) {
        const row: Record<string, Answer> = {};
        for (const [inputName, input] of inputs(call))
          for (const [callerName, region] of CALLERS) {
            const url = `/trpc/${path}${input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`}`;
            row[`${inputName} ${callerName}`] = await send(app, url, headers(region));
          }
        answers[`${name} ${path}`] = row;
      }
    } finally {
      await app.close();
    }
  }
  return { callers: procedureCallers(createIndexerRouter(blankStack().deps) as never), answers };
}

function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canonicalJson(x))).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(',')}}`;
}

function digestOf(v: unknown): string {
  return createHash('sha256').update(canonicalJson(v)).digest('hex');
}

const EXPECTED_CALLERS_SHA256 = 'ff37683aec7bcd9e420610fb83c9791493ca6d99b543a4f15a886da869005ac2';
const EXPECTED_DOOR_SHA256: Record<string, string> = {
  'blank GET /health': '68c0092c5b07d27e1feced7f10730f81302c983f16525ebd883a3e1a40a6ffc3',
  'blank GET /ready': '6b541f2f6ca14dde2cd833015efa82df4214dbe46cdffb31d2c11a8fd1f1d115',
  'blank book': 'd56658b1b85f3a34c2bed2ee2935fb576bcab4f38be210022dcd3b406ee2ba70',
  'blank explorer.address.balanceAt': '08fcee44423e986fe2b3b2d197b97215a48ff35a390286dde77077d26ddff262',
  'blank explorer.address.holdings': 'e15b275e8e660313565e653e512b2ff32ff2dba5f4f9b892a393623e9798614a',
  'blank explorer.address.internal': 'f171062a3c65784903bcc1a5d1b70b87fc413d16707ccf3c0183a01aca2feb90',
  'blank explorer.address.summary': '06ce15233a775dce1af26fd340039399c90536c586eb2e512b0dc427149d87de',
  'blank explorer.address.txs': '746496d840e7fef13e321ce732096aa57a21f7a5c876334436fd337dffb28265',
  'blank explorer.blocks.get': '0f5c1fe5627aef26b82c493c14077a9985b5b85f6c29179a673f04bae14b4f44',
  'blank explorer.blocks.list': '78f9de997132463387bcf03c27bc64308cd7de0b81fa07ffd8d35efc1e4529d3',
  'blank explorer.pools.get': 'eb2016781b485841e0cf164e2878aee61dd734eed2308330791bf3d619bd32f4',
  'blank explorer.pools.list': '57c5e695060219926679012695025f50275da8ab24a720ab42ed182e13024a96',
  'blank explorer.pools.swaps': '265f602aed15afc49c7c295986b2adaada20c19dc40d7f915327dd7a60b8991c',
  'blank explorer.tokens.bySymbol': '7f188060a36fc13193945900f9cf3b52c635111e244bb0e2a89ac33d095ea76d',
  'blank explorer.tx.get': '93bb4bf85c8553ebd512e723ca66eac9167247b45df2e0c668fbd531ded9f23b',
  'blank explorer.tx.networks': '2f474f4a0ced1e7e5f193b06dc21c39d3625e59a0645694b868ad7713a3ebf98',
  'blank explorer.txs.list': 'f06a6629c6e423d1f72cae2a3697d9b1b36960c7c073a37184c271f3dde506c5',
  'blank positions': '9512a34932c604cec87add7bed8f28f195f52f9fa5e33c8f4ef8be04765f8149',
  'blank status': '75e5f8a89d00c6abc6e1e2f05a9db7081f2f68247ef18d3ec86cc83355986fb1',
  'wired GET /health': 'de50c1f8d4a55e234bcdb610f5807a7e054683f96552d378183b781fa661b589',
  'wired GET /ready': '25312ea7e53b915859c53a5c75fc4d3e30c22b45648ef8b8d8e175c90d709445',
  'wired book': 'a83443b68e2b2caf8c88146e459d7a3a7e838fc5d0d85187957154d62be97941',
  'wired explorer.address.balanceAt': '808af814e401f64f53a54e5690a27ba310da1a9528bbe6c9b3c9b1eef345b25c',
  'wired explorer.address.holdings': '41afffeaa19c6f798fb6ac9261108d04cfb2d4be2f23adcd0f2c0c996438808a',
  'wired explorer.address.internal': 'bb541506d4c5b4ed4dfd371e7aea928a6db088185886cbb7b1e3cf4077659f0b',
  'wired explorer.address.summary': '8be12601ceb6102153b2282a2032438e55e151d41af7ec7cdc7c7e3615471d6e',
  'wired explorer.address.txs': 'e82c1b63b02ed0a22bebd8693ff842ae57c09c871f3d4f57ebdcd892f1c2a7c0',
  'wired explorer.blocks.get': '8116872e0b95b39d8dc8178b891fc48e6ef46241b98278a9e3d68eef6cc6fbea',
  'wired explorer.blocks.list': '7895179b4a30fadce7294aca2e277d68a2e5041e2ff4a4956b8aec0330ecfeb9',
  'wired explorer.pools.get': '47b57c0786fc76903c2a43fe5ea5a575b8a26f0be0df995349abdf7facea0578',
  'wired explorer.pools.list': '3b64aa9e17b11f5c213c76beba3cbf00b831c8ec3c51b0718ea37b235fc99fd2',
  'wired explorer.pools.swaps': '77cba3509638aba8356a1c7bc425f4894b8801f273c639be535fa634bfc73ce3',
  'wired explorer.tokens.bySymbol': 'aa3212f5e222c32f73d1b6031b72d631acdc0fbbc7f291fc8e18dbb11c27e3d5',
  'wired explorer.tx.get': '6ec07ac4142b3118126633bf58ebaca9def7eb5ea936bb233dac7669085bd1db',
  'wired explorer.tx.networks': '3ad12aecab11c5e560d270969f1c1d76fb0d297ec982575f6b5cf30be4d34b8c',
  'wired explorer.txs.list': '26478ff21a3ac192a41ce6ea855afd955aeb2aa5e6acb90f209c34a40d122f52',
  'wired positions': '10f2fc00d6d198066bd530939e55b2571a860c2047289e74384039a56718af11',
  'wired status': 'd58215674c2649f0b438de8acce4f7220395f3f2d3f590029804a90f5178e290',
  'wired-unset GET /health': 'de50c1f8d4a55e234bcdb610f5807a7e054683f96552d378183b781fa661b589',
  'wired-unset GET /ready': '25312ea7e53b915859c53a5c75fc4d3e30c22b45648ef8b8d8e175c90d709445',
  'wired-unset book': 'a83443b68e2b2caf8c88146e459d7a3a7e838fc5d0d85187957154d62be97941',
  'wired-unset explorer.address.balanceAt': '9c69754a972d586b3e4ef471c0fe8b89a1e586eae8769be76a09993f6b698849',
  'wired-unset explorer.address.holdings': '37efb9d971216fed44771417b4cb3b92f7604fa60580c026b5ece1b8bccd15b0',
  'wired-unset explorer.address.internal': '427d45b7a10c396337ed32ef849dee7ff30bdf0d2a18d2e289762084faf55cc6',
  'wired-unset explorer.address.summary': 'a2dd87ee83672fa9d4defbf8a4eef860517d218d59ae47709823febeb24d0295',
  'wired-unset explorer.address.txs': '55d208f222c7b29630d505e4fae8a4b98da559d502c34344a46bee453a25e2f9',
  'wired-unset explorer.blocks.get': '8116872e0b95b39d8dc8178b891fc48e6ef46241b98278a9e3d68eef6cc6fbea',
  'wired-unset explorer.blocks.list': 'fce37ea2223a43c367a71ce7fb8b93f69dc3b1b620b82eb345dd1ef787820601',
  'wired-unset explorer.pools.get': '857c11be6236613b8abcbe441d2882a644448c861bd971cbbc2dc28121dd498f',
  'wired-unset explorer.pools.list': '1b812e7b5f5b9fa7e457939ca2ac09eae24b12b99c4ececd8b51b6ab6a7b10f6',
  'wired-unset explorer.pools.swaps': 'afaab3e43a4b271dbba05425408fe3ba0c172151a1bb1563c8e70c12bd6fec34',
  'wired-unset explorer.tokens.bySymbol': 'ad77e8869ffa6344a094147c54f953a5ce3151b15c9b5f0eb11b431e5724f05d',
  'wired-unset explorer.tx.get': '6ec07ac4142b3118126633bf58ebaca9def7eb5ea936bb233dac7669085bd1db',
  'wired-unset explorer.tx.networks': '3ad12aecab11c5e560d270969f1c1d76fb0d297ec982575f6b5cf30be4d34b8c',
  'wired-unset explorer.txs.list': 'aedcbe95616bc31581a029152c7e4f172a7debedbac512cf3ae066d47c3ea6d0',
  'wired-unset positions': '10f2fc00d6d198066bd530939e55b2571a860c2047289e74384039a56718af11',
  'wired-unset status': 'd58215674c2649f0b438de8acce4f7220395f3f2d3f590029804a90f5178e290',
};

describe('the wire replay: svc-indexer answers as main did before its calls were moved', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it('every request in the matrix gets the recorded status and body, byte for byte (pinned by per-door SHA-256)', async () => {
    const now = await replay();
    expect(Object.values(now.answers).reduce((n, row) => n + Object.keys(row).length, 0)).toBe(1248);
    expect(digestOf(now.callers)).toBe(EXPECTED_CALLERS_SHA256);
    expect(Object.keys(now.answers).sort()).toEqual(Object.keys(EXPECTED_DOOR_SHA256).sort());
    const diffs = Object.entries(EXPECTED_DOOR_SHA256)
      .filter(([call, want]) => digestOf(now.answers[call]) !== want)
      .map(([call, want]) => `${call}: sha256 ${digestOf(now.answers[call])} != ${want}`);
    expect(diffs).toEqual([]);
  });
});
