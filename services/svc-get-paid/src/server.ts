import Fastify, { type FastifyInstance } from 'fastify';
import { overSafeLine } from '@intafaced/db';
import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { freezeReader, stopReader, walletOwnersReader } from '@intafaced/feature-kit';
import type { Chat } from '@intafaced/get-paid-contract';
import { spendDoor } from '@intafaced/personal-pay-contract/spend-door';
import { moneyDoor } from '@intafaced/money-contract';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { App } from './app.js';
import { sees, nowOf } from './app.js';
import { Discord } from './chat/discord.js';
import { Telegram } from './chat/telegram.js';
import type { ChatAdapter } from './chat/types.js';
import { openDatabase } from './db.js';
import { Doorman } from './doorman.js';
import type { Settings } from './env.js';
import { Example } from './example.js';
import { Network } from './network.js';
import { Directory, People, whoReader } from './people.js';
import { Practice } from './practice.js';
import { Promises } from './promises.js';
import { NextWallets } from './paid-into.js';
import { keepsToItsNetwork, moneyGate } from './real-money.js';
import { registerRoutes } from './routes.js';
import { ShopDoor } from './shop-door.js';
import { Trading } from './trading.js';
import { Watch, type StopPoint } from './watch.js';

export interface Running {
  readonly app: App;
  readonly server: FastifyInstance;
  readonly watch: Watch;
  readonly doorman: Doorman;
  start(): void;
  close(): Promise<void>;
}

/** Who can stand at a door. The practice town takes any key, because its doorman is made up too. */
function chatsOf({ env, keys, practice }: Settings): Map<Chat, ChatAdapter> {
  const chats = new Map<Chat, ChatAdapter>();
  const telegram = keys.telegram ?? (practice ? '1:practice' : null);
  if (env.GET_PAID_TELEGRAM_API && env.GET_PAID_TELEGRAM_LINK && telegram !== null)
    chats.set('telegram', new Telegram({ api: env.GET_PAID_TELEGRAM_API, link: env.GET_PAID_TELEGRAM_LINK, token: telegram }));
  const { GET_PAID_DISCORD_API: api, GET_PAID_DISCORD_LINK: link, GET_PAID_DISCORD_BACK: back } = env;
  const [token, secret] = [keys.discord ?? (practice ? 'practice' : null), keys.discordSecret ?? (practice ? 'practice' : null)];
  if (api && link && back && token !== null && secret !== null) chats.set('discord', new Discord({ api, link, back, token, secret }));
  return chats;
}

/** How we sign what we ask of another service of ours, where each has a key of its own. */
function asService(env: Settings['env']) {
  const { signer, s2sMode: mode } = s2sFromEnv(env, 'svc-get-paid');
  return signer && mode ? { s2s: { signer, mode } } : {};
}

export async function build(settings: Settings, stopAt?: (point: StopPoint) => void): Promise<Running> {
  const { env } = settings;
  const server = Fastify({
    bodyLimit: 64 * 1024,
    // Ids, codes and a buyer's key are in the address and the headers, and a log doesn't need them.
    logger: { level: env.LOG_LEVEL, serializers: { req: (req) => ({ method: req.method, route: req.routeOptions?.url }) } },
  });
  const network = await Network.open(settings.network);
  // In practice nobody has to keep a key: a new one gets its coins from the network at each start.
  const key = settings.keys.relayer ?? (settings.practice ? generatePrivateKey() : null);
  const relayer = key === null ? null : privateKeyToAccount(key);
  let practice: Practice | null = null;
  if (settings.practice) {
    // Not the one that sends: two that count the same account's numbers would take one twice.
    const giver = privateKeyToAccount(generatePrivateKey());
    await network.practise(giver);
    if (relayer !== null) await network.practise(relayer);
    practice = new Practice(network, giver, env.GET_PAID_TOWN_URL ?? null);
  }
  const sql = overSafeLine(openDatabase(env.DATABASE_URL, env.DATABASE_POOL_MAX));
  await keepsToItsNetwork(sql, settings.network).catch(async (err: unknown) => {
    await sql.end({ timeout: 5 });
    throw err;
  });
  const { moneyUrl: url, secret, recordUrl } = settings;
  const parts = {
    sql,
    spends: env.GET_PAID_PERSONAL_PAY_URL
      ? spendDoor({ url: env.GET_PAID_PERSONAL_PAY_URL, secret, service: 'svc-get-paid', ...asService(env) })
      : null,
    promises:
      url === null
        ? null
        : new Promises({
            sql,
            door: moneyDoor({ url, secret, service: 'svc-get-paid', ...asService(env) }),
            settings: env,
            log: server.log,
          }),
    gate: moneyGate({ sql, log: server.log, time: () => nowOf(app) }, settings.network.chainId),
    trading: recordUrl === null ? null : new Trading({ sql, log: server.log, settings: env }, recordUrl),
    network,
    directory: new Directory(settings),
    who: whoReader(settings.trust, env.SERVICE_NAME),
    stop: stopReader({ url: settings.ledgerUrl }),
    freeze: freezeReader({ url: settings.identityUrl, service: 'svc-get-paid', secret: settings.secret, ...asService(env) }),
    wallets: walletOwnersReader({ url: settings.protocolUrl, service: 'svc-get-paid', secret: settings.secret, ...asService(env) }),
    settings: env,
    log: server.log,
    chats: chatsOf(settings),
    practice,
    head: null,
    sawAt: 0,
    sends: relayer === null ? null : ('on' as const),
  };
  const app: App = Object.assign(parts, { people: new People(parts) });
  const example = new Example(app);
  const doorman = new Doorman(app);
  const shops = new ShopDoor(app);
  const nextWallets = new NextWallets(app);
  registerRoutes(server, app, { example, arrive: (...one) => doorman.arrive(...one) });
  const alive = { status: 'ok', service: env.SERVICE_NAME };
  server.get('/health', () => alive);
  // The front door asks this one, and offers this part only while it says yes.
  server.get('/ready', async (_req, reply) => {
    await app.sql`SELECT 1 FROM people LIMIT 1`;
    const waits = !sees(app) ? 'the network can’t be seen' : app.promises?.begun === false ? 'svc-money hasn’t been asked yet' : null;
    if (waits !== null) return reply.status(503).send({ status: 'waiting', service: env.SERVICE_NAME, why: waits });
    const cardCheckout = ['hold', 'settle', 'back'].every((step) => server.hasRoute({ method: 'POST', url: `/s2s/v1/sales/${step}` }));
    return { ...alive, cardCheckout };
  });
  const watch = new Watch(app, relayer, { stopAt });
  return {
    app,
    server,
    watch,
    doorman,
    start: () => {
      watch.start();
      doorman.start();
      example.start();
      shops.start();
      nextWallets.start();
      app.trading?.start();
    },
    close: async () => {
      await Promise.all([watch.stop(), doorman.stop(), example.stop(), shops.stop(), nextWallets.stop(), app.trading?.stop()]);
      await app.promises?.stop();
      // Whoever is still being answered gets it. Their line stays open afterwards, and would be waited for until it has rested for more than a minute.
      const rests = setInterval(() => server.server.closeIdleConnections(), 50);
      await server.close().finally(() => clearInterval(rests));
      await app.sql.end({ timeout: 5 });
    },
  };
}
