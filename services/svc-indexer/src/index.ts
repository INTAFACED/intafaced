import Fastify from 'fastify';
import { createDb } from '@intafaced/db/drizzle';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { checkAccess, edgeTrustFromEnv, urlForLog } from '@intafaced/config';
import { env } from './env.js';
import { NullChainSource } from './chain/memory-source.js';
import { EvmChainSource } from './chain/evm/source.js';
import { startTokenBackfill } from './explorer/token-backfill.js';
import { parseExplorerListLimit } from './explorer/blocks.js';
import { parseTxDropWindow } from './explorer/tx.js';
import { parseSearchNetworks, searchNetworkFinders } from './explorer/search-networks.js';
import { parsePoolFactory } from './explorer/pools.js';
import { parseWalletNetworks, WalletNetworkReader } from './explorer/wallet-networks.js';
import { PostgresProjectionStore } from './projection/postgres-store.js';
import { Indexer } from './indexer.js';
import { shutdownIndexer } from './shutdown.js';
import { createIndexerRouter, type ChainProbe } from './router.js';
import { registerIndexerPublicHttp } from './public-http.js';
import { registerProcessHooks, startTelemetry } from '@intafaced/telemetry';

registerProcessHooks(
  startTelemetry({
    serviceName: env.SERVICE_NAME,
    endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
    enabled: env.OTEL_ENABLED,
    environment: env.APP_ENV,
  }),
);

const db = createDb({ url: env.DATABASE_URL, schema: 'indexer', max: env.DATABASE_POOL_MAX, ssl: env.DATABASE_SSL }, {});

const [table] = await db.sql<Array<{ exists: boolean }>>`
  SELECT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'indexer' AND table_name = 'blocks'
  ) AS exists
`;
if (!table?.exists) {
  throw new Error('indexer.blocks is missing — run migrations before starting svc-indexer');
}

const store = new PostgresProjectionStore(db.sql, env.INDEXER_CHAIN_ID);

const searchNetworks = parseSearchNetworks(env.INDEXER_SEARCH_NETWORKS, env.INDEXER_CHAIN_ID);

const walletNetworks = parseWalletNetworks(env.INDEXER_WALLET_NETWORKS, env.INDEXER_CHAIN_ID);

const evmSource = env.INDEXER_RPC_URL
  ? new EvmChainSource({
      chainId: env.INDEXER_CHAIN_ID,
      rpcUrl: env.INDEXER_RPC_URL,
      venue: env.INDEXER_VENUE_ADDRESS as `0x${string}`,
    })
  : null;
const source = evmSource ?? new NullChainSource(env.INDEXER_CHAIN_ID);
const chainSource = evmSource ? 'evm' : 'null';

