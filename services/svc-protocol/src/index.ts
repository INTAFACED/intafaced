import http from 'node:http';
import Fastify, { LogController } from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { createDb } from '@intafaced/db/drizzle';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { JetStreamEventBus } from '@intafaced/events';
import { RealMoneyLock } from '@intafaced/real-money-lock';
import { betaShortcuts, checkAccess, edgeTrustFromEnv, isBetaPostureEnv, isExplicitDevOrTest } from '@intafaced/config';
import { getAddress, isAddressEqual, isHex, type Address } from 'viem';
import { env } from './env.js';
import { protocolGasPosture, venueVaultFromKek } from './chain/policy-surface.js';
import * as schema from './db/schema.js';
import { PostgresAccountStore } from './db/postgres-store.js';
import { chainIdentityReader } from './chain/identity.js';
import { AccountRegistry } from './accounts/registry.js';
import { ProtocolChain } from './chain/client.js';
import { CHAIN_PUBLIC_TEXT, classifyChainError, isZeroAddress } from './chain/availability.js';
import { SessionRelay } from './session/relay.js';
import { ChainObserver } from './events.js';
import { protocolHealthHonesty } from './health-honesty.js';
import { createProtocolRouter } from './router.js';
import { representationFromSetting } from './representation/representation.js';
import { PostgresRepresentationStore } from './representation/representation.pg.js';
import { walletSessionFromSetting } from './address-book/session.js';
import {
  checkVenueWalletLive,
  venueConnectionTtlFromSetting,
  venueWalletSince,
  walletSanctionsFromSetting,
} from './venue-wallet/connection.js';
import { createProtocolHotDoorsHttpInterceptor } from './venue-wallet/hot-doors-http.js';
import { PostgresVenueConnectionStore } from './venue-wallet/connection.pg.js';
import { embeddedWalletFromSetting, noPasskeyProvider } from './embedded-wallet/provider.js';
import { registerSigningDoor } from './embedded-wallet/signing-door.js';
import { closesForThem } from './embedded-wallet/closing-approval.js';
import { coinsIn, leavesFromSetting, paysNobody, whatLeaves } from './embedded-wallet/what-leaves.js';
import { whilePaused } from './embedded-wallet/while-paused.js';
import { gasSponsorFromSetting } from './embedded-wallet/gas-sponsor.js';
import { nodesBehindLock, walletNodesFromSetting } from './embedded-wallet/node-read.js';
import { PostgresEmbeddedWalletStore, postgresSecondWallets } from './embedded-wallet/embedded.pg.js';
import { PostgresPaidSignatureStore } from './embedded-wallet/paid-signatures.pg.js';
import { PostgresTestGiftStore } from './test-gift/gift.pg.js';
import { registerTestGiftDoor } from './test-gift/door.js';
import { postgresHandInLimit } from './embedded-wallet/send-hours.js';
import { PostgresTally } from './embedded-wallet/real-sends.js';
import { PostgresSendStore } from './embedded-wallet/sends.js';
import { monthOf, paidSignatureCeilingFromSetting } from './embedded-wallet/paid-signatures.js';
import { relayCapFromSetting } from './pq-account/relay-cap.js';
import { PostgresRelaySendStore } from './pq-account/relay-cap.pg.js';
import { practiceDollars, practiceFees, practiceFromSetting, practiceKeyFees } from './keeper/practice.js';
import { keeperPlaces, keepersFromSetting } from './keeper/where.js';
import { ProtectedAccountWarnings, watchedChain } from './keeper/warnings.js';
import { postgresFollowStore } from './keeper/warnings.pg.js';
import { keeperClient } from './keeper/look.js';
import { ownAccount, postgresOwnAccounts } from './keeper/own-account.js';
import { protectedAccountUse } from './keeper/use.js';
import { registerWalletOwners } from './keeper/wallet-owners.js';
import { registerWalletStands } from './keeper/wallet-stands.js';
import { freezeFromSetting, stopFromSetting, whileFrozen } from './keeper/while-frozen.js';
import { postgresPeopleOf } from './keeper/while-frozen.pg.js';
import { isUrgent, postgresSendNotes } from './keeper/sends.js';
import { whichWallet } from './keeper/which-wallet.js';
import { postgresVouchStore } from './keeper/vouch.pg.js';
import { chainIsMainnet, loadNetworkRegistry, networksRegistryPathFromSetting } from './networks/registry.js';
import { assertContractsOnTestNetwork } from './networks/test-only-contracts.js';
import { closeWhenAnswered, loggedRequest, quietFastifyLogController, registerProcessHooks, startTelemetry } from '@intafaced/telemetry';

