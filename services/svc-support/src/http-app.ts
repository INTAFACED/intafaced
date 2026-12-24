import Fastify, { type FastifyInstance } from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { registerTestAgeDoor, type TestAgeDoorDeps } from '@intafaced/service-kit';
import { deskVsAgentSplit } from './desk-vs-agent-split.js';
import { supportHealthHonesty, supportStoreHonesty } from './identity-grounding-honesty.js';
import { describeSupportSettlement } from './settlement-refuse.js';
import type { SupportRouter } from './router.js';
import { ticketKbLoopObservedInLiveCompose, type TicketKbLoopSnapshot } from './ticket-kb-loop-observation.js';

export type SupportHttpAppDeps = {
  router: SupportRouter;
  edgeContext: ReturnType<typeof createEdgeContext>;
  serviceName: string;
  identitySecret: string | undefined;
  loop: { snapshot(): TicketKbLoopSnapshot };
  logLevel?: string;
  testAge?: Omit<TestAgeDoorDeps, 'installRawBody'>;
  onMutationResponse?: () => void;
};

const BODY_LIMIT_BYTES = 14 * 1024 * 1024;

export async function createSupportHttpApp(deps: SupportHttpAppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: deps.logLevel ? { level: deps.logLevel } : false,
    maxParamLength: 5_000,
    bodyLimit: BODY_LIMIT_BYTES,
  });

  app.get('/health', async () => supportHealthHonesty({ serviceName: deps.serviceName, identitySecret: deps.identitySecret }));

  app.get('/ready', async () => {
    const split = deskVsAgentSplit();
    const settlement = describeSupportSettlement();
    const loop = deps.loop.snapshot();
    const health = supportHealthHonesty({
      serviceName: deps.serviceName,
      identitySecret: deps.identitySecret,
    });
    return {
      ready: true as const,
      stage: split.stage,
      canSettle: settlement.canSettle,
      store: supportStoreHonesty(),
      accountStateSource: split.accountStateSource,
      deskMountain: split.deskMountain,
      agentAssist: split.agentAssist,
      deskStandalone: split.deskStandalone,
      identityGroundingWired: health.identityGroundingWired,
      identitySecretSet: health.identitySecretSet,
      identityGroundingRefuse: health.identityGroundingRefuse,
      identity: health.identity,
      ticketKbLoopObservedInLiveCompose: ticketKbLoopObservedInLiveCompose(),
      lastTicketCreateAtMs: loop.lastTicketCreateAtMs,
      lastKbSearchAtMs: loop.lastKbSearchAtMs,
      lastKbGetAtMs: loop.lastKbGetAtMs,
    };
  });

  const testAge = deps.testAge;
  if (testAge) {
    await app.register(async (scope) => {
      registerTestAgeDoor(scope, testAge);
    });
  }

  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router: deps.router,
      createContext: ({ req }) => deps.edgeContext(req),
    } satisfies FastifyTRPCPluginOptions<SupportRouter>['trpcOptions'],
  });

  if (deps.onMutationResponse) {
    const onMutation = deps.onMutationResponse;
    app.addHook('onResponse', (req, _reply, done) => {
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') onMutation();
      done();
    });
  }

  await app.ready();
  return app;
}
