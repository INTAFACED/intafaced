import Fastify, { type FastifyInstance } from 'fastify';
import { freezeReader, stopReader, walletStandsReader } from '@intafaced/feature-kit';
import { overSafeLine } from '@intafaced/db';
import { callerKey } from '@intafaced/contracts/s2s-env';
import { moneyDoor } from '@intafaced/money-contract';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { ShopsAbroad } from './abroad/index.js';
import { PracticePartner, practiceRates } from './abroad/practice-partner.js';
import { Rates } from './abroad/rates.js';
import { Box } from './passes/box.js';
import { ShopPasses } from './passes/index.js';
import { PracticeSupplier } from './passes/practice-supplier.js';
import type { App } from './app.js';
import { sees } from './app.js';
import { openDatabase } from './db.js';
import type { Settings } from './env.js';
import { Network } from './network.js';
import { Directory, People, whoReader } from './people.js';
import { Promises } from './promises.js';
import { registerRoutes } from './routes.js';
import { Savings } from './savings.js';
import { serviceReader } from './services.js';
import { Watch, type StopPoint } from './watch.js';

export interface Running {
  readonly app: App;
  readonly server: FastifyInstance;
  readonly watch: Watch;
  /** Null: no partner is set for shops abroad. So far only a made-up one is, in practice. */
  readonly abroad: ShopsAbroad | null;
  /** The same for passes of shops. */
  readonly passes: ShopPasses | null;
  close(): Promise<void>;
}

export async function build(settings: Settings, stopAt?: (point: StopPoint) => void): Promise<Running> {
  const { env } = settings;
  const server = Fastify({
    bodyLimit: 64 * 1024,
    // Ids and codes are in the address, and a log doesn't need them.
    logger: { level: env.LOG_LEVEL, serializers: { req: (req) => ({ method: req.method, route: req.routeOptions?.url }) } },
  });
  const network = await Network.open(settings.network);
  const practice = env.PERSONAL_PAY_PRACTICE === 'on';
  // In practice nobody has to keep a key: a new one gets its coins from the network at each start.
  const key = settings.relayerKey ?? (practice ? generatePrivateKey() : null);
  const relayer = key === null ? null : privateKeyToAccount(key);
  if (practice && relayer !== null) await network.practise(relayer);
  const sql = overSafeLine(openDatabase(env.DATABASE_URL, env.DATABASE_POOL_MAX));
  const { money } = settings;
  const s2s = callerKey(env, 'svc-personal-pay');
  const parts = {
    sql,
    promises:
      money === null
        ? null
        : new Promises({
            sql,
            door: moneyDoor({ ...money, service: 'svc-personal-pay', s2s }),
            vault: network.vault,
            pay: network.pay,
            log: server.log,
          }),
    savings: settings.savingsUrl === null ? null : new Savings(settings.savingsUrl, { log: server.log }),
    network,
    directory: new Directory({ ...settings, s2s }),
    stop: stopReader({ url: settings.ledgerUrl }),
    freeze: freezeReader({ url: settings.identityUrl, service: 'svc-personal-pay', secret: settings.word, s2s }),
    wallets: walletStandsReader({ url: settings.protocolUrl, service: 'svc-personal-pay', secret: settings.word, s2s }),
    who: whoReader(settings.trust, env.SERVICE_NAME),
    settings: env,
    log: server.log,
    head: null,
    sawAt: 0,
    sends: relayer === null ? null : ('on' as const),
    links: await network.isThere(network.vault),
    spends: await network.spendsThere(),
    cards: practice && (await network.hasCards('card')),
    together: settings.savingsUrl !== null && (await network.isThere(network.together)),
    moreCards: practice && (await network.hasCards('moreCards')),
    wake: () => undefined,
    nextRound: async () => undefined,
  };
  const app: App = Object.assign(parts, { people: new People(parts) });
  const abroad = practice
    ? new ShopsAbroad(app, new PracticePartner(sql, (id) => network.isHeld(id), settings.word), new Rates(app, practiceRates()))
    : null;
  const passes = practice
    ? new ShopPasses(app, new PracticeSupplier(sql, (id) => network.isHeld(id), settings.word), new Box(settings.word))
    : null;
  registerRoutes(server, app, serviceReader(env), { abroad, passes });
  const alive = { status: 'ok', service: env.SERVICE_NAME };
  server.get('/health', () => alive);
  // The front door asks this one, and offers payments only while it says yes.
  server.get('/ready', async (_req, reply) => {
    await app.sql`SELECT 1 FROM people LIMIT 1`;
    const [handedOver] = await app.sql`SELECT 1 FROM handed_over`;
    const waits = !sees(app)
      ? 'the network can’t be seen'
      : app.promises?.told === false
        ? 'svc-money doesn’t answer, or hasn’t heard yet what is promised'
        : app.promises === null && handedOver !== undefined
          ? 'svc-money is asked about every payment, and this one has no way to it'
          : null;
    return waits === null ? alive : reply.status(503).send({ status: 'waiting', service: env.SERVICE_NAME, why: waits });
  });
  const watch = new Watch(app, relayer, { stopAt });
  return {
    app,
    server,
    watch,
    abroad,
    passes,
    close: async () => {
      await Promise.all([abroad?.stop(), passes?.stop()]);
      await watch.stop();
      await server.close();
      await app.sql.end({ timeout: 5 });
    },
  };
}