registerProcessHooks(
  startTelemetry({
    serviceName: env.SERVICE_NAME,
    endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
    enabled: env.OTEL_ENABLED,
    environment: env.APP_ENV,
  }),
);

const db = createDb({ url: env.DATABASE_URL, schema: 'protocol', max: env.DATABASE_POOL_MAX, ssl: env.DATABASE_SSL }, schema);

for (const tableName of [
  'smart_accounts',
  'signing_representations',
  'venue_wallet_connections',
  'venue_wallet_nonces',
  'embedded_wallets',
  'second_wallets',
  'test_gifts',
  'followed_accounts',
  'recovery_signatures',
]) {
  const [table] = await db.sql<Array<{ exists: boolean }>>`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'protocol' AND table_name = ${tableName}
    ) AS exists
  `;
  if (!table?.exists) {
    throw new Error(`protocol.${tableName} is missing — run migrations before starting svc-protocol`);
  }
}

const bus = await JetStreamEventBus.connect({
  servers: env.NATS_URL,
  producer: env.SERVICE_NAME,
  streamPrefix: env.NATS_STREAM_PREFIX,
  ownedStreams: ['protocol'],
});

const chain = new ProtocolChain({
  chainId: env.PROTOCOL_CHAIN_ID,
  rpcUrl: env.PROTOCOL_RPC_URL,
  entryPoint: env.PROTOCOL_ENTRYPOINT_ADDRESS as Address,
  factory: env.PROTOCOL_FACTORY_ADDRESS as Address,
  implementation: env.PROTOCOL_IMPLEMENTATION_ADDRESS as Address,
});

const gasPosture = protocolGasPosture({ bundlerUrl: env.PROTOCOL_BUNDLER_URL });

const venueVault = venueVaultFromKek(env.PROTOCOL_VENUE_VAULT_WRAP);

const chainIdentity = chainIdentityReader(chain);

const registry = new AccountRegistry(new PostgresAccountStore(db.drizzle), { chainId: env.PROTOCOL_CHAIN_ID }, chainIdentity);

const relay = new SessionRelay();

const relayEnabled = env.PROTOCOL_RELAY_ENABLED;

const representationSetting = representationFromSetting(
  env.PROTOCOL_REPRESENTATION_VERSION,
  env.PROTOCOL_REPRESENTATION_TEXT,
  process.env.APP_ENV,
);

const walletSessionSetting = walletSessionFromSetting(
  env.PROTOCOL_WALLET_SESSION_SECRET,
  env.PROTOCOL_WALLET_SESSION_TTL_SECONDS,
  env.PROTOCOL_WALLET_SESSION_ORIGINS,
  process.env.APP_ENV,
);
const shortcuts = betaShortcuts();
const venueConnectionTtl =
  shortcuts.rememberSeconds ?? venueConnectionTtlFromSetting(env.PROTOCOL_VENUE_CONNECTION_TTL_SECONDS, process.env.APP_ENV);
