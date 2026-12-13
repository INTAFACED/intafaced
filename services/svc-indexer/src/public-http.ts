import type { FastifyInstance } from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { clobFixtureRefusesLiveClaim, clobHonesty, INDEXER_CLOB_FIXTURE_NOT_LIVE } from './clob-honesty.js';
import { indexerHealthHonesty } from './health-honesty.js';
import type { Indexer } from './indexer.js';
import { readinessOf } from './ready.js';
import type { IndexerRouter } from './router.js';
import { userCopy } from './user-copy.js';

export interface IndexerPublicHttpDeps {
  readonly indexer: Indexer;
  readonly appRouter: IndexerRouter;
  readonly serviceName: string;
  readonly ingestEnabled: () => boolean;
  readonly dbPing: () => Promise<void>;
  readonly createContext: NonNullable<FastifyTRPCPluginOptions<IndexerRouter>['trpcOptions']['createContext']>;
  readonly onTrpcError?: FastifyTRPCPluginOptions<IndexerRouter>['trpcOptions']['onError'];
  readonly venue?: string | null;
  readonly claimLiveClob?: boolean;
}

export async function registerIndexerPublicHttp(app: FastifyInstance, deps: IndexerPublicHttpDeps): Promise<void> {
  app.get('/health', async () =>
    indexerHealthHonesty({
      ingestEnabled: deps.ingestEnabled(),
      venue: deps.venue,
    }),
  );

  app.get('/ready', async (_req, reply) => {
    const clob = clobHonesty(deps.venue);
    if (clobFixtureRefusesLiveClaim({ claimLiveClob: deps.claimLiveClob === true, venue: deps.venue })) {
      return reply.code(503).send({
        ready: false,
        reason: userCopy(INDEXER_CLOB_FIXTURE_NOT_LIVE),
        clob,
      });
    }
    try {
      await deps.dbPing();
      const answer = readinessOf(deps.indexer.halted, true, undefined, deps.indexer.lastError);
      return reply.code(answer.httpStatus).send({ ...answer.body, clob });
    } catch (err) {
      const answer = readinessOf(deps.indexer.halted, false, (err as Error).message, deps.indexer.lastError);
      return reply.code(answer.httpStatus).send({ ...answer.body, clob });
    }
  });

  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router: deps.appRouter,
      createContext: deps.createContext,
      ...(deps.onTrpcError ? { onError: deps.onTrpcError } : {}),
    } satisfies FastifyTRPCPluginOptions<IndexerRouter>['trpcOptions'],
  });
}
