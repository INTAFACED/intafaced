import Fastify from 'fastify';
import postgres from 'postgres';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { buildEdgeContext } from './edge-context.js';
import { JetStreamEventBus } from '@intafaced/events';
import { env } from './env.js';
import { TokenService } from './token-service.js';
import { createLedgerClient } from './ledger-client.js';
import { createIdentityApprovalClient, unwiredApprovalConsumer } from './action-approval-consume.js';
import { createTokenRouter, type TokenRouter } from './router.js';
import { registerInternalStake } from './internal-stake.js';
import { tokenReadyHonesty } from './ready-honesty.js';
import { registerProcessHooks, startTelemetry } from '@intafaced/telemetry';

registerProcessHooks(
  startTelemetry({
    serviceName: env.SERVICE_NAME,
    endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
    enabled: env.OTEL_ENABLED,
    environment: env.APP_ENV,
  }),
);

const sql = postgres(env.DATABASE_URL, {
  max: env.DATABASE_POOL_MAX,
  ssl: env.DATABASE_SSL ? 'require' : false,
  connection: { search_path: 'token,public', application_name: env.SERVICE_NAME },
  onnotice: () => undefined,
});

await sql`SELECT 1 FROM token.token_params LIMIT 1`.catch((cause) => {
  throw new Error('token schema is missing — run migrations before starting svc-token', { cause });
});

const bus = await JetStreamEventBus.connect({
  servers: env.NATS_URL,
  producer: env.SERVICE_NAME,
  streamPrefix: env.NATS_STREAM_PREFIX,
  ownedStreams: ['token'],
});

const s2s = s2sFromEnv(env, 'svc-token');
const s2sKey = s2s.signer && s2s.s2sMode ? { signer: s2s.signer, mode: s2s.s2sMode } : undefined;
const ledger = createLedgerClient(env.LEDGER_URL, env.INTERNAL_SERVICE_SECRET, s2sKey);

const token = new TokenService(sql, ledger, bus, { assetId: env.TOKEN_ASSET_ID });

const actionApprovals = env.IDENTITY_URL
  ? createIdentityApprovalClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, s2sKey)
  : unwiredApprovalConsumer();

export const appRouter = createTokenRouter(token, { approvals: actionApprovals });
export type AppRouter = typeof appRouter;

const doorS2s = s2s.serviceVerifier && s2s.s2sMode ? { verifier: s2s.serviceVerifier, mode: s2s.s2sMode } : undefined;
const edgeContext = buildEdgeContext(env, doorS2s);

const app = Fastify({ logger: { level: env.LOG_LEVEL }, maxParamLength: 5_000 });

retainRawBody(app);
const bodyBind = env.INTERNAL_SERVICE_BODY_BIND;

app.get('/health', async () => ({ ok: true, service: env.SERVICE_NAME }));
app.get('/ready', async () => tokenReadyHonesty(env.LEDGER_URL));

registerInternalStake(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  accessOf: (userId) => token.stakeAccessOf(userId),
  bodyBind,
  installRawBody: false,
});

await app.register(fastifyTRPCPlugin, {
  prefix: '/trpc',
  trpcOptions: {
    router: appRouter,
    createContext: ({ req }) => edgeContext(req),
  } satisfies FastifyTRPCPluginOptions<TokenRouter>['trpcOptions'],
});

await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
app.log.info(
  {
    port: env.HTTP_PORT,
    asset: env.TOKEN_ASSET_ID,
    trpc: true,
  },
  'svc-token ready',
);

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void (async () => {
      await app.close();
      await bus.close();
      await sql.end({ timeout: 5 });
      process.exit(0);
    })();
  });
}