const walletSanctions = walletSanctionsFromSetting(env.PROTOCOL_WALLET_SANCTIONS, process.env.APP_ENV);
const s2s = s2sFromEnv(env, 'svc-protocol');
const embeddedWalletSetting = embeddedWalletFromSetting(
  env.PROTOCOL_EMBEDDED_WALLET_PROVIDER,
  env.PROTOCOL_EMBEDDED_WALLET_TEST_URL,
  process.env.APP_ENV,
  fetch,
  process.env.INTAFACED_BETA_POSTURE,
  env.IDENTITY_URL,
  { internalSecret: env.INTERNAL_SERVICE_SECRET, s2sMode: s2s.s2sMode, signer: s2s.signer },
);
// Once a release has ended, what only takes something away still goes.
const walletNodes = await nodesBehindLock(walletNodesFromSetting(env.PROTOCOL_WALLET_NODE_URLS), () =>
  RealMoneyLock.open({ tally: new PostgresTally(db.sql), evenIfEnded: true }),
);
const keepers = keepersFromSetting(env.PROTOCOL_ACCOUNT_KEEPERS);
const keeperNodeOf = (chainId: number) =>
  (walletNodes.kind === 'set' ? walletNodes.urls.get(chainId) : undefined) ??
  (chainId === env.PROTOCOL_CHAIN_ID ? env.PROTOCOL_RPC_URL : undefined);
const protectedAccountPlaces = keeperPlaces({
  keepers,
  nodeOf: keeperNodeOf,
  dollarsOn: (chainId) => (chainId === env.PROTOCOL_CHAIN_ID && env.PROTOCOL_PRICE_USD_TOKENS) || new Set(),
});
const keeperNode = (chainId: number): string => {
  const url = keeperNodeOf(chainId);
  if (!url) throw new Error(`no node is set for chain ${chainId}`);
  return url;
};
const followStore = postgresFollowStore(db.sql);
const ownAccounts = postgresOwnAccounts(db.sql);
const pauses = freezeFromSetting({
  needed: keepers.size > 0 || embeddedWalletSetting.kind === 'ready' || walletNodes.kind === 'set',
  url: env.IDENTITY_URL,
  secret: env.INTERNAL_SERVICE_SECRET,
  s2s: s2s.signer && s2s.s2sMode ? { signer: s2s.signer, mode: s2s.s2sMode } : undefined,
});
const leaves = {
  ...leavesFromSetting({
    url: env.PROTOCOL_MONEY_URL,
    secret: env.PROTOCOL_MONEY_SECRET,
    dollars: env.PROTOCOL_DOLLARS,
    s2s: s2s.signer && s2s.s2sMode ? { signer: s2s.signer, mode: s2s.s2sMode } : undefined,
  }),
  ownAccount: ownAccount({
    keyOf: (at) => ownAccounts.keyOf(at),
    at: (chainId) => {
      const keeper = keepers.get(chainId);
      return keeper ? { client: keeperClient(keeperNode(chainId)), keeper } : null;
    },
  }),
};
const protectedAccountUses = protectedAccountUse({
  places: protectedAccountPlaces,
  open: (chainId) => keeperClient(keeperNode(chainId)),
  since: (chainId, account) => followStore.since(chainId, account),
  vouches: postgresVouchStore(db.sql),
  whileFrozen: whileFrozen({
    // Also the security lock, and an account that we froze.
    freeze: { frozen: async (userId) => (await pauses.paused(userId)).now },
    stop: stopFromSetting({ needed: keepers.size > 0, url: env.LEDGER_URL }),
    peopleOf: postgresPeopleOf(db.sql),
  }),
  whichWallet: whichWallet({ made: (userId) => madeWallets(userId), all: (userId) => heldWallets(userId) }),
  sends: postgresSendNotes(db.sql),
  paysNobody: paysNobody(leaves),
  feeWhenStopped: async (userId, of) => (await keeperPractice?.keyFees(userId, of)) ?? null,
});
const staysHere = whilePaused({
  pauses,
  signIns: pauses,
  isLent: env.PRACTICE_VENUE_LENDS === 'on',
  isCoin: coinsIn(leaves),
  keeperOn: (chainId) => keepers.get(chainId),
  tightens: async (call) => (isHex(call.data) && isUrgent(call.data)) || protectedAccountUses.tightens(call),
  keptBack: protectedAccountUses.keptBack,
  closesFor: closesForThem({
    url: env.TRADE_URL,
    secret: env.INTERNAL_SERVICE_SECRET,
    s2s: s2s.signer && s2s.s2sMode ? { signer: s2s.signer, mode: s2s.s2sMode } : undefined,
  }),
  pays: whatLeaves({
    ...leaves,
    keeperOn: (chainId) => keepers.get(chainId),
    tightens: protectedAccountUses.tightens,
  }),
});
/** Every wallet this person is known to hold: the one we made for them, a second one, and each they connected with a signature. */
const heldWallets = async (userId: string): Promise<string[]> => {
  const [made, second, connected] = await Promise.all([
    embeddedWalletStore.find(userId),
    secondWallets?.find(userId),
    venueConnectionStore.list(userId, venueWalletDeps.chainId()),
  ]);
  return [...(made ? [made.address] : []), ...(second ? [second.address] : []), ...connected.map((one) => one.address)];
};
const protectedAccountWarnings = new ProtectedAccountWarnings({
  places: protectedAccountPlaces,
  store: followStore,
  open: (chainId) => watchedChain(keeperNode(chainId)),
  walletsOf: heldWallets,
  publish: async (warning) => {
    await bus.publish('protocolProtectedAccountWarned', warning, { idempotencyKey: warning.warningKey });
  },
  onError: (err, chainId) => app.log.warn({ err, chainId }, 'protected account warnings: the chain could not be read, asked again'),
  behind: 3n,
  own: ownAccounts,
});
const paidSignatureCeiling = paidSignatureCeilingFromSetting(env.PROTOCOL_PAID_SIGNATURES_PER_MONTH);
const paidSignatureStore = new PostgresPaidSignatureStore(db.sql);
const pqRelaySendsPerDay = relayCapFromSetting(env.PROTOCOL_PQ_RELAY_SENDS_PER_DAY);
const writeLine = (line: object) => process.stdout.write(`${JSON.stringify(line)}\n`);
if (paidSignatureCeiling !== null) {
  const month = monthOf(new Date());
  void paidSignatureStore
    .count(month)
    .then((count) =>
      writeLine({ msg: 'protocol.paid_signatures', month, count, ceiling: paidSignatureCeiling, at: new Date().toISOString() }),
    )
    .catch(() => undefined);
}
const gasSponsor = gasSponsorFromSetting(env.PROTOCOL_GAS_SPONSOR);
const testGifts = new PostgresTestGiftStore(db.sql);
const networksRegistryPath = networksRegistryPathFromSetting(env.PROTOCOL_TEST_NETWORKS_REGISTRY, process.env.APP_ENV);
const loadNetworks = () => loadNetworkRegistry(networksRegistryPath);
assertContractsOnTestNetwork(env, loadNetworks());