const chainProbe: () => Promise<ChainProbe> = evmSource
  ? () => evmSource.probe()
  : async () => ({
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

let ingestEnabled = env.INDEXER_INGEST_ENABLED;

const app = Fastify({ logger: { level: env.LOG_LEVEL }, maxParamLength: 5_000 });

const indexer = new Indexer({
  source,
  store,
  finalityDepth: env.INDEXER_FINALITY_DEPTH,
  batchSize: env.INDEXER_BATCH_SIZE,
  startHeight: env.INDEXER_START_HEIGHT,
  ingestEnabled: () => ingestEnabled,
  onError: (err, context) => app.log.error({ err, context }, 'indexer sync error'),
});

export const appRouter = createIndexerRouter({
  store,
  indexer,
  chainId: env.INDEXER_CHAIN_ID,
  finalityDepth: env.INDEXER_FINALITY_DEPTH,
  ingestEnabled: () => ingestEnabled,
  chainSource,
  chainProbe,
  venue: evmSource ? env.INDEXER_VENUE_ADDRESS : null,
  rpcUrl: env.INDEXER_RPC_URL || null,
  claimLiveClob: env.APP_ENV === 'prod',
  explorer: {
    listLimit: parseExplorerListLimit(env.INDEXER_EXPLORER_LIST_LIMIT),
    blocks: (q) => store.explorerBlocks(q),
    atHeight: (h) => store.explorerAtHeight(h),
    block: (q) => store.explorerBlock(q),
  },
  txs: {
    dropWindow: parseTxDropWindow(env.INDEXER_TX_DROP_WINDOW_SECONDS),
    indexed: (hash) => store.explorerTx(hash),
    pendingSince: (hash) => store.explorerTxPendingSince(hash),
    notePending: (hash, at) => store.noteExplorerTxPending(hash, at),
    lookup: (hash) => (evmSource ? evmSource.lookupExplorerTx(hash) : Promise.resolve(null)),
  },
  txList: (q) => store.explorerTxList(q),
  address: {
    txs: (q) => store.explorerAddressTxs(q),
    traced: () => store.explorerTraced(),
    tokensBySymbol: (q) => store.explorerTokensBySymbol(q),
  },
  ...(evmSource
    ? {
        addressPage: {
          reads: {
            internal: (q) => store.explorerAddressInternal(q),
            traceGaps: () => store.explorerTraceGaps(),
            tokens: (q) => store.explorerAddressTokens(q),
            blockBefore: (time) => store.explorerBlockBefore(time),
            blockAt: async (height) => {
              const block = await store.blockAt(height);
              return block ? { height: block.height, timestamp: Math.floor(block.blockTime.getTime() / 1000) } : null;
            },
            earliestHeight: () => store.earliestHeight(),
          },
          state: {
            account: (address, height) => evmSource.readAccountAt(address, height),
            balance: (address, height) => evmSource.readBalanceAt(address, height),
            tokenBalances: (tokens, address, height) => evmSource.readTokenBalancesAt(tokens, address, height),
          },
        },
      }
    : {}),
  searchNetworks: searchNetworkFinders(searchNetworks),
  walletNetworks: walletNetworks.map(
    (network) =>
      new WalletNetworkReader(network, Date.now, (reason) =>
        app.log.warn({ chainId: network.chainId, reason }, "a wallet's own coin could not be read there"),
      ),
  ),
  pools: {
    reads: {
      list: (q) => store.explorerPools(q),
      get: (q) => store.explorerPool(q),
      swaps: (q) => store.explorerPoolSwaps(q),
      volume: (q) => store.explorerPoolVolume(q),
      candles: (q) => store.explorerPoolCandles(q),
    },
    factory: parsePoolFactory(env.INDEXER_POOL_FACTORY_ADDRESS),
  },
});
export type AppRouter = typeof appRouter;

const edgeContext = createEdgeContext({ secret: env.EDGE_PRINCIPAL_SECRET, ...edgeTrustFromEnv(env), serviceName: env.SERVICE_NAME });

await registerIndexerPublicHttp(app, {
  indexer,
  appRouter,
  serviceName: env.SERVICE_NAME,
  ingestEnabled: () => ingestEnabled,
  venue: evmSource ? env.INDEXER_VENUE_ADDRESS : null,
  claimLiveClob: env.APP_ENV === 'prod',
  dbPing: async () => {
    await db.sql`SELECT 1`;
  },
  createContext: ({ req }) => edgeContext(req),
  onTrpcError({ path, error }) {
    app.log.error({ path, err: error }, 'trpc error');
  },
});

const sovereignty = checkAccess({
  module: 'indexer',
  plane: 'protocol',
  region: 'XX',
  kycTier: 'none',
  regionFailClosed: false,
  screeningFailClosed: false,
});
if (sovereignty.code !== 'allowed.permissionless') {
  throw new Error(
    `THE SOVEREIGNTY LAW IS BROKEN (§22): checkAccess for module "indexer" on the protocol plane ` +
      `returned "${sovereignty.code}", not "allowed.permissionless". Refusing to start.`,
  );
}

if (evmSource) {
  const probe = await chainProbe();
  if (probe.reachable && probe.venueDeployed) {
    app.log.info({ ...probe }, 'chain reachable, venue deployed — projecting');
  } else {
    app.log.error({ ...probe }, 'chain not usable at boot — the projection cannot advance until this clears');
  }
}

indexer.start(env.INDEXER_POLL_INTERVAL_MS);

const tokenBackfill = evmSource
  ? startTokenBackfill(
      {
        unread: (limit) => store.explorerTokensUnread(limit),
        read: (addresses) => evmSource.readTokenMeta(addresses),
        write: (tokens, height) => store.writeExplorerTokenFacts(tokens, height),
      },
      app.log,
      60_000,
    )
  : null;

await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
app.log.info(
  {
    port: env.HTTP_PORT,
    chainId: env.INDEXER_CHAIN_ID,
    chainSource,
    rpcUrl: urlForLog(env.INDEXER_RPC_URL),
    venue: evmSource ? env.INDEXER_VENUE_ADDRESS : null,
    startHeight: env.INDEXER_START_HEIGHT,
    finalityDepth: env.INDEXER_FINALITY_DEPTH,
    searchNetworks: searchNetworks.map((n) => n.chainId),
    walletNetworks: walletNetworks.map((n) => n.chainId),
  },
  'svc-indexer ready — non-custodial, permissionless, read-only',
);

export function setIngestEnabled(next: boolean): void {
  ingestEnabled = next;
}

let shutdownPromise: Promise<void> | undefined;
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    tokenBackfill?.stop();
    void (shutdownPromise ??= shutdownIndexer({
      stopAndDrain: () => indexer.stopAndDrain(),
      closeApp: () => app.close(),
      closeDb: () => db.close(),
      logError: (err, message) => app.log.error({ err }, message),
      exit: (code) => process.exit(code),
    }));
  });
}
