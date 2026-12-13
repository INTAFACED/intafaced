import Fastify from 'fastify';
import postgres from 'postgres';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { edgeTrustFromEnv } from '@intafaced/config';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { JetStreamEventBus } from '@intafaced/events';
import { env } from './env.js';
import { BlueprintService } from './blueprint-service.js';
import { HttpNeuralEngineClient } from './engine/http-engine.js';
import { MockNeuralEngine } from './engine/mock-engine.js';
import type { NeuralEngineClient } from './engine/neural-engine.js';
import { UnconfiguredCardRenderer, type CardRenderer } from './card/card-renderer.js';
import { HttpCardRenderer } from './card/http-renderer.js';
import { blueprintReadiness } from './readiness.js';
import { createBlueprintRouter, type BlueprintRouter } from './router.js';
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
  connection: { search_path: 'blueprint,public', application_name: env.SERVICE_NAME },
  onnotice: () => undefined,
});

await sql`SELECT 1 FROM blueprint.blueprints LIMIT 1`.catch((cause) => {
  throw new Error('blueprint schema is missing — run migrations before starting svc-blueprint', { cause });
});

const bus = await JetStreamEventBus.connect({
  servers: env.NATS_URL,
  producer: env.SERVICE_NAME,
  streamPrefix: env.NATS_STREAM_PREFIX,
  ownedStreams: ['blueprint'],
});

const engine: NeuralEngineClient = (() => {
  if (env.BLUEPRINT_ENGINE_MODE === 'mock') return new MockNeuralEngine();
  const baseUrl = env.BLUEPRINT_ENGINE_URL;
  if (!baseUrl) {
    throw new Error('BLUEPRINT_ENGINE_URL is unset — will not invent http://host.docker.internal:4108 as live');
  }
  return new HttpNeuralEngineClient({
    baseUrl,
    timeoutMs: env.BLUEPRINT_ENGINE_TIMEOUT_MS,
    ...(env.BLUEPRINT_ENGINE_API_KEY ? { apiKey: env.BLUEPRINT_ENGINE_API_KEY } : {}),
  });
})();

const cardRenderer: CardRenderer = env.BLUEPRINT_CARD_RENDERER_URL
  ? new HttpCardRenderer({
      baseUrl: env.BLUEPRINT_CARD_RENDERER_URL,
      timeoutMs: env.BLUEPRINT_CARD_RENDERER_TIMEOUT_MS,
      ...(env.BLUEPRINT_CARD_RENDERER_API_KEY ? { apiKey: env.BLUEPRINT_CARD_RENDERER_API_KEY } : {}),
    })
  : new UnconfiguredCardRenderer();

const blueprint = new BlueprintService(sql, engine, bus, cardRenderer, {
  crewCapacity: env.BLUEPRINT_CREW_CAPACITY,
  mentorShortlistSize: env.BLUEPRINT_MENTOR_SHORTLIST_SIZE,
  season: env.BLUEPRINT_SEASON,
  sharesPerOwner: env.BLUEPRINT_SHARES_PER_OWNER,
  opensListLimit: env.BLUEPRINT_OPENS_LIST_LIMIT,
});

export const appRouter = createBlueprintRouter(blueprint);
export type AppRouter = typeof appRouter;

const edgeContext = createEdgeContext({ secret: env.EDGE_PRINCIPAL_SECRET, ...edgeTrustFromEnv(env), serviceName: env.SERVICE_NAME });

const app = Fastify({ logger: { level: env.LOG_LEVEL }, maxParamLength: 5_000 });

app.get('/health', async () => ({ ok: true, service: env.SERVICE_NAME }));

app.get('/ready', async () =>
  blueprintReadiness({
    engine,
    engineMode: env.BLUEPRINT_ENGINE_MODE,
    cardRenderer,
    cardRendererConfigured: Boolean(env.BLUEPRINT_CARD_RENDERER_URL),
  }),
);

await app.register(fastifyTRPCPlugin, {
  prefix: '/trpc',
  trpcOptions: {
    router: appRouter,
    createContext: ({ req }) => edgeContext(req),
  } satisfies FastifyTRPCPluginOptions<BlueprintRouter>['trpcOptions'],
});

await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
app.log.info({ port: env.HTTP_PORT, engineMode: env.BLUEPRINT_ENGINE_MODE, season: env.BLUEPRINT_SEASON }, 'svc-blueprint ready');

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