const venueConnectionStore = new PostgresVenueConnectionStore(db.sql);
const embeddedWalletStore = new PostgresEmbeddedWalletStore(db.sql);
const secondWallets = shortcuts.testWalletWithoutPasskey ? postgresSecondWallets(db.sql) : null;
const keeperOn = (chainId: number) => keepers.get(chainId) ?? null;
const isOwnKey = async (userId: string, chainId: number, key: Address): Promise<boolean> =>
  (await followStore.of(userId)).some((one) => one.chainId === chainId && one.keys.some((shown) => isAddressEqual(shown, key)));
const madeWallets = async (userId: string): Promise<string[]> =>
  (await Promise.all([embeddedWalletStore.find(userId), secondWallets?.find(userId)])).flatMap((one) => (one ? [one.address] : []));
/** The fee is paid where the contract stands, whatever other networks this service reads. */
const practiceNode = keeperNodeOf([...keepers.keys()][0] ?? env.PROTOCOL_CHAIN_ID) ?? env.PROTOCOL_RPC_URL;
const keeperPractice = practiceFromSetting(env.PROTOCOL_ACCOUNT_KEEPER_PRACTICE, practiceNode)
  ? {
      fees: practiceFees({ node: practiceNode, walletsOf: madeWallets }),
      keyFees: practiceKeyFees({ node: practiceNode }),
      dollars: practiceDollars({ node: practiceNode, places: protectedAccountPlaces, walletsOf: madeWallets }),
    }
  : null;
const venueWalletDeps = {
  chainId: () => env.PROTOCOL_VENUE_CHAIN_ID ?? env.PROTOCOL_CHAIN_ID,
  store: venueConnectionStore,
  session: () => walletSessionSetting,
  ttlSeconds: () => venueConnectionTtl,
  sanctions: () => walletSanctions,
};

