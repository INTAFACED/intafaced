import { overSafeLine } from '@intafaced/db';
import { freezeReader, lowerHex, patiently } from '@intafaced/feature-kit';
import { moneyDoor } from '@intafaced/money-contract';
import Fastify, { type FastifyInstance } from 'fastify';
import { privateKeyToAccount } from 'viem/accounts';
import { sees, type App } from './app.js';
import { openDatabase } from './db.js';
import type { Settings } from './env.js';
import { Network } from './network.js';
import { People, whoReader } from './people.js';
import { Practice } from './practice.js';
import { registerRoutes } from './routes.js';
import { Sender, type StopPoint } from './sender.js';
import { Watch } from './watch.js';

export interface Running {
  readonly app: App;
  readonly server: FastifyInstance;
  readonly watch: Watch;
  close(): Promise<void>;
}

export async function build(settings: Settings, stopAt?: (point: StopPoint) => void): Promise<Running> {
  const { env } = settings;
  const server = Fastify({
    bodyLimit: 64 * 1024,
    logger: { level: env.LOG_LEVEL, serializers: { req: (req) => ({ method: req.method, route: req.routeOptions?.url }) } },
  });
  const network = await Network.open(settings.network, settings.pool);
  const runner = privateKeyToAccount(settings.runnerKey);
  const borrower = settings.borrowerKey === null ? null : privateKeyToAccount(settings.borrowerKey);
  if (borrower !== null) await network.practise([runner, borrower]);
  const parts = {
    sql: overSafeLine(openDatabase(env.DATABASE_URL, env.DATABASE_POOL_MAX)),
    network,
    who: whoReader(settings.trust, env.SERVICE_NAME),
    money: moneyDoor({ ...settings.money, service: 'svc-savings', s2s: settings.s2s }),
    freeze: patiently(freezeReader({ ...settings.identity, service: 'svc-savings', s2s: settings.s2s, timeoutMs: 2_000 })),
    settings,
    runner: lowerHex(runner.address),
    borrower: borrower === null ? null : lowerHex(borrower.address),
    log: server.log,
    sawAt: 0,
    carried: false,
    hurry: () => undefined,
  };
  const app: App = Object.assign(parts, { people: new People(parts) });
  const watch = new Watch(app, new Sender(app, runner, stopAt), borrower === null ? null : new Practice(app, borrower));
  app.hurry = watch.hurry;
  registerRoutes(server, app);
  const alive = { status: 'ok', service: env.SERVICE_NAME };
  server.get('/health', () => alive);
  // The front door asks this one, and offers savings only while it says yes.
  server.get('/ready', async (_req, reply) => {
    await app.sql`SELECT 1 FROM people LIMIT 1`;
    const waits = !sees(app) ? 'the network can’t be seen' : !app.carried ? 'svc-money hasn’t heard yet what is promised' : null;
    return waits === null ? alive : reply.status(503).send({ status: 'waiting', service: env.SERVICE_NAME, why: waits });
  });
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
