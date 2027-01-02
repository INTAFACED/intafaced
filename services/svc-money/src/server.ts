import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { overSafeLine } from '@intafaced/db';
import { freezeReader } from '@intafaced/feature-kit';
import Fastify, { type FastifyInstance } from 'fastify';
import type { App } from './app.js';
import { openDatabase } from './db.js';
import type { Settings } from './env.js';
import { Network } from './network.js';
import { registerRoutes } from './routes.js';
import { Watch } from './watch.js';
import { waysReader } from './ways.js';

export interface Running {
  readonly app: App;
  readonly server: FastifyInstance;
  readonly watch: Watch;
  close(): Promise<void>;
}

export async function build({ env, identity, notify, trust, rooms, most, network: at }: Settings): Promise<Running> {
  const server = Fastify({
    bodyLimit: 256 * 1024,
    logger: { level: env.LOG_LEVEL, serializers: { req: (req) => ({ method: req.method, route: req.routeOptions?.url }) } },
  });
  const { signer, s2sMode } = s2sFromEnv(env, 'svc-money');
  const app: App = {
    sql: overSafeLine(openDatabase(env.DATABASE_URL, env.DATABASE_POOL_MAX)),
    network: await Network.open(at),
    rooms,
    most,
    freeze: freezeReader({
      ...identity,
      service: 'svc-money',
      timeoutMs: 1_500,
      s2s: signer && s2sMode ? { signer, mode: s2sMode } : undefined,
    }),
    ways:
      notify === undefined
        ? null
        : waysReader({
            url: notify,
            secret: identity.secret,
            timeoutMs: 1_500,
            s2s: signer && s2sMode ? { signer, mode: s2sMode } : undefined,
          }),
    log: server.log,
    head: null,
    sawAt: 0,
  };
  registerRoutes(server, app, { env, trust });
  const alive = { status: 'ok', service: env.SERVICE_NAME };
  server.get('/health', () => alive);
  // A look at the network that is older than this says nothing about now.
  const stale = Math.max(20_000, env.MONEY_POLL_MS * 5);
  server.get('/ready', async (_req, reply) => {
    await app.sql`SELECT 1 FROM promises LIMIT 1`;
    return app.head !== null && Date.now() - app.sawAt < stale
      ? alive
      : reply.status(503).send({ status: 'waiting', service: env.SERVICE_NAME, why: 'the network can’t be seen' });
  });
  const watch = new Watch(app, env.MONEY_POLL_MS);
  return {
    app,
    server,
    watch,
    close: async () => {
      await watch.stop();
      // Whoever is still being answered gets it. Their line stays open afterwards, and would be waited for until it has rested for more than a minute.
      const rests = setInterval(() => server.server.closeIdleConnections(), 50);
      await server.close().finally(() => clearInterval(rests));
      await app.sql.end({ timeout: 5 });
    },
  };
}