export const appRouter = createProtocolRouter({
  chain,
  relay,
  relayEnabled: () => relayEnabled,
  ammFactoryAddress: () => env.PROTOCOL_AMM_FACTORY_ADDRESS as `0x${string}`,
  pqAccount: () =>
    !isZeroAddress(env.PROTOCOL_PQ_FACTORY_ADDRESS) &&
    env.PROTOCOL_PQ_RELAY_URL &&
    pqRelaySendsPerDay !== null &&
    !chainIsMainnet(env.PROTOCOL_CHAIN_ID, loadNetworks())
      ? { factory: getAddress(env.PROTOCOL_PQ_FACTORY_ADDRESS), relayUrl: env.PROTOCOL_PQ_RELAY_URL, relaySendsPerDay: pqRelaySendsPerDay }
      : null,
  pqRelaySends: new PostgresRelaySendStore(db.sql),
  p2pEscrow: () => ({
    escrow: env.PROTOCOL_P2P_ESCROW_ADDRESS as `0x${string}`,
    judge: env.PROTOCOL_P2P_ESCROW_JUDGE_ADDRESS as `0x${string}`,
    mainnet: chainIsMainnet(env.PROTOCOL_CHAIN_ID, loadNetworks()),
  }),
  priceSetting: () =>
    env.PROTOCOL_PRICE_USD_TOKENS && env.PROTOCOL_PRICE_MIN_RESERVE_USD !== null
      ? { usdTokens: env.PROTOCOL_PRICE_USD_TOKENS, minReserveUsd: env.PROTOCOL_PRICE_MIN_RESERVE_USD }
      : null,
  representation: {
    store: new PostgresRepresentationStore(db.sql),
    setting: () => representationSetting,
  },
  venueWallet: venueWalletDeps,
  embeddedWallet: {
    store: embeddedWalletStore,
    setting: () => embeddedWalletSetting,
    ...(secondWallets ? { noPasskey: noPasskeyProvider(env.PROTOCOL_EMBEDDED_WALLET_TEST_URL), seconds: secondWallets } : {}),
    gasSponsor,
    outcomes: (line) => process.stdout.write(`${JSON.stringify(line)}\n`),
    paid: paidSignatureStore,
    paidCeiling: () => paidSignatureCeiling,
    paidLog: writeLine,
    nodes: () => walletNodes,
    sends: new PostgresSendStore(db.sql),
    mayHandIn: postgresHandInLimit(db.sql),
    keeperOn,
    isOwnKey,
    staysHere,
  },
  testGifts,
  protectedAccounts: {
    places: protectedAccountPlaces,
    warnings: protectedAccountWarnings,
    use: protectedAccountUses,
    stays: leaves.ownAccount,
    ...(keeperPractice
      ? {
          used: (userId) =>
            keeperPractice.fees(userId).catch((err: unknown) => app.log.warn({ err }, 'protected account practice: no coins for the fee')),
          fill: keeperPractice.dollars,
        }
      : {}),
  },
});
export type AppRouter = typeof appRouter;

const edgeContext = createEdgeContext({
  secret: env.EDGE_PRINCIPAL_SECRET,
  ...edgeTrustFromEnv(env),
  ...(env.INTERNAL_SERVICE_SECRET ? { internalSecret: env.INTERNAL_SERVICE_SECRET } : {}),
  ...(s2s.serviceVerifier ? { serviceVerifier: s2s.serviceVerifier, s2sMode: s2s.s2sMode } : {}),
  serviceName: env.SERVICE_NAME,
});

const doorS2s = s2s.serviceVerifier && s2s.s2sMode ? { verifier: s2s.serviceVerifier, mode: s2s.s2sMode } : undefined;
const interceptHotDoors = createProtocolHotDoorsHttpInterceptor({
  checkVenueWallet: (input) => checkVenueWalletLive({ ...venueWalletDeps, embedded: embeddedWalletStore }, input),
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
});

const app = Fastify({
  logger: { level: env.LOG_LEVEL, serializers: { req: loggedRequest } },
  logController: quietFastifyLogController(LogController),
  maxParamLength: 5_000,
  serverFactory: (handler) =>
    http.createServer((req, res) => {
      if (interceptHotDoors(req, res)) return;
      handler(req, res);
    }),
});

const observer = new ChainObserver({
  chain,
  bus,
  registry,
  onError: (err, context) => app.log.error({ err, context }, 'chain observer error'),
});

app.get('/health', async () =>
  protocolHealthHonesty({
    relayEnabled,
    factoryConfigured: !isZeroAddress(env.PROTOCOL_FACTORY_ADDRESS) && !isZeroAddress(env.PROTOCOL_IMPLEMENTATION_ADDRESS),
    venueVaultConfigured: venueVault !== null,
  }),
);

app.get('/ready', async (_req, reply) => {
  try {
    await chain.client.getBlockNumber();
    return { ready: true };
  } catch (err) {
    const refusal = classifyChainError(err, 'ready', env.PROTOCOL_RPC_URL);
    return reply.code(503).send({ ready: false, code: refusal.code, reason: CHAIN_PUBLIC_TEXT[refusal.code] });
  }
});

const sovereignty = checkAccess({
  module: 'protocol',
  plane: 'protocol',
  region: 'XX',
  kycTier: 'none',
  regionFailClosed: false,
  screeningFailClosed: false,
});
if (sovereignty.code !== 'allowed.permissionless') {
  throw new Error(
    `THE SOVEREIGNTY LAW IS BROKEN (§22): checkAccess for module "protocol" on the protocol plane ` +
      `returned "${sovereignty.code}", not "allowed.permissionless". Refusing to start.`,
  );
}

registerTestGiftDoor(app, {
  open: isExplicitDevOrTest(process.env.APP_ENV) || isBetaPostureEnv(process.env),
  secret: env.INTERNAL_SERVICE_SECRET,
  ...(doorS2s ? { s2s: doorS2s } : {}),
  store: testGifts,
});

registerWalletOwners(app, {
  chainId: env.PROTOCOL_CHAIN_ID,
  secret: env.INTERNAL_SERVICE_SECRET,
  readSecret: env.PROTOCOL_WALLET_OWNER_READ_SECRET,
  s2s: doorS2s,
  peopleOf: postgresPeopleOf(db.sql),
});
registerWalletStands(app, {
  secret: env.INTERNAL_SERVICE_SECRET,
  readSecret: env.PROTOCOL_WALLET_STANDS_READ_SECRET,
  s2s: doorS2s,
  // On the network that wallets are connected on (`venueWallet.status`), which can be another one than where the wallets we make are.
  since: (input) => venueWalletSince({ ...venueWalletDeps, embedded: embeddedWalletStore }, input),
});
registerSigningDoor(app, {
  secret: env.INTERNAL_SERVICE_SECRET,
  ...(doorS2s ? { s2s: doorS2s } : {}),
  staysHere,
});

await app.register(fastifyTRPCPlugin, {
  prefix: '/trpc',
  trpcOptions: {
    router: appRouter,
    createContext: ({ req }) => edgeContext(req),
  } satisfies FastifyTRPCPluginOptions<AppRouter>['trpcOptions'],
});

observer.start();
let warning = false;
const warnings = setInterval(() => {
  if (warning) return;
  warning = true;
  void protectedAccountWarnings
    .tick()
    .catch((err: unknown) => app.log.warn({ err }, 'protected account warnings: this round failed, asked again'))
    .finally(() => {
      warning = false;
    });
}, 20_000);

await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
app.log.info(
  {
    port: env.HTTP_PORT,
    chainId: env.PROTOCOL_CHAIN_ID,
    factory: env.PROTOCOL_FACTORY_ADDRESS,
    trpc: true,
    bundlerSubmitVia: gasPosture.bundler.submitVia,
    sponsorship: gasPosture.sponsorshipSample.allow ? 'open' : gasPosture.sponsorshipSample.reason,
  },
  'svc-protocol ready — non-custodial, permissionless',
);

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void (async () => {
      observer.stop();
      clearInterval(warnings);
      await closeWhenAnswered(app);
      await bus.close();
      await db.close();
      process.exit(0);
    })();
  });
}
